#!/usr/bin/env node
'use strict';

// Uses the public production benchmark entry point, which calls
// calculateMechanicalSimilarityDetailed. This file only adapts fixture shape and evaluates scores.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const fixturePath = path.join(__dirname, 'fixtures', 'mtg-mechanical-ranking-benchmark.json');
const thresholdsPath = path.join(__dirname, 'fixtures', 'mtg-mechanical-ranking-thresholds.json');
const reportPath = path.join(__dirname, 'reports', 'mechanical-ranking-evaluation.json');
const benchmark = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
const thresholdConfig = fs.existsSync(thresholdsPath)
  ? JSON.parse(fs.readFileSync(thresholdsPath, 'utf8'))
  : null;

const requiredFamilies = ['removal', 'counterspells', 'reanimation', 'mana-acceleration'];
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm'
};

function safeFile(urlPath) {
  const pathname = decodeURIComponent(new URL(urlPath, 'http://127.0.0.1').pathname);
  const resolved = path.resolve(root, '.' + pathname);
  if (!(resolved === root || resolved.startsWith(root + path.sep))) return null;
  return resolved;
}
function mean(values) {
  const finite = values.filter(Number.isFinite);
  return finite.length ? finite.reduce((sum, value) => sum + value, 0) / finite.length : null;
}
function round(value, places = 4) {
  return Number.isFinite(value) ? Number(value.toFixed(places)) : null;
}
function summarizeFamily(family, cases) {
  const caseCount = cases.length;
  const strictPassCount = cases.filter(item => item.strictSeparation).length;
  const comparisons = cases.reduce((sum, item) => sum + item.pairwiseComparisons, 0);
  const pairwisePoints = cases.reduce((sum, item) => sum + item.pairwisePoints, 0);
  const margins = cases.map(item => item.worstCaseMargin).filter(Number.isFinite);
  const positives = cases.flatMap(item => item.candidates.filter(c => c.label === 'same-mechanic').map(c => c.score));
  const negatives = cases.flatMap(item => item.candidates.filter(c => c.label === 'hard-negative').map(c => c.score));
  const positiveMean = mean(positives);
  const negativeMean = mean(negatives);
  return {
    family,
    cases: caseCount,
    strictSeparationPasses: strictPassCount,
    strictSeparationRate: caseCount ? round(strictPassCount / caseCount) : null,
    pairwisePositiveWins: round(pairwisePoints),
    pairwiseComparisons: comparisons,
    pairwiseAccuracy: comparisons ? round(pairwisePoints / comparisons) : null,
    meanPositiveScore: round(positiveMean),
    meanHardNegativeScore: round(negativeMean),
    meanPositiveNegativeGap: round(positiveMean == null || negativeMean == null ? null : positiveMean - negativeMean),
    meanWorstCaseMargin: round(mean(margins))
  };
}

async function main() {
  assert.ok(Array.isArray(benchmark.cards) && benchmark.cards.length > 0, 'benchmark has no card records');
  assert.ok(Array.isArray(benchmark.cases) && benchmark.cases.length > 0, 'benchmark has no ranking cases');
  for (const family of requiredFamilies) {
    assert.ok(benchmark.cases.some(item => item.family === family), 'benchmark is missing family ' + family);
  }

  // Convert the benchmark's documented camelCase card fields to the production diagnostic's
  // established snake_case card shape. Scoring itself remains entirely inside app.js.
  const cards = benchmark.cards.map(card => ({
    id: card.id, name: card.name, type_line: card.typeLine,
    oracle_text: card.oracleText, source_url: card.sourceUrl
  }));
  const scorePairs = benchmark.cases.flatMap(item => item.candidates.map(candidate => ({
    id: item.id + '::' + candidate.cardId,
    category: item.family,
    a: item.sourceCardId,
    b: candidate.cardId,
    purpose: candidate.rationale,
    debug: item.id === 'reanimation-restricted-creature' &&
      ['victimize', 'regrowth'].includes(candidate.cardId)
  })));
  const expectedPairCount = benchmark.cases.reduce((sum, item) => sum + item.candidates.length, 0);

  const server = http.createServer((request, response) => {
    const file = safeFile(request.url || '/');
    if (!file) { response.writeHead(403); return response.end('Forbidden'); }
    let selected = file;
    if (fs.existsSync(selected) && fs.statSync(selected).isDirectory()) selected = path.join(selected, 'index.html');
    if (!fs.existsSync(selected) || !fs.statSync(selected).isFile()) {
      response.writeHead(404); return response.end('Not found');
    }
    response.writeHead(200, {
      'content-type': mime[path.extname(selected)] || 'application/octet-stream',
      'cache-control': 'no-store'
    });
    fs.createReadStream(selected).pipe(response);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  let browser;
  let evaluation;
  const runtimeDiagnostics = { pageErrors: [], consoleErrors: [], failedRequests: [] };

  try {
    const launchOptions = { headless: true, args: ['--no-sandbox'] };
    if (process.env.MANASEARCH_CHROMIUM_EXECUTABLE) launchOptions.executablePath = process.env.MANASEARCH_CHROMIUM_EXECUTABLE;
    browser = await chromium.launch(launchOptions);
    const page = await browser.newPage();
    page.on('pageerror', error => runtimeDiagnostics.pageErrors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') runtimeDiagnostics.consoleErrors.push(message.text());
    });
    page.on('requestfailed', request => {
      runtimeDiagnostics.failedRequests.push(request.url() + ': ' + (request.failure()?.errorText || 'request failed'));
    });
    await page.goto('http://127.0.0.1:' + address.port + '/index.html?mechanical-ranking-evaluation=1', {
      waitUntil: 'domcontentloaded', timeout: 60000
    });
    await page.waitForFunction(
      () => typeof window.runManaSearchRealCardBenchmarkSuite === 'function',
      null, { timeout: 60000 }
    );

    const productionReport = await page.evaluate(({ cards, pairs }) =>
      window.runManaSearchRealCardBenchmarkSuite({ benchmark: { cards, pairs }, log: false }),
      { cards, pairs: scorePairs }
    );
    assert.ok(productionReport && Array.isArray(productionReport.pairChecks),
      'production mechanical benchmark did not return pair checks');
    assert.equal(productionReport.pairChecks.length, expectedPairCount,
      'production scorer did not return one score for every source/candidate pair');

    const pairById = new Map(productionReport.pairChecks.map(pair => [pair.id, pair]));

    // Parser regression for Victimize: selected graveyard cards must remain a battlefield
    // reanimation even when the resolving clause says only "the chosen cards". Its preceding
    // sacrifice is a cost, and that selection phrase is not an Undergrowth count condition.
    const victimizeDiagnostic = pairById.get('reanimation-restricted-creature::victimize')?.diagnostics;
    const victimizeEffects = victimizeDiagnostic?.candidateEffects || [];
    const victimizeReturn = victimizeEffects.find(effect => effect.raw.toLowerCase().includes('return the chosen cards'));
    const victimizeSacrifice = victimizeEffects.find(effect => effect.action === 'sacrifice');
    assert.ok(victimizeReturn?.canonicalFunction === 'reanimate' &&
      victimizeReturn.from === 'graveyard' && victimizeReturn.to === 'battlefield',
      'Victimize chosen-card outcome must parse as graveyard-to-battlefield reanimation');
    assert.ok(victimizeSacrifice?.isCostEffect === true,
      'Victimize preceding sacrifice must be classified as an activation/additional cost');
    assert.ok(!victimizeEffects.some(effect => effect.canonicalFunction === 'mechanic_game_state_condition_profile'),
      'Victimize graveyard target selection must not be mislabeled as an Undergrowth/game-state count mechanic');
    const victimizePair = pairById.get('reanimation-restricted-creature::victimize');
    assert.ok(victimizePair?.contrast?.kind !== 'different-primary-effects',
      'Victimize sacrifice cost must not override its structured reanimation outcome in explicit-contrast scoring');

    const caseResults = benchmark.cases.map(item => {
      const candidates = item.candidates.map(candidate => {
        const pair = pairById.get(item.id + '::' + candidate.cardId);
        const score = pair?.score;
        return {
          cardId: candidate.cardId,
          name: benchmark.cards.find(card => card.id === candidate.cardId)?.name || candidate.cardId,
          label: candidate.label,
          expectedRank: candidate.expectedRank,
          score: Number.isFinite(score) ? score : null,
          scorerPass: pair?.pass === true,
          scorerError: pair?.error || (pair?.failures?.length ? pair.failures.join(', ') : null),
          diagnostics: pair?.diagnostics || null,
          rationale: candidate.rationale
        };
      });
      const scoreable = candidates.every(candidate => Number.isFinite(candidate.score));
      const ranked = candidates.slice().sort((a, b) => {
        if (a.score == null && b.score == null) return a.cardId.localeCompare(b.cardId);
        if (a.score == null) return 1;
        if (b.score == null) return -1;
        return b.score - a.score || a.cardId.localeCompare(b.cardId);
      });
      ranked.forEach((candidate, index) => { candidate.productionRank = index + 1; });

      const positives = candidates.filter(candidate => candidate.label === 'same-mechanic');
      const negatives = candidates.filter(candidate => candidate.label === 'hard-negative');
      let pairwisePoints = 0;
      let pairwiseComparisons = 0;
      for (const positive of positives) {
        for (const negative of negatives) {
          pairwiseComparisons++;
          if (positive.score > negative.score) pairwisePoints += 1;
          else if (positive.score === negative.score && Number.isFinite(positive.score)) pairwisePoints += 0.5;
        }
      }
      const minPositive = positives.length ? Math.min(...positives.map(candidate => candidate.score ?? -Infinity)) : null;
      const maxNegative = negatives.length ? Math.max(...negatives.map(candidate => candidate.score ?? Infinity)) : null;
      const worstCaseMargin = scoreable && Number.isFinite(minPositive) && Number.isFinite(maxNegative)
        ? minPositive - maxNegative : null;
      const topTwoArePositive = ranked.length >= 2 && ranked.slice(0, 2).every(candidate => candidate.label === 'same-mechanic');
      const strictSeparation = scoreable && worstCaseMargin > 0;

      return {
        id: item.id, family: item.family, split: item.split || 'development', sourceCardId: item.sourceCardId,
        sourceName: benchmark.cards.find(card => card.id === item.sourceCardId)?.name || item.sourceCardId,
        query: item.query, rationale: item.rationale, orderingRationale: item.orderingRationale,
        expectedOrder: item.expectedOrder,
        productionOrder: ranked.map(candidate => candidate.cardId),
        exactOrderMatch: ranked.every((candidate, index) => candidate.cardId === item.expectedOrder[index]),
        topTwoArePositive, strictSeparation, pairwisePoints, pairwiseComparisons,
        pairwiseAccuracy: pairwiseComparisons ? pairwisePoints / pairwiseComparisons : 0,
        worstCaseMargin, candidates: ranked,
        pass: scoreable && strictSeparation
      };
    });

    const familyResults = requiredFamilies.map(family =>
      summarizeFamily(family, caseResults.filter(item => item.family === family))
    );
    // Keep the new held-out cohort visible on its own instead of hiding it inside development-set totals.
    const splitResults = ['development', 'held-out'].map(split => {
      const splitCases = caseResults.filter(item => item.split === split);
      const comparisons = splitCases.reduce((sum, item) => sum + item.pairwiseComparisons, 0);
      const points = splitCases.reduce((sum, item) => sum + item.pairwisePoints, 0);
      const strictPasses = splitCases.filter(item => item.strictSeparation).length;
      return {
        split,
        cases: splitCases.length,
        strictSeparationPasses: strictPasses,
        strictSeparationRate: splitCases.length ? round(strictPasses / splitCases.length) : null,
        pairwisePositiveWins: round(points),
        pairwiseComparisons: comparisons,
        pairwiseAccuracy: comparisons ? round(points / comparisons) : null,
        families: requiredFamilies.map(family =>
          summarizeFamily(family, splitCases.filter(item => item.family === family))
        )
      };
    });
    const totalComparisons = caseResults.reduce((sum, item) => sum + item.pairwiseComparisons, 0);
    const totalPairwisePoints = caseResults.reduce((sum, item) => sum + item.pairwisePoints, 0);
    const totalStrictPasses = caseResults.filter(item => item.strictSeparation).length;
    const cardFailures = productionReport.cardChecks.filter(check => !check.pass);
    const pairFailures = productionReport.pairChecks.filter(check => !check.pass || !Number.isFinite(check.score));
    const calibrationMode = !thresholdConfig || thresholdConfig.mode !== 'enforce';
    const thresholdResults = familyResults.map(result => {
      const threshold = thresholdConfig?.byFamily?.[result.family];
      if (calibrationMode || !threshold) {
        return {
          family: result.family, pass: true, enforced: false,
          observedPairwiseAccuracy: result.pairwiseAccuracy,
          observedStrictSeparationRate: result.strictSeparationRate
        };
      }
      const pairwisePass = result.pairwiseAccuracy >= threshold.minPairwiseAccuracy;
      const strictPass = result.strictSeparationRate >= threshold.minStrictSeparationRate;
      return {
        family: result.family, pass: pairwisePass && strictPass, enforced: true,
        observedPairwiseAccuracy: result.pairwiseAccuracy,
        minimumPairwiseAccuracy: threshold.minPairwiseAccuracy,
        observedStrictSeparationRate: result.strictSeparationRate,
        minimumStrictSeparationRate: threshold.minStrictSeparationRate,
        pairwisePass, strictPass
      };
    });
    const scorerPass = productionReport.pass === true && cardFailures.length === 0 && pairFailures.length === 0;
    const thresholdsPass = thresholdResults.every(result => result.pass);

    evaluation = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      commit: process.env.GITHUB_SHA || null,
      scorer: 'runManaSearchRealCardBenchmarkSuite -> calculateMechanicalSimilarityDetailed',
      calibrationMode,
      thresholdConfig: thresholdConfig ? {
        mode: thresholdConfig.mode,
        calibratedFromCommit: thresholdConfig.calibratedFromCommit || null,
        calibratedOn: thresholdConfig.calibratedOn || null
      } : null,
      fixture: {
        path: 'tests/fixtures/mtg-mechanical-ranking-benchmark.json',
        cases: benchmark.cases.length, cards: cards.length, candidates: expectedPairCount
      },
      overall: {
        scorerPass, thresholdPass: thresholdsPass,
        strictSeparationPasses: totalStrictPasses,
        caseCount: caseResults.length,
        strictSeparationRate: round(totalStrictPasses / caseResults.length),
        allCasesStrictSeparation: caseResults.every(item => item.strictSeparation),
        pairwisePositiveWins: round(totalPairwisePoints),
        pairwiseComparisons: totalComparisons,
        pairwiseAccuracy: totalComparisons ? round(totalPairwisePoints / totalComparisons) : null,
        topTwoPositiveCases: caseResults.filter(item => item.topTwoArePositive).length,
        exactExpectedOrderCases: caseResults.filter(item => item.exactOrderMatch).length
      },
      families: familyResults,
      splits: splitResults,
      thresholds: thresholdResults,
      cases: caseResults,
      scorerDiagnostics: {
        passed: productionReport.passed, total: productionReport.total,
        cardFailures, pairFailures
      },
      runtimeDiagnostics
    };

    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify(evaluation, null, 2) + '\n', 'utf8');

    console.log('\nManaSearch production mechanical-ranking evaluation');
    console.log('Scorer checks: ' + productionReport.passed + '/' + productionReport.total +
      '; scored candidates: ' + expectedPairCount);
    console.log('Family                         Strict cases     Pairwise accuracy     Mean + / -');
    for (const family of familyResults) {
      console.log(family.family.padEnd(30) + ' ' +
        String(family.strictSeparationPasses + '/' + family.cases).padEnd(16) + ' ' +
        String(family.pairwiseAccuracy).padEnd(21) + family.meanPositiveScore + ' / ' + family.meanHardNegativeScore);
    }
    console.log('\nCase results:');
    for (const item of caseResults) {
      const ranks = item.candidates.map(candidate =>
        candidate.productionRank + ':' + candidate.name + '=' +
        (candidate.score == null ? 'NO SCORE' : candidate.score.toFixed(4))
      );
      console.log((item.pass ? 'PASS' : 'FAIL') + ' ' + item.id + ' [' + item.family + '] ' +
        item.pairwisePoints + '/' + item.pairwiseComparisons + ' positive-vs-negative wins');
      console.log('  ' + ranks.join(' | '));
    }
    if (calibrationMode) {
      console.log('\nThreshold mode: calibration only (no ranking threshold enforced yet).');
    } else {
      console.log('\nThreshold results:');
      for (const result of thresholdResults) {
        console.log((result.pass ? 'PASS' : 'FAIL') + ' ' + result.family +
          ': pairwise ' + result.observedPairwiseAccuracy + ' >= ' + result.minimumPairwiseAccuracy +
          '; strict ' + result.observedStrictSeparationRate + ' >= ' + result.minimumStrictSeparationRate);
      }
    }
    console.log('\nJSON report: ' + path.relative(root, reportPath));

    if (!scorerPass || !thresholdsPass || !caseResults.every(item => item.strictSeparation) || runtimeDiagnostics.pageErrors.length) {
      process.exitCode = 1;
    }
  } catch (error) {
    evaluation = {
      schemaVersion: 1, generatedAt: new Date().toISOString(),
      commit: process.env.GITHUB_SHA || null,
      error: error?.stack || error?.message || String(error), runtimeDiagnostics
    };
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, JSON.stringify(evaluation, null, 2) + '\n', 'utf8');
    throw error;
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => {
  console.error('Mechanical ranking evaluation failed:', error?.stack || error?.message || String(error));
  process.exitCode = 1;
});

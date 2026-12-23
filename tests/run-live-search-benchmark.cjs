#!/usr/bin/env node
'use strict';

// Run ManaSearch's real 12-scenario local retrieval/ranking benchmark in Chromium.
// The benchmark uses cards.bin + semantic-index.bin and disables runtime card API requests.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const outputPath = path.resolve(process.env.MANASEARCH_BENCHMARK_OUTPUT || path.join(root, 'search-quality-benchmark.json'));
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.bin': 'application/octet-stream',
  '.wasm': 'application/wasm'
};

function safeFile(urlPath) {
  const pathname = decodeURIComponent(new URL(urlPath, 'http://127.0.0.1').pathname);
  const resolved = path.resolve(root, '.' + pathname);
  return resolved === root || resolved.startsWith(root + path.sep) ? resolved : null;
}

function compactReport(report, runtime) {
  const tests = (report.structuredResults || []).map(item => {
    const strict = item.strict || {};
    const diagnostics = strict.diagnostics || {};
    const semantic = item.semantic || null;
    const streamCoverage = Object.fromEntries(Object.entries(diagnostics.streamCoverage || {}).map(([name, coverage]) => [
      name,
      coverage ? {
        retrievedCount: coverage.retrievedCount ?? null,
        totalCards: coverage.totalCards ?? null,
        pagesFetched: coverage.pagesFetched ?? null,
        maxPages: coverage.maxPages ?? null,
        fullyCovered: coverage.fullyCovered ?? null,
        bailedAfterRetries: coverage.bailedAfterRetries ?? null,
        local: coverage.local ?? null
      } : null
    ]));
    return {
      id: item.id,
      name: item.name,
      source: item.source,
      highlights: item.highlightDefinitions || item.highlights || [],
      categories: item.categories || [],
      preferredConstraints: item.preferredConstraints || [],
      expected: item.expected || [],
      status: strict.testStatus || 'unknown',
      errorMessage: strict.errorMessage || '',
      durationMs: item.durationMs ?? null,
      timings: item.timings || null,
      metrics: {
        recall5: strict.recall5 ?? null, recall10: strict.recall10 ?? null,
        recall20: strict.recall20 ?? null, recall50: strict.recall50 ?? null,
        recall100: strict.recall100 ?? null, adjustedRecall20: strict.adjustedRecall20 ?? null,
        retrievalRecall: strict.stageRecalls?.retrieval ?? null,
        filterRecall: strict.stageRecalls?.filter ?? null,
        dedupRecall: strict.stageRecalls?.dedup ?? null,
        scoringRecall: strict.stageRecalls?.scoring ?? null,
        pruningRecall: strict.stageRecalls?.pruning ?? null,
        mrr: strict.mrr ?? null, ndcg10: strict.ndcg10 ?? null,
        ndcg20: strict.ndcg20 ?? null, precision10: strict.precision10 ?? null,
        precision20: strict.precision20 ?? null, averageExpectedRank: strict.avgTestRank ?? null,
        cardRanks: strict.cardRanks || {},
        predicatePrecision10: strict.predicatePrecision10 ?? null,
        predicateNdcg10: strict.predicateNdcg10 ?? null,
        semanticAbilityCoverageAt20: strict.semanticAbilityCoverageAt20 ?? null,
        semanticRetrievalProvenanceAt20: strict.semanticRetrievalProvenanceAt20 || []
      },
      semantic: semantic ? {
        status: semantic.testStatus || 'unknown',
        recall20: semantic.recall20 ?? null, mrr: semantic.mrr ?? null,
        ndcg20: semantic.ndcg20 ?? null, cardRanks: semantic.cardRanks || {}
      } : null,
      streamCoverage,
      searchSignals: diagnostics.benchmarkSignals || null,
      scoringCandidateCount: item.scoringCandidateCount ?? null,
      pipelineStages: item.pipelineStages || {},
      topRankedCandidates: item.topRankedCandidates || [],
      expectedCardEvidence: item.expectedCardEvidence || []
    };
  });
  return {
    schema: 'manasearch-live-search-benchmark-v1',
    generatedAt: new Date().toISOString(),
    appBuild: runtime.appBuild || null,
    runtime,
    run: {
      runId: report.runId || null, startedAt: report.startedAt || null,
      finishedAt: report.finishedAt || null, durationMs: report.durationMs ?? null,
      totalTests: report.totalTests ?? tests.length, completedTests: report.completedTests ?? tests.length,
      measuredTests: report.measuredTests ?? null, blockedTests: report.blockedTests ?? null,
      erroredTests: report.erroredTests ?? null,
      benchmarkCompleted: report.benchmarkCompleted === true,
      benchmarkFullyMeasured: report.benchmarkFullyMeasured === true,
      runtimeCardApiUsed: report.runtimeCardApiUsed === true,
      cardDataSource: report.cardDataSource || null,
      meanRecall5: report.meanRecall5 ?? null, meanRecall10: report.meanRecall10 ?? null,
      meanRecall20: report.meanRecall20 ?? null, meanRecall50: report.meanRecall50 ?? null,
      meanRecall100: report.meanRecall100 ?? null,
      meanAdjustedRecall20: report.meanAdjustedRecall20 ?? null,
      meanRetrievalRecall: report.meanRetrievalRecall ?? null,
      meanMRR: report.meanMRR ?? null, meanNDCG10: report.meanNDCG10 ?? null,
      meanNDCG20: report.meanNDCG20 ?? null, meanPrecision10: report.meanPrecision10 ?? null,
      meanPrecision20: report.meanPrecision20 ?? null,
      benchmarkConfiguration: report.benchmarkConfiguration || null
    },
    tests
  };
}
async function main() {
  const server = http.createServer((req, res) => {
    const file = safeFile(req.url || '/');
    if (!file) { res.writeHead(403); return res.end('Forbidden'); }
    let selected = file;
    if (fs.existsSync(selected) && fs.statSync(selected).isDirectory()) selected = path.join(selected, 'index.html');
    if (!fs.existsSync(selected) || !fs.statSync(selected).isFile()) {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, { 'content-type': mime[path.extname(selected)] || 'application/octet-stream' });
    fs.createReadStream(selected).pipe(res);
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  let browser;
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];

  try {
    const launchOptions = { headless: true, args: ['--no-sandbox'] };
    if (process.env.MANASEARCH_CHROMIUM_EXECUTABLE) launchOptions.executablePath = process.env.MANASEARCH_CHROMIUM_EXECUTABLE;
    browser = await chromium.launch(launchOptions);
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    page.setDefaultTimeout(0);
    page.on('pageerror', error => pageErrors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('requestfailed', request => {
      failedRequests.push({
        url: request.url(),
        error: request.failure()?.errorText || 'request failed'
      });
    });
    page.on('dialog', dialog => dialog.dismiss());

    await page.goto('http://127.0.0.1:' + address.port + '/index.html?manasearch-live-benchmark=1', {
      waitUntil: 'domcontentloaded',
      timeout: 60000
    });
    await page.waitForFunction(() => typeof window.runLocalBenchmarkInApp === 'function', null, { timeout: 60000 });

    const repeatCount = Math.max(1, Math.min(5,
      Number.parseInt(process.env.MANASEARCH_BENCHMARK_REPEAT_COUNT || '3', 10) || 3
    ));
    const payloads = [];
    for (let repeatIndex = 0; repeatIndex < repeatCount; repeatIndex++) {
      // Reload between measured passes so application caches and in-memory ranking state are
      // recreated, while the browser's HTTP cache keeps the local static assets warm.
      if (repeatIndex > 0) {
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForFunction(() => typeof window.runLocalBenchmarkInApp === 'function', null, { timeout: 60000 });
      }
      const payload = await page.evaluate(async () => {
      const report = await window.runLocalBenchmarkInApp();
      const diagnostics = window.ManaSearchDebug?.getSnapshot?.() || {};
      const finiteScoreValue = value => value === null || value === undefined || value === '' ? null : (Number.isFinite(Number(value)) ? Number(value) : null);
      const scoreTrace = score => {
        if (!score) return null;
        const tier = Number.isInteger(score.mechanicRankingTier) ? score.mechanicRankingTier : null;
        const tierPenalties = [0, 0.008, 0.020, 0.030, 0.045];
        const rawOverall = Number.isFinite(score.unclampedSimilarityScore)
          ? Number(score.unclampedSimilarityScore)
          : (Number(score.similarityScore) || 0);
        const breakdown = score.mechanicalBreakdown || {};
        const evidence = score.rankingEvidence || {};
        const effectTrace = effects => (Array.isArray(effects) ? effects : []).map(effect => {
          const canonical = effect?.canonical || {};
          const params = canonical.params || {};
          const repeatability = effect?.repeatabilityProfile || params.repeatabilityProfile || null;
          const activation = effect?.activationCost || params.activationCost || null;
          return {
            function: canonical.function || effect?.function || null,
            action: effect?.action || params.action || null,
            raw: effect?.raw || params.raw || null,
            parentRuleText: effect?.parentRuleText || null,
            contextClause: effect?.contextClause || null,
            triggerConditionText: effect?.triggerConditionText || null,
            triggerProfile: effect?.triggerProfile || params.triggerProfile || null,
            repeatabilityProfile: repeatability ? {
              kind: repeatability.kind || null,
              group: repeatability.group || null,
              cardLevelGroup: repeatability.cardLevelGroup || null,
              confidence: finiteScoreValue(repeatability.confidence),
              timingText: repeatability.timingText || null,
              eventText: repeatability.eventText || null,
              context: repeatability.context || null
            } : null,
            importance: finiteScoreValue(effect?.importance),
            isPrimary: effect?.isPrimary === true,
            isCostEffect: effect?.isCostEffect === true || params.isCostEffect === true,
            isStatic: effect?.isStatic === true || params.isStatic === true,
            activationCost: activation ? {
              raw: activation.raw || null,
              parts: Array.isArray(activation.parts) ? activation.parts : [],
              manaMin: finiteScoreValue(activation.manaMin),
              manaMax: finiteScoreValue(activation.manaMax)
            } : null,
            restriction: effect?.restriction || params.restriction || null,
            condition: effect?.condition || params.condition || null,
            quantity: finiteScoreValue(effect?.quantity ?? params.quantity),
            manaOutputAmount: finiteScoreValue(effect?.manaOutputAmount ?? params.manaOutputAmount),
            manaNetAmount: finiteScoreValue(effect?.manaNetAmount ?? params.manaNetAmount),
            object: effect?.object || params.object || null,
            from: effect?.from || params.from || null,
            to: effect?.to || params.to || null
          };
        });
        return {
          overallSortScore: tier === null ? null : rawOverall - (tierPenalties[tier] ?? 0.045),
          unclampedSimilarityScore: finiteScoreValue(score.unclampedSimilarityScore),
          similarityScore: finiteScoreValue(score.similarityScore),
          mechanicRankingTier: tier,
          mechanicRankingTierLabel: score.mechanicRankingTierLabel || null,
          mechanicTierPenalty: tier === null ? null : (tierPenalties[tier] ?? 0.045),
          coreEvidenceScore: finiteScoreValue(score.coreEvidenceScore),
          supportingEvidenceScore: finiteScoreValue(score.supportingEvidenceScore),
          relevanceEvidenceScore: finiteScoreValue(score.relevanceEvidenceScore),
          evidenceAgreement: finiteScoreValue(score.evidenceAgreement),
          rankingRefinementSignal: finiteScoreValue(score.rankingRefinementSignal),
          deterministicFunctionalAnchor: finiteScoreValue(score.deterministicFunctionalAnchor),
          primaryEffectRankingBoost: finiteScoreValue(score.primaryEffectRankingBoost),
          calibratedBlendScore: finiteScoreValue(score.calibratedBlendScore),
          evidenceGate: finiteScoreValue(score.evidenceGate),
          contradictionPenalty: finiteScoreValue(score.contradictionPenalty),
          relatedConsensusGate: finiteScoreValue(score.relatedConsensusGate),
          preCadenceSimilarityScore: finiteScoreValue(score.preCadenceSimilarityScore),
          acquisitionCadenceMismatch: finiteScoreValue(score.acquisitionCadenceMismatch),
          acquisitionCadenceRankFactor: finiteScoreValue(score.acquisitionCadenceRankFactor),
          manaValueSimilarityScore: finiteScoreValue(score.manaValueSimilarityScore),
          manaValueRankingBonus: finiteScoreValue(score.manaValueRankingBonus),
          quantitativeConflictPenalty: finiteScoreValue(score.quantitativeConflictPenalty),
          proximityScore: finiteScoreValue(score.proximityScore),
          functionalSimilarityScore: finiteScoreValue(score.functionalSimilarityScore),
          effectCoverageScore: finiteScoreValue(score.effectCoverageScore),
          balancedEffectCoverage: finiteScoreValue(score.balancedEffectCoverage),
          primaryEffectMatchScore: finiteScoreValue(score.primaryEffectMatchScore),
          mechanicalConfidence: finiteScoreValue(score.mechanicalConfidence),
          relationshipMismatch: finiteScoreValue(breakdown.relationshipMismatch ?? score.relationshipMismatch),
          strategicRoleAnchored: score.strategicRoleAnchored === true,
          roleProfile: (Array.isArray(score.roleProfile) ? score.roleProfile : []).map(role => ({
            role: role.role || null,
            score: finiteScoreValue(role.score),
            anchors: Array.isArray(role.anchors) ? role.anchors : []
          })),
          roleFingerprint: score.roleFingerprint || score._strategicRoleFingerprint || null,
          sourceEffectTrace: effectTrace(score.sourceEffectTrace || score._mechanicalReferenceEffects),
          candidateEffectTrace: effectTrace(score.candidateEffectTrace || score._parsedEffects),
          mechanicalBreakdown: {
            rawScore: finiteScoreValue(breakdown.rawScore),
            structuralScore: finiteScoreValue(breakdown.structuralScore),
            graphScore: finiteScoreValue(breakdown.graphScore),
            graphSourceCoverage: finiteScoreValue(breakdown.graphSourceCoverage),
            graphCandidateCoverage: finiteScoreValue(breakdown.graphCandidateCoverage),
            graphBalancedCoverage: finiteScoreValue(breakdown.graphBalancedCoverage),
            repeatabilityMismatch: finiteScoreValue(breakdown.repeatabilityMismatch),
            relationshipMismatch: finiteScoreValue(breakdown.relationshipMismatch),
            graphContradiction: finiteScoreValue(breakdown.graphContradiction),
            graphMatches: Array.isArray(breakdown.graphMatches) ? breakdown.graphMatches.map(match => ({
              sourceIndex: match.i,
              candidateIndex: match.j,
              score: finiteScoreValue(match.score),
              contradiction: finiteScoreValue(match.contradiction),
              breakdown: match.breakdown || null
            })) : [],
            explicitContrast: breakdown.explicitContrast || null
          },
          rankingEvidence: {
            channelScore: finiteScoreValue(evidence.channelScore),
            deterministicFunctionalAnchor: finiteScoreValue(evidence.deterministicFunctionalAnchor),
            primaryEffectRankingBoost: finiteScoreValue(evidence.primaryEffectRankingBoost),
            evidenceGate: finiteScoreValue(evidence.evidenceGate),
            structuralTrusted: finiteScoreValue(evidence.structuralTrusted),
            functionRole: finiteScoreValue(evidence.functionRole),
            highlightBlendWeight: finiteScoreValue(evidence.highlightBlendWeight)
          }
        };
      };
      return {
        report: {
          runId: report?.runId,
          startedAt: report?.startedAt,
          finishedAt: report?.finishedAt,
          durationMs: report?.durationMs,
          totalTests: report?.totalTests,
          completedTests: report?.completedTests,
          measuredTests: report?.measuredTests,
          blockedTests: report?.blockedTests,
          erroredTests: report?.erroredTests,
          benchmarkCompleted: report?.benchmarkCompleted,
          benchmarkFullyMeasured: report?.benchmarkFullyMeasured,
          runtimeCardApiUsed: report?.runtimeCardApiUsed,
          cardDataSource: report?.cardDataSource,
          meanRecall5: report?.meanRecall5,
          meanRecall10: report?.meanRecall10,
          meanRecall20: report?.meanRecall20,
          meanRecall50: report?.meanRecall50,
          meanRecall100: report?.meanRecall100,
          meanAdjustedRecall20: report?.meanAdjustedRecall20,
          meanRetrievalRecall: report?.meanRetrievalRecall,
          meanMRR: report?.meanMRR,
          meanNDCG10: report?.meanNDCG10,
          meanNDCG20: report?.meanNDCG20,
          meanPrecision10: report?.meanPrecision10,
          meanPrecision20: report?.meanPrecision20,
          benchmarkConfiguration: report?.benchmarkConfiguration,
          structuredResults: (report?.structuredResults || []).map(item => {
            const strict = item.strict || {};
            const diagnostics = strict.diagnostics || {};
            const semantic = item.semantic || null;
            const streamCoverage = Object.fromEntries(Object.entries(diagnostics.streamCoverage || {}).map(([name, coverage]) => [
              name,
              coverage ? {
                retrievedCount: coverage.retrievedCount ?? null,
                totalCards: coverage.totalCards ?? null,
                pagesFetched: coverage.pagesFetched ?? null,
                maxPages: coverage.maxPages ?? null,
                fullyCovered: coverage.fullyCovered ?? null,
                bailedAfterRetries: coverage.bailedAfterRetries ?? null,
                local: coverage.local ?? null
              } : null
            ]));
            return {
              id: item.id, name: item.name, source: item.source,
              highlightDefinitions: item.highlightDefinitions || [],
              highlights: item.highlights || [],
              categories: item.categories || [],
              preferredConstraints: item.preferredConstraints || [],
              expected: item.expected || [],
              durationMs: item.durationMs ?? null,
              strict: {
                testStatus: strict.testStatus || 'unknown',
                errorMessage: strict.errorMessage || '',
                recall5: strict.recall5 ?? null, recall10: strict.recall10 ?? null,
                recall20: strict.recall20 ?? null, recall50: strict.recall50 ?? null,
                recall100: strict.recall100 ?? null, adjustedRecall20: strict.adjustedRecall20 ?? null,
                stageRecalls: strict.stageRecalls || {},
                mrr: strict.mrr ?? null, ndcg10: strict.ndcg10 ?? null,
                ndcg20: strict.ndcg20 ?? null, precision10: strict.precision10 ?? null,
                precision20: strict.precision20 ?? null, avgTestRank: strict.avgTestRank ?? null,
                cardRanks: strict.cardRanks || {},
                predicatePrecision10: strict.predicatePrecision10 ?? null,
                predicateNdcg10: strict.predicateNdcg10 ?? null,
                semanticAbilityCoverageAt20: strict.semanticAbilityCoverageAt20 ?? null,
                semanticRetrievalProvenanceAt20: strict.semanticRetrievalProvenanceAt20 || [],
                diagnostics: {
                  streamCoverage,
                  benchmarkSignals: diagnostics.benchmarkSignals || null,
                  timings: diagnostics.timings || null
                }
              },
              semantic: semantic ? {
                testStatus: semantic.testStatus || 'unknown',
                recall20: semantic.recall20 ?? null, mrr: semantic.mrr ?? null,
                ndcg20: semantic.ndcg20 ?? null, cardRanks: semantic.cardRanks || {}
              } : null,
              scoringCandidateCount: Number(diagnostics.scoredNames?.size ?? diagnostics.scoredNames?.length ?? 0),
              pipelineStages: {
                retrieved: diagnostics.rawCandidateNames?.size ?? diagnostics.rawCandidateNames?.length ?? 0,
                passedFilters: diagnostics.passedFilterNames?.size ?? diagnostics.passedFilterNames?.length ?? 0,
                deduplicated: diagnostics.dedupedNames?.size ?? diagnostics.dedupedNames?.length ?? 0,
                meaningfulParse: diagnostics.meaningfulParseNames?.size ?? diagnostics.meaningfulParseNames?.length ?? 0,
                scored: diagnostics.scoredNames?.size ?? diagnostics.scoredNames?.length ?? 0,
                passedRelevanceFloor: diagnostics.passedRelevanceFloorNames?.size ?? diagnostics.passedRelevanceFloorNames?.length ?? 0,
                finalRanked: diagnostics.finalRankedNames?.size ?? diagnostics.finalRankedNames?.length ?? 0
              },
              timings: diagnostics.timings || null,
              topRankedCandidates: (strict.rankedResults || []).slice(0, 60).map((rawName, index) => {
                const name = typeof rawName === 'string' ? rawName : rawName?.name || '';
                const key = String(name).trim().toLowerCase();
                const score = strict.scoreByName instanceof Map
                  ? strict.scoreByName.get(key) || null
                  : null;
                return {
                  rank: index + 1,
                  name,
                  similarityScore: score?.similarityScore ?? null,
                  mechanicalScore: score?.mechanicalScore ?? null,
                  functionScore: score?.functionScore ?? null,
                  effectAwareFunctionSemanticScore: score?.effectAwareFunctionSemanticScore ?? null,
                  functionSemanticEvidence: score?.functionSemanticEvidence ?? null,
                  roleScore: score?.roleScore ?? null,
                  contextScore: score?.contextScore ?? score?.oracleSemanticScore ?? null,
                  highlightIntentScore: score?.highlightIntentScore ?? null,
                  exactnessScore: score?.exactnessScore ?? null,
                  categoryScore: score?.categoryScore ?? null,
                  rankingIntent: score?.rankingIntent ?? null,
                  rankingIntentRole: score?.rankingIntentRole ?? null,
                  scoreTrace: scoreTrace(score)
                };
              }),
              expectedCardEvidence: (item.expected || []).map(name => {
                const key = String(name || '').trim().toLowerCase();
                const contains = set => set instanceof Set
                  ? set.has(key)
                  : Array.isArray(set) ? set.some(value => String(value || '').trim().toLowerCase() === key) : false;
                const score = strict.scoreByName instanceof Map ? strict.scoreByName.get(key) || null : null;
                const rejection = diagnostics.filterFailureReasons instanceof Map
                  ? diagnostics.filterFailureReasons.get(key) || diagnostics.filterFailureReasons.get(name) || null
                  : null;
                return {
                  name,
                  rank: strict.cardRanks?.[name] ?? null,
                  score: score ? {
                    similarityScore: score.similarityScore ?? null,
                    mechanicalScore: score.mechanicalScore ?? null,
                    functionScore: score.functionScore ?? null,
                    effectAwareFunctionSemanticScore: score.effectAwareFunctionSemanticScore ?? null,
                    roleScore: score.roleScore ?? null,
                    contextScore: score.contextScore ?? score.oracleSemanticScore ?? null,
                    highlightIntentScore: score.highlightIntentScore ?? null,
                    exactnessScore: score.exactnessScore ?? null,
                    rankingIntent: score.rankingIntent ?? null,
                    functionSemanticEvidence: score.functionSemanticEvidence ?? null,
                    scoreTrace: scoreTrace(score)
                  } : null,
                  stages: {
                    retrieved: contains(diagnostics.rawCandidateNames),
                    passedFilters: contains(diagnostics.passedFilterNames),
                    deduplicated: contains(diagnostics.dedupedNames),
                    meaningfulParse: contains(diagnostics.meaningfulParseNames),
                    scored: contains(diagnostics.scoredNames),
                    passedRelevanceFloor: contains(diagnostics.passedRelevanceFloorNames),
                    finalRanked: contains(diagnostics.finalRankedNames)
                  },
                  hardFilterRejection: rejection
                };
              })
            };
          })
        },
        runtime: {
          appBuild: diagnostics.appBuild || null,
          finalSearchOutcome: diagnostics.outcome || null,
          sourceCard: diagnostics.request?.sourceCard?.name || null
        }
      };
      });
      payloads.push(payload);
    }

    const reports = payloads.map(payload => compactReport(payload.report, {
      ...payload.runtime,
      pageErrors: pageErrors.slice(),
      consoleErrors: consoleErrors.slice(0, 50),
      failedRequests: failedRequests.slice(0, 50)
    }));
    const compact = reports[reports.length - 1];
    const summarize = values => {
      const samples = values.filter(Number.isFinite);
      if (!samples.length) return { count: 0, mean: null, min: null, max: null, range: null, standardDeviation: null };
      const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
      const variance = samples.reduce((sum, value) => sum + ((value - mean) ** 2), 0) / samples.length;
      const min = Math.min(...samples);
      const max = Math.max(...samples);
      return {
        count: samples.length,
        mean,
        min,
        max,
        range: max - min,
        standardDeviation: Math.sqrt(variance)
      };
    };
    const metric = key => summarize(reports.map(report => report.run[key]));
    compact.repeatability = {
      repeatCount,
      sameAppBuild: reports.every(report => report.appBuild === compact.appBuild),
      metrics: {
        recall20: metric('meanRecall20'),
        mrr: metric('meanMRR'),
        ndcg20: metric('meanNDCG20'),
        retrievalRecall: metric('meanRetrievalRecall')
      },
      runs: reports.map((report, index) => ({
        iteration: index + 1,
        appBuild: report.appBuild,
        runId: report.run.runId,
        startedAt: report.run.startedAt,
        finishedAt: report.run.finishedAt,
        metrics: {
          recall20: report.run.meanRecall20,
          mrr: report.run.meanMRR,
          ndcg20: report.run.meanNDCG20,
          retrievalRecall: report.run.meanRetrievalRecall
        },
        scenarios: report.tests.map(test => ({
          id: test.id,
          name: test.name,
          status: test.status,
          recall20: test.metrics.recall20,
          mrr: test.metrics.mrr,
          ndcg20: test.metrics.ndcg20,
          retrievalRecall: test.metrics.retrievalRecall,
          expectedRanks: test.metrics.cardRanks || {},
          topNames: test.topRankedCandidates.slice(0, 20).map(candidate => candidate.name)
        }))
      }))
    };
    fs.writeFileSync(outputPath, JSON.stringify(compact, null, 2) + '\n', 'utf8');

    console.log('ManaSearch live search benchmark');
    console.log('Build: ' + (compact.appBuild || 'unknown'));
    console.log('Run: ' + (compact.run.runId || 'unknown') + ' | ' + compact.run.durationMs + ' ms');
    console.log('Measured: ' + compact.run.measuredTests + '/' + compact.run.totalTests +
      ' | blocked: ' + compact.run.blockedTests + ' | errored: ' + compact.run.erroredTests);
    console.log('Recall@20: ' + compact.run.meanRecall20 +
      ' | Retrieval recall: ' + compact.run.meanRetrievalRecall +
      ' | MRR: ' + compact.run.meanMRR +
      ' | NDCG@20: ' + compact.run.meanNDCG20);
    const formatSpread = value => value.count
      ? `mean=${value.mean.toFixed(4)} min=${value.min.toFixed(4)} max=${value.max.toFixed(4)} range=${value.range.toFixed(4)} sd=${value.standardDeviation.toFixed(4)}`
      : 'unavailable';
    console.log(`Repeatability: ${compact.repeatability.repeatCount} passes | same app build: ${compact.repeatability.sameAppBuild}`);
    console.log('Recall@20 spread: ' + formatSpread(compact.repeatability.metrics.recall20));
    console.log('MRR spread: ' + formatSpread(compact.repeatability.metrics.mrr));
    console.log('nDCG@20 spread: ' + formatSpread(compact.repeatability.metrics.ndcg20));
    console.log('Retrieval-recall spread: ' + formatSpread(compact.repeatability.metrics.retrievalRecall));
    console.table(compact.tests.map(test => ({
      id: test.id,
      scenario: test.name,
      status: test.status,
      recall20: test.metrics.recall20,
      retrieval: test.metrics.retrievalRecall,
      ndcg20: test.metrics.ndcg20,
      mrr: test.metrics.mrr,
      durationMs: test.durationMs
    })));
    const diagnosticFailures = compact.tests.filter(test =>
      test.status !== 'ok' || (test.metrics.recall20 ?? 1) < 0.999
    );
    for (const test of diagnosticFailures) {
      console.log('Search-quality evidence — ' + test.name + ':');
      console.log(JSON.stringify({
        expectedCards: test.expectedCardEvidence,
        topRankedCandidates: test.topRankedCandidates.slice(0, 12),
        pipelineStages: test.pipelineStages,
        scoringCandidateCount: test.scoringCandidateCount
      }, null, 2));
    }
    console.log('Benchmark JSON: ' + outputPath);

    const valid = reports.length === repeatCount && reports.every(report =>
      report.run.benchmarkCompleted &&
      report.run.measuredTests === report.run.totalTests &&
      report.run.blockedTests === 0 &&
      report.run.erroredTests === 0 &&
      report.run.runtimeCardApiUsed === false
    ) && compact.repeatability.sameAppBuild;
    if (!valid) {
      console.error('Live search benchmark was incomplete, blocked, errored, or used runtime card API data.');
      process.exitCode = 1;
    }
    if (pageErrors.length) {
      console.error('Browser page errors:', pageErrors);
      process.exitCode = 1;
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});

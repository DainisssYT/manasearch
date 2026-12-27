#!/usr/bin/env node
'use strict';

// Dependency-free guard checks. The browser suite exercises production parser/scorer functions;
// this file catches syntax, asset-reference, benchmark-presence, and feature-preservation issues
// even on machines that have not installed Playwright.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const appPath = path.join(root, 'app.js');
const htmlPath = path.join(root, 'index.html');
const cssPath = path.join(root, 'style.css');
const searchWorkerPath = path.join(root, 'semantic-search-worker.js');
const serviceWorkerPath = path.join(root, 'service-worker.js');
const semanticTextPath = path.join(root, 'scripts', 'semantic-text.mjs');
const semanticBuilderPath = path.join(root, 'scripts', 'build-static-data.mjs');
const deployWorkflowPath = path.join(root, '.github', 'workflows', 'deploy-pages.yml');
const browserRunnerPath = path.join(root, 'tests', 'run-browser-regression.cjs');
const liveSearchBenchmarkRunnerPath = path.join(root, 'tests', 'run-live-search-benchmark.cjs');
const liveSearchBenchmarkWorkflowPath = path.join(root, '.github', 'workflows', 'live-search-quality-benchmark.yml');
const semanticWorkerPerformanceRunnerPath = path.join(root, 'tests', 'run-semantic-worker-performance-comparison.cjs');
const inspectorPath = path.join(root, 'search-inspector.js');
const inspectorCssPath = path.join(root, 'search-inspector.css');
const app = fs.readFileSync(appPath, 'utf8');
const searchWorker = fs.readFileSync(searchWorkerPath, 'utf8');
const serviceWorker = fs.readFileSync(serviceWorkerPath, 'utf8');
const semanticText = fs.readFileSync(semanticTextPath, 'utf8');
const semanticBuilder = fs.readFileSync(semanticBuilderPath, 'utf8');
const deployWorkflow = fs.readFileSync(deployWorkflowPath, 'utf8');
const browserRunner = fs.readFileSync(browserRunnerPath, 'utf8');
const liveSearchBenchmarkRunner = fs.readFileSync(liveSearchBenchmarkRunnerPath, 'utf8');
const liveSearchBenchmarkWorkflow = fs.readFileSync(liveSearchBenchmarkWorkflowPath, 'utf8');
const semanticWorkerPerformanceRunner = fs.readFileSync(semanticWorkerPerformanceRunnerPath, 'utf8');
const inspector = fs.readFileSync(inspectorPath, 'utf8');
const inspectorCss = fs.readFileSync(inspectorCssPath, 'utf8');
const html = fs.readFileSync(htmlPath, 'utf8');
const css = fs.readFileSync(cssPath, 'utf8');

const checks = [];
function check(name, fn) {
  try { fn(); checks.push({ name, pass: true }); }
  catch (error) { checks.push({ name, pass: false, error: error.message }); }
}
check('app.js parses as a valid browser ES module (including reserved-word rules)', () => execFileSync(process.execPath, ['--check', '--input-type=module'], { input: app, stdio: ['pipe', 'pipe', 'pipe'] }));
check('live-search benchmark runner parses as Node.js JavaScript', () => {
  execFileSync(process.execPath, ['--check', liveSearchBenchmarkRunnerPath], { stdio: ['pipe', 'pipe', 'pipe'] });
});
check('semantic-worker performance comparison runner parses as Node.js JavaScript', () => {
  execFileSync(process.execPath, ['--check', semanticWorkerPerformanceRunnerPath], { stdio: ['pipe', 'pipe', 'pipe'] });
});
check('dedicated worker and service worker scripts parse as valid JavaScript', () => {
  execFileSync(process.execPath, ['--check'], { input: searchWorker, stdio: ['pipe', 'pipe', 'pipe'] });
  execFileSync(process.execPath, ['--check'], { input: serviceWorker, stdio: ['pipe', 'pipe', 'pipe'] });
});
check('HTML references the current cache-busted app.js', () => {
  const match = html.match(/app\.js\?v=([^"']+)/);
  assert.ok(match, 'missing app.js script reference');
  const build = app.match(/const MANASEARCH_APP_BUILD = ['"]([^'"]+)['"]/);
  assert.ok(build, 'missing MANASEARCH_APP_BUILD marker');
  assert.equal(build[1], match[1], `build marker and app asset version drifted: asset=${match[1]}, app=${build[1]}`);
});
check('HTML stylesheet cache version matches the current app build', () => {
  const cssMatch = html.match(/style\.css\?v=([^"']+)/);
  const build = app.match(/const MANASEARCH_APP_BUILD = ['"]([^'"]+)['"]/);
  assert.ok(cssMatch, 'missing cache-busted style.css reference');
  assert.ok(build, 'missing MANASEARCH_APP_BUILD marker');
  assert.equal(cssMatch[1], build[1], `build marker and stylesheet asset version drifted: asset=${cssMatch[1]}, app=${build[1]}`);
});
check('HTML pako asset cache version matches current app build', () => {
  const pakoMatch = html.match(/pako\.min\.js\?v=([^"']+)/);
  const build = app.match(/const MANASEARCH_APP_BUILD = ['"]([^'"]+)['"]/);
  assert.ok(pakoMatch, 'missing cache-busted pako.min.js reference');
  assert.ok(build, 'missing MANASEARCH_APP_BUILD marker');
  assert.equal(pakoMatch[1], build[1], `build marker and pako asset version drifted: asset=${pakoMatch[1]}, app=${build[1]}`);
});
check('regression and performance suites are available in the production app', () => {
  for (const name of [
    'runMechanicalRegressionSuite',
    'runManaSearchMechanicalRegressionSuite',
    'runManaSearchRepeatabilityRegressionSuite',
    'runManaSearchHighlightIsolationSuite',
    'runManaSearchPerformanceSuite',
    'runManaSearchRealCardBenchmarkSuite',
    'runManaSearchRealCardBenchmarkFromConsole', 'runManaSearchIntentRegressionSuite'
  ]) assert.ok(app.includes(`function ${name}(`), `missing ${name}`);
});
check('mechanical suite contains blink, token-multiplier, and cadence guards', () => {
  for (const id of [
    'blink-sequence-is-not-exile-removal',
    'token-multiplier-is-not-token-creation',
    'graveyard-return-destination-is-mechanically-distinct',
    'animate-dead-aura-context-is-recognized-as-graveyard-reanimation',
    'animate-dead-entry-return-is-not-misclassified-as-a-repeatable-engine',
    'life-paid-card-advantage-analogs-outscore-no-life-recurring-draw',
    'explicit-hand-to-battlefield-remains-cheat-into-play',
    'ordinary-enchanted-creature-return-does-not-invent-graveyard-source',
    'counterspell-trailing-mana-value-restriction-is-preserved',
    'counterspell-trailing-controller-condition-is-preserved',
    'unconditional-counterspell-has-no-invented-restriction',
    'repeatable-acquisition-rank-adjustment-is-directional',
    'repeatable-draw-engine-not-equivalent-to-etb-cantrip',
    'draw-trigger-condition-is-not-a-draw-outcome'
  ]) assert.ok(app.includes(id), `missing regression case ${id}`);
});
check('production score applies the cadence rank factor before clamping', () => {
  assert.match(app, /SOURCE_ACQUISITION_CADENCE_RANKING_PENALTY\s*=\s*0\.55/);

  // Validate the actual scoring pipeline rather than requiring the factor to be repeated in the
  // final similarityScore assignment. Production code intentionally keeps a named intermediate
  // score so the cadence adjustment, quantitative penalty, and final [0, 1] clamp are independently
  // inspectable. The old assertion only accepted one source-code layout and failed despite the
  // factor already being applied.
  const scoreStart = app.indexOf('card.similarityBeforeCadenceAdjustment = preCadenceSimilarityScore;');
  assert.notEqual(scoreStart, -1, 'missing pre-cadence score snapshot');
  const scoreBlock = app.slice(scoreStart, scoreStart + 700);
  assert.match(scoreBlock, /const scoreBeforeQuantityPenalty\s*=\s*preCadenceSimilarityScore\s*\*\s*card\.acquisitionCadenceRankFactor\s*;/,
    'cadence rank factor must multiply the pre-cadence similarity score');
  assert.match(scoreBlock, /card\.unclampedSimilarityScore\s*=\s*Math\.max\(0,\s*scoreBeforeQuantityPenalty\s*-\s*\(Number\(card\.quantitativeConflictPenalty\)\s*\|\|\s*0\)\)\s*;/,
    'quantitative conflict penalty must be applied after cadence adjustment');
  assert.match(scoreBlock, /card\.similarityScore\s*=\s*Math\.max\(0,\s*Math\.min\(1,\s*card\.unclampedSimilarityScore\)\)\s*;/,
    'final similarity score must clamp the adjusted score to [0, 1]');
});
check('mechanical contrast penalties are present', () => {
  assert.match(app, /kind:\s*'blink-vs-exile-removal'/);
  assert.match(app, /kind:\s*'token-multiplier-vs-token-creation'/);
  assert.match(app, /kind:\s*'reanimation-vs-graveyard-recursion'/);
});
check('existing critical features remain in the app', () => {
  for (const token of [
    'findSimilarCards', 'searchDeeper', 'calculateMechanicalSimilarityDetailed',
    'scoreCardBatch', 'manualHighlights', 'exportToCSV',
    'runManaSearchBenchmarkHighlightSuite', 'runManaSearchHighlightIsolationSuite',
    'runManaSearchRepeatabilityRegressionSuite', 'runManaSearchRealCardBenchmarkSuite'
  ]) assert.ok(app.includes(token), `missing existing feature or scorer ${token}`);
});
check('all HTML ids are unique', () => {
  const ids = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map(m => m[1]);
  const seen = new Set();
  const dup = [];
  for (const id of ids) { if (seen.has(id)) dup.push(id); seen.add(id); }
  assert.deepEqual(dup, [], `duplicate IDs: ${dup.join(', ')}`);
});
check('CSS braces are balanced', () => {
  let depth = 0, quote = null, escaped = false, inComment = false;
  for (let i = 0; i < css.length; i++) {
    const c = css[i], n = css[i + 1];
    if (inComment) { if (c === '*' && n === '/') { inComment = false; i++; } continue; }
    if (quote) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '/' && n === '*') { inComment = true; i++; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '{') depth++;
    if (c === '}') depth--;
    assert.ok(depth >= 0, `extra closing brace at offset ${i}`);
  }
  assert.equal(depth, 0, 'unclosed CSS block');
});
check('static data downloads have deadlines and the worker fallback reports useful failures', () => {
  assert.match(app, /async function fetchStaticAsset\(/);
  assert.match(app, /Static card corpus \(cards\.bin\)/);
  assert.match(app, /Static semantic index \(semantic-index\.bin\)/);
  assert.match(app, /request timed out after/);
  assert.match(app, /staticCardCorpusLoadError/);
  assert.match(app, /staticSemanticIndexLoadError/);
});
check('search can start when cards.bin is ready while the semantic index loads in the background', () => {
  assert.match(app, /function staticSearchResourcesReady\(\)\s*\{\s*return staticSearchResourceState\.cards === 'ready';/);
  assert.match(app, /staticSemanticResourcesPromise = retryStaticSearchResource/);
  assert.match(app, /requireSemantic = false/);
  assert.match(app, /Find Similar Cards will unlock as soon as cards\.bin is ready/);
});
check('binary loading and semantic nearest-neighbour search use the dedicated worker', () => {
  assert.match(app, /workerUrl\.searchParams\.set\('v', MANASEARCH_APP_BUILD\)/);
  assert.match(app, /new Worker\(workerUrl/);
  assert.match(app, /semanticWorkerRequest\('load-cards'/);
  assert.match(app, /semanticWorkerRequest\('load-semantic-index'/);
  assert.match(searchWorker, /data\.type === 'load-cards'/);
  assert.match(searchWorker, /data\.type === 'load-semantic-index'/);
  assert.match(searchWorker, /!ready \|\| !\['query', 'query-batch'\]\.includes\(data\.type\)/);
  assert.match(searchWorker, /data\.type === 'query-batch'/);
  assert.match(app, /findFullSemanticMatchesBatch/);
  assert.match(app, /semanticWorkerRequest\('query-batch'/);
  assert.match(searchWorker, /vectorInverseNorms/);
  assert.match(searchWorker, /heapPushTop/);
  assert.match(searchWorker, /firstSeenOrdinal/);
  assert.match(app, /findFullSemanticMatchesBatch\(index, queryJobs, currentSourceCard\.name\)/);
  assert.match(searchWorker, /dot \+= query\[j\] \* chunk\.vectors\[vectorOffset \+ j\]/);
  assert.doesNotMatch(searchWorker, /Array\.from\(bestByCard\.values\(\)\)\s*\.sort/);
});
check('Service Worker persists the two static binary assets with Cache API', () => {
  assert.match(app, /navigator\.serviceWorker\.register/);
  assert.match(serviceWorker, /caches\.open/);
  assert.match(serviceWorker, /cards\.bin/);
  assert.match(serviceWorker, /semantic-index\.bin/);
  assert.match(serviceWorker, /networkFirst/);
  assert.match(serviceWorker, /cacheFirst/);
});
check('full-corpus local and semantic fallback scans use bounded top-K output selection', () => {
  const localStart = app.indexOf('async function searchStaticCardCorpus(');
  const localEnd = app.indexOf('function extractLocalRetrievalAlternativesFromQuery(', localStart);
  assert.ok(localStart >= 0 && localEnd > localStart, 'local full-corpus scan not found');
  const localScan = app.slice(localStart, localEnd);
  assert.match(localScan, /selectTopManaArrayResponsively\(scored/);
  assert.doesNotMatch(localScan, /sortManaArrayResponsively\(scored/);

  const semanticStart = app.indexOf('async function findFullSemanticMatches(');
  const semanticEnd = app.indexOf('async function findFullSemanticExactMatches(', semanticStart);
  assert.ok(semanticStart >= 0 && semanticEnd > semanticStart, 'semantic fallback scan not found');
  const semanticFallback = app.slice(semanticStart, semanticEnd);
  assert.match(semanticFallback, /selectTopManaArrayResponsively\(\s*fallbackCandidates/);
  assert.doesNotMatch(semanticFallback, /sortManaArrayResponsively\(Array\.from\(bestByCard\.values\(\)\)/);
});

check('maximum displayed result pages default to three and cap only the presentation list', () => {
  assert.match(app, /maxResultPages: 3/);
  assert.match(app, /function getDisplayedResultPageLimit\(/);
  assert.match(app, /const displayCap = getDisplayedResultLimit\(\) \* getDisplayedResultPageLimit\(\)/);
  assert.match(html, /id="preference-max-result-pages" min="1" max="50"/);
  assert.match(html, /3 pages × 50 cards = up to 150 displayed results/);
});
check('asset cache-busts match the app build marker and the app module declaration remains async', () => {
  const build = app.match(/const MANASEARCH_APP_BUILD = ['"]([^'"]+)['"]/);
  assert.ok(build, 'missing MANASEARCH_APP_BUILD marker');
  for (const asset of ['app.js', 'pako.min.js', 'style.css']) {
    const escaped = asset.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = html.match(new RegExp(escaped + '\\?v=([^"]+)'));
    assert.ok(match, `missing versioned ${asset} reference`);
    assert.equal(match[1], build[1], `${asset} version does not match app build tag`);
  }
  assert.match(app, /async function scoreCardBatch\(/);
  const deploy = fs.readFileSync(path.join(root, '.github', 'workflows', 'deploy-pages.yml'), 'utf8');
  assert.match(deploy, /BUILD_TAG=.*MANASEARCH_APP_BUILD/);
  assert.doesNotMatch(deploy, /grep -Fq ['"](?:app\.js|pako\.min\.js|style\.css)\?v=20261015-\d+['"]/);
});
check('both real-card benchmark console entry points load the static fixture when called without arguments', () => {
  assert.match(app, /window\.runManaSearchRealCardBenchmark\s*=\s*runManaSearchRealCardBenchmarkFromConsole/);
  assert.match(app, /window\.runManaSearchRealCardBenchmarkSuite\s*=\s*runManaSearchRealCardBenchmarkSuite/);
  assert.match(app, /if \(benchmark == null\) \{\s*return runManaSearchRealCardBenchmarkFromConsole\(\{ log \}\);/);
  assert.match(app, /tests\/fixtures\/mtg-mechanical-benchmark\.json/);
});
check('optional live Search intent preference is off by default and exposed in Preferences', () => {
  assert.match(app, /showSearchIntent:\s*false/);
  assert.match(app, /showSearchIntent:\s*stored\?\.showSearchIntent\s*===\s*true/);
  assert.match(html, /id="preference-show-search-intent"/);
  assert.match(html, /id="search-intent-panel"[^>]*class="search-intent-panel hidden"/);
});
check('Search intent Exact/Flexible regression matches the user-facing guidance', () => {
  assert.match(app, /Flexible highlights focus on matching mechanics even when wording differs/i);
  assert.match(app, /exact\?\.summary !== flexible\?\.summary/);
  assert.match(app, /Flexible spans allow the wording or numeric values to differ/i);
  assert.doesNotMatch(app, /Flexible highlights allow\/i\.test\(flexible\.summary\)/);
});
check('Search intent refreshes from the production source/highlight model and is generation-safe', () => {
  assert.match(app, /buildSearchIntentPresentationModel\(sourceCard = currentSourceCard, highlights = manualHighlights\)/);
  assert.match(app, /getSearchIntent\(sourceCard, activeHighlights\)/);
  const intentFn = app.slice(app.indexOf('function getSearchIntent('), app.indexOf('function searchIntentFunctionLabel('));
  assert.match(intentFn, /start: Number\.isInteger\(h\?\.start\) \? h\.start : null/);
  assert.match(intentFn, /typeStart: Number\.isInteger\(h\?\.typeStart\) \? h\.typeStart : null/);
  assert.match(app, /window\.addEventListener\('manasearch:source-highlights-changed',\s*\(\) => refreshManaSearchIntentPanel\(\)\)/);
  assert.match(app, /notifyManaSearchHighlightsChanged\(\);[\s\S]{0,120}highlight/i);
  assert.match(app, /manaSearchIntentRenderGeneration/);
  assert.match(app, /requestAnimationFrame\(\(\) =>/);
});
check('selected outcome plus a custom trigger feeds the same context into retrieval and scoring', () => {
  assert.match(app, /function extractHighlightClauseContext\(/);
  assert.match(app, /function composeHighlightIntentOverride\(/);
  assert.match(app, /const profiles = buildHighlightIntentProfiles\(highlights, sourceCard, sourceText\)/);
  assert.match(app, /mechanical-score-prefers-matching-opponent-draw-trigger/);
  assert.match(app, /unattached-search-trigger-infers-connection-to-single-highlighted-outcome/);
  assert.match(app, /trigger-override-drops-unrelated-native-trigger-restrictions/);
  assert.match(app, /sourceTextToParse = \(hasEffectHighlight && targetText\) \? \(buildHighlightScoringText\(effectHighlights, sourceText\)/);
});
check('worker scripts are available in the Pages artifact and pass syntax checks', () => {
  execFileSync(process.execPath, ['--check'], { input: searchWorker, stdio: ['pipe', 'pipe', 'pipe'] });
  execFileSync(process.execPath, ['--check'], { input: serviceWorker, stdio: ['pipe', 'pipe', 'pipe'] });
  const deployWorkflow = fs.readFileSync(path.join(root, '.github', 'workflows', 'deploy-pages.yml'), 'utf8');
  assert.match(deployWorkflow, /semantic-search-worker\.js service-worker\.js/);
});
check('test automation files exist', () => {
  assert.ok(fs.existsSync(path.join(root, 'tests', 'run-browser-regression.cjs')));
  assert.ok(fs.existsSync(path.join(root, '.github', 'workflows', 'manasearch-regression-tests.yml')));
  assert.ok(fs.existsSync(path.join(root, '.github', 'workflows', 'deploy-pages.yml')));
  assert.ok(fs.existsSync(path.join(root, '.github', 'workflows', 'recover-stuck-pages-deployment.yml')));
  const deploy = fs.readFileSync(path.join(root, '.github', 'workflows', 'deploy-pages.yml'), 'utf8');
  assert.match(deploy, /for f in semantic-search-worker\.js service-worker\.js pako\.min\.js cards\.bin semantic-index\.bin static-data-meta\.json; do/);
  assert.match(deploy, /cp "\$f" _site\//);
  assert.match(deploy, /cp\s+tests\/fixtures\/mtg-mechanical-benchmark\.json\s+_site\/tests\/fixtures\//);
  assert.match(deploy, /cancel-in-progress:\s*false/);
  assert.match(deploy, /uses:\s*actions\/deploy-pages@v5\.0\.1/);
  assert.match(deploy, /uses:\s*actions\/configure-pages@v6/);
  assert.match(deploy, /uses:\s*actions\/upload-pages-artifact@v5/);
  assert.doesNotMatch(deploy, /setup-node|node --check|node tests\//, 'static deployment should not require a Node setup or run test scripts');
  const recovery = fs.readFileSync(path.join(root, '.github', 'workflows', 'recover-stuck-pages-deployment.yml'), 'utf8');
  assert.match(recovery, /pages\/deployments\/\$\{DEPLOYMENT_ID\}\/cancel/);
  assert.match(recovery, /cancel-in-progress:\s*false/);
  assert.match(app, /function getGraveyardReturnDestinationSignature\(/);
  assert.match(app, /opponentUpkeepLifeLoss/);
  assert.ok(fs.existsSync(path.join(root, 'tests', 'fixtures', 'mtg-mechanical-benchmark.json')));
});
check('highlight intent modes, conservative dependent context, and confidence preferences are wired', () => {
  assert.match(app, /highlightDefaultMode: 'variable'/);
  assert.match(app, /function findDependentOracleContext\(/);
  assert.match(app, /inferredRelationship: 'adjacent-dependent-sentence'/);
  assert.match(app, /profile\.mode === 'avoid'/);
  assert.match(app, /profile\.mode === 'context'/);
  assert.match(app, /ManaSearch couldn't fully identify this effect, but your highlighted wording will still influence the search\./);
  assert.match(html, /id="preference-highlight-default-mode"/);
  assert.match(html, /id="preference-search-intent-detail"/);
  assert.match(app, /Parser confidence:/);
});

check('advanced mechanic groups default to Preferred and expose accessible grouping plus conservative Required matching', () => {
  assert.match(app, /function getHighlightMechanicGroups\(/);
  assert.match(app, /function mergeHighlightMechanicGroupMembership\(/);
  assert.match(app, /function renderHighlightMechanicGroups\(/);
  assert.match(app, /chip\.addEventListener\('dragstart'/);
  assert.match(app, /chip\.addEventListener\('drop'/);
  assert.match(app, /textContent = 'Group with:'/);
  assert.match(app, /Prefer together \(default\)/);
  assert.match(app, /Require all mechanics/);
  assert.match(app, /mechanicGroupRelationship: normalizeHighlightMechanicGroupRelationship/);
  assert.match(app, /function aggregateHighlightIntentGroupScores\(/);
  assert.match(app, /group\.relationship === 'required'\) result\.push\(Math\.min\(\.\.\.group\.scores\)\)/);
  assert.match(app, /function matchesRequiredMechanicGroups\(/);
  assert.match(app, /if \(!String\(oracle \|\| ''\)\.trim\(\)\) return true/);
  assert.match(app, /catch \(error\) \{ return true; \}/);
  assert.match(app, /candidateConfidence < 0\.45/);
  assert.match(app, /profile\.parserConfidence\) \|\| 0\) < 0\.45/);
  assert.match(app, /if \(!matchesRequiredMechanicGroups\(card, highlights\)\) return false/);
});

check('advanced mechanic groups remain collapsed until the user opens them', () => {
  assert.match(app, /panel\.open = false/);
});


check('Exact highlights bind literal text to the same parsed candidate effect used for mechanical matching', () => {
  assert.match(app, /exactConstraints,/);
  assert.match(app, /function exactHighlightRequirementMatchesCandidateEffect\(/);
  assert.match(app, /function matchesExactHighlightEffectBinding\(/);
  assert.match(app, /scoreHighlightEffectMatch\(sourceEffect, candidateEffect, matchingMode\) >= EXACT_HIGHLIGHT_EFFECT_MATCH_THRESHOLD/);
  assert.match(app, /function getExactHighlightIntentProfiles\(/);
  assert.match(app, /text appears on the card, but not on the candidate effect that matches the highlighted mechanic/);
  assert.doesNotMatch(app, /return !requirement\.text \|\| exactHighlightOccursInOracle\(oracle, requirement\)/,
    'Exact Oracle highlights must not use a card-wide literal occurrence as their hard-filter decision');
  assert.match(app, /if \(!sourceIsReliable \|\| !candidateIsReliable\) return true/);
});

check('source and candidate semantic documents share one tokenizer-verified representation', () => {
  assert.match(app, /from ['"]\.\/scripts\/semantic-text\.mjs(?:\?v=[^'"]+)?['"]/);
  assert.match(app, /buildSemanticDocuments\(\[source\]/);
  assert.match(app, /await enforceSemanticTokenBudget\(documents, tokenizer/);
  assert.match(app, /mergeSemanticRetrievalRanks\(\s*querySets/);
  assert.match(app, /_semanticAbilityCoverageRatio/);
  assert.match(semanticText, /export function buildSemanticDocuments/);
  assert.match(semanticText, /export async function enforceSemanticTokenBudget/);
  assert.match(semanticText, /export function mergeSemanticRetrievalRanks/);
});

check('semantic candidate scoring compares every source view with every indexed card ability', () => {
  assert.match(app, /const nameToIndices = new Map\(\)/);
  assert.match(app, /nameToIndices\.get\(key\)\.push\(row\)/);
  assert.match(app, /function getStaticSemanticVectorViews\(/);
  assert.match(app, /oracleViews: sourceOracleVectors/);
  assert.match(app, /semanticRetrievalViews: sourceSemanticRetrievalVectors/);
  assert.match(app, /for \(const query of semanticQueryVectors\)/);
  assert.match(app, /for \(const candidateView of indexedViews\)/);
  assert.match(app, /getStaticSemanticVectorViews\(card\)\.length/);
});

check('static index builder verifies real model tokens and disables truncation', () => {
  assert.match(semanticBuilder, /extractor\.tokenizer/);
  assert.match(semanticBuilder, /maxTokens:\s*240/);
  assert.match(semanticBuilder, /truncation:\s*false/);
  assert.match(semanticBuilder, /semantic_max_tokens:\s*240/);
  assert.match(semanticBuilder, /BUILDER_VERSION = 6/);
});

check('Pages publishes the shared semantic module and browser tests serve ESM with JavaScript MIME', () => {
  assert.match(deployWorkflow, /cp scripts\/semantic-text\.mjs _site\/scripts\//);
  assert.match(browserRunner, /['"]\.mjs['"]:\s*['"]text\/javascript; charset=utf-8['"]/);
});

check('developer inspector observes the production pipeline without changing scoring', () => {
  execFileSync(process.execPath, ['--check'], { input: inspector, stdio: ['pipe', 'pipe', 'pipe'] });
  assert.match(html, /search-inspector\.js\?v=20261119-167/);
  assert.match(html, /search-inspector\.css\?v=20261119-140/);
  assert.match(app, /window\.ManaSearchDebug = Object\.freeze\(/);
  assert.match(app, /appBuild: MANASEARCH_APP_BUILD/);
  assert.match(inspector, /appBuild: pipeline\.appBuild/);
  assert.match(inspector, /buildChanged/);
  assert.match(inspector, /App builds:/);

  assert.match(app, /inputSnapshotVersion: 2/);
  assert.match(app, /searchDepthPercent: activeSearchDepthPercent/);
  assert.match(app, /searchDepthPercent: getCurrentSearchDepthPercent\(\)/);
  assert.match(app, /orderingFeatures: \{ \.\.\.activeOrderFeatureFlags \}/);
  assert.match(app, /rankingWeights: Object\.fromEntries/);
  assert.match(inspector, /inputSnapshotComplete/);
  assert.match(inspector, /searchDepthPercentChanged/);
  assert.match(inspector, /orderingFeaturesChanged/);
  assert.match(inspector, /rankingWeightsChanged/);

  assert.match(app, /getLiveIntent\(\)/);
  assert.match(inspector, /productionModel: window\.ManaSearchDebug/);
  assert.match(app, /lastSearchScoredCandidates = candidates\.slice\(0, 300\)/);
  assert.match(app, /filterFailureReasons instanceof Map/);
  assert.match(inspector, /data-tab="pipeline"/);
  assert.match(inspector, /data-tab="candidates"/);
  assert.match(inspector, /data-tab="trace"/);
  assert.match(inspector, /traceCandidate/);
  assert.match(inspector, /firstObservedLoss/);
  assert.match(inspector, /possibleHardFilterRejection/);
  assert.match(inspector, /mechanicalBreakdown: candidate\.mechanicalBreakdown/);
  assert.match(inspector, /data-trace-candidate/);
  assert.match(inspector, /data-tab="exclusions"/);
  assert.match(inspector, /manasearch:search-finished/);
  assert.match(inspector, /productionPipeline: getPipelineSnapshot\(\)/);
  assert.match(inspector, /data-tab="compare"/);
  assert.match(inspector, /MAX_SEARCH_RUNS = 6/);
  assert.match(inspector, /searchRuns: state\.searchRuns/);
  assert.match(inspector, /sharedCandidateScoreChanges/);
  assert.match(inspector, /candidatePathChanges/);
  assert.match(inspector, /Changed-card pipeline paths/);

  assert.match(inspector, /changedInputFields = \['sourceCard'.*'broad', 'divergent'\]/);
  assert.match(inspector, /requestFields = \['inputSnapshotVersion'.*'rankingWeights'.*'broad', 'divergent'\]/);
  assert.match(inspector, /capturedListOverlap/);
  assert.match(inspector, /Changed factors:/);
  assert.match(inspector, /Search depth:/);
  assert.match(inspector, /Score-weight offsets:/);
  assert.match(inspector, /requiredInputFields = .*'broad', 'divergent'/);
  assert.match(inspector, /Provisional results still visible/);
  assert.ok(inspector.includes('return lines.join('));
  assert.match(app, /provisionalResultCount/);
  assert.match(app, /Search stopped before the final ranking/);
  assert.match(app, /searchHasFinalRanking = true/);
  assert.match(inspector, /rankChanges/);
  assert.match(inspector, /data-action="download"/);
  assert.match(inspector, /manasearch-diagnostics-export-v2/);


  assert.match(app, /manasearch:progress-updated/);
  assert.match(app, /function updateProgress\(step, total, message, ownerRequestId = activeMainSearchRequestId\)/);
  assert.match(app, /updateProgress\(null, null, outcomeMessage, requestId\)/);
  assert.match(app, /manasearch:search-streams-updated/);
  assert.match(app, /manasearch:search-preview-updated/);
  assert.match(app, /phase: 'final-ranking'/);
  assert.match(app, /recordRetrievalStreamFailure/);
  assert.ok(app.includes('function normalizeRetrievalStreamDisplayLabel(label)'));
  assert.ok(app.includes('normalizeRetrievalStreamDisplayLabel(safeLabel)'));
  assert.ok(app.includes("normalizeRetrievalStreamDisplayLabel(item.label) === 'Functional Match'"));
  assert.match(app, /normalizeRetrievalStreamDisplayLabel,/);
  assert.match(app, /function calculateEffectAwareFunctionSemanticScore/);
  assert.match(app, /getCachedCanonicalFunctionEffectEntries/);
  assert.match(app, /_effectAwareFunctionSemanticScore/);
  assert.match(app, /functionSemanticEvidence/);
  assert.match(app, /effect-aware-function-score-uses-counter-ability-without-dilution-from-land-bounce-rider/);
  assert.match(app, /effect-aware-function-matching-is-one-to-one-across-compound-source-intent/);
  assert.match(inspector, /functionSemanticEvidence: candidate\.functionSemanticEvidence/);
  assert.match(browserRunner, /compareRunsSurfacesAbilityAwareFunctionScoreDelta/);
  assert.match(browserRunner, /sameBuildSameInputsAreRepeatabilityChecks/);
  assert.match(browserRunner, /appOnlyRevisionIsControlledAlgorithmComparison/);
  assert.match(browserRunner, /datasetOnlyRevisionIsNotAlgorithmRegression/);
  assert.match(browserRunner, /regressionReplayWithChangedDatasetHasNoVerdict/);
  assert.match(browserRunner, /legacyRegressionWithoutDatasetProvenanceHasNoVerdict/);
  assert.match(browserRunner, /cancelledRunIsRetainedWithProvisionalCards/);
  assert.match(inspector, /largestFactorDelta/);
  assert.match(browserRunner, /traceShowsAbilityAwareSemanticEvidence/);
  assert.match(browserRunner, /effectAwareCounterEvidenceCaptured/);
  assert.match(app, /streamFailures: streamFailureRecords\.slice\(\)/);
  assert.match(app, /completed_with_warnings/);
  assert.match(app, /verbMatches = Array.from\(effectText\.matchAll\(verbRegex\)\)/);
  assert.match(app, /const nextVerbIndex = verbMatches\[verbIndex \+ 1\]/);
  assert.match(app, /previousRuleExilesTopLibraryCard/);
  assert.match(app, /delayedTopLibraryAcquisition/);
  assert.match(app, /ruleContext = \[includePreviousRuleContext \? previousRuleText : '', localRuleContext\]/);
  assert.match(app, /compound-draw-and-life-loss-retains-both-distinct-actions/);
  assert.match(app, /runManaSearchLiveRetrievalRegressionSuite/);
  assert.match(app, /isReplacementCreatePrecursor/);
  assert.match(app, /excludeFunctions: \['token_creation'\]/);
  assert.match(app, /necropotenceEffects/);
  assert.match(app, /top-library-card-put-into-hand-is-card-acquisition-not-tutor/);
  assert.match(app, /life-paid-top-library-acquisition-matches-card-draw-semantically/);
  assert.match(app, /status: searchOutcome/);
  assert.match(app, /function cancelActiveMainSearch\(/);
  assert.match(app, /manasearch:search-cancelled/);
  assert.match(app, /dataBuildId: staticDataBuildId \|\| null/);
  assert.match(app, /Search failed:/);
  assert.match(inspector, /getActiveSearch/);
  assert.match(inspector, /progressHistory/);
  assert.match(inspector, /outcomeComparison/);
  assert.match(inspector, /stageProgression/);
  assert.match(inspector, /retrievalFailures/);
  assert.match(inspector, /scoredCandidateEvolution/);
  assert.match(inspector, /topKOverlap/);
  assert.match(inspector, /comparableForAlgorithmRegression/);
  assert.match(inspector, /comparableForRepeatability/);
  assert.match(inspector, /comparisonMode/);
  assert.match(inspector, /dataBuildId/);
  assert.match(inspector, /repeatabilityCheck/);
  assert.match(inspector, /search-cancelled/);
  assert.match(inspector, /search-cancelled/);
  assert.match(inspector, /rankingComparisonValid/);
  assert.match(inspector, /failedStreams = Number\(detail\.failedStreams\)/);
  assert.match(inspector, /search-error/);
  assert.match(inspector, /search-cancelled/);
  assert.match(inspector, /data-tab="regression"/);
  assert.match(inspector, /manasearch-regression-case-v1/);
  assert.match(inspector, /createRegressionCase/);
  assert.match(inspector, /validateRegressionCase/);
  assert.match(inspector, /compareRegressionCase/);
  assert.match(inspector, /stableJson/);
  assert.match(inspector, /data-regression-build/);
  assert.match(inspector, /data-regression-export/);
  assert.match(inspector, /data-regression-import/);
  assert.match(inspector, /data-regression-compare/);
  assert.match(inspector, /expectedTopCandidates/);
  assert.match(inspector, /input-mismatch/);
  assert.match(inspectorCss, /ms-inspector-regression-controls/);

  assert.match(inspector, /htmlEscape\(clip\(runLabel\(run\), 120\)\)/);
  assert.match(inspector, /meaningfulParse/);
  assert.match(inspectorCss, /overflow-x:auto/);
  assert.match(css, /stream-chip\.stream-failed/);
  assert.match(css, /stream-chip\.stream-warning/);
  assert.match(deployWorkflow, /search-inspector\.js search-inspector\.css/);
  assert.match(deployWorkflow, /Publish artifact missing/);

  assert.match(liveSearchBenchmarkRunner, /runLocalBenchmarkInApp/);
  assert.match(liveSearchBenchmarkRunner, /cards\.bin/);
  assert.match(liveSearchBenchmarkRunner, /semantic-index\.bin/);
  assert.match(liveSearchBenchmarkRunner, /manasearch-live-search-benchmark-v1/);
  assert.match(liveSearchBenchmarkRunner, /benchmarkFullyMeasured/);
  assert.match(liveSearchBenchmarkWorkflow, /name: ManaSearch Paired Performance Comparison/);
  assert.match(liveSearchBenchmarkWorkflow, /ref: 304f591ca0b45f92030eb2f5db9f22869e7d70d0/);
  assert.match(liveSearchBenchmarkWorkflow, /MANASEARCH_BENCHMARK_BASELINE/);
  assert.match(liveSearchBenchmarkWorkflow, /MANASEARCH_COMPARISON_RUNS: 3/);
  assert.match(liveSearchBenchmarkWorkflow, /run-performance-comparison\.cjs/);
  assert.match(liveSearchBenchmarkWorkflow, /upload-artifact@v6/);
  assert.ok(liveSearchBenchmarkWorkflow.includes('run-semantic-worker-performance-comparison.cjs'));
  assert.ok(liveSearchBenchmarkWorkflow.includes('semantic-worker-comparison.json'));
  assert.ok(semanticWorkerPerformanceRunner.includes('semantic-index.bin'));
  assert.ok(searchWorker.includes('new Int8Array(buffer, namesEnd, vectorsBytes)'));
  assert.ok(searchWorker.includes('const vectorCopy = vectors.slice()'));

});

check('semantic worker keeps the fetched vector region as a view instead of allocating a redundant full-size copy', () => {
  assert.ok(searchWorker.includes('new Int8Array(buffer, namesEnd, vectorsBytes)'));
  assert.ok(searchWorker.includes('const vectorCopy = vectors.slice()'));
  assert.ok(!searchWorker.includes('const vectorBuffer = buffer.slice(namesEnd, namesEnd + vectorsBytes)'));
});

check('semantic worker response envelopes are normalized before array-based result merging', () => {
  assert.match(app, /function normalizeSemanticWorkerQueryResults\(response\)/);
  assert.match(app, /Array\.isArray\(response\.results\)/);
  const start = app.indexOf('async function findFullSemanticMatches(');
  const end = app.indexOf('async function findFullSemanticExactMatches(', start);
  assert.ok(start >= 0 && end > start, 'semantic search function boundaries must exist');
  assert.match(app.slice(start, end), /return normalizeSemanticWorkerQueryResults\(results\)/);
});

const failed = checks.filter(x => !x.pass);
for (const result of checks) console.log(`${result.pass ? 'PASS' : 'FAIL'} ${result.name}${result.error ? ` — ${result.error}` : ''}`);
console.log(`\nStatic regression checks: ${checks.length - failed.length}/${checks.length} passed.`);
if (failed.length) process.exitCode = 1;

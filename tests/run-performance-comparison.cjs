#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const candidateRoot = path.resolve(process.env.MANASEARCH_BENCHMARK_CANDIDATE || path.join(__dirname, '..'));
const baselineRoot = path.resolve(process.env.MANASEARCH_BENCHMARK_BASELINE || '');
const runs = Math.max(3, Math.min(7, Number(process.env.MANASEARCH_COMPARISON_RUNS) || 3));
const runnerPath = path.join(candidateRoot, 'tests', 'run-live-search-benchmark.cjs');
const outputJson = path.resolve(process.env.MANASEARCH_COMPARISON_OUTPUT || path.join(candidateRoot, 'performance-comparison.json'));
const outputMarkdown = outputJson.replace(/\.json$/i, '.md');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'manasearch-ab-'));

if (!baselineRoot || !fs.existsSync(path.join(baselineRoot, 'index.html'))) {
  throw new Error('MANASEARCH_BENCHMARK_BASELINE must point to a complete baseline checkout.');
}
if (!fs.existsSync(path.join(candidateRoot, 'index.html')) || !fs.existsSync(runnerPath)) {
  throw new Error('Candidate checkout or live benchmark runner is missing.');
}
for (const root of [baselineRoot, candidateRoot]) {
  for (const asset of ['cards.bin', 'semantic-index.bin', 'static-data-meta.json']) {
    if (!fs.existsSync(path.join(root, asset))) throw new Error('Missing ' + asset + ' in ' + root);
  }
}

function median(values) {
  const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
function mean(values) {
  const valid = values.filter(Number.isFinite);
  return valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : null;
}
function pctChange(before, after) {
  return Number.isFinite(before) && before > 0 && Number.isFinite(after)
    ? ((before - after) / before) * 100 : null;
}
function round(value, digits = 2) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}
function sumStage(report, key) {
  return (report.tests || []).reduce((total, item) => total + (Number(item.timings?.[key]) || 0), 0);
}
function scenarioMap(reports, accessor) {
  const grouped = new Map();
  for (const report of reports) {
    for (const test of report.tests || []) {
      const key = String(test.id);
      if (!grouped.has(key)) grouped.set(key, { name: test.name, values: [] });
      const value = accessor(test);
      if (Number.isFinite(value)) grouped.get(key).values.push(value);
    }
  }
  return grouped;
}
function summarize(reports) {
  const stageKeys = ['retrievalMs', 'semanticHydrationMs', 'scoringMs', 'rankingMs', 'renderMs', 'totalMs'];
  const stages = {};
  for (const key of stageKeys) stages[key] = median(reports.map(report => sumStage(report, key)));
  const scoringKeys = [
    'sourceSetupMs', 'structuralMs', 'cacheCalibrationMs', 'triageAndSelectionMs',
    'embeddingTextPreparationMs', 'embeddingWarmCacheMs', 'semanticPassMs',
    'calibrationMs', 'finalBlendMs', 'totalMs', 'unattributedMs'
  ];
  const scoring = {};
  for (const key of scoringKeys) {
    const perRun = reports.map(report => mean((report.tests || []).map(test =>
      Number(test.scoringBreakdown?.[key]) || 0
    )));
    scoring[key] = median(perRun);
  }
  const scenarios = scenarioMap(reports, test => Number(test.timings?.totalMs));
  const perScenario = Array.from(scenarios.entries()).map(([id, value]) => ({
    id: Number(id), name: value.name, medianTotalMs: median(value.values)
  })).sort((a, b) => a.id - b.id);
  const metrics = {};
  for (const key of ['meanRecall5', 'meanRecall10', 'meanRecall20', 'meanRecall50', 'meanRecall100',
    'meanRetrievalRecall', 'meanMRR', 'meanNDCG10', 'meanNDCG20', 'meanPrecision10', 'meanPrecision20']) {
    metrics[key] = median(reports.map(report => Number(report.run?.[key])));
  }
  return {
    repetitions: reports.length,
    appBuild: reports[0]?.runtime?.appBuild || null,
    medianBenchmarkWallMs: median(reports.map(report => Number(report.run?.durationMs))),
    medianSearchStageTotalMs: median(reports.map(report => sumStage(report, 'totalMs'))),
    medianStageTotalsMs: stages,
    meanPerScenarioScoringBreakdownMs: scoring,
    perScenario,
    quality: metrics,
    runtimeCardApiUsed: reports.some(report => report.run?.runtimeCardApiUsed !== false),
    incompleteRuns: reports.filter(report => !report.run?.benchmarkFullyMeasured ||
      report.run?.measuredTests !== report.run?.totalTests ||
      report.run?.blockedTests !== 0 || report.run?.erroredTests !== 0).length,
    pageErrors: reports.reduce((sum, report) => sum + (report.runtime?.pageErrors?.length || 0), 0)
  };
}
function assertSameScenarioSet(before, after) {
  const left = (before.tests || []).map(test => String(test.id)).sort();
  const right = (after.tests || []).map(test => String(test.id)).sort();
  if (JSON.stringify(left) !== JSON.stringify(right)) throw new Error('Baseline/candidate benchmark scenarios differ.');
}
function compareQuality(before, after, beforeReports, afterReports) {
  const keys = ['meanRetrievalRecall', 'meanRecall20', 'meanRecall50', 'meanRecall100', 'meanMRR', 'meanNDCG20'];
  const checks = keys.map(key => ({
    metric: key,
    baseline: before.quality[key],
    candidate: after.quality[key],
    delta: Number.isFinite(before.quality[key]) && Number.isFinite(after.quality[key])
      ? round(after.quality[key] - before.quality[key], 5) : null
  }));
  const regressions = checks.filter(item => Number.isFinite(item.baseline) && Number.isFinite(item.candidate) &&
    item.candidate < item.baseline - (item.metric === 'meanNDCG20' ? 0.005 : 0.001));
  for (let runIndex = 0; runIndex < Math.min(beforeReports.length, afterReports.length); runIndex++) {
    const baseById = new Map(beforeReports[runIndex].tests.map(test => [String(test.id), test]));
    for (const test of afterReports[runIndex].tests) {
      const old = baseById.get(String(test.id));
      for (const metric of ['retrievalRecall', 'recall20', 'recall50', 'recall100']) {
        const a = Number(test.metrics?.[metric]), b = Number(old?.metrics?.[metric]);
        if (Number.isFinite(a) && Number.isFinite(b) && a < b - 0.001) {
          regressions.push({ scenario: test.name, metric, baseline: b, candidate: a });
        }
      }
    }
  }
  return { checks, regressions, passed: regressions.length === 0 };
}
function markdown(result) {
  const rows = [];
  const b = result.baseline.summary, c = result.candidate.summary;
  rows.push('# ManaSearch paired performance comparison', '');
  rows.push('Baseline: ' + result.baseline.revision + ' (' + (b.appBuild || 'unknown build') + ')');
  rows.push('Candidate: ' + result.candidate.revision + ' (' + (c.appBuild || 'unknown build') + ')');
  rows.push('Repetitions: ' + result.runsPerRevision + ' fresh-browser runs per revision.', '');
  rows.push('## Overall speed', '', '| Measure | Baseline | Candidate | Improvement |', '|---|---:|---:|---:|');
  rows.push('| Search stage total (median) | ' + round(b.medianSearchStageTotalMs) + ' ms | ' + round(c.medianSearchStageTotalMs) + ' ms | ' + round(pctChange(b.medianSearchStageTotalMs,c.medianSearchStageTotalMs)) + '% |');
  rows.push('| Benchmark wall time (median) | ' + round(b.medianBenchmarkWallMs) + ' ms | ' + round(c.medianBenchmarkWallMs) + ' ms | ' + round(pctChange(b.medianBenchmarkWallMs,c.medianBenchmarkWallMs)) + '% |', '');
  rows.push('## Stage totals', '', '| Stage | Baseline median | Candidate median | Improvement |', '|---|---:|---:|---:|');
  for (const pair of [['retrievalMs','Retrieval'],['semanticHydrationMs','Semantic hydration / pre-score drain'],['scoringMs','Final scoring'],['rankingMs','Ranking'],['renderMs','Render']]) {
    const key = pair[0], label = pair[1];
    rows.push('| ' + label + ' | ' + round(b.medianStageTotalsMs[key]) + ' ms | ' + round(c.medianStageTotalsMs[key]) + ' ms | ' + round(pctChange(b.medianStageTotalsMs[key],c.medianStageTotalsMs[key])) + '% |');
  }
  rows.push('', '## Scoring internals', '', '| Stage | Baseline mean | Candidate mean | Improvement |', '|---|---:|---:|---:|');
  for (const key of Object.keys(b.meanPerScenarioScoringBreakdownMs)) {
    const bv = b.meanPerScenarioScoringBreakdownMs[key], cv = c.meanPerScenarioScoringBreakdownMs[key];
    rows.push('| ' + key + ' | ' + round(bv) + ' ms | ' + round(cv) + ' ms | ' + round(pctChange(bv,cv)) + '% |');
  }
  rows.push('', '## Scenarios', '', '| Scenario | Baseline median | Candidate median | Improvement |', '|---|---:|---:|---:|');
  const candidateScenarios = new Map(c.perScenario.map(item => [item.id,item]));
  for (const item of b.perScenario) {
    const other = candidateScenarios.get(item.id);
    rows.push('| ' + item.name + ' | ' + round(item.medianTotalMs) + ' ms | ' + round(other?.medianTotalMs) + ' ms | ' + round(pctChange(item.medianTotalMs,other?.medianTotalMs)) + '% |');
  }
  rows.push('', '## Quality guard', '', 'Result: **' + (result.quality.passed ? 'PASS' : 'FAIL') + '**', '');
  rows.push('| Metric | Baseline | Candidate | Delta |', '|---|---:|---:|---:|');
  for (const item of result.quality.checks) rows.push('| ' + item.metric + ' | ' + item.baseline + ' | ' + item.candidate + ' | ' + item.delta + ' |');
  rows.push('', 'Runtime API use: baseline=' + b.runtimeCardApiUsed + ', candidate=' + c.runtimeCardApiUsed + '.');
  return rows.join('\n') + '\n';
}
function invokeBenchmark(label, root, repetition) {
  const output = path.join(tempDir, label + '-' + repetition + '.json');
  const env = {
    ...process.env,
    MANASEARCH_BENCHMARK_APP_ROOT: root,
    MANASEARCH_BENCHMARK_OUTPUT: output
  };
  console.log('\n===== ' + label.toUpperCase() + ' RUN ' + repetition + '/' + runs + ' =====');
  const child = spawnSync(process.execPath, [runnerPath], {
    cwd: candidateRoot, env, stdio: 'inherit', maxBuffer: 16 * 1024 * 1024
  });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(label + ' run ' + repetition + ' failed with exit code ' + child.status + '.');
  const report = JSON.parse(fs.readFileSync(output, 'utf8'));
  if (!report.run?.benchmarkFullyMeasured || report.run?.measuredTests !== report.run?.totalTests ||
      report.run?.blockedTests !== 0 || report.run?.erroredTests !== 0 ||
      report.run?.runtimeCardApiUsed !== false) {
    throw new Error(label + ' run ' + repetition + ' was incomplete or did not use only local static data.');
  }
  return report;
}
function readRevision(root) {
  try { return execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); }
  catch (_) { return 'unknown'; }
}
async function main() {
  const baselineReports = [], candidateReports = [];
  for (let repetition = 1; repetition <= runs; repetition++) {
    const order = repetition % 2
      ? [['baseline', baselineRoot], ['candidate', candidateRoot]]
      : [['candidate', candidateRoot], ['baseline', baselineRoot]];
    for (const entry of order) {
      const label = entry[0], root = entry[1];
      const report = invokeBenchmark(label, root, repetition);
      (label === 'baseline' ? baselineReports : candidateReports).push(report);
    }
  }
  for (let i = 0; i < baselineReports.length; i++) assertSameScenarioSet(baselineReports[i], candidateReports[i]);
  const baselineSummary = summarize(baselineReports);
  const candidateSummary = summarize(candidateReports);
  const quality = compareQuality(baselineSummary, candidateSummary, baselineReports, candidateReports);
  const result = {
    schema: 'manasearch-paired-performance-comparison-v1',
    generatedAt: new Date().toISOString(),
    runsPerRevision: runs,
    baseline: { revision: readRevision(baselineRoot), summary: baselineSummary, rawRuns: baselineReports },
    candidate: { revision: readRevision(candidateRoot), summary: candidateSummary, rawRuns: candidateReports },
    speedImprovementPercent: {
      searchStageTotal: round(pctChange(baselineSummary.medianSearchStageTotalMs,candidateSummary.medianSearchStageTotalMs)),
      benchmarkWallTime: round(pctChange(baselineSummary.medianBenchmarkWallMs,candidateSummary.medianBenchmarkWallMs))
    },
    quality
  };
  fs.writeFileSync(outputJson, JSON.stringify(result,null,2)+'\n');
  fs.writeFileSync(outputMarkdown, markdown(result));
  console.log('\n===== PAIRED A/B SUMMARY =====');
  console.log('Search-stage total: ' + round(baselineSummary.medianSearchStageTotalMs) + ' ms -> ' + round(candidateSummary.medianSearchStageTotalMs) + ' ms (' + result.speedImprovementPercent.searchStageTotal + '% improvement)');
  console.log('Benchmark wall time: ' + round(baselineSummary.medianBenchmarkWallMs) + ' ms -> ' + round(candidateSummary.medianBenchmarkWallMs) + ' ms (' + result.speedImprovementPercent.benchmarkWallTime + '% improvement)');
  console.log('Quality guard: ' + (quality.passed ? 'PASS' : 'FAIL'));
  console.table(quality.checks);
  console.log('Reports: ' + outputJson + ' and ' + outputMarkdown);
  if (!quality.passed || baselineSummary.incompleteRuns || candidateSummary.incompleteRuns ||
      baselineSummary.runtimeCardApiUsed || candidateSummary.runtimeCardApiUsed ||
      baselineSummary.pageErrors || candidateSummary.pageErrors) process.exitCode = 1;
}
main().catch(error => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});

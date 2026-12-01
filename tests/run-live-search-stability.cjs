#!/usr/bin/env node
'use strict';

// Run the existing production live-search benchmark five times as isolated Chromium runs.
// This wrapper deliberately leaves the existing benchmark runner and application untouched.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const BENCHMARK_RUNNER = path.join(__dirname, 'run-live-search-benchmark.cjs');
const RUN_COUNT = 5;
const METRICS = ['recall20', 'mrr', 'ndcg20'];
const METRIC_LABELS = {
  recall20: 'Recall@20',
  mrr: 'MRR',
  ndcg20: 'nDCG@20'
};

// Fingerprint the app, its offline search corpus, and both benchmark scripts.
// The wrapper stops if any of these inputs changes during the five-run sequence.
const BUILD_FILES = [
  'app.js',
  'index.html',
  'style.css',
  'minigames.css',
  'minigames.js',
  'search-inspector.css',
  'search-inspector.js',
  'semantic-search-worker.js',
  'service-worker.js',
  'pako.min.js',
  'cards.bin',
  'semantic-index.bin',
  'static-data-meta.json',
  'tests/run-live-search-benchmark.cjs',
  'tests/run-live-search-stability.cjs'
];

function getBuildMarker() {
  const source = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  const match = source.match(/\bMANASEARCH_APP_BUILD\s*=\s*['"]([^'"]+)['"]/);
  return match ? match[1] : null;
}

function fingerprintBuild() {
  const hash = crypto.createHash('sha256');
  for (const relativePath of BUILD_FILES) {
    const absolutePath = path.join(ROOT, relativePath);
    if (!fs.existsSync(absolutePath) || !fs.statSync(absolutePath).isFile()) {
      throw new Error('Cannot fingerprint build: required file is missing: ' + relativePath);
    }
    hash.update(relativePath);
    hash.update('\0');
    hash.update(fs.readFileSync(absolutePath));
    hash.update('\0');
  }
  return hash.digest('hex');
}

function calculateStats(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  if (!sorted.length) {
    return { samples: 0, mean: null, median: null, min: null, max: null, range: null, standardDeviation: null };
  }

  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  const midpoint = Math.floor(sorted.length / 2);
  const median = sorted.length % 2
    ? sorted[midpoint]
    : (sorted[midpoint - 1] + sorted[midpoint]) / 2;
  const variance = sorted.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / sorted.length;

  return {
    samples: sorted.length,
    mean,
    median,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    range: sorted[sorted.length - 1] - sorted[0],
    standardDeviation: Math.sqrt(variance)
  };
}

function getScenarioMetricMap(report) {
  const scenarios = new Map();
  for (const test of report.tests || []) {
    const metrics = test.metrics || {};
    scenarios.set(test.id, {
      id: test.id,
      name: test.name || test.id,
      recall20: metrics.recall20,
      mrr: metrics.mrr,
      ndcg20: metrics.ndcg20
    });
  }
  return scenarios;
}

function validateReport(report, exitCode) {
  const reasons = [];
  if (exitCode !== 0) reasons.push('existing benchmark runner exited with code ' + exitCode);
  if (!report || report.schema !== 'manasearch-live-search-benchmark-v1') {
    reasons.push('missing or unsupported benchmark report schema');
    return reasons;
  }

  const run = report.run || {};
  if (run.benchmarkCompleted !== true) reasons.push('benchmarkCompleted is not true');
  if (run.benchmarkFullyMeasured !== true) reasons.push('benchmarkFullyMeasured is not true');
  if (!Number.isInteger(run.totalTests) || run.totalTests < 1) reasons.push('totalTests is missing or invalid');
  if (run.completedTests !== run.totalTests) reasons.push('completedTests does not equal totalTests');
  if (run.measuredTests !== run.totalTests) reasons.push('measuredTests does not equal totalTests');
  if (run.blockedTests !== 0) reasons.push('blockedTests is not zero');
  if (run.erroredTests !== 0) reasons.push('erroredTests is not zero');
  if (run.runtimeCardApiUsed !== false) reasons.push('runtime card API was used or could not be ruled out');
  if (report.repeatability && report.repeatability.repeatCount !== 1) {
    reasons.push('existing benchmark runner did not execute exactly one pass in this isolated run');
  }
  if (report.repeatability && report.repeatability.sameAppBuild !== true) {
    reasons.push('existing benchmark runner reported a build change during its pass');
  }

  const tests = Array.isArray(report.tests) ? report.tests : [];
  if (tests.length !== run.totalTests) reasons.push('scenario result count does not equal totalTests');
  for (const test of tests) {
    if (!test.id) reasons.push('a scenario result has no id');
    if (test.status !== 'ok') {
      reasons.push((test.name || test.id || 'unknown scenario') + ' status is ' + String(test.status));
    }
    for (const metric of METRICS) {
      if (!Number.isFinite(test.metrics?.[metric])) {
        reasons.push((test.name || test.id || 'unknown scenario') + ' is missing numeric ' + metric);
      }
    }
  }

  const pageErrors = report.runtime?.pageErrors || [];
  if (pageErrors.length) reasons.push('browser reported ' + pageErrors.length + ' page error(s)');
  return reasons;
}

function executeBenchmark(outputPath) {
  return new Promise(resolve => {
    let stdout = '';
    let stderr = '';
    let spawnError = null;
    const child = spawn(process.execPath, [BENCHMARK_RUNNER], {
      cwd: ROOT,
      env: {
        ...process.env,
        MANASEARCH_BENCHMARK_OUTPUT: outputPath,
        // Force one measurement per browser context; the wrapper supplies the five independent runs.
        MANASEARCH_BENCHMARK_REPEAT_COUNT: '1'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', error => { spawnError = error; });
    child.once('close', (code, signal) => resolve({ code, signal, spawnError, stdout, stderr }));
  });
}

function formatNumber(value) {
  return Number.isFinite(value) ? value.toFixed(4) : '—';
}

function markdownCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function statsTableRow(label, stats) {
  return '| ' + label + ' | ' + stats.samples + ' | ' + formatNumber(stats.mean) + ' | ' +
    formatNumber(stats.median) + ' | ' + formatNumber(stats.min) + ' | ' +
    formatNumber(stats.max) + ' | ' + formatNumber(stats.range) + ' | ' +
    formatNumber(stats.standardDeviation) + ' |';
}

function buildSummaryMarkdown(summary) {
  const lines = [
    '# ManaSearch live-search benchmark stability',
    '',
    '- Generated: ' + summary.generatedAt,
    '- Build marker: ' + (summary.build.appBuild || 'unknown'),
    '- Build fingerprint (SHA-256): ' + summary.build.fingerprint,
    '- Completed runs: **' + summary.completedRuns.length + '/' + RUN_COUNT + '**',
    '- Each attempt uses a fresh Node process, Chromium process, browser context, and page; the inner runner repeat count is set to one.',
    '- Statistics use complete runs only. Standard deviation is the population standard deviation.',
    '- Overall values are the arithmetic mean across the 12 scenario values within each run; statistics are then calculated across those per-run means.',
    '',
    '## Overall results',
    '',
    '| Metric | n | Mean | Median | Min | Max | Range | Std. dev. |',
    '|---|---:|---:|---:|---:|---:|---:|---:|'
  ];

  for (const metric of METRICS) {
    lines.push(statsTableRow(METRIC_LABELS[metric], summary.overall[metric]));
  }

  lines.push('', '## Per-scenario results', '',
    '| Scenario | Metric | n | Mean | Median | Min | Max | Range | Std. dev. |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|');
  for (const scenario of summary.scenarios) {
    for (const metric of METRICS) {
      const stats = scenario.metrics[metric];
      lines.push('| ' + markdownCell(scenario.name) + ' | ' + METRIC_LABELS[metric] + ' | ' +
        stats.samples + ' | ' + formatNumber(stats.mean) + ' | ' + formatNumber(stats.median) +
        ' | ' + formatNumber(stats.min) + ' | ' + formatNumber(stats.max) + ' | ' +
        formatNumber(stats.range) + ' | ' + formatNumber(stats.standardDeviation) + ' |');
    }
  }

  lines.push('', '## Failed runs', '');
  if (!summary.failedRuns.length) lines.push('None.');
  else {
    for (const run of summary.failedRuns) {
      lines.push('- Run ' + run.index + ': ' + markdownCell(run.reason) +
        (run.logFile ? ' (log: ' + run.logFile + ')' : ''));
    }
  }

  lines.push('', '## Incomplete or skipped runs', '');
  if (!summary.incompleteRuns.length) lines.push('None.');
  else {
    for (const run of summary.incompleteRuns) {
      lines.push('- Run ' + run.index + ': ' + markdownCell(run.reason) +
        (run.logFile ? ' (log: ' + run.logFile + ')' : ''));
    }
  }

  lines.push('', '## Run files', '');
  for (const run of summary.runs) {
    lines.push('- Run ' + run.index + ': **' + run.status + '**' +
      (run.rawReport ? ' — raw report: ' + run.rawReport : '') +
      (run.logFile ? ' — log: ' + run.logFile : ''));
  }
  lines.push('');
  return lines.join('\n');
}

async function main() {
  if (!fs.existsSync(BENCHMARK_RUNNER)) {
    throw new Error('Existing live-search benchmark runner was not found: ' + BENCHMARK_RUNNER);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const defaultOutputDir = path.join(ROOT, 'search-quality-stability', stamp);
  const outputDir = path.resolve(process.env.MANASEARCH_STABILITY_OUTPUT_DIR || defaultOutputDir);
  fs.mkdirSync(outputDir, { recursive: true });
  const outputNames = [];
  for (let index = 1; index <= RUN_COUNT; index++) {
    const prefix = 'run-' + String(index).padStart(2, '0');
    outputNames.push(prefix + '.json', prefix + '.log');
  }
  outputNames.push('summary.json', 'summary.md');
  for (const name of outputNames) {
    if (fs.existsSync(path.join(outputDir, name))) {
      throw new Error('Output already exists; choose a fresh MANASEARCH_STABILITY_OUTPUT_DIR: ' + path.join(outputDir, name));
    }
  }

  const build = { appBuild: getBuildMarker(), fingerprint: fingerprintBuild(), files: BUILD_FILES.slice() };
  console.log('ManaSearch live-search stability runner');
  console.log('Build: ' + (build.appBuild || 'unknown') + ' | SHA-256: ' + build.fingerprint);
  console.log('Runs: ' + RUN_COUNT + ' | Output: ' + outputDir);

  const runs = [];
  for (let index = 1; index <= RUN_COUNT; index++) {
    const prefix = 'run-' + String(index).padStart(2, '0');
    const rawPath = path.join(outputDir, prefix + '.json');
    const logPath = path.join(outputDir, prefix + '.log');
    const beforeFingerprint = fingerprintBuild();

    if (beforeFingerprint !== build.fingerprint) {
      runs.push({
        index,
        status: 'incomplete',
        reason: 'build files changed before this run; stopped to avoid mixing builds',
        rawReport: null,
        logFile: null,
        appBuild: getBuildMarker(),
        fingerprint: beforeFingerprint
      });
      for (let skipped = index + 1; skipped <= RUN_COUNT; skipped++) {
        runs.push({
          index: skipped,
          status: 'incomplete',
          reason: 'not started because the build fingerprint changed',
          rawReport: null,
          logFile: null,
          appBuild: getBuildMarker(),
          fingerprint: beforeFingerprint
        });
      }
      break;
    }

    console.log('\n[' + index + '/' + RUN_COUNT + '] Starting isolated benchmark run...');
    const startedAt = new Date().toISOString();
    const childResult = await executeBenchmark(rawPath);
    const finishedAt = new Date().toISOString();
    const afterFingerprint = fingerprintBuild();

    const logContents = [
      'Started: ' + startedAt,
      'Finished: ' + finishedAt,
      'Exit code: ' + childResult.code,
      'Signal: ' + (childResult.signal || 'none'),
      'Spawn error: ' + (childResult.spawnError?.message || 'none'),
      '',
      '--- stdout ---',
      childResult.stdout,
      '',
      '--- stderr ---',
      childResult.stderr,
      ''
    ].join('\n');
    fs.writeFileSync(logPath, logContents, 'utf8');

    let report = null;
    let parseError = null;
    if (fs.existsSync(rawPath)) {
      try {
        report = JSON.parse(fs.readFileSync(rawPath, 'utf8'));
      } catch (error) {
        parseError = error.message;
      }
    }

    const record = {
      index,
      status: 'complete',
      startedAt,
      finishedAt,
      durationMs: Date.parse(finishedAt) - Date.parse(startedAt),
      exitCode: childResult.code,
      signal: childResult.signal,
      spawnError: childResult.spawnError?.message || null,
      appBuild: report?.appBuild || build.appBuild,
      innerRepeatCount: report?.repeatability?.repeatCount ?? null,
      innerSameAppBuild: report?.repeatability?.sameAppBuild ?? null,
      fingerprint: afterFingerprint,
      rawReport: report ? prefix + '.json' : null,
      logFile: prefix + '.log',
      reasons: [],
      browserWarnings: {
        consoleErrorCount: report?.runtime?.consoleErrors?.length || 0,
        failedRequestCount: report?.runtime?.failedRequests?.length || 0
      }
    };

    if (afterFingerprint !== build.fingerprint) {
      record.reasons.push('build files changed while the benchmark was running');
    }
    if (childResult.spawnError) {
      record.status = 'failed';
      record.reasons.push('could not start the existing benchmark runner: ' + childResult.spawnError.message);
    } else if (parseError) {
      record.status = 'failed';
      record.reasons.push('benchmark output is not valid JSON: ' + parseError);
    } else if (!report) {
      record.status = 'failed';
      record.reasons.push('existing benchmark runner did not produce a raw report');
    } else if (childResult.code !== 0) {
      record.status = 'failed';
      record.reasons.push('existing benchmark runner exited with code ' + childResult.code);
    } else {
      record.reasons.push(...validateReport(report, childResult.code));
      if (record.appBuild && build.appBuild && record.appBuild !== build.appBuild) {
        record.reasons.push('reported app build marker differs from the initial build');
      }
      if (record.reasons.length) record.status = 'incomplete';
    }

    runs.push(record);
    console.log('[' + index + '/' + RUN_COUNT + '] ' + record.status.toUpperCase() +
      (record.reasons.length ? ': ' + record.reasons.join('; ') : '') +
      ' | ' + (record.durationMs ?? 0) + ' ms');

    if (afterFingerprint !== build.fingerprint) {
      for (let skipped = index + 1; skipped <= RUN_COUNT; skipped++) {
        runs.push({
          index: skipped,
          status: 'incomplete',
          reason: 'not started because the build changed during run ' + index,
          rawReport: null,
          logFile: null,
          appBuild: getBuildMarker(),
          fingerprint: afterFingerprint
        });
      }
      break;
    }
  }

  const completedRuns = runs.filter(run => run.status === 'complete');
  const failedRuns = runs.filter(run => run.status === 'failed').map(run => ({
    index: run.index,
    reason: run.reasons.join('; ') || 'failed',
    logFile: run.logFile
  }));
  const incompleteRuns = runs.filter(run => run.status === 'incomplete').map(run => ({
    index: run.index,
    reason: run.reason || run.reasons.join('; ') || 'incomplete',
    logFile: run.logFile
  }));
  const reports = completedRuns.map(run => JSON.parse(fs.readFileSync(path.join(outputDir, run.rawReport), 'utf8')));

  const overallValues = Object.fromEntries(METRICS.map(metric => [metric, []]));
  const scenarioGroups = new Map();
  for (const report of reports) {
    const scenarioMap = getScenarioMetricMap(report);
    for (const metric of METRICS) {
      const values = Array.from(scenarioMap.values()).map(scenario => scenario[metric]);
      overallValues[metric].push(values.reduce((sum, value) => sum + value, 0) / values.length);
    }
    for (const [id, scenario] of scenarioMap) {
      if (!scenarioGroups.has(id)) {
        scenarioGroups.set(id, {
          id,
          name: scenario.name,
          values: { recall20: [], mrr: [], ndcg20: [] }
        });
      }
      const group = scenarioGroups.get(id);
      for (const metric of METRICS) group.values[metric].push(scenario[metric]);
    }
  }

  const summary = {
    schema: 'manasearch-live-search-stability-v1',
    generatedAt: new Date().toISOString(),
    runCount: RUN_COUNT,
    build,
    completedRuns,
    failedRuns,
    incompleteRuns,
    runs,
    overall: Object.fromEntries(METRICS.map(metric => [metric, calculateStats(overallValues[metric])])),
    scenarios: Array.from(scenarioGroups.values())
      .sort((a, b) => String(a.id).localeCompare(String(b.id)))
      .map(scenario => ({
        id: scenario.id,
        name: scenario.name,
        metrics: Object.fromEntries(METRICS.map(metric => [
          metric,
          calculateStats(scenario.values[metric])
        ]))
      }))
  };

  const summaryJsonPath = path.join(outputDir, 'summary.json');
  const summaryMarkdownPath = path.join(outputDir, 'summary.md');
  fs.writeFileSync(summaryJsonPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  fs.writeFileSync(summaryMarkdownPath, buildSummaryMarkdown(summary), 'utf8');

  console.log('\nOverall statistics (complete runs only):');
  console.table(METRICS.map(metric => ({
    metric: METRIC_LABELS[metric],
    n: summary.overall[metric].samples,
    mean: formatNumber(summary.overall[metric].mean),
    median: formatNumber(summary.overall[metric].median),
    range: formatNumber(summary.overall[metric].range),
    standardDeviation: formatNumber(summary.overall[metric].standardDeviation)
  })));
  console.log('Completed: ' + completedRuns.length + '/' + RUN_COUNT +
    ' | failed: ' + failedRuns.length + ' | incomplete/skipped: ' + incompleteRuns.length);
  console.log('Summary: ' + summaryMarkdownPath);
  console.log('Raw results and per-run logs: ' + outputDir);

  if (completedRuns.length !== RUN_COUNT) process.exitCode = 1;
}

if (require.main === module) {
  main().catch(error => {
    console.error(error?.stack || error?.message || String(error));
    process.exitCode = 1;
  });
}

module.exports = {
  calculateStats,
  validateReport,
  getScenarioMetricMap,
  buildSummaryMarkdown
};

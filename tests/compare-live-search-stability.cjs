#!/usr/bin/env node
'use strict';

// Compare two five-run stability summaries produced by run-live-search-stability.cjs.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const METRICS = ['recall20', 'mrr', 'ndcg20'];
const LABELS = { recall20: 'Recall@20', mrr: 'MRR', ndcg20: 'nDCG@20' };

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function validateSummary(summary, label) {
  assert.equal(summary?.schema, 'manasearch-live-search-stability-v1', label + ' has an unsupported summary schema');
  assert.equal(summary.runCount, 5, label + ' was not configured for five runs');
  assert.equal(summary.completedRuns?.length, 5, label + ' does not contain five completed runs');
  assert.equal(summary.failedRuns?.length || 0, 0, label + ' contains failed runs');
  assert.equal(summary.incompleteRuns?.length || 0, 0, label + ' contains incomplete runs');
  assert.ok(summary.build?.fingerprint, label + ' is missing its build fingerprint');
  assert.ok(summary.scenarios?.length, label + ' contains no per-scenario summaries');

  for (const metric of METRICS) {
    const stats = summary.overall?.[metric];
    assert.equal(stats?.samples, 5, label + ' overall ' + metric + ' does not have five samples');
    assert.ok(Number.isFinite(stats.mean), label + ' overall ' + metric + ' mean is not numeric');
    assert.ok(Number.isFinite(stats.standardDeviation), label + ' overall ' + metric + ' standard deviation is not numeric');
  }
  for (const scenario of summary.scenarios) {
    for (const metric of METRICS) {
      const stats = scenario.metrics?.[metric];
      assert.equal(stats?.samples, 5, label + ' scenario ' + scenario.id + ' ' + metric + ' does not have five samples');
      assert.ok(Number.isFinite(stats.mean), label + ' scenario ' + scenario.id + ' ' + metric + ' mean is not numeric');
      assert.ok(Number.isFinite(stats.standardDeviation), label + ' scenario ' + scenario.id + ' ' + metric + ' standard deviation is not numeric');
    }
  }
}

function round(value, places = 6) {
  return Number.isFinite(value) ? Number(value.toFixed(places)) : null;
}

function compareStats(baseline, candidate) {
  const delta = candidate.mean - baseline.mean;
  const combinedRunStdDev = Math.sqrt(
    Math.pow(baseline.standardDeviation, 2) +
    Math.pow(candidate.standardDeviation, 2)
  );
  return {
    baseline: {
      mean: round(baseline.mean),
      standardDeviation: round(baseline.standardDeviation),
      range: round(baseline.range),
      min: round(baseline.min),
      max: round(baseline.max),
      samples: baseline.samples
    },
    candidate: {
      mean: round(candidate.mean),
      standardDeviation: round(candidate.standardDeviation),
      range: round(candidate.range),
      min: round(candidate.min),
      max: round(candidate.max),
      samples: candidate.samples
    },
    delta: round(delta),
    deltaPercent: baseline.mean === 0 ? null : round((delta / Math.abs(baseline.mean)) * 100, 3),
    combinedRunToRunStandardDeviation: round(combinedRunStdDev),
    deltaInCombinedStandardDeviations: combinedRunStdDev > 0 ? round(delta / combinedRunStdDev, 3) : null,
    direction: delta > 0 ? 'up' : delta < 0 ? 'down' : 'unchanged'
  };
}

function statsMarkdownRow(scope, name, metric, value) {
  const fmt = number => Number.isFinite(number) ? number.toFixed(4) : '—';
  const base = value.baseline;
  const cand = value.candidate;
  const delta = value.delta;
  const pct = value.deltaPercent == null ? '—' : value.deltaPercent.toFixed(2) + '%';
  const normalized = value.deltaInCombinedStandardDeviations == null
    ? '—' : value.deltaInCombinedStandardDeviations.toFixed(2);
  return '| ' + scope + ' | ' + name + ' | ' + LABELS[metric] + ' | ' +
    fmt(base.mean) + ' ± ' + fmt(base.standardDeviation) + ' | ' +
    fmt(cand.mean) + ' ± ' + fmt(cand.standardDeviation) + ' | ' +
    (delta > 0 ? '+' : '') + fmt(delta) + ' | ' + pct + ' | ' +
    fmt(value.combinedRunToRunStandardDeviation) + ' | ' + normalized + ' |';
}

function main() {
  const [baselinePath, candidatePath, outputDir] = process.argv.slice(2);
  if (!baselinePath || !candidatePath || !outputDir) {
    throw new Error('Usage: node compare-live-search-stability.cjs <baseline-summary.json> <candidate-summary.json> <output-dir>');
  }

  const baseline = readJson(path.resolve(baselinePath));
  const candidate = readJson(path.resolve(candidatePath));
  validateSummary(baseline, 'Baseline');
  validateSummary(candidate, 'Candidate');

  const baselineScenarios = new Map(baseline.scenarios.map(scenario => [scenario.id, scenario]));
  const candidateScenarios = new Map(candidate.scenarios.map(scenario => [scenario.id, scenario]));
  const baselineIds = [...baselineScenarios.keys()].sort();
  const candidateIds = [...candidateScenarios.keys()].sort();
  assert.deepEqual(candidateIds, baselineIds, 'baseline and candidate scenario IDs do not match');

  const overall = Object.fromEntries(METRICS.map(metric => [
    metric,
    compareStats(baseline.overall[metric], candidate.overall[metric])
  ]));

  const scenarios = baselineIds.map(id => {
    const base = baselineScenarios.get(id);
    const cand = candidateScenarios.get(id);
    return {
      id,
      name: base.name || cand.name || id,
      metrics: Object.fromEntries(METRICS.map(metric => [
        metric,
        compareStats(base.metrics[metric], cand.metrics[metric])
      ]))
    };
  });

  const comparison = {
    schema: 'manasearch-live-search-stability-comparison-v1',
    generatedAt: new Date().toISOString(),
    environment: {
      runnerOs: process.env.RUNNER_OS || null,
      nodeVersion: process.version,
      playwrightVersion: process.env.MANASEARCH_PLAYWRIGHT_VERSION || null,
      chromiumInstall: process.env.MANASEARCH_CHROMIUM_INSTALL || null,
      workflowRunId: process.env.GITHUB_RUN_ID || null,
      workflowSha: process.env.GITHUB_SHA || null
    },
    baseline: {
      label: 'Current baseline (Agent 1 candidate parent)',
      commit: process.env.MANASEARCH_BASELINE_COMMIT || null,
      appBuild: baseline.build.appBuild,
      buildFingerprint: baseline.build.fingerprint,
      completedRuns: baseline.completedRuns.length,
      scenarioCount: baseline.scenarios.length,
      summaryFile: path.basename(path.resolve(baselinePath))
    },
    candidate: {
      label: 'Agent 1 candidate',
      commit: process.env.MANASEARCH_CANDIDATE_COMMIT || null,
      appBuild: candidate.build.appBuild,
      buildFingerprint: candidate.build.fingerprint,
      completedRuns: candidate.completedRuns.length,
      scenarioCount: candidate.scenarios.length,
      summaryFile: path.basename(path.resolve(candidatePath))
    },
    method: {
      metricDirection: 'Higher is better for all reported metrics.',
      delta: 'candidate mean minus baseline mean; positive means the candidate improved.',
      runToRunVariation: 'Each build reports its five-run population standard deviation and range. Combined run-to-run SD is sqrt(baseline SD^2 + candidate SD^2). Delta-in-combined-SD is descriptive only, not a significance test.',
      aggregation: 'Overall statistics use each run’s mean across all scenarios; per-scenario statistics use that scenario’s five independent runs.'
    },
    overall,
    scenarios
  };

  const lines = [
    '# ManaSearch five-run stability comparison',
    '',
    '- Generated: ' + comparison.generatedAt,
    '- Environment: ' + [comparison.environment.runnerOs, comparison.environment.nodeVersion,
      'Playwright ' + (comparison.environment.playwrightVersion || 'unknown'),
      comparison.environment.chromiumInstall || 'Chromium'].filter(Boolean).join(' · '),
    '- Baseline: ' + comparison.baseline.commit + ' — ' + comparison.baseline.appBuild +
      ' — fingerprint ' + comparison.baseline.buildFingerprint,
    '- Agent 1 candidate: ' + comparison.candidate.commit + ' — ' + comparison.candidate.appBuild +
      ' — fingerprint ' + comparison.candidate.buildFingerprint,
    '- Samples: **5 independent runs per build**; **' + scenarios.length + ' matched scenarios**.',
    '- Delta is candidate minus baseline. Positive values are improvements.',
    '- Δ / combined SD compares the mean shift with observed run-to-run spread; it is descriptive, not a significance test.',
    '',
    '## Overall',
    '',
    '| Scope | Scenario | Metric | Baseline mean ± SD | Candidate mean ± SD | Δ | Δ % | Combined run SD | Δ / combined SD |',
    '|---|---|---|---:|---:|---:|---:|---:|---:|'
  ];

  for (const metric of METRICS) {
    lines.push(statsMarkdownRow('Overall', 'All scenarios', metric, overall[metric]));
  }

  lines.push('', '## Per-scenario changes', '',
    '| Scope | Scenario | Metric | Baseline mean ± SD | Candidate mean ± SD | Δ | Δ % | Combined run SD | Δ / combined SD |',
    '|---|---|---|---:|---:|---:|---:|---:|---:|');
  for (const scenario of scenarios) {
    for (const metric of METRICS) {
      lines.push(statsMarkdownRow('Scenario', scenario.name, metric, scenario.metrics[metric]));
    }
  }

  lines.push('', '## Interpretation notes', '',
    '- Read the standard deviations and ranges alongside each delta. A change smaller than the observed run-to-run spread is less persuasive than a shift that is large relative to both builds’ variation.',
    '- Recall@20, MRR, and nDCG@20 are reported separately; a gain in one metric does not imply a gain in the others.',
    '- The raw five-run reports, per-run logs, and each stability tool’s own summary.json / summary.md are preserved beside this comparison.',
    '');

  fs.mkdirSync(path.resolve(outputDir), { recursive: true });
  const jsonPath = path.join(path.resolve(outputDir), 'comparison.json');
  const markdownPath = path.join(path.resolve(outputDir), 'comparison.md');
  fs.writeFileSync(jsonPath, JSON.stringify(comparison, null, 2) + '\n', 'utf8');
  fs.writeFileSync(markdownPath, lines.join('\n'), 'utf8');

  console.log('Five-run stability comparison completed.');
  console.log('Baseline: ' + comparison.baseline.completedRuns + '/5 runs | ' + comparison.baseline.scenarioCount + ' scenarios');
  console.log('Candidate: ' + comparison.candidate.completedRuns + '/5 runs | ' + comparison.candidate.scenarioCount + ' scenarios');
  for (const metric of METRICS) {
    const item = overall[metric];
    console.log(LABELS[metric] + ': baseline ' + item.baseline.mean.toFixed(4) +
      ' ± ' + item.baseline.standardDeviation.toFixed(4) +
      ' | candidate ' + item.candidate.mean.toFixed(4) +
      ' ± ' + item.candidate.standardDeviation.toFixed(4) +
      ' | delta ' + (item.delta > 0 ? '+' : '') + item.delta.toFixed(4));
  }
  console.log('Comparison JSON: ' + jsonPath);
  console.log('Comparison Markdown: ' + markdownPath);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error?.stack || error?.message || String(error));
    process.exitCode = 1;
  }
}

module.exports = { validateSummary, compareStats };

#!/usr/bin/env node
'use strict';

// Compare the production semantic worker against the exact main-branch baseline using
// the real bundled semantic-index.bin. This isolates worker hydration and full-index
// cosine scans from the local-corpus benchmark's payload-preserving fallback path.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');

const baselineRoot = path.resolve(process.env.MANASEARCH_BENCHMARK_BASELINE || '');
const candidateRoot = path.resolve(process.env.MANASEARCH_BENCHMARK_CANDIDATE || path.join(__dirname, '..'));
const runs = Math.max(3, Math.min(7, Number(process.env.MANASEARCH_SEMANTIC_WORKER_RUNS) || 3));
const outputPath = path.resolve(process.env.MANASEARCH_SEMANTIC_WORKER_OUTPUT || path.join(candidateRoot, 'semantic-worker-comparison.json'));
const markdownPath = outputPath.replace(/\.json$/i, '.md');
const queryCount = 4;
const queryLimit = 72;
const minSimilarity = 0.42;

if (!baselineRoot || !fs.existsSync(path.join(baselineRoot, 'semantic-index.bin'))) {
  throw new Error('MANASEARCH_BENCHMARK_BASELINE must point to a complete baseline checkout.');
}
if (!fs.existsSync(path.join(candidateRoot, 'semantic-index.bin'))) {
  throw new Error('Candidate checkout is missing semantic-index.bin.');
}

function inspectIndex(root) {
  const filename = path.join(root, 'semantic-index.bin');
  const bytes = fs.readFileSync(filename);
  if (bytes.length < 32 || bytes.subarray(0, 6).toString('ascii') !== 'MSIDX1') {
    throw new Error('Invalid semantic-index.bin header in ' + root);
  }
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const view = new DataView(buffer);
  const version = view.getUint32(8, true);
  const dim = view.getUint32(12, true);
  const count = view.getUint32(16, true);
  const namesBytes = view.getUint32(20, true);
  const vectorsBytes = view.getUint32(24, true);
  const namesEnd = 32 + namesBytes;
  if (version !== 1 || !dim || !count || vectorsBytes !== count * dim ||
      namesEnd + vectorsBytes !== buffer.byteLength) {
    throw new Error('Invalid semantic-index.bin dimensions or payload length in ' + root);
  }
  return {
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    byteLength: bytes.length,
    dim,
    count,
    namesBytes,
    vectorsBytes
  };
}

function median(values) {
  const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
function round(value, digits = 2) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}
function improvement(before, after) {
  return Number.isFinite(before) && before > 0 && Number.isFinite(after)
    ? ((before - after) / before) * 100
    : null;
}
function resultSignature(message) {
  return (message.results || []).map(item => [
    String(item.name || ''),
    item.id === undefined ? null : item.id,
    Number(item.similarity)
  ]);
}
function selectSourceQueries(ready, vectors) {
  const byName = new Map();
  for (let row = 0; row < ready.count; row++) {
    const key = ready.normalizedNames[row] || String(ready.names[row] || '').toLowerCase().trim();
    if (!key) continue;
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(row);
  }
  const duplicateAbilityCards = Array.from(byName.entries()).filter(entry => entry[1].length > 1);
  const pool = duplicateAbilityCards.length >= queryCount
    ? duplicateAbilityCards
    : Array.from(byName.entries());
  if (pool.length < queryCount) throw new Error('Semantic index has too few distinct card names for worker benchmarking.');

  const fractions = [0.08, 0.34, 0.66, 0.92];
  const selected = [];
  const selectedNames = new Set();
  for (const fraction of fractions) {
    let position = Math.min(pool.length - 1, Math.floor((pool.length - 1) * fraction));
    while (position < pool.length && selectedNames.has(pool[position][0])) position++;
    if (position >= pool.length) {
      position = Math.floor((pool.length - 1) * fraction);
      while (position >= 0 && selectedNames.has(pool[position][0])) position--;
    }
    if (position < 0 || position >= pool.length) throw new Error('Unable to select four distinct semantic source cards.');
    const entry = pool[position];
    selectedNames.add(entry[0]);
    const sourceRow = entry[1][Math.floor(entry[1].length / 2)];
    const query = new Float32Array(ready.dim);
    const vectorOffset = sourceRow * ready.dim;
    for (let component = 0; component < ready.dim; component++) {
      query[component] = vectors[vectorOffset + component] / 127;
    }
    selected.push({ sourceName: entry[0], sourceRow, query });
  }
  return selected;
}

async function runWorkerSide(root, label, repetition) {
  const workerPath = path.join(root, 'semantic-search-worker.js');
  const indexPath = path.join(root, 'semantic-index.bin');
  if (!fs.existsSync(workerPath)) throw new Error(label + ' checkout is missing semantic-search-worker.js.');
  const workerSource = fs.readFileSync(workerPath, 'utf8');
  let fileBytes = fs.readFileSync(indexPath);
  let workerBuffer = fileBytes.buffer.slice(fileBytes.byteOffset, fileBytes.byteOffset + fileBytes.byteLength);
  let responseBuffer = workerBuffer;
  const messages = [];
  const self = {
    location: { href: 'https://manasearch-benchmark.invalid/semantic-search-worker.js' },
    postMessage(message, transfer = []) {
      messages.push(transfer.length
        ? structuredClone(message, { transfer })
        : structuredClone(message));
    }
  };
  const silentConsole = { log() {}, info() {}, warn() {}, error() {}, debug() {} };
  const mockFetch = async () => ({
    ok: true,
    arrayBuffer: async () => responseBuffer
  });
  const sandbox = {
    self,
    fetch: mockFetch,
    AbortController: null,
    TextDecoder,
    TextEncoder,
    URL,
    ArrayBuffer,
    Uint8Array,
    Int8Array,
    Float32Array,
    Float64Array,
    DataView,
    structuredClone,
    console: silentConsole
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(
    workerSource + '\nself.__readRetainedVectorsForBenchmark = () => indexChunks[0] && indexChunks[0].vectors;',
    context,
    { filename: workerPath }
  );

  const loadStartedAt = performance.now();
  await self.onmessage({ data: {
    type: 'load-semantic-index',
    requestId: 1,
    url: 'https://manasearch-benchmark.invalid/semantic-index.bin',
    timeoutMs: 60000,
    cacheMode: 'force-cache'
  } });
  const loadMs = performance.now() - loadStartedAt;
  const ready = messages.find(message => message.requestId === 1 && message.type === 'semantic-ready');
  const loadError = messages.find(message => message.requestId === 1 && message.type === 'load-error');
  if (!ready) throw new Error(label + ' worker index load failed: ' + (loadError?.error || 'no semantic-ready response'));

  const retainedVectors = vm.runInContext('self.__readRetainedVectorsForBenchmark()', context);
  if (!(retainedVectors instanceof Int8Array) || retainedVectors.length !== ready.count * ready.dim) {
    throw new Error(label + ' worker did not retain a valid semantic vector table.');
  }
  const pageVectors = new Int8Array(ready.vectorBuffer);
  const pageNorms = new Float32Array(ready.normBuffer);
  if (pageVectors.length !== ready.count * ready.dim || pageNorms.length !== ready.count) {
    throw new Error(label + ' transferred semantic vectors or norms are incomplete.');
  }
  const queryJobs = selectSourceQueries(ready, retainedVectors);
  const baseline = Number(ready.baseline);
  const indexCount = Number(ready.count);
  const indexDim = Number(ready.dim);

  // The fetched source buffer is no longer needed by the harness. A no-copy worker keeps it
  // alive through its typed-array view; the baseline worker can release it after its sliced copy.
  responseBuffer = null;
  workerBuffer = null;
  fileBytes = null;
  messages.length = 0;

  let nextRequestId = 10;
  async function issueQuery(job, excludeKey = job.sourceName) {
    const requestId = nextRequestId++;
    messages.length = 0;
    await self.onmessage({ data: {
      type: 'query',
      requestId,
      queryBuffer: job.query.slice().buffer,
      excludeKey,
      limit: queryLimit,
      minSimilarity,
      baseline,
      generation: 1
    } });
    const response = messages.find(message => message.requestId === requestId && message.type === 'result');
    const error = messages.find(message => message.requestId === requestId && message.type === 'query-error');
    if (!response || response.cancelled) throw new Error(label + ' semantic query failed: ' + (error?.error || 'missing/cancelled result'));
    return resultSignature(response);
  }

  // Use one shared exclusion key for both independent and batched modes so the
  // compared result sets are exactly equivalent, not merely similar in size.
  const sharedExcludeKey = queryJobs[0].sourceName;

  // Warm the independent path once before timing so JIT start-up does not dominate the result.
  await issueQuery(queryJobs[0], sharedExcludeKey);
  const queryStartedAt = performance.now();
  const queryResults = [];
  for (const job of queryJobs) queryResults.push(await issueQuery(job, sharedExcludeKey));
  const querySetMs = performance.now() - queryStartedAt;

  // A batched worker request computes the same independent query views in one document pass.
  // Time it on the same loaded worker, after warming its code path, and require exact output
  // equivalence (names, order, IDs, and floating-point similarities) before recording a speedup.
  const batchSupported = workerSource.includes("query-batch");
  let batchQuerySetMs = null;
  let batchQueryResults = null;
  let batchEquivalencePassed = null;
  if (batchSupported) {
    async function issueBatchQuerySet() {
      const requestId = nextRequestId++;
      messages.length = 0;
      await self.onmessage({ data: {
        type: 'query-batch',
        requestId,
        queries: queryJobs.map(job => ({
          queryBuffer: job.query.slice().buffer,
          limit: queryLimit,
          minSimilarity,
          baseline
        })),
        excludeKey: sharedExcludeKey,
        generation: 1
      } });
      const response = messages.find(message => message.requestId === requestId && message.type === 'result');
      const error = messages.find(message => message.requestId === requestId && message.type === 'query-error');
      if (!response || response.cancelled || !Array.isArray(response.resultsByQuery) ||
          response.resultsByQuery.length !== queryJobs.length) {
        throw new Error(label + ' batched semantic query failed: ' +
          (error?.error || 'missing/cancelled/incomplete result'));
      }
      return response.resultsByQuery.map(results => resultSignature({ results }));
    }

    await issueBatchQuerySet();
    const batchStartedAt = performance.now();
    batchQueryResults = await issueBatchQuerySet();
    batchQuerySetMs = performance.now() - batchStartedAt;
    batchEquivalencePassed = JSON.stringify(queryResults) === JSON.stringify(batchQueryResults);
    if (!batchEquivalencePassed) {
      throw new Error(label + ' batched semantic query output differs from independent scans.');
    }
  }

  // Keep the main-thread transferred buffers alive, matching the production app's two-sided
  // semantic index (worker storage plus page-side candidate-vector lookup).
  void pageVectors;
  void pageNorms;
  return {
    label,
    repetition,
    loadMs,
    querySetMs,
    queryCount: queryJobs.length,
    rowsScanned: indexCount * queryJobs.length,
    indexDim,
    indexCount,
    querySources: queryJobs.map(job => ({ name: job.sourceName, row: job.sourceRow })),
    queryResults,
    batchSupported,
    batchQuerySetMs,
    batchQueryResults,
    batchEquivalencePassed,
    indexBytes: ready.byteLength || 0
  };
}

function summarize(reports) {
  return {
    repetitions: reports.length,
    medianIndexLoadMs: median(reports.map(item => item.loadMs)),
    medianFourQuerySetMs: median(reports.map(item => item.querySetMs)),
    medianBatchQuerySetMs: median(reports.map(item => item.batchQuerySetMs)),
    batchSupported: reports.some(item => item.batchSupported),
    medianMsPerQuery: median(reports.map(item => item.querySetMs / item.queryCount)),
    medianRowsPerSecond: median(reports.map(item => item.rowsScanned / (item.querySetMs / 1000))),
    rowsScannedPerRun: reports[0]?.rowsScanned || 0,
    indexDocuments: reports[0]?.indexCount || 0,
    embeddingDimension: reports[0]?.indexDim || 0
  };
}

function markdown(report) {
  const before = report.baseline.summary;
  const after = report.candidate.summary;
  const rows = [
    '# ManaSearch production semantic-worker performance comparison',
    '',
    'Baseline worker: ' + report.baseline.workerRevision,
    'Candidate worker: ' + report.candidate.workerRevision,
    'Index SHA-256: ' + report.index.sha256,
    'Index: ' + report.index.count.toLocaleString() + ' ability documents × ' + report.index.dim + ' dimensions.',
    'Repetitions: ' + report.runsPerRevision + ' fresh worker instances per revision.',
    '',
    '## Performance',
    '',
    '| Measure | Baseline median | Candidate median | Improvement |',
    '|---|---:|---:|---:|---:|',
    '| Worker index hydration | ' + round(before.medianIndexLoadMs) + ' ms | ' + round(after.medianIndexLoadMs) + ' ms | ' + round(improvement(before.medianIndexLoadMs, after.medianIndexLoadMs)) + '% |',
    '| Four full-index semantic queries | ' + round(before.medianFourQuerySetMs) + ' ms | ' + round(after.medianFourQuerySetMs) + ' ms | ' + round(improvement(before.medianFourQuerySetMs, after.medianFourQuerySetMs)) + '% |',
    '| Four queries batched (candidate only) | — | ' + round(after.medianBatchQuerySetMs) + ' ms | — |',
    '| Candidate single-query set → batched set | ' + round(after.medianFourQuerySetMs) + ' ms | ' + round(after.medianBatchQuerySetMs) + ' ms | ' + round(improvement(after.medianFourQuerySetMs, after.medianBatchQuerySetMs)) + '% |',
    '| Average time per independent query | ' + round(before.medianMsPerQuery) + ' ms | ' + round(after.medianMsPerQuery) + ' ms | ' + round(improvement(before.medianMsPerQuery, after.medianMsPerQuery)) + '% |',
    '| Scanned rows per second | ' + round(before.medianRowsPerSecond) + ' | ' + round(after.medianRowsPerSecond) + ' | ' + round(improvement(before.medianRowsPerSecond, after.medianRowsPerSecond)) + '% |',
    '',
    '## Correctness',
    '',
    'Independent worker result equivalence: **' + (report.correctness.passed ? 'PASS' : 'FAIL') + '**',
    '',
    'Candidate batch-vs-single equivalence: **' + (report.correctness.batchEquivalencePassed ? 'PASS' : 'FAIL') + '**',
    '',
    'All four source cards were chosen deterministically from the real multi-ability index. Result names, order, IDs, and similarity values were compared exactly for every measured run.',
    '',
    '## Run data',
    '',
    '| Revision | Run | Hydration | Four queries | Batched query set |',
    '|---|---:|---:|---:|---:|'
  ];
  for (const item of report.baseline.runs) rows.push('| Baseline | ' + item.repetition + ' | ' + round(item.loadMs) + ' ms | ' + round(item.querySetMs) + ' ms | — |');
  for (const item of report.candidate.runs) rows.push('| Candidate | ' + item.repetition + ' | ' + round(item.loadMs) + ' ms | ' + round(item.querySetMs) + ' ms | ' + round(item.batchQuerySetMs) + ' ms |');
  return rows.join('\n') + '\n';
}

async function main() {
  const baselineIndex = inspectIndex(baselineRoot);
  const candidateIndex = inspectIndex(candidateRoot);
  if (baselineIndex.sha256 !== candidateIndex.sha256) {
    throw new Error('Baseline and candidate semantic-index.bin files differ; worker comparison would not be controlled.');
  }
  const baselineReports = [];
  const candidateReports = [];
  for (let repetition = 1; repetition <= runs; repetition++) {
    const order = repetition % 2
      ? [['baseline', baselineRoot], ['candidate', candidateRoot]]
      : [['candidate', candidateRoot], ['baseline', baselineRoot]];
    for (const entry of order) {
      const label = entry[0];
      const root = entry[1];
      const report = await runWorkerSide(root, label, repetition);
      (label === 'baseline' ? baselineReports : candidateReports).push(report);
    }
    const before = baselineReports[repetition - 1];
    const after = candidateReports[repetition - 1];
    if (JSON.stringify(before.queryResults) !== JSON.stringify(after.queryResults)) {
      throw new Error('Semantic-worker output mismatch in repetition ' + repetition + '.');
    }
    if (JSON.stringify(before.querySources) !== JSON.stringify(after.querySources)) {
      throw new Error('Semantic-worker source-query set mismatch in repetition ' + repetition + '.');
    }
  }

  const baselineSummary = summarize(baselineReports);
  const candidateSummary = summarize(candidateReports);
  const report = {
    schema: 'manasearch-semantic-worker-performance-comparison-v1',
    generatedAt: new Date().toISOString(),
    runsPerRevision: runs,
    index: baselineIndex,
    baseline: {
      workerRevision: 'e7cbd3f55ca7959c5484fa0507470a6dda12a0a5',
      summary: baselineSummary,
      runs: baselineReports
    },
    candidate: {
      workerRevision: process.env.GITHUB_SHA || 'pull-request candidate',
      summary: candidateSummary,
      runs: candidateReports
    },
    speedImprovementPercent: {
      hydration: round(improvement(baselineSummary.medianIndexLoadMs, candidateSummary.medianIndexLoadMs)),
      fourQuerySet: round(improvement(baselineSummary.medianFourQuerySetMs, candidateSummary.medianFourQuerySetMs))
    },
    correctness: {
      passed: true,
      exactResultSets: true,
      exactOrdering: true,
      exactScores: true,
      batchEquivalencePassed: candidateReports.every(item => item.batchSupported && item.batchEquivalencePassed)
    }
  };
  if (!report.correctness.batchEquivalencePassed) {
    throw new Error('Candidate worker did not pass batched-versus-independent equivalence.');
  }
  report.batchingImprovementPercent = round(improvement(
    candidateSummary.medianFourQuerySetMs,
    candidateSummary.medianBatchQuerySetMs
  ));
  fs.writeFileSync(outputPath, JSON.stringify(report, null, 2) + '\n');
  fs.writeFileSync(markdownPath, markdown(report));
  console.log('\n===== SEMANTIC WORKER A/B SUMMARY =====');
  console.log('Index hydration: ' + round(baselineSummary.medianIndexLoadMs) + ' ms -> ' + round(candidateSummary.medianIndexLoadMs) + ' ms (' + report.speedImprovementPercent.hydration + '% improvement)');
  console.log('Four full-index queries: ' + round(baselineSummary.medianFourQuerySetMs) + ' ms -> ' + round(candidateSummary.medianFourQuerySetMs) + ' ms (' + report.speedImprovementPercent.fourQuerySet + '% improvement)');
  console.log('Baseline/candidate result equivalence: PASS');
  console.log('Candidate single-query set: ' + round(candidateSummary.medianFourQuerySetMs) + ' ms');
  console.log('Candidate batched query set: ' + round(candidateSummary.medianBatchQuerySetMs) + ' ms (' + report.batchingImprovementPercent + '% improvement)');
  console.log('Batch result equivalence: PASS');
  console.log('Reports: ' + outputPath + ' and ' + markdownPath);
}
main().catch(error => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});

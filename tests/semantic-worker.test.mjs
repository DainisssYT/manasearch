import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

test('semantic worker ranks unique cards, not duplicate ability rows', async () => {
  const source = await readFile(new URL('../semantic-search-worker.js', import.meta.url), 'utf8');
  const messages = [];
  const self = { postMessage(message) { messages.push(message); } };
  vm.runInNewContext(source, { self, console });

  const names = Array.from({ length: 45 }, () => 'Ability-heavy card');
  names.push('Closest distinct card', 'Second distinct card');
  const normalizedNames = names.map(name => name.toLowerCase());
  const vectors = new Int8Array(names.length * 2);
  const norms = new Float32Array(names.length);
  for (let i = 0; i < 45; i++) {
    vectors[i * 2] = 127;
    norms[i] = 127 * 127;
  }
  vectors[90] = 110;
  vectors[91] = 60;
  norms[45] = 110 * 110 + 60 * 60;
  vectors[92] = 100;
  vectors[93] = 80;
  norms[46] = 100 * 100 + 80 * 80;

  await self.onmessage({ data: {
    type: 'init',
    dim: 2,
    chunks: [{
      names,
      normalizedNames,
      ids: [],
      buffer: vectors.buffer,
      normBuffer: norms.buffer,
      count: names.length
    }]
  } });
  await self.onmessage({ data: {
    type: 'query',
    queryBuffer: Float32Array.from([127, 0]).buffer,
    limit: 2,
    minSimilarity: 0.2,
    baseline: 0.3,
    generation: 1
  } });

  const result = messages.find(message => message.type === 'result');
  assert.ok(result, JSON.stringify(messages));
  assert.deepEqual(Array.from(result.results, item => item.name), [
    'Ability-heavy card',
    'Closest distinct card'
  ]);
});

test('semantic baseline calibration samples across the entire ability index', async () => {
  const source = await readFile(new URL('../semantic-search-worker.js', import.meta.url), 'utf8');
  const messages = [];
  const self = { postMessage(message) { messages.push(message); } };
  vm.runInNewContext(source + '\nself.__calibrateSemanticBaseline = calibrateSemanticBaseline;', { self, console });

  const count = 1200;
  const dim = 2;
  const vectors = new Int8Array(count * dim);
  const norms = new Float32Array(count);
  // The first 96 rows deliberately look identical (the failure mode in the old sampler).
  for (let i = 0; i < 96; i++) {
    vectors[i * dim] = 127;
    norms[i] = 127 * 127;
  }
  // The rest of the index has varied vectors, so a corpus-wide background estimate is lower.
  for (let i = 96; i < count; i++) {
    const mode = i % 3;
    vectors[i * dim] = mode === 0 ? 127 : 0;
    vectors[i * dim + 1] = mode === 1 ? 127 : (mode === 2 ? 127 : 0);
    norms[i] = vectors[i * dim] ** 2 + vectors[i * dim + 1] ** 2;
  }

  const calibrated = self.__calibrateSemanticBaseline(vectors, count, dim, norms);
  assert.ok(calibrated < 0.52, 'baseline should not be pinned by the first 96 duplicate-like rows');
});


test('semantic bounded top-K matches exhaustive stable ranking across chunks and duplicate ability rows', async () => {
  const source = await readFile(new URL('../semantic-search-worker.js', import.meta.url), 'utf8');
  const messages = [];
  const self = { postMessage(message) { messages.push(message); } };
  vm.runInNewContext(source, { self, console });

  const dim = 3;
  const totalRows = 360;
  const ranges = [[0, 119], [119, 238], [238, 360]];
  const chunks = [];
  const referenceRows = [];

  for (const [start, end] of ranges) {
    const names = [];
    const normalizedNames = [];
    const ids = [];
    const vectors = new Int8Array((end - start) * dim);
    const norms = new Float32Array(end - start);
    for (let globalIndex = start; globalIndex < end; globalIndex++) {
      const row = globalIndex - start;
      const cardIndex = Math.floor(globalIndex / 4);
      const abilityIndex = globalIndex % 4;
      const name = `Card ${String(cardIndex).padStart(3, '0')}`;
      names.push(name);
      normalizedNames.push(name.toLowerCase());
      ids.push(`oracle-${cardIndex}`);

      // Three distinct cards deliberately share an exact vector to exercise stable ties.
      const tied = [3, 20, 37].includes(cardIndex);
      const x = tied ? 90 : 30 + ((cardIndex * 17 + abilityIndex * 13) % 98);
      const y = tied ? 60 : (cardIndex * 19 + abilityIndex * 7) % 105;
      const z = tied ? 0 : (cardIndex * 23 + abilityIndex * 11) % 80;
      const offset = row * dim;
      vectors[offset] = x;
      vectors[offset + 1] = y;
      vectors[offset + 2] = z;
      norms[row] = x * x + y * y + z * z;
      referenceRows.push({
        name, normalizedName: name.toLowerCase(), id: `oracle-${cardIndex}`,
        x, y, z, normSquared: norms[row]
      });
    }
    chunks.push({
      names, normalizedNames, ids,
      buffer: vectors.buffer, byteOffset: 0, byteLength: vectors.byteLength,
      normBuffer: norms.buffer, count: end - start
    });
  }

  await self.onmessage({ data: { type: 'init', dim, chunks } });
  const limit = 17;
  const minSimilarity = 0.25;
  const baseline = 0.05;
  const query = Float32Array.from([127, 0, 0]);
  await self.onmessage({ data: {
    type: 'query',
    queryBuffer: query.buffer,
    limit,
    minSimilarity,
    baseline,
    generation: 1
  } });

  const bestByCard = new Map();
  const queryInverseNorm = 1 / Math.sqrt(127 * 127);
  for (const row of referenceRows) {
    const inverseNorm = Math.fround(1 / Math.sqrt(row.normSquared));
    const dot = 127 * row.x;
    const rawCos = dot * queryInverseNorm * inverseNorm;
    const similarity = Math.max(0, Math.min(1, (rawCos - baseline) / Math.max(0.05, 1 - baseline)));
    if (similarity < minSimilarity) continue;
    const previous = bestByCard.get(row.normalizedName);
    if (!previous || similarity > previous.similarity) {
      bestByCard.set(row.normalizedName, { name: row.name, id: row.id, similarity });
    }
  }
  const expected = Array.from(bestByCard.values())
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit)
    .map(item => [item.name, item.id, item.similarity]);

  const result = messages.find(message => message.type === 'result');
  assert.ok(result, JSON.stringify(messages));
  const actual = Array.from(result.results, item => {
    assert.equal(Object.prototype.hasOwnProperty.call(item, 'firstSeenOrdinal'), false);
    return [item.name, item.id, item.similarity];
  });
  assert.deepEqual(actual, expected);
});


test('batched semantic scan equals independent scans for all query views', async () => {
  const source = await readFile(new URL('../semantic-search-worker.js', import.meta.url), 'utf8');
  const dim = 4;
  const makeChunks = () => {
    const ranges = [[0, 23], [23, 57], [57, 91]];
    const chunks = [];
    for (const [start, end] of ranges) {
      const names = [], normalizedNames = [], ids = [];
      const vectors = new Int8Array((end - start) * dim);
      const norms = new Float32Array(end - start);
      for (let globalIndex = start; globalIndex < end; globalIndex++) {
        const row = globalIndex - start;
        const cardIndex = Math.floor(globalIndex / 3);
        const ability = globalIndex % 3;
        const name = 'Batch card ' + String(cardIndex).padStart(2, '0');
        names.push(name);
        normalizedNames.push(name.toLowerCase());
        ids.push('batch-' + cardIndex);
        const values = [
          10 + ((cardIndex * 13 + ability * 17) % 115),
          5 + ((cardIndex * 19 + ability * 11) % 120),
          3 + ((cardIndex * 7 + ability * 23) % 100),
          2 + ((cardIndex * 29 + ability * 5) % 90)
        ];
        for (let j = 0; j < dim; j++) vectors[row * dim + j] = values[j];
        norms[row] = values.reduce((sum, value) => sum + value * value, 0);
      }
      chunks.push({
        names, normalizedNames, ids, count: end - start,
        buffer: vectors.buffer, byteOffset: 0, byteLength: vectors.byteLength,
        normBuffer: norms.buffer
      });
    }
    return chunks;
  };
  const makeWorker = () => {
    const messages = [];
    const self = { postMessage(message) { messages.push(message); } };
    vm.runInNewContext(source, { self, console });
    return { self, messages };
  };
  const configs = [
    { query: [127, 0, 0, 0], limit: 13, minSimilarity: 0.28, baseline: 0.05 },
    { query: [0, 127, 0, 0], limit: 19, minSimilarity: 0.32, baseline: 0.12 },
    { query: [30, 45, 80, 110], limit: 11, minSimilarity: 0.25, baseline: 0.08 }
  ];

  const batchWorker = makeWorker();
  await batchWorker.self.onmessage({ data: { type: 'init', dim, chunks: makeChunks() } });
  await batchWorker.self.onmessage({ data: {
    type: 'query-batch',
    excludeKey: 'batch card 04',
    generation: 1,
    queries: configs.map(config => ({
      queryBuffer: Float32Array.from(config.query).buffer,
      limit: config.limit,
      minSimilarity: config.minSimilarity,
      baseline: config.baseline
    }))
  } });
  const batchResult = batchWorker.messages.find(message => message.type === 'result' && Array.isArray(message.resultsByQuery));
  assert.ok(batchResult, JSON.stringify(batchWorker.messages));

  for (let queryIndex = 0; queryIndex < configs.length; queryIndex++) {
    const singleWorker = makeWorker();
    await singleWorker.self.onmessage({ data: { type: 'init', dim, chunks: makeChunks() } });
    const config = configs[queryIndex];
    await singleWorker.self.onmessage({ data: {
      type: 'query',
      queryBuffer: Float32Array.from(config.query).buffer,
      excludeKey: 'batch card 04',
      limit: config.limit,
      minSimilarity: config.minSimilarity,
      baseline: config.baseline,
      generation: 1
    } });
    const singleResult = singleWorker.messages.find(message => message.type === 'result');
    assert.ok(singleResult, JSON.stringify(singleWorker.messages));
    const normalizeRows = rows => Array.from(rows, item => [
      String(item.name), item.id ?? null, Number(item.similarity)
    ]);
    assert.deepEqual(
      normalizeRows(batchResult.resultsByQuery[queryIndex]),
      normalizeRows(singleResult.results)
    );
  }
});


test('semantic index worker retains a zero-copy vector view and transfers one independent copy', async () => {
  const source = await readFile(new URL('../semantic-search-worker.js', import.meta.url), 'utf8');
  const dim = 4;
  const names = ['Alpha Card', 'Beta Card', 'Gamma Card', 'Delta Card'];
  const encoder = new TextEncoder();
  const encodedNames = names.map(name => encoder.encode(name));
  const namesBytes = encodedNames.reduce((sum, bytes) => sum + 2 + bytes.length, 0);
  const vectorsBytes = names.length * dim;
  const namesEnd = 32 + namesBytes;
  const buffer = new ArrayBuffer(namesEnd + vectorsBytes);
  const bytes = new Uint8Array(buffer);
  bytes.set(encoder.encode('MSIDX1'), 0);
  const header = new DataView(buffer);
  header.setUint32(8, 1, true);
  header.setUint32(12, dim, true);
  header.setUint32(16, names.length, true);
  header.setUint32(20, namesBytes, true);
  header.setUint32(24, vectorsBytes, true);

  let cursor = 32;
  for (const encoded of encodedNames) {
    header.setUint16(cursor, encoded.length, true);
    cursor += 2;
    bytes.set(encoded, cursor);
    cursor += encoded.length;
  }
  assert.equal(cursor, namesEnd);

  const expectedVectors = [
    127, 0, 0, 0,
    0, 127, 0, 0,
    0, 0, 127, 0,
    0, 0, 0, 127
  ];
  bytes.set(expectedVectors, namesEnd);

  const messages = [];
  const self = {
    location: { href: 'https://example.test/semantic-search-worker.js' },
    postMessage(message, transfer = []) {
      messages.push(structuredClone(message, { transfer }));
    }
  };
  const fetch = async () => ({
    ok: true,
    arrayBuffer: async () => buffer
  });
  const sandbox = {
    self,
    fetch,
    AbortController: null,
    TextDecoder,
    TextEncoder,
    URL,
    ArrayBuffer,
    Uint8Array,
    Int8Array,
    Float32Array,
    DataView,
    structuredClone,
    console
  };
  vm.runInNewContext(
    source + '\nself.__readRetainedSemanticVectors = () => indexChunks[0].vectors;',
    sandbox
  );

  await self.onmessage({ data: {
    type: 'load-semantic-index',
    requestId: 7,
    url: 'https://example.test/semantic-index.bin',
    timeoutMs: 1000,
    cacheMode: 'force-cache'
  } });

  const ready = messages.find(message => message.type === 'semantic-ready');
  assert.ok(ready, JSON.stringify(messages));
  const retained = vm.runInNewContext('self.__readRetainedSemanticVectors()', sandbox);
  assert.equal(retained.buffer, buffer, 'worker vectors must remain a view into the fetched file buffer');
  assert.equal(retained.byteOffset, namesEnd, 'worker vector view must begin after the card-name table');
  assert.equal(retained.byteLength, vectorsBytes);
  assert.notEqual(ready.vectorBuffer, buffer, 'the page still receives its own transferable vector copy');
  assert.equal(ready.vectorBuffer.byteLength, vectorsBytes);
  assert.deepEqual(Array.from(new Uint8Array(ready.vectorBuffer)), expectedVectors);
});

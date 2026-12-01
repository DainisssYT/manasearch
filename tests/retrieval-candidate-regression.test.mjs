import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

function makeChunk(rows) {
  const names = rows.map(row => row.name);
  const vectors = Int8Array.from(rows.flatMap(row => row.vector));
  const norms = Float32Array.from(rows.map(row =>
    row.vector.reduce((sum, value) => sum + value * value, 0)
  ));
  return {
    names,
    normalizedNames: names.map(name => name.toLowerCase()),
    ids: [],
    buffer: vectors.buffer,
    byteLength: vectors.byteLength,
    normBuffer: norms.buffer,
    count: names.length
  };
}

test('semantic worker deduplicates the same card across index chunks before applying the candidate limit', async () => {
  const source = await readFile(new URL('../semantic-search-worker.js', import.meta.url), 'utf8');
  const messages = [];
  const self = { postMessage(message) { messages.push(message); } };
  vm.runInNewContext(source, { self, console });

  await self.onmessage({ data: {
    type: 'init',
    dim: 2,
    chunks: [
      makeChunk([
        { name: 'Ability-rich card', vector: [127, 0] },
        { name: 'Ability-rich card', vector: [125, 12] },
        { name: 'Distinct candidate', vector: [110, 63] }
      ]),
      makeChunk([
        { name: 'Ability-rich card', vector: [126, 8] },
        { name: 'Another candidate', vector: [90, 90] }
      ])
    ]
  } });

  await self.onmessage({ data: {
    type: 'query',
    queryBuffer: Float32Array.from([127, 0]).buffer,
    limit: 3,
    minSimilarity: 0.2,
    baseline: 0,
    generation: 1
  } });

  const result = messages.find(message => message.type === 'result');
  assert.ok(result, 'worker should return a candidate result');
  assert.deepEqual(Array.from(result.results, item => item.name), [
    'Ability-rich card',
    'Distinct candidate',
    'Another candidate'
  ]);
  assert.equal(new Set(result.results.map(item => item.name.toLowerCase())).size, result.results.length,
    'the result limit must count unique normalized card names, not index rows');
});

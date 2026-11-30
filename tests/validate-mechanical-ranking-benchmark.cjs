#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const fixturePath = path.join(__dirname, 'fixtures', 'mtg-mechanical-ranking-benchmark.json');
const benchmark = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
const requiredFamilies = ['removal', 'counterspells', 'reanimation', 'mana-acceleration'];
const requiredLabels = ['same-mechanic', 'hard-negative'];
const requiredAxes = ['action', 'target', 'zone', 'restriction', 'cost', 'timing'];
const requiredSplits = ['development', 'held-out'];
const requiredHeldOutFamilies = ['removal', 'reanimation', 'mana-acceleration'];
const cards = new Map((benchmark.cards || []).map(card => [card.id, card]));
const cases = benchmark.cases || [];
const caseIds = new Set();
const labelCounts = Object.fromEntries(requiredLabels.map(label => [label, 0]));
const familyCounts = Object.fromEntries(requiredFamilies.map(family => [family, { cases: 0, positives: 0, negatives: 0 }]));
const axisCounts = Object.fromEntries(requiredAxes.map(axis => [axis, 0]));
const splitCounts = Object.fromEntries(requiredSplits.map(split => [split, 0]));

assert.equal(benchmark.schemaVersion, 1, 'unsupported mechanical-ranking benchmark schema');
assert.ok(benchmark.title && benchmark.description, 'benchmark title and description are required');
assert.deepEqual((benchmark.labels || []).map(label => label.id).sort(), requiredLabels.slice().sort(),
  'the fixture must define each mechanical-ranking label exactly once');
assert.deepEqual((benchmark.contrastAxes || []).slice().sort(), requiredAxes.slice().sort(),
  'the fixture must define all supported hard-negative contrast axes exactly once');
assert.deepEqual((benchmark.splits || []).map(split => split.id).sort(), requiredSplits.slice().sort(),
  'the fixture must define development and held-out splits exactly once');
assert.ok(benchmark.splits.every(split => split.meaning), 'each benchmark split needs a definition');
assert.ok(cards.size >= 20, 'mechanical benchmark must contain a useful standalone card catalog');
assert.equal(cards.size, (benchmark.cards || []).length, 'card IDs must be unique');

for (const card of cards.values()) {
  assert.ok(card.name && card.typeLine && card.oracleText && card.sourceUrl, card.id + ' is missing card metadata or source URL');
  assert.match(card.sourceUrl, /^https:\/\/scryfall\.com\/search\?q=/, card.id + ' must link to an exact-name card lookup');
}
assert.ok(cases.length >= 8, 'mechanical-ranking benchmark requires at least eight cases');
for (const family of requiredFamilies) {
  assert.ok(cases.filter(item => item.family === family).length >= 2, family + ' requires at least two cases');
}

for (const item of cases) {
  assert.ok(item.id && item.query && item.rationale && item.orderingRationale, 'case metadata and ordering rationale are required');
  assert.ok(requiredFamilies.includes(item.family), item.id + ' has an unsupported mechanic family');
  assert.ok(requiredSplits.includes(item.split), item.id + ' must declare development or held-out split');
  splitCounts[item.split]++;
  assert.ok(!caseIds.has(item.id), 'case IDs must be unique: ' + item.id);
  caseIds.add(item.id);
  assert.ok(cards.has(item.sourceCardId), item.id + ' references a missing source card');
  assert.equal(item.candidates.length, 4, item.id + ' must contain exactly four candidates');
  const candidateIds = new Set();
  const candidateLabels = [];
  for (const candidate of item.candidates) {
    assert.ok(cards.has(candidate.cardId), item.id + ' references a missing candidate card: ' + candidate.cardId);
    assert.notEqual(candidate.cardId, item.sourceCardId, item.id + ' includes its source as a candidate');
    assert.ok(!candidateIds.has(candidate.cardId), item.id + ' repeats candidate ' + candidate.cardId);
    candidateIds.add(candidate.cardId);
    assert.ok(requiredLabels.includes(candidate.label), item.id + ' has an invalid label');
    assert.ok(candidate.rationale && candidate.rationale.length >= 30, item.id + '/' + candidate.cardId + ' needs a substantive rationale');
    assert.ok(Number.isInteger(candidate.expectedRank) && candidate.expectedRank >= 1 && candidate.expectedRank <= 4,
      item.id + '/' + candidate.cardId + ' has an invalid expected rank');
    candidateLabels.push(candidate.label);
    labelCounts[candidate.label]++;
    familyCounts[item.family][candidate.label === 'same-mechanic' ? 'positives' : 'negatives']++;

    assert.ok(Array.isArray(candidate.contrastAxes), item.id + '/' + candidate.cardId + ' needs a contrastAxes array');
    for (const axis of candidate.contrastAxes) {
      assert.ok(requiredAxes.includes(axis), item.id + '/' + candidate.cardId + ' uses unsupported contrast axis ' + axis);
    }
    if (candidate.label === 'hard-negative') {
      assert.ok(candidate.contrastAxes.length > 0, item.id + '/' + candidate.cardId + ' hard negative must name at least one contrast axis');
      for (const axis of new Set(candidate.contrastAxes)) axisCounts[axis]++;
    }
  }

  assert.equal(candidateLabels.filter(label => label === 'same-mechanic').length, 2, item.id + ' needs two same-mechanic positives');
  assert.equal(candidateLabels.filter(label => label === 'hard-negative').length, 2, item.id + ' needs two hard negatives');
  assert.deepEqual(candidateLabels.slice().sort(),
    ['hard-negative', 'hard-negative', 'same-mechanic', 'same-mechanic'],
    item.id + ' must keep a 2:2 label balance');

  const sortedByRank = item.candidates.slice().sort((a, b) => a.expectedRank - b.expectedRank);
  assert.deepEqual(sortedByRank.map(candidate => candidate.expectedRank), [1, 2, 3, 4],
    item.id + ' expected ranks must be unique and contiguous');
  assert.deepEqual(item.expectedOrder, sortedByRank.map(candidate => candidate.cardId),
    item.id + ' expectedOrder must agree with candidate expectedRank values');
  assert.ok(sortedByRank.slice(0, 2).every(candidate => candidate.label === 'same-mechanic'),
    item.id + ' must rank both same-mechanic positives ahead of hard negatives');
  assert.ok(sortedByRank.slice(2).every(candidate => candidate.label === 'hard-negative'),
    item.id + ' must rank both hard negatives after positives');
  familyCounts[item.family].cases++;
}

assert.deepEqual(labelCounts, {
  'same-mechanic': cases.length * 2,
  'hard-negative': cases.length * 2
}, 'overall labels must be exactly balanced');
for (const family of requiredFamilies) {
  assert.ok(familyCounts[family].positives > 0 && familyCounts[family].negatives > 0,
    family + ' must contain both labels');
}
for (const axis of requiredAxes) {
  assert.ok(axisCounts[axis] > 0, 'hard negatives must cover the ' + axis + ' contrast axis');
}

const developmentCardIds = new Set(cases
  .filter(item => item.split === 'development')
  .flatMap(item => [item.sourceCardId, ...item.candidates.map(candidate => candidate.cardId)]));
const heldOutCases = cases.filter(item => item.split === 'held-out');
const heldOutCardIds = heldOutCases.flatMap(item => [item.sourceCardId, ...item.candidates.map(candidate => candidate.cardId)]);
assert.equal(splitCounts.development, 9, 'the original development set must remain nine cases');
assert.equal(splitCounts['held-out'], 3, 'the held-out set must contain exactly three new cases');
assert.deepEqual(Array.from(new Set(heldOutCases.map(item => item.family))).sort(),
  requiredHeldOutFamilies.slice().sort(), 'held-out cases must cover removal, reanimation, and mana acceleration');
assert.equal(new Set(heldOutCardIds).size, heldOutCardIds.length,
  'held-out source and candidate cards must be unique across held-out cases');
for (const cardId of heldOutCardIds) {
  assert.ok(!developmentCardIds.has(cardId), 'held-out card must not appear in development cases: ' + cardId);
}

console.log('Mechanical ranking benchmark validation passed.');
console.log('Cases by split: ' + requiredSplits.map(split => split + ' ' + splitCounts[split]).join(' | '));
console.log('Cases by family: ' + requiredFamilies.map(family => family + ' ' + familyCounts[family].cases).join(' | '));
console.log('Candidates: ' + (cases.length * 4) + ' (' + labelCounts['same-mechanic'] + ' same-mechanic, ' + labelCounts['hard-negative'] + ' hard-negative; 50/50).');
console.log('Hard-negative contrast axes: ' + requiredAxes.map(axis => axis + ' ' + axisCounts[axis]).join(' | '));
console.log('Expected ordering by case:');
for (const item of cases) {
  const names = item.expectedOrder.map((id, index) => (index + 1) + '. ' + cards.get(id).name);
  console.log('  ' + item.id + ': ' + names.join(' > '));
}

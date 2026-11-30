#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const fixturePath = path.join(__dirname, 'fixtures', 'mtg-card-selection-benchmark.json');
const benchmark = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
const requiredSplits = ['development', 'held-out'];
const requiredLabels = ['card-selection', 'hard-negative'];
const requiredNegativeKinds = ['raw-draw', 'mill', 'graveyard-recursion'];
const cards = new Map((benchmark.cards || []).map(card => [card.id, card]));
const cases = benchmark.cases || [];
const caseIds = new Set();
const splitCounts = Object.fromEntries(requiredSplits.map(split => [split, 0]));
const perSplit = Object.fromEntries(requiredSplits.map(split => [split, {
  labels: Object.fromEntries(requiredLabels.map(label => [label, 0])),
  negativeKinds: Object.fromEntries(requiredNegativeKinds.map(kind => [kind, 0])),
  cardIds: new Set()
}]));

assert.equal(benchmark.schemaVersion, 1, 'unsupported card-selection benchmark schema');
assert.ok(benchmark.title && benchmark.purpose && benchmark.selectionDefinition,
  'benchmark title, purpose, and selection definition are required');
assert.deepEqual((benchmark.splits || []).map(split => split.id).sort(), requiredSplits.slice().sort(),
  'development and held-out splits must be defined exactly once');
assert.ok(benchmark.splits.every(split => split.meaning), 'each split requires a definition');
assert.deepEqual((benchmark.labels || []).map(label => label.id).sort(), requiredLabels.slice().sort(),
  'card-selection and hard-negative labels must be defined exactly once');
assert.ok(benchmark.labels.every(label => label.meaning), 'each label requires a definition');
assert.deepEqual((benchmark.hardNegativeKinds || []).map(kind => kind.id).sort(),
  requiredNegativeKinds.slice().sort(), 'raw-draw, mill, and graveyard-recursion negative kinds must be defined exactly once');
assert.ok(benchmark.hardNegativeKinds.every(kind => kind.meaning), 'each hard-negative kind requires a definition');
assert.equal(benchmark.evaluationContract?.positiveLabel, 'card-selection', 'evaluation contract must expose the positive label');
assert.equal(benchmark.evaluationContract?.negativeLabel, 'hard-negative', 'evaluation contract must expose the negative label');
assert.equal(benchmark.evaluationContract?.holdoutSplit, 'held-out', 'evaluation contract must identify the held-out split');
assert.equal(benchmark.evaluationContract?.unit, 'one source-card/candidate-card pair',
  'evaluation contract must be pairwise so an external scorer can consume it');
assert.ok(Array.isArray(benchmark.cards) && cards.size === benchmark.cards.length,
  'card records must exist and have unique IDs');
assert.equal(cards.size, 28, 'benchmark must keep its curated 28-card catalog');
for (const card of cards.values()) {
  assert.ok(card.name && card.typeLine && card.oracleText && card.sourceUrl,
    card.id + ' is missing card metadata or its reference URL');
  assert.match(card.sourceUrl, /^https:\/\/scryfall\.com\/search\?q=/,
    card.id + ' must have an exact-name Scryfall lookup URL');
}

assert.equal(cases.length, 4, 'benchmark must contain two development and two held-out cases');
assert.equal(new Set(cases.map(item => item.id)).size, cases.length, 'case IDs must be unique');

for (const item of cases) {
  assert.ok(item.id && item.queryGoal && item.selectionMethod && item.rationale,
    'each case requires an ID, query goal, selection method, and rationale');
  assert.ok(requiredSplits.includes(item.split), item.id + ' has an unsupported split');
  assert.ok(cards.has(item.sourceCardId), item.id + ' references a missing source card');
  assert.ok(Array.isArray(item.candidates) && item.candidates.length === 6,
    item.id + ' must contain exactly six source/candidate pairs');
  assert.ok(!caseIds.has(item.id), 'duplicate case ID: ' + item.id);
  caseIds.add(item.id);
  splitCounts[item.split]++;

  const localIds = [item.sourceCardId];
  const seenCandidates = new Set();
  const labels = [];
  const negativeKinds = [];
  for (const candidate of item.candidates) {
    assert.ok(cards.has(candidate.cardId), item.id + ' references a missing candidate card: ' + candidate.cardId);
    assert.notEqual(candidate.cardId, item.sourceCardId, item.id + ' compares its source card to itself');
    assert.ok(!seenCandidates.has(candidate.cardId), item.id + ' repeats candidate ' + candidate.cardId);
    seenCandidates.add(candidate.cardId);
    localIds.push(candidate.cardId);
    assert.ok(requiredLabels.includes(candidate.label), item.id + '/' + candidate.cardId + ' has an invalid label');
    assert.ok(candidate.rationale && candidate.rationale.trim().length >= 35,
      item.id + '/' + candidate.cardId + ' requires a substantive rationale');
    assert.ok(Number.isInteger(candidate.expectedRank) && candidate.expectedRank >= 1 && candidate.expectedRank <= 6,
      item.id + '/' + candidate.cardId + ' has an invalid expected rank');
    labels.push(candidate.label);

    if (candidate.label === 'card-selection') {
      assert.equal(candidate.negativeKind, null,
        item.id + '/' + candidate.cardId + ' positive candidate must not declare a negative kind');
      assert.ok(candidate.expectedRank <= 3,
        item.id + '/' + candidate.cardId + ' positive candidate must occupy an expected positive rank');
    } else {
      assert.ok(requiredNegativeKinds.includes(candidate.negativeKind),
        item.id + '/' + candidate.cardId + ' hard negative must identify raw-draw, mill, or graveyard-recursion');
      assert.ok(candidate.expectedRank >= 4,
        item.id + '/' + candidate.cardId + ' hard negative must rank below the positives');
      negativeKinds.push(candidate.negativeKind);
      perSplit[item.split].negativeKinds[candidate.negativeKind]++;
    }
    perSplit[item.split].labels[candidate.label]++;
  }

  assert.equal(new Set(localIds).size, localIds.length,
    item.id + ' must not reuse a source or candidate card within its case');
  assert.deepEqual(labels.slice().sort(), ['card-selection', 'card-selection', 'card-selection',
    'hard-negative', 'hard-negative', 'hard-negative'].sort(),
    item.id + ' must have exactly three positives and three hard negatives');
  assert.deepEqual(negativeKinds.slice().sort(), requiredNegativeKinds.slice().sort(),
    item.id + ' must include one hard negative for each required negative kind');

  const ranked = item.candidates.slice().sort((a, b) => a.expectedRank - b.expectedRank);
  assert.deepEqual(ranked.map(candidate => candidate.expectedRank), [1, 2, 3, 4, 5, 6],
    item.id + ' expected ranks must be unique and contiguous');
  assert.deepEqual((item.expectedOrder || []), ranked.map(candidate => candidate.cardId),
    item.id + ' expectedOrder must agree with expectedRank');
  assert.ok(ranked.slice(0, 3).every(candidate => candidate.label === 'card-selection'),
    item.id + ' expected order must rank positives before all hard negatives');
  assert.ok(ranked.slice(3).every(candidate => candidate.label === 'hard-negative'),
    item.id + ' expected order must keep all hard negatives below positives');

  for (const cardId of localIds) perSplit[item.split].cardIds.add(cardId);
}

for (const split of requiredSplits) {
  assert.equal(splitCounts[split], 2, split + ' must contain exactly two cases');
  assert.equal(perSplit[split].labels['card-selection'], 6,
    split + ' must contain six positive card-selection examples');
  assert.equal(perSplit[split].labels['hard-negative'], 6,
    split + ' must contain six hard negatives');
  for (const kind of requiredNegativeKinds) {
    assert.equal(perSplit[split].negativeKinds[kind], 2,
      split + ' must contain two ' + kind + ' hard negatives');
  }
}

const developmentCardIds = perSplit.development.cardIds;
for (const cardId of perSplit['held-out'].cardIds) {
  assert.ok(!developmentCardIds.has(cardId),
    'held-out card must not appear in development cases: ' + cardId);
}

assert.equal(cards.size, perSplit.development.cardIds.size + perSplit['held-out'].cardIds.size,
  'all catalogued cards must belong to exactly one split');

console.log('Card-selection benchmark validation passed.');
console.log('Cases by split: development ' + splitCounts.development + ' | held-out ' + splitCounts['held-out']);
console.log('Pairs by split: ' + requiredSplits.map(split =>
  split + ' ' + (perSplit[split].labels['card-selection'] + perSplit[split].labels['hard-negative'])
).join(' | '));
console.log('Label counts by split: ' + JSON.stringify(Object.fromEntries(requiredSplits.map(split => [split, perSplit[split].labels]))));
console.log('Hard-negative kinds by split: ' + JSON.stringify(Object.fromEntries(requiredSplits.map(split => [split, perSplit[split].negativeKinds]))));
console.log('Held-out/development card overlap: 0');
for (const item of cases) {
  console.log('  ' + item.split + '/' + item.id + ': ' +
    item.candidates.slice().sort((a, b) => a.expectedRank - b.expectedRank)
      .map(candidate => candidate.expectedRank + '.' + cards.get(candidate.cardId).name + '[' + candidate.label +
        (candidate.negativeKind ? ':' + candidate.negativeKind : '') + ']')
      .join(' > '));
}

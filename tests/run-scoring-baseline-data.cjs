#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const baseline = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'mtg-scoring-baseline.json'), 'utf8'));
const mechanical = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'mtg-mechanical-benchmark.json'), 'utf8'));
const cards = new Map([...mechanical.cards, ...(baseline.additionalCards || [])].map(card => [card.id, card]));
const labels = (baseline.candidateLabels || []).map(label => label.id);
const expectedLabels = ['same-mechanic', 'same-role-different-mechanic', 'surface-similarity-only', 'poor-match'];
const requiredSplits = ['development', 'held-out'];
const developmentRoles = ['mana-acceleration', 'repeatable-card-advantage', 'token-production', 'sacrifice-outlet'];
const heldOutRoles = ['library-tutoring', 'protection', 'spell-cost-reduction'];
const allRoles = [...developmentRoles, ...heldOutRoles];
const scenarios = baseline.scenarios || [];
const labelCounts = Object.fromEntries(expectedLabels.map(label => [label, 0]));
const ids = new Set();

assert.deepEqual(labels.slice().sort(), expectedLabels.slice().sort(), 'all four candidate relevance labels must be defined exactly once');
assert.deepEqual((baseline.splits || []).map(split => split.id).sort(), requiredSplits.slice().sort(),
  'the fixture must define development and held-out splits exactly once');
assert.ok(baseline.splits.every(split => split.meaning), 'each split requires a definition');
assert.deepEqual((baseline.rolePairLabels || []).map(label => label.id).sort(), ['not-same-role', 'same-role'],
  'role-pair positive and hard-negative labels must be defined exactly once');
assert.ok((baseline.rolePairLabels || []).every(label => label.meaning), 'each role-pair label requires a definition');
assert.deepEqual((baseline.strategicRoles || []).map(role => role.id).sort(), allRoles.slice().sort(),
  'the fixture must define all six strategic-role families exactly once');
assert.ok((baseline.strategicRoles || []).every(role => role.meaning), 'each strategic-role family requires a definition');
assert.ok(scenarios.length >= 8, 'baseline requires at least eight scenarios');
assert.equal(new Set(scenarios.map(scenario => scenario.id)).size, scenarios.length, 'scenario IDs must be unique');

for (const scenario of scenarios) {
  assert.ok(scenario.id && scenario.name && scenario.sourceCardId && scenario.queryGoal, 'scenario metadata must be complete');
  assert.ok(['mechanic-equivalence', 'deck-role'].includes(scenario.intent), scenario.id + ' has an unsupported intent');
  assert.ok(requiredSplits.includes(scenario.split), scenario.id + ' must declare a benchmark split');
  assert.equal(scenario.split, 'development', scenario.id + ' four-class scenario must remain in development');
  assert.ok(cards.has(scenario.sourceCardId), scenario.id + ' references a missing source card');
  assert.equal((scenario.candidates || []).length, 4, scenario.id + ' must contain exactly four labeled candidates');
  const seen = new Set();
  for (const candidate of scenario.candidates) {
    assert.ok(cards.has(candidate.cardId), scenario.id + ' references a missing candidate: ' + candidate.cardId);
    assert.notEqual(candidate.cardId, scenario.sourceCardId, scenario.id + ' contains its source as a candidate');
    assert.ok(expectedLabels.includes(candidate.label), scenario.id + ' has an invalid candidate label');
    assert.ok(!seen.has(candidate.label), scenario.id + ' repeats candidate label ' + candidate.label);
    seen.add(candidate.label);
    labelCounts[candidate.label]++;
    ids.add(candidate.cardId);
  }
  assert.deepEqual([...seen].sort(), expectedLabels.slice().sort(), scenario.id + ' must include one candidate from each class');
}
assert.equal(scenarios.filter(scenario => scenario.intent === 'mechanic-equivalence').length, 4, 'expected four mechanic-focused scenarios');
assert.equal(scenarios.filter(scenario => scenario.intent === 'deck-role').length, 4, 'expected four deck-role-focused scenarios');
assert.deepEqual(labelCounts, Object.fromEntries(expectedLabels.map(label => [label, scenarios.length])), 'candidate classes must be exactly balanced');
const statControl = scenarios.some(scenario => {
  const source = cards.get(scenario.sourceCardId);
  const decoy = scenario.candidates.find(candidate => candidate.label === 'surface-similarity-only');
  const candidate = decoy ? cards.get(decoy.cardId) : null;
  return /\bcreature\b/i.test(source?.type_line || '') &&
    /\bcreature\b/i.test(candidate?.type_line || '') &&
    Number.isFinite(Number(source?.power)) && Number.isFinite(Number(source?.toughness)) &&
    Number.isFinite(Number(candidate?.power)) && Number.isFinite(Number(candidate?.toughness)) &&
    Number(source.power) === Number(candidate.power) && Number(source.toughness) === Number(candidate.toughness);
});

assert.ok(statControl, 'baseline must contain an explicit same-stat/different-mechanic decoy');

const rolePairs = baseline.rolePairs || [];
const rolePairIds = new Set();
const rolePairCounts = Object.fromEntries(allRoles.map(role => [role, { 'same-role': 0, 'not-same-role': 0 }]));
const rolePairSplitCounts = Object.fromEntries(requiredSplits.map(split => [split, 0]));
const rolePairCountsBySplit = Object.fromEntries(requiredSplits.map(split => [
  split,
  Object.fromEntries(allRoles.map(role => [role, { 'same-role': 0, 'not-same-role': 0 }]))
]));
assert.equal(rolePairs.length, 42, 'strategic-role benchmark must preserve 24 development pairs and add 18 held-out pairs');
const arcaneSignet = cards.get('arcane-signet');
assert.equal(arcaneSignet?.cmc, 2, 'Arcane Signet role fixture must retain its two-mana cost');
assert.equal(arcaneSignet?.mana_cost, '{2}', 'Arcane Signet role fixture must retain its generic two-mana cost');

for (const pair of rolePairs) {
  assert.ok(pair.id && pair.role && pair.sourceCardId && pair.candidateCardId && pair.rationale,
    'role pair metadata must be complete');
  assert.ok(allRoles.includes(pair.role), pair.id + ' uses an unsupported strategic role');
  assert.ok(requiredSplits.includes(pair.split), pair.id + ' must declare development or held-out split');
  assert.ok(['same-role', 'not-same-role'].includes(pair.label), pair.id + ' has an invalid role-pair label');
  assert.ok(pair.rationale.trim().length >= 35, pair.id + ' needs a short but substantive rationale');
  assert.ok(cards.has(pair.sourceCardId), pair.id + ' references a missing source card');
  assert.ok(cards.has(pair.candidateCardId), pair.id + ' references a missing candidate card');
  assert.notEqual(pair.sourceCardId, pair.candidateCardId, pair.id + ' compares a card to itself');
  assert.ok(!rolePairIds.has(pair.id), 'role pair IDs must be unique: ' + pair.id);
  rolePairIds.add(pair.id);
  rolePairCounts[pair.role][pair.label]++;
  rolePairSplitCounts[pair.split]++;
  rolePairCountsBySplit[pair.split][pair.role][pair.label]++;

  if (developmentRoles.includes(pair.role)) {
    assert.equal(pair.split, 'development', pair.id + ' established role family must stay in development');
  } else {
    assert.equal(pair.split, 'held-out', pair.id + ' new role family must stay held out');
  }
}

assert.equal(rolePairSplitCounts.development, 24, 'the original four role families must retain all 24 development pairs');
assert.equal(rolePairSplitCounts['held-out'], 18, 'the three held-out role families must contain eighteen pairs');

for (const role of developmentRoles) {
  assert.ok(rolePairCountsBySplit.development[role]['same-role'] >= 2,
    role + ' development set needs at least two positive role matches');
  assert.ok(rolePairCountsBySplit.development[role]['not-same-role'] >= 2,
    role + ' development set needs at least two hard negatives');
  assert.equal(rolePairCountsBySplit['held-out'][role]['same-role'], 0,
    role + ' must not leak into held-out role cases');
  assert.equal(rolePairCountsBySplit['held-out'][role]['not-same-role'], 0,
    role + ' must not leak into held-out role cases');
}

for (const role of heldOutRoles) {
  assert.equal(rolePairCountsBySplit['held-out'][role]['same-role'], 3,
    role + ' held-out set must contain exactly three positive alternatives');
  assert.equal(rolePairCountsBySplit['held-out'][role]['not-same-role'], 3,
    role + ' held-out set must contain exactly three hard negatives');
  assert.equal(rolePairCountsBySplit.development[role]['same-role'], 0,
    role + ' must not be added to development role cases');
  assert.equal(rolePairCountsBySplit.development[role]['not-same-role'], 0,
    role + ' must not be added to development role cases');
}

const developmentCardIds = new Set([
  ...scenarios.flatMap(scenario => [scenario.sourceCardId, ...scenario.candidates.map(candidate => candidate.cardId)]),
  ...rolePairs.filter(pair => pair.split === 'development')
    .flatMap(pair => [pair.sourceCardId, pair.candidateCardId])
]);
const heldOutPairs = rolePairs.filter(pair => pair.split === 'held-out');
const heldOutCardIds = new Set(heldOutPairs.flatMap(pair => [pair.sourceCardId, pair.candidateCardId]));
assert.equal(heldOutCardIds.size, 21,
  'held-out library-tutoring, protection and cost-reduction pairs must use twenty-one distinct card records');
for (const cardId of heldOutCardIds) {
  assert.ok(!developmentCardIds.has(cardId), 'held-out card must not appear in development scenarios or role pairs: ' + cardId);
  assert.ok((baseline.additionalCards || []).some(card => card.id === cardId),
    'held-out card must be explicitly catalogued in additionalCards: ' + cardId);
}
for (const cardId of heldOutCardIds) {
  const card = cards.get(cardId);
  assert.ok(card.name && card.type_line && card.oracle_text && card.source_url,
    cardId + ' is missing card metadata or a source reference');
}



console.log('Scoring baseline fixture: ' + scenarios.length + ' scenarios, ' + (scenarios.length * 4) + ' candidates.');
console.log('Balanced labels: ' + JSON.stringify(labelCounts));
console.log('Strategic-role pairs: ' + rolePairs.length + ' across ' + allRoles.length + ' roles.');
console.log('Role-pair split counts: ' + JSON.stringify(rolePairSplitCounts));
console.log('Role-pair label counts by split: ' + JSON.stringify(rolePairCountsBySplit));
console.log('Referenced cards: ' + (new Set([ ...scenarios.map(s => s.sourceCardId), ...ids, ...rolePairs.flatMap(pair => [pair.sourceCardId, pair.candidateCardId]) ])).size);

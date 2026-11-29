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
const scenarios = baseline.scenarios || [];
const labelCounts = Object.fromEntries(expectedLabels.map(label => [label, 0]));
const ids = new Set();

assert.deepEqual(labels.slice().sort(), expectedLabels.slice().sort(), 'all four candidate relevance labels must be defined exactly once');
assert.ok(scenarios.length >= 8, 'baseline requires at least eight scenarios');
assert.equal(new Set(scenarios.map(scenario => scenario.id)).size, scenarios.length, 'scenario IDs must be unique');

for (const scenario of scenarios) {
  assert.ok(scenario.id && scenario.name && scenario.sourceCardId && scenario.queryGoal, 'scenario metadata must be complete');
  assert.ok(['mechanic-equivalence', 'deck-role'].includes(scenario.intent), scenario.id + ' has an unsupported intent');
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

const requiredRoles = ['mana-acceleration', 'repeatable-card-advantage', 'token-production', 'sacrifice-outlet'];
const rolePairs = baseline.rolePairs || [];
const rolePairIds = new Set();
const rolePairCounts = Object.fromEntries(requiredRoles.map(role => [role, { 'same-role': 0, 'not-same-role': 0 }]));
assert.ok(rolePairs.length >= 16, 'strategic-role baseline requires at least sixteen manually labeled pairs');
const arcaneSignet = cards.get('arcane-signet');
assert.equal(arcaneSignet?.cmc, 2, 'Arcane Signet role fixture must retain its two-mana cost');
assert.equal(arcaneSignet?.mana_cost, '{2}', 'Arcane Signet role fixture must retain its generic two-mana cost');
for (const pair of rolePairs) {
  assert.ok(pair.id && pair.role && pair.sourceCardId && pair.candidateCardId && pair.rationale, 'role pair metadata must be complete');
  assert.ok(requiredRoles.includes(pair.role), pair.id + ' uses an unsupported strategic role');
  assert.ok(['same-role', 'not-same-role'].includes(pair.label), pair.id + ' has an invalid role-pair label');
  assert.ok(cards.has(pair.sourceCardId), pair.id + ' references a missing source card');
  assert.ok(cards.has(pair.candidateCardId), pair.id + ' references a missing candidate card');
  assert.notEqual(pair.sourceCardId, pair.candidateCardId, pair.id + ' compares a card to itself');
  assert.ok(!rolePairIds.has(pair.id), 'role pair IDs must be unique: ' + pair.id);
  rolePairIds.add(pair.id);
  rolePairCounts[pair.role][pair.label]++;
}
for (const role of requiredRoles) {
  assert.ok(rolePairCounts[role]['same-role'] >= 2, role + ' needs at least two positive role matches');
  assert.ok(rolePairCounts[role]['not-same-role'] >= 2, role + ' needs at least two negative controls');
}


console.log('Scoring baseline fixture: ' + scenarios.length + ' scenarios, ' + (scenarios.length * 4) + ' candidates.');
console.log('Balanced labels: ' + JSON.stringify(labelCounts));
console.log('Strategic-role pairs: ' + rolePairs.length + ' across ' + requiredRoles.length + ' roles.');
console.log('Role pair label counts: ' + JSON.stringify(rolePairCounts));
console.log('Referenced cards: ' + (new Set([ ...scenarios.map(s => s.sourceCardId), ...ids, ...rolePairs.flatMap(pair => [pair.sourceCardId, pair.candidateCardId]) ])).size);

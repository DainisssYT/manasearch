#!/usr/bin/env node
'use strict';

// Execute small, pure helpers copied verbatim from the production app source. The full scoring
// pipeline is exercised by tests/run-browser-regression.cjs in Chromium; this dependency-free
// runner ensures the new mechanical contrast and cadence-rank helpers can be executed locally.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const app = fs.readFileSync(path.resolve(__dirname, '..', 'app.js'), 'utf8');
function sliceBetween(startToken, endToken) {
  const start = app.indexOf(startToken);
  const end = app.indexOf(endToken, start + startToken.length);
  assert.ok(start >= 0 && end > start, `could not locate production source range ${startToken} .. ${endToken}`);
  return app.slice(start, end);
}
function extractFunction(name) {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `production function not found: ${name}`);
  const next = app.indexOf('\nfunction ', start + 10);
  assert.ok(next > start, `could not find boundary after ${name}`);
  return app.slice(start, next);
}
const cases = [];
function test(name, fn) {
  try { fn(); cases.push({ name, pass: true }); }
  catch (error) { cases.push({ name, pass: false, error: error.message }); }
}

test('production contrast classifier separates blink from exile removal', () => {
  const contrastBlock = sliceBetween('function getMechanicalContrastText(', 'function calculateMechanicalSimilarityDetailed(');
  const sandbox = { result: null };
  vm.runInNewContext(`
    const OPPOSITE_MECHANICS = new Set([
      'gain_life|lose_life','lose_life|gain_life','tap|untap','untap|tap',
      'draw|discard','discard|draw','gain_control|self_sacrifice','self_sacrifice|gain_control',
      'reanimate|mill','mill|reanimate'
    ]);
    ${contrastBlock}
    result = inferExplicitMechanicalContrast(
      [{raw:'Exile target creature'}, {raw:"return that card to the battlefield under its owner's control"}],
      [{raw:'Exile target creature'}]
    );
  `, sandbox);
  assert.equal(sandbox.result.kind, 'blink-vs-exile-removal');
});

test('production contrast classifier separates token multiplication from token creation', () => {
  const contrastBlock = sliceBetween('function getMechanicalContrastText(', 'function calculateMechanicalSimilarityDetailed(');
  const sandbox = { result: null };
  vm.runInNewContext(`
    const OPPOSITE_MECHANICS = new Set([]);
    ${contrastBlock}
    result = inferExplicitMechanicalContrast(
      [{raw:'If an effect would create one or more tokens under your control, it creates three times that many tokens instead.'}],
      [{raw:'Create three 1/1 green Saproling creature tokens.'}]
    );
  `, sandbox);
  assert.equal(sandbox.result.kind, 'token-multiplier-vs-token-creation');
});

test('production contrast classifier separates reanimation from graveyard-to-hand recursion', () => {
  const contrastBlock = sliceBetween('function getMechanicalContrastText(', 'function calculateMechanicalSimilarityDetailed(');
  const sandbox = { result: null };
  vm.runInNewContext(`
    const OPPOSITE_MECHANICS = new Set([]);
    ${contrastBlock}
    result = inferExplicitMechanicalContrast(
      [{raw:'Return target creature card from your graveyard to the battlefield.'}],
      [{raw:'Return target creature card from your graveyard to your hand.'}]
    );
  `, sandbox);
  assert.equal(sandbox.result.kind, 'reanimation-vs-graveyard-recursion');
});

test('compound real-card text still distinguishes battlefield reanimation from hand recursion', () => {
  const contrastBlock = sliceBetween('function getMechanicalContrastText(', 'function calculateMechanicalSimilarityDetailed(');
  const sandbox = { result: null };
  vm.runInNewContext(`
    const OPPOSITE_MECHANICS = new Set([]);
    ${contrastBlock}
    result = inferExplicitMechanicalContrast(
      [{raw:'Put target creature card from a graveyard onto the battlefield under your control. You lose life equal to its mana value.'}],
      [{raw:'When this creature enters, you may return target card from your graveyard to your hand.'}]
    );
  `, sandbox);
  assert.equal(sandbox.result.kind, 'reanimation-vs-graveyard-recursion');
});

test('production cadence rank factor strongly downranks one-shot substitutes without excluding them', () => {
  const penaltyStart = app.indexOf('const SOURCE_ACQUISITION_CADENCE_RANKING_PENALTY');
  const scoreBatch = app.indexOf('async function scoreCardBatch(', penaltyStart);
  assert.ok(penaltyStart >= 0 && scoreBatch > penaltyStart);
  const block = app.slice(penaltyStart, scoreBatch);
  const sandbox = {};
  vm.runInNewContext(`${block}; this.factor = sourceAcquisitionCadenceRankFactor;`, sandbox);
  assert.ok(sandbox.factor(0.98) < 0.50, `expected strong penalty, got ${sandbox.factor(0.98)}`);
  assert.equal(sandbox.factor(0), 1);
  assert.ok(Math.abs(sandbox.factor(1) - 0.45) < 1e-9);
});

test('the production scorer applies the new contrast score caps', () => {
  const scorerStart = app.indexOf('function calculateMechanicalSimilarityDetailed(');
  const scorerEnd = app.indexOf('\nfunction calculateMechanicalSimilarity(', scorerStart);
  const scorer = app.slice(scorerStart, scorerEnd);
  assert.match(scorer, /blink-vs-exile-removal'\)\s*score\s*=\s*Math\.min\(score,\s*0\.52\)/);
  assert.match(scorer, /token-multiplier-vs-token-creation'\)\s*score\s*=\s*Math\.min\(score,\s*0\.58\)/);
  assert.match(scorer, /reanimation-vs-graveyard-recursion'\)\s*score\s*=\s*Math\.min\(score\s*\*\s*0\.85,\s*0\.72\)/);
});

test('highlighting only the draw outcome retains native clause context', () => {
  const helperNames = [
    'getHighlightSourceAnchor', 'isCompleteTriggerOutcomeText', 'extractHighlightClauseContext', 'isSearchIntentTriggerPhrase', 'isLikelyEffectOutcomeText',
    'getResolutionAfterTrigger', 'composeHighlightIntentOverride', 'annotateHighlightGroups',
    'buildHighlightScoringText'
  ];
  const blocks = helperNames.map(name => extractFunction(name)).join('\n');
  const sourceText = 'Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.';
  const start = sourceText.indexOf('draw a card');
  const hs = [{ text: 'draw a card', field: 'oracle', mode: 'variable', origin: 'source', start, end: start + 'draw a card'.length, attachedTo: null }];
  const sandbox = { output: null };
  vm.runInNewContext(`${blocks}\nthis.output = buildHighlightScoringText(${JSON.stringify(hs)}, ${JSON.stringify(sourceText)});`, sandbox);
  assert.match(sandbox.output, /Whenever an opponent casts a spell/i);
  assert.match(sandbox.output, /draw a card/i);
});

test('an unattached user trigger plus selected draw outcome composes the requested trigger and drops unrelated rider', () => {
  const helperNames = [
    'getHighlightSourceAnchor', 'isCompleteTriggerOutcomeText', 'extractHighlightClauseContext', 'isSearchIntentTriggerPhrase', 'isLikelyEffectOutcomeText',
    'getResolutionAfterTrigger', 'composeHighlightIntentOverride', 'annotateHighlightGroups',
    'buildHighlightScoringText'
  ];
  const blocks = helperNames.map(name => extractFunction(name)).join('\n');
  const sourceText = 'Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.';
  const start = sourceText.indexOf('draw a card');
  // Match the UI case where the user-authored detail exists first, then the user highlights the outcome.
  const hs = [
    { text: 'Whenever an opponent draws a card', field: 'oracle', mode: 'exact', origin: 'user', start: null, end: null, attachedTo: null, intentConnection: 'auto' },
    { text: 'draw a card', field: 'oracle', mode: 'variable', origin: 'source', start, end: start + 'draw a card'.length, attachedTo: null }
  ];
  const sandbox = { output: null };
  vm.runInNewContext(`${blocks}\nthis.output = buildHighlightScoringText(${JSON.stringify(hs)}, ${JSON.stringify(sourceText)});`, sandbox);
  assert.match(sandbox.output, /^Whenever an opponent draws a card, you may draw a card\.?$/i);
  assert.doesNotMatch(sandbox.output, /opponent casts a spell|unless that player pays/i);
});

test('dependent adjacent Oracle sentences are inferred as context in either selection direction', () => {
  const blocks = extractFunction('findDependentOracleContext');
  const sourceText = 'Whenever an opponent draws a card.\nYou draw a card.';
  const triggerStart = sourceText.indexOf('Whenever');
  const triggerEnd = sourceText.indexOf('\n');
  const outcomeStart = sourceText.indexOf('You draw');
  const sandbox = { sourceText, triggerStart, triggerEnd, outcomeStart, results: null };
  vm.runInNewContext(`${blocks}\nthis.results = [\n  findDependentOracleContext(sourceText, outcomeStart, sourceText.length),\n  findDependentOracleContext(sourceText, triggerStart, triggerEnd)\n];`, sandbox);
  assert.equal(sandbox.results.length, 2);
  assert.match(sandbox.results[0].text, /Whenever an opponent draws a card/i);
  assert.match(sandbox.results[1].text, /You draw a card/i);
});


test('highlight mechanic groups merge, retain preferred defaults, and dissolve when one member is removed', () => {
  const helperNames = [
    'normalizeHighlightMechanicGroupRelationship',
    'getHighlightMechanicGroups',
    'normalizeHighlightMechanicGroupMembership',
    'mergeHighlightMechanicGroupMembership',
    'setHighlightMechanicGroupRelationshipInHighlights',
    'removeHighlightFromMechanicGroupState'
  ];
  const extracted = helperNames.map(name => [name, extractFunction(name)]);
  extracted.forEach(([name, source]) => {
    try { new vm.Script(source); } catch (error) { throw new Error(name + ' extraction failed: ' + error.message); }
  });
  const blocks = extracted.map(([, source]) => source).join('\n');
  const sandbox = { result: null };
  const script = blocks + `
    const highlights = [
      { text: 'draw a card', field: 'oracle', mode: 'variable' },
      { text: 'create a token', field: 'oracle', mode: 'variable' },
      { text: 'gain life', field: 'oracle', mode: 'variable' }
    ];
    const preferred = mergeHighlightMechanicGroupMembership(highlights, 0, 1, 'group-1');
    const initialGroups = getHighlightMechanicGroups(preferred);
    const required = setHighlightMechanicGroupRelationshipInHighlights(preferred, 'group-1', 'required');
    const requiredGroups = getHighlightMechanicGroups(required);
    const remaining = removeHighlightFromMechanicGroupState(required, 1);
    this.result = { preferred: initialGroups[0]?.relationship, required: requiredGroups[0]?.relationship,
      requiredMembers: requiredGroups[0]?.members.length, remainingGroups: getHighlightMechanicGroups(remaining).length,
      remainingHasGroupId: Boolean(remaining[0]?.mechanicGroupId) };
  `;
  vm.runInNewContext(script, sandbox);
  assert.equal(sandbox.result.preferred, 'preferred');
  assert.equal(sandbox.result.required, 'required');
  assert.equal(sandbox.result.requiredMembers, 2);
  assert.equal(sandbox.result.remainingGroups, 0);
  assert.equal(sandbox.result.remainingHasGroupId, false);
});

test('preferred mechanic groups aggregate as a ranking preference while required groups use weakest-member coverage', () => {
  const blocks = extractFunction('aggregateHighlightIntentGroupScores');
  const sandbox = { result: null };
  const script = blocks + `
    const profiles = [
      { mechanicGroupMemberships: [{ id: 'preferred', relationship: 'preferred' }] },
      { mechanicGroupMemberships: [{ id: 'preferred', relationship: 'preferred' }] },
      { mechanicGroupMemberships: [{ id: 'required', relationship: 'required' }] },
      { mechanicGroupMemberships: [{ id: 'required', relationship: 'required' }] },
      {}
    ];
    this.result = aggregateHighlightIntentGroupScores(profiles, [0.8, 0.2, 0.9, 0.1, 0.6]);
  `;
  vm.runInNewContext(script, sandbox);
  assert.equal(sandbox.result.length, 3);
  assert.ok(sandbox.result.some(value => Math.abs(value - 0.54) < 1e-9), 'expected preferred co-occurrence boost, got ' + sandbox.result);
  assert.ok(sandbox.result.includes(0.1), 'required groups should use the weakest member');
  assert.ok(sandbox.result.includes(0.6), 'ungrouped highlights should retain their independent score');
});



test('Exact highlight text must be on the same candidate effect that matches the source mechanic', () => {
  const helperNames = [
    'exactHighlightRequirementMatchesCandidateEffect',
    'exactHighlightConstraintHasStructuredAspects',
    'matchesExactHighlightEffectBinding'
  ];
  const extracted = helperNames.map(name => [name, extractFunction(name)]);
  extracted.forEach(([name, source]) => {
    try { new vm.Script(source); } catch (error) { throw new Error(name + ' extraction failed: ' + error.message); }
  });
  const blocks = extracted.map(([, source]) => source).join('\n');
  const sandbox = {
    result: null,
    exactHighlightOccursInOracle: (text, requirement) => {
      const normalize = value => String(value || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
      return (' ' + normalize(text) + ' ').includes(' ' + normalize(requirement?.text) + ' ');
    },
    isSearchIntentTriggerPhrase: text => /^(?:when|whenever|at the beginning of)/i.test(String(text || '').trim()),
    calculateCardFieldConfidence: effects => ({ overall: Number(effects?.[0]?.testConfidence ?? 0.9) }),
    scoreHighlightEffectMatch: (source, candidate) => source?.action === candidate?.action ? 0.9 : 0,
    hasActiveHighlightAspects: () => false,
    deriveHighlightAspectKind: () => null,
    highlightAspectEffectMatches: () => ({ matches: true })
  };
  const script = "const EXACT_HIGHLIGHT_EFFECT_MATCH_THRESHOLD = 0.42;\n" + blocks + '\n' + [
    "const profile = { mode: 'exact', parserConfidence: 0.9, recognizedEffects: [{ action: 'create_token' }], parsedEffects: [{ action: 'create_token' }] };",
    "const constraint = { text: 'draw a card', requirement: { text: 'draw a card', requiresSentenceTerminalPeriod: false } };",
    "const unrelatedPhrase = matchesExactHighlightEffectBinding(profile, constraint, [",
    "  { action: 'draw', raw: 'Draw a card.', testConfidence: 0.95 },",
    "  { action: 'create_token', raw: 'Create a token.', testConfidence: 0.95 }",
    "]);",
    "const sameEffect = matchesExactHighlightEffectBinding(profile, constraint, [",
    "  { action: 'create_token', raw: 'Create a token, then draw a card.', testConfidence: 0.95 }",
    "]);",
    "const uncertainParse = matchesExactHighlightEffectBinding(profile, constraint, [",
    "  { action: 'generic', raw: 'Draw a card.', testConfidence: 0.1 }",
    "]);",
    "const triggerParentContext = matchesExactHighlightEffectBinding(",
    "  { ...profile, recognizedEffects: [{ action: 'draw' }], parsedEffects: [{ action: 'draw' }] },",
    "  { text: 'Whenever a creature enters the battlefield', requirement: { text: 'whenever a creature enters the battlefield', requiresSentenceTerminalPeriod: false } },",
    "  [{ action: 'draw', raw: 'draw a card', parentRuleText: 'Whenever a creature enters the battlefield, draw a card.', testConfidence: 0.95 }]",
    ");",
    "this.result = { unrelatedPhrase, sameEffect, uncertainParse, triggerParentContext };"
  ].join('\n');
  vm.runInNewContext(script, sandbox);
  assert.equal(sandbox.result.unrelatedPhrase, false, 'an Exact phrase on an unrelated effect must not satisfy another mechanic');
  assert.equal(sandbox.result.sameEffect, true, 'the exact phrase and mechanical match on one effect should pass');
  assert.equal(sandbox.result.uncertainParse, true, 'uncertain parsing must fail open rather than reject the candidate');
  assert.equal(sandbox.result.triggerParentContext, true, 'an Exact trigger can bind to its split outcome through parent-rule context');
});

test('semantic worker query envelopes are unwrapped into arrays without breaking fallback arrays', () => {
  const normalizer = sliceBetween(
    'function normalizeSemanticWorkerQueryResults(',
    'async function findFullSemanticMatches('
  );
  const sandbox = {};
  vm.runInNewContext(normalizer + `
    this.results = [
      normalizeSemanticWorkerQueryResults({ type: 'result', results: [{ name: 'Thought Vessel', similarity: 0.82 }] }),
      normalizeSemanticWorkerQueryResults([{ name: 'Mind Stone', similarity: 0.78 }]),
      normalizeSemanticWorkerQueryResults({ type: 'result', results: { unexpected: true } }),
      normalizeSemanticWorkerQueryResults(null)
    ];
  `, sandbox);
  assert.equal(Array.isArray(sandbox.results[0]), true);
  assert.equal(JSON.stringify(sandbox.results[0]), JSON.stringify([{ name: 'Thought Vessel', similarity: 0.82 }]));
  assert.equal(JSON.stringify(sandbox.results[1]), JSON.stringify([{ name: 'Mind Stone', similarity: 0.78 }]));
  assert.deepEqual(Array.from(sandbox.results[2]), []);
  assert.deepEqual(Array.from(sandbox.results[3]), []);
});

test("mana source scoring discounts a land's normal one-mana land-drop baseline", () => {
  const helper = extractFunction('getManaAdvantageAmount');
  const finalizer = extractFunction('finalizeManaAbilityEffect');
  const sandbox = {};
  vm.runInNewContext(`${helper}\n${finalizer}\nthis.finalize = finalizeManaAbilityEffect; this.measure = getManaAdvantageAmount;`, sandbox);
  const makeEffect = amount => ({
    action: 'add_mana',
    amount,
    manaOutput: { amount, mode: 'fixed_colorless', colors: ['c'], uniqueColorCount: 1 },
    activationCost: { manaMin: 0, manaMax: 0, manaExact: true }
  });
  const doubleLand = sandbox.finalize(makeEffect(2), { type_line: 'Land — Desert' });
  const basicLand = sandbox.finalize(makeEffect(1), { type_line: 'Basic Land — Island' });
  const oneManaRock = sandbox.finalize(makeEffect(1), { type_line: 'Artifact' });
  const threeManaLand = sandbox.finalize(makeEffect(3), { type_line: 'Land' });
  const manaCostLand = sandbox.finalize({
    ...makeEffect(2),
    activationCost: { manaMin: 1, manaMax: 1, manaExact: true }
  }, { type_line: 'Land' });

  assert.equal(doubleLand.manaNetAmount, 2, 'raw net mana must be retained');
  assert.equal(doubleLand.manaAdvantageAmount, 1, 'a two-mana land is one mana above the ordinary land baseline');
  assert.equal(doubleLand.manaOutputAdvantageAmount, 1);
  assert.equal(oneManaRock.manaAdvantageAmount, 1, 'a one-mana nonland source contributes its full output');
  assert.equal(oneManaRock.manaOutputAdvantageAmount, 1);
  assert.equal(doubleLand.manaAdvantageAmount, oneManaRock.manaAdvantageAmount,
    'the land and mana rock should have identical normalized mana contributions');
  assert.equal(basicLand.manaAdvantageAmount, 0, 'a normal one-mana land is baseline, not ramp');
  assert.equal(threeManaLand.manaAdvantageAmount, 2);
  assert.equal(manaCostLand.manaAdvantageAmount, 0, 'activation mana costs are subtracted before the land baseline');
  assert.equal(sandbox.measure(null, 'Land'), null, 'unknown output must remain unknown');
});

test('a two-mana land and a one-mana rock receive equivalent mechanical scores', () => {
  const helperNames = [
    'fieldSimilarity',
    'normalizedFieldScore',
    'scoreContradictions',
    'manaNumericSimilarity',
    'manaColorProfileSimilarity',
    'manaActivationSimilarity',
    'calculateManaAbilityProfileSimilarity',
    'computeDirectionalMechanicalEffectPairSimilarity'
  ];
  const blocks = helperNames.map(name => extractFunction(name)).join('\n');
  const sandbox = {};
  vm.runInNewContext(`
    const ACTION_TAXONOMY = { add_mana: { family: 'mana' } };
    function getFunctionAffinity(a, b) { return a === b ? 1 : 0; }
    function compareGameStateConditionProfiles(a, b) { return (!a && !b) ? 1 : (a && b ? 1 : 0.62); }
    function getEffectRepeatabilityProfile(effect) { return effect.repeatabilityProfile || null; }
    function repeatabilityProfileSimilarity() { return 1; }
    ${blocks}
    this.score = computeDirectionalMechanicalEffectPairSimilarity;
  `, sandbox);
  const manaEffect = (rawNet, advantage, rawOutput, outputAdvantage) => ({
    action: 'add_mana',
    quantity: advantage,
    restriction: [],
    canonical: {
      function: 'mana_ability',
      outcome: 'mana_added',
      params: {
        manaNetAmount: rawNet,
        manaOutputAmount: rawOutput,
        manaAdvantageAmount: advantage,
        manaOutputAdvantageAmount: outputAdvantage,
        manaOutputMode: 'fixed_colorless',
        manaOutputColors: ['c'],
        activationCost: { manaMin: 0, manaMax: 0 }
      }
    }
  });
  const doubleLand = manaEffect(2, 1, 2, 1);
  const oneManaRock = manaEffect(1, 1, 1, 1);
  const ordinaryLand = manaEffect(1, 0, 1, 0);
  const doubleLandRockScore = sandbox.score(doubleLand, oneManaRock);
  const ordinaryLandRockScore = sandbox.score(ordinaryLand, oneManaRock);
  assert.ok(doubleLandRockScore >= 0.80 && doubleLandRockScore < 1,
    'a two-mana land remains closely related to a one-mana rock without erasing its actual two-mana output');
  assert.ok(ordinaryLandRockScore < doubleLandRockScore,
    'the land-drop baseline should still make a two-mana land more rock-like than a normal one-mana land');
});

test('mana scorer and Related Search consume the land-adjusted mana fields', () => {
  const scorerStart = app.indexOf('function computeDirectionalMechanicalEffectPairSimilarity(');
  const scorerEnd = app.indexOf('\nfunction getDirectionalMechanicalEffectPairSimilarity(', scorerStart);
  assert.ok(scorerStart >= 0 && scorerEnd > scorerStart);
  const scorer = app.slice(scorerStart, scorerEnd);
  assert.match(scorer, /ma\.manaAdvantageAmount/);
  assert.match(scorer, /ma\.manaOutputAdvantageAmount/);
  assert.match(scorer, /calculateManaAbilityProfileSimilarity\(ma, mb\)/);
  assert.match(scorer, /manaProfileSimilarity != null\) score \*= 0\.52 \+ 0\.48 \* manaProfileSimilarity/);
  assert.match(app, /manaAdvantageAmount !== undefined[\s\S]{0,160}manaNetAmount/);
  assert.match(app, /manaOutputAdvantageAmount !== undefined[\s\S]{0,160}manaOutputAmount/);
  assert.match(app, /manaSourceTypeSupportRatio/);
});


test('parenthesized rule normalization strips only enclosing formatting and preserves reminder contents', () => {
  const normalize = extractFunction('normalizeParenthesizedOracleRuleFormatting');
  const sandbox = {};
  vm.runInNewContext(`${normalize}
    this.results = [
      normalizeParenthesizedOracleRuleFormatting('({T}: Add {B} or {R}.)'),
      normalizeParenthesizedOracleRuleFormatting("Flying (This creature can't be blocked except by two or more creatures.)"),
      normalizeParenthesizedOracleRuleFormatting('(This reminder text still describes an ability.)')
    ];
  `, sandbox);
  assert.equal(sandbox.results[0], '{T}: Add {B} or {R}.');
  assert.equal(sandbox.results[1], "Flying (This creature can't be blocked except by two or more creatures.)");
  assert.equal(sandbox.results[2], 'This reminder text still describes an ability.');
});

test('Oracle rule scanner retains reminder provenance without parsing reminder sentences, while preserving parenthesized activated abilities', () => {
  const helperNames = [
    'normalizeParenthesizedOracleRuleFormatting',
    'splitActivationCost',
    'isParenthesizedOracleAbilityRule',
    'splitOracleRulesPreservingReminderText'
  ];
  const blocks = helperNames.map(name => extractFunction(name)).join('\n');
  const fullTrailOracle = "Whenever you cast an instant or sorcery spell, investigate. (Create a Clue token. It's an artifact with \"{2}, Sacrifice this token: Draw a card.\")";
  const sandbox = {};
  const runner = blocks + '\nthis.trail = splitOracleRulesPreservingReminderText(' + JSON.stringify(fullTrailOracle) + ');' +
    '\nthis.mana = splitOracleRulesPreservingReminderText(\'({T}: Add {B} or {R}.)\');';
  vm.runInNewContext(runner, sandbox);
  assert.equal(sandbox.trail.length, 1, 'Clue reminder sentences must not become standalone card rules');
  assert.equal(sandbox.trail[0].text, 'Whenever you cast an instant or sorcery spell, investigate.');
  assert.equal(sandbox.trail[0].reminderTexts.length, 1);
  assert.match(sandbox.trail[0].reminderTexts[0], /Create a Clue token/i);
  assert.match(sandbox.trail[0].reminderTexts[0], /Sacrifice this token: Draw a card/i);
  assert.equal(sandbox.mana.length, 1, 'an actual parenthesized mana activation remains a parseable rule');
  assert.equal(sandbox.mana[0].isParenthesizedAbility, true);
  assert.match(sandbox.mana[0].text, /^\{T\}: Add \{B\} or \{R\}\.$/);
});

test('mana output recognizes one-of color choices but not simultaneous colored mana symbols', () => {
  const analyze = extractFunction('analyzeManaOutput');
  const sandbox = {};
  vm.runInNewContext(`${analyze}
    this.choice = analyzeManaOutput('Add {B} or {R}.', 2);
    this.oxfordChoice = analyzeManaOutput('Add {W}, {U}, or {B}.', 3);
    this.simultaneous = analyzeManaOutput('Add {B}{R}.', 2);
  `, sandbox);
  assert.equal(sandbox.choice.amount, 1);
  assert.equal(sandbox.choice.mode, 'choice_single_fixed_color');
  assert.deepEqual(Array.from(sandbox.choice.colors), ['b', 'r']);
  assert.equal(sandbox.oxfordChoice.amount, 1);
  assert.equal(sandbox.oxfordChoice.mode, 'choice_single_fixed_color');
  assert.equal(sandbox.simultaneous.amount, 2);
  assert.equal(sandbox.simultaneous.mode, 'fixed_multi_color');
});

test('mana activation similarity compares tap and other activation-cost parts', () => {
  const numeric = extractFunction('manaNumericSimilarity');
  const activation = extractFunction('manaActivationSimilarity');
  const sandbox = {};
  vm.runInNewContext(`${numeric}
    ${activation}
    this.sameTap = manaActivationSimilarity(
      { manaMin: 0, manaMax: 0, parts: ['tap'] },
      { manaMin: 0, manaMax: 0, parts: ['tap'] }
    );
    this.tapVsNoCost = manaActivationSimilarity(
      { manaMin: 0, manaMax: 0, parts: ['tap'] },
      null
    );
  `, sandbox);
  assert.equal(sandbox.sameTap, 1);
  assert.ok(sandbox.tapVsNoCost < 0.5, `tap cost should differ from no activation cost, got ${sandbox.tapVsNoCost}`);
});

test('mana profile similarity weighs actual output, land baseline, color options, and activation cost', () => {
  const names = ['manaNumericSimilarity', 'manaColorProfileSimilarity', 'manaActivationSimilarity', 'calculateManaAbilityProfileSimilarity'];
  const blocks = names.map(name => extractFunction(name)).join('\n');
  const sandbox = {};
  vm.runInNewContext(`${blocks}
    const tap = { manaMin: 0, manaMax: 0, parts: ['tap'] };
    const bog = {
      manaNetAmount: 1, manaOutputAmount: 1, manaAdvantageAmount: 0, manaOutputAdvantageAmount: 0,
      manaOutputMode: 'choice_single_fixed_color', manaOutputColors: ['b', 'r'], activationCost: tap
    };
    const solRing = {
      manaNetAmount: 2, manaOutputAmount: 2, manaAdvantageAmount: 2, manaOutputAdvantageAmount: 2,
      manaOutputMode: 'fixed_colorless', manaOutputColors: ['c'], activationCost: tap
    };
    const twoManaLand = {
      manaNetAmount: 2, manaOutputAmount: 2, manaAdvantageAmount: 1, manaOutputAdvantageAmount: 1,
      manaOutputMode: 'fixed_colorless', manaOutputColors: ['c'], activationCost: tap
    };
    const oneManaRock = {
      manaNetAmount: 1, manaOutputAmount: 1, manaAdvantageAmount: 1, manaOutputAdvantageAmount: 1,
      manaOutputMode: 'fixed_colorless', manaOutputColors: ['c'], activationCost: tap
    };
    this.bogVsSol = calculateManaAbilityProfileSimilarity(bog, solRing);
    this.doubleLandVsRock = calculateManaAbilityProfileSimilarity(twoManaLand, oneManaRock);
  `, sandbox);
  assert.ok(sandbox.bogVsSol < 0.5, `one colored mana choice should differ from two colorless mana, got ${sandbox.bogVsSol}`);
  assert.ok(sandbox.doubleLandVsRock > 0.8, `two-mana land should remain related to one-mana rock after baseline adjustment, got ${sandbox.doubleLandVsRock}`);
});


test('strategic-role evidence separates battlefield reanimation from hand recursion and unrelated interaction', () => {
  const evidence = extractFunction('calculateStrategicRoleEvidenceSimilarity');
  const scorer = extractFunction('calculateStrategicRoleScore');
  const sandbox = {};
  vm.runInNewContext(`
    const STRATEGIC_ROLE_GROUPS = {
      graveyard_recursion: 'graveyard_recursion', single_target_removal: 'targeted_removal',
      counterspell: 'stack_interaction', tutor: 'tutor', protection: 'protection',
      fast_mana: 'acceleration', land_ramp: 'acceleration', spell_cost_reduction: 'cost_reduction'
    };
    const STRUCTURED_ROLE_SCORING_GROUPS = new Set([
      'graveyard_recursion', 'targeted_removal', 'tutor', 'protection', 'acceleration', 'cost_reduction'
    ]);
    function roleFingerprintSimilarity() { return 0; }
    ${evidence}
    ${scorer}
    const makeRole = (role, group, evidence) => ({
      role, group, score: 0.88, anchors: ['rules-supported role'],
      evidence: {
        actions: [], resources: [], timing: [], repeatability: [], costs: [], restrictions: [],
        searchScopes: [], searchDestinations: [], protectionMethods: [], protectionScopes: [], protectionTargets: [],
        interactionMethods: [], interactionScopes: [], interactionTargets: [], interactionOutcomes: [],
        recursionSources: [], recursionDestinations: [], recursionObjects: [], recursionMethods: [],
        costReductionScopes: [], costReductionAmounts: [], costReductionPayments: [], costReductionControllers: [], costReductionModes: [],
        ...evidence
      }
    });
    const reanimate = makeRole('graveyard_recursion', 'graveyard_recursion', {
      actions: ['reanimate'], resources: ['cards'], recursionSources: ['graveyard'],
      recursionDestinations: ['battlefield'], recursionObjects: ['creature'],
      recursionMethods: ['battlefield-reanimation'], repeatability: [{ group: 'single_use', kind: 'one_shot' }]
    });
    const battlefieldTwin = makeRole('graveyard_recursion', 'graveyard_recursion', {
      actions: ['reanimate'], resources: ['cards'], recursionSources: ['graveyard'],
      recursionDestinations: ['battlefield'], recursionObjects: ['creature'],
      recursionMethods: ['battlefield-reanimation'], repeatability: [{ group: 'single_use', kind: 'one_shot' }]
    });
    const handRecovery = makeRole('graveyard_recursion', 'graveyard_recursion', {
      actions: ['recursion'], resources: ['cards'], recursionSources: ['graveyard'],
      recursionDestinations: ['hand'], recursionObjects: ['card'],
      recursionMethods: ['hand-recursion'], repeatability: [{ group: 'single_use', kind: 'one_shot' }]
    });
    const removal = makeRole('single_target_removal', 'targeted_removal', {
      actions: ['removal'], resources: ['permanents'], interactionMethods: ['exile'],
      interactionScopes: ['single'], interactionTargets: ['creature'], interactionOutcomes: ['exile']
    });
    const destroyRemoval = makeRole('single_target_removal', 'targeted_removal', {
      actions: ['removal'], resources: ['permanents'], interactionMethods: ['destroy'],
      interactionScopes: ['single'], interactionTargets: ['creature'], interactionOutcomes: ['graveyard']
    });
    const counter = makeRole('counterspell', 'stack_interaction', {
      actions: ['counter'], resources: ['spells'], interactionMethods: ['counter'],
      interactionScopes: ['single'], interactionTargets: ['spell'], interactionOutcomes: ['stack']
    });
    const tutor = makeRole('tutor', 'tutor', {
      actions: ['library_card_selection'], resources: ['cards'],
      searchScopes: ['creature-card'], searchDestinations: ['hand']
    });
    const sameTutor = makeRole('tutor', 'tutor', {
      actions: ['library_card_selection'], resources: ['cards'],
      searchScopes: ['creature-card'], searchDestinations: ['hand']
    });
    const broadTutor = makeRole('tutor', 'tutor', {
      actions: ['library_card_selection'], resources: ['cards'],
      searchScopes: ['instant-card'], searchDestinations: ['battlefield']
    });
    const shield = makeRole('protection', 'protection', {
      actions: ['protection_effect'], resources: ['permanents'],
      protectionMethods: ['indestructible'], protectionScopes: ['board'], protectionTargets: ['creature']
    });
    const sameShield = makeRole('protection', 'protection', {
      actions: ['protection_effect'], resources: ['permanents'],
      protectionMethods: ['indestructible'], protectionScopes: ['board'], protectionTargets: ['creature']
    });
    const differentShield = makeRole('protection', 'protection', {
      actions: ['protection_effect'], resources: ['permanents'],
      protectionMethods: ['hexproof'], protectionScopes: ['single'], protectionTargets: ['creature']
    });
    const fastMana = makeRole('fast_mana', 'acceleration', {
      actions: ['mana_ability'], resources: ['mana'],
      repeatability: [{ group: 'repeatable_engine', kind: 'repeatable_activation' }],
      costs: [{ kind: 'activation', parts: ['tap'] }]
    });
    const landRamp = makeRole('land_ramp', 'acceleration', {
      actions: ['ramp_tutor'], resources: ['lands', 'mana'],
      repeatability: [{ group: 'single_use', kind: 'one_shot' }], costs: []
    });
    const grandArbiter = makeRole('spell_cost_reduction', 'cost_reduction', {
      actions: ['spell_cost_reduction'], resources: ['mana'],
      costReductionScopes: ['white', 'blue'], costReductionAmounts: [1],
      costReductionPayments: ['generic:1'], costReductionControllers: ['you'], costReductionModes: ['static']
    });
    const pearlMedallion = makeRole('spell_cost_reduction', 'cost_reduction', {
      actions: ['cost_reduction'], resources: ['mana'],
      costReductionScopes: ['white'], costReductionAmounts: [1],
      costReductionPayments: ['generic:1'], costReductionControllers: ['you'], costReductionModes: ['static']
    });
    const sapphireMedallion = makeRole('spell_cost_reduction', 'cost_reduction', {
      actions: ['spell_cost_reduction'], resources: ['mana'],
      costReductionScopes: ['blue'], costReductionAmounts: [1],
      costReductionPayments: ['generic:1'], costReductionControllers: ['you'], costReductionModes: ['static']
    });
    const universalReducer = makeRole('spell_cost_reduction', 'cost_reduction', {
      actions: ['spell_cost_reduction'], resources: ['mana'],
      costReductionScopes: ['all-spells'], costReductionAmounts: [1],
      costReductionPayments: ['generic:1'], costReductionControllers: ['you'], costReductionModes: ['static']
    });
    const offColourReducer = makeRole('spell_cost_reduction', 'cost_reduction', {
      actions: ['spell_cost_reduction'], resources: ['mana'],
      costReductionScopes: ['red'], costReductionAmounts: [1],
      costReductionPayments: ['generic:1'], costReductionControllers: ['you'], costReductionModes: ['static']
    });
    this.result = {
      reanimationTwin: calculateStrategicRoleScore([reanimate], [battlefieldTwin]),
      handRecursion: calculateStrategicRoleScore([reanimate], [handRecovery]),
      removalVsDestroy: calculateStrategicRoleScore([removal], [destroyRemoval]),
      removalVsCounter: calculateStrategicRoleScore([removal], [counter]),
      tutorSame: calculateStrategicRoleScore([tutor], [sameTutor]),
      tutorMismatch: calculateStrategicRoleScore([tutor], [broadTutor]),
      protectionSame: calculateStrategicRoleScore([shield], [sameShield]),
      protectionMismatch: calculateStrategicRoleScore([shield], [differentShield]),
      manaCrossMethod: calculateStrategicRoleScore([fastMana], [landRamp]),
      costReductionWhite: calculateStrategicRoleScore([grandArbiter], [pearlMedallion]),
      costReductionBlue: calculateStrategicRoleScore([grandArbiter], [sapphireMedallion]),
      costReductionUniversal: calculateStrategicRoleScore([grandArbiter], [universalReducer]),
      costReductionOffColour: calculateStrategicRoleScore([grandArbiter], [offColourReducer]),
      costReductionAbsent: calculateStrategicRoleScore([grandArbiter], [])
    };
  `, sandbox);
  assert.ok(sandbox.result.reanimationTwin > sandbox.result.handRecursion + 0.05,
    'graveyard-to-battlefield reanimation must outrank graveyard-to-hand recovery');
  assert.ok(sandbox.result.removalVsDestroy > sandbox.result.removalVsCounter,
    'destroy/exile removal may remain related, but stack interaction must not gain a removal-role score');
  assert.equal(sandbox.result.removalVsCounter, 0);
  assert.ok(sandbox.result.tutorSame > sandbox.result.tutorMismatch,
    'tutor scope and destination must remain part of role similarity');
  assert.ok(sandbox.result.protectionSame > sandbox.result.protectionMismatch,
    'protection method and target scope must remain part of role similarity');
  assert.ok(sandbox.result.manaCrossMethod > 0.45,
    'mana creatures and land-ramp methods should retain a cross-method acceleration relationship');
  assert.ok(sandbox.result.costReductionWhite > 0.65 && sandbox.result.costReductionBlue > 0.65,
    'colour-specific spell reducers must match the corresponding scopes of a multi-colour reducer');
  assert.ok(sandbox.result.costReductionWhite > sandbox.result.costReductionOffColour,
    'a matching spell-colour restriction must outrank an unrelated colour restriction');
  assert.ok(sandbox.result.costReductionUniversal > sandbox.result.costReductionOffColour,
    'an unrestricted spell reducer remains a useful alternative to a mismatched colour-only reducer');
  assert.equal(sandbox.result.costReductionAbsent, 0,
    'a candidate without a parsed cost-reduction role must not receive a role score');
});

test('spell cost-reduction descriptors preserve scope and ignore cost-increasing effects', () => {
  const descriptor = extractFunction('getStrategicCostReductionDescriptor');
  const sandbox = {};
  vm.runInNewContext(`
    ${descriptor}
    const makeReduction = (scope, raw) => ({
      canonical: { function: 'cost_reduction', params: {} },
      restriction: scope ? [scope] : [],
      controller: 'you',
      amount: 1,
      manaCost: '{1}',
      isStatic: true,
      raw
    });
    const opponentTax = {
      canonical: { function: 'cost_increase', params: {} },
      restriction: [],
      amount: 1,
      manaCost: '{1}',
      raw: 'Spells your opponents cast cost {1} more to cast.'
    };
    this.result = {
      grandArbiter: getStrategicCostReductionDescriptor([
        makeReduction('white', 'White spells you cast cost {1} less to cast.'),
        makeReduction('blue', 'Blue spells you cast cost {1} less to cast.'),
        opponentTax
      ]),
      pearlMedallion: getStrategicCostReductionDescriptor([
        makeReduction('white', 'White spells you cast cost {1} less to cast.')
      ]),
      universalReducer: getStrategicCostReductionDescriptor([
        makeReduction('', 'Spells you cast cost {1} less to cast.')
      ]),
      taxOnly: getStrategicCostReductionDescriptor([opponentTax])
    };
  `, sandbox);
  const observed = JSON.parse(JSON.stringify(sandbox.result));
  assert.deepEqual(observed.grandArbiter.scopes, ['blue', 'white']);
  assert.deepEqual(observed.grandArbiter.amounts, [1]);
  assert.deepEqual(observed.grandArbiter.payments, ['generic:1']);
  assert.deepEqual(observed.grandArbiter.controllers, ['you']);
  assert.deepEqual(observed.grandArbiter.modes, ['static']);
  assert.deepEqual(observed.pearlMedallion.scopes, ['white']);
  assert.deepEqual(observed.universalReducer.scopes, ['all-spells']);
  assert.deepEqual(observed.taxOnly, {
    scopes: [], amounts: [], payments: [], controllers: [], modes: []
  });
});


test('Flexible numeric highlights prefer closer fixed quantities without filtering alternatives', () => {
  const blocks = [
    extractFunction('highlightQuantitySimilarity'),
    extractFunction('scoreHighlightEffectMatch'),
    extractFunction('getFlexibleHighlightQuantityValues')
  ].join('\n');
  const sandbox = {
    highlightTargetSimilarity: () => 1,
    highlightRestrictionSimilarity: () => 1,
    hasActiveHighlightAspects: () => false,
    highlightRelationshipSimilarity: () => 1
  };
  vm.runInNewContext(`
    ${blocks}
    const source = {
      canonical: { function: 'direct_damage', outcome: 'damage' },
      action: 'damage',
      object: 'damage',
      targetProfile: {},
      restriction: [],
      quantityProfile: { kind: 'fixed', value: 3 }
    };
    const candidateScore = (amount, mode = 'variable') => scoreHighlightEffectMatch(source, {
      canonical: source.canonical,
      action: 'damage',
      object: 'damage',
      targetProfile: {},
      restriction: [],
      quantityProfile: { kind: 'fixed', value: amount }
    }, mode);
    this.result = {
      exactAmount: candidateScore(3),
      nearbyAmount: candidateScore(4),
      distantAmount: candidateScore(1),
      distantExactMode: candidateScore(1, 'exact'),
      relationMismatch: highlightQuantitySimilarity(
        { kind: 'fixed', value: 3, relation: 'for_each' },
        { kind: 'fixed', value: 4, relation: 'equal_to' },
        'variable'
      ),
      unknownAmount: candidateScore(null)
    };
  `, sandbox);
  assert.ok(sandbox.result.exactAmount > sandbox.result.nearbyAmount,
    'an exact numeric match should rank above a nearby Flexible amount');
  assert.ok(sandbox.result.nearbyAmount > sandbox.result.distantAmount,
    'a nearby amount should rank above a more distant Flexible amount');
  assert.ok(sandbox.result.distantAmount > 0.90,
    'Flexible amount differences must remain eligible as strong mechanical alternatives');
  assert.ok(sandbox.result.distantAmount > sandbox.result.distantExactMode,
    'Flexible mode must remain more permissive than Exact mode');
  assert.equal(sandbox.result.relationMismatch, 0.45,
    'different quantity relationships must retain their existing penalty');
  assert.equal(sandbox.result.unknownAmount, sandbox.result.exactAmount,
    'unknown quantities must not be fabricated into a numeric mismatch');
  const selectedValues = sandbox.getFlexibleHighlightQuantityValues({
    variableTexts: ['3 damage', 'three cards', 'up to 4 creatures', 'X damage', 'one or more tokens']
  });
  assert.deepEqual(Array.from(selectedValues), [3],
    'only explicitly fixed numeric Flexible selections should activate cross-card quantity ranking');
});

const failed = cases.filter(c => !c.pass);
for (const c of cases) console.log(`${c.pass ? 'PASS' : 'FAIL'} ${c.name}${c.error ? ` — ${c.error}` : ''}`);
console.log(`\nCore mechanical unit checks: ${cases.length - failed.length}/${cases.length} passed.`);
if (failed.length) process.exitCode = 1;

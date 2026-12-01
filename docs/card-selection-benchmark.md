# Card-selection benchmark

This benchmark measures **library card selection** as a distinct behavior. It is designed to test whether a scorer can recognize effects that inspect, filter, choose, or arrange cards from a library without confusing them with three nearby actions: raw card draw, milling, and graveyard recursion.

## Fixture structure

The source fixture is `tests/fixtures/mtg-card-selection-benchmark.json`.

| Split | Cases | Candidate pairs | Positive selections | Hard negatives |
|---|---:|---:|---:|---:|
| Development | 2 | 12 | 6 | 6 |
| Held-out | 2 | 12 | 6 | 6 |
| **Total** | **4** | **24** | **12** | **12** |

Each case has one source card and six candidates. Three candidates are labeled `card-selection`; three are labeled `hard-negative`. The hard negatives include exactly one each of:

- `raw-draw`: takes cards into hand without exposing a candidate set or choosing from the top of the library.
- `mill`: moves library cards to the graveyard without a keep/selection decision.
- `graveyard-recursion`: returns or reuses cards already in the graveyard rather than selecting from the library.

The three negative kinds are equally represented in both splits: two of each kind per split.

## Cases

| Split / case | Source | Positive selection alternatives | Hard negatives |
|---|---|---|---|
| Development — top-four filtering | Impulse | Anticipate, Telling Time, Dig Through Time | Concentrate (draw), Tome Scour (mill), Regrowth (recursion) |
| Development — top-deck ordering | Ponder | Sleight of Hand, Preordain, Serum Visions | Divination (draw), Mind Sculpt (mill), Eternal Witness (recursion) |
| Held-out — restricted top-five selection | Oath of Nissa | Commune with Nature, Once Upon a Time, Gather the Pack | Harmonize (draw), Glimpse the Unthinkable (mill), Bala Ged Recovery (recursion) |
| Held-out — surveil and selection | Consider | Omen of the Sea, Augur of Bolas, Otherworldly Gaze | Inspiration (draw), Maddening Cacophony (mill), Sevinne's Reclamation (recursion) |

Positive cases cover multiple selection implementations: looking at a fixed top-card window and taking one or more cards, scrying, surveilling, type-restricted reveals, and arranging cards on top/bottom. Some positives also draw a card or send unchosen cards to the graveyard. They remain positives because they make a deliberate selection decision. The negative label is not assigned merely because a card mentions a graveyard or has a draw instruction; the candidate must lack the library-selection behavior being tested.

All 28 card records are unique across the full corpus. No source or candidate card in the held-out split appears in the development split. Each card record includes a name, type line, Oracle text, and Scryfall exact-name lookup URL.

## Labels and expected order

- **card-selection** — the effect exposes a set or position in the library and gives the player a meaningful choice about which cards to keep, filter, arrange, or move.
- **hard-negative** — the effect is adjacent to card selection but does not choose from a candidate set in the library: it draws unspecified cards, mills without a keep decision, or retrieves/reuses a card from the graveyard.

Every case has an explicit six-card `expectedOrder`: all three selection positives rank above all three hard negatives. The order among positives and among negative subtypes is a curated diagnostic, but the main metric is positive-versus-negative separation.

## Validation

Run the standalone, dependency-free validator from the repository root:

```sh
node tests/validate-card-selection-benchmark.cjs
```

It verifies:
- schema, definitions, unique card/case IDs, and complete card references;
- exactly two cases per split and six candidates per case;
- three positives and three hard negatives per case;
- exactly one raw-draw, one mill, and one graveyard-recursion negative in every case;
- 6:6 positive/negative balance and 2:2:2 negative-kind balance within each split;
- continuous, unique expected ranks with every positive ahead of each negative;
- full card disjointness between development and held-out examples.

The regression workflow runs this validator in its dependency-free stage. No browser, network lookup, or production scoring call is required to validate the fixture.

## Evaluating Agent 1's scorer

The fixture is intentionally scorer-neutral. Each candidate is one source/candidate pair:

- source: `case.sourceCardId`
- candidate: `case.candidates[].cardId`
- split: `case.split`
- label: `candidate.label`
- hard-negative subtype: `candidate.negativeKind`
- explanation: `candidate.rationale`

The production browser regression passes this fixture to `runManaSearchScoringBaselineSuite` and evaluates all 24 source/candidate pairs using the deterministic `card_selection` role profile. Each case reports the nine positive-versus-negative comparisons (exact ties count as one-half), the minimum positive score, the maximum hard-negative score, and strict separation. Development and held-out metrics are reported independently; held-out cases are evaluated, not used to tune weights or labels.

The profile's `selectionMethods`, `selectionScopes`, `selectionOperations`, `selectionDestinations`, and `selectionEvidence` explain each match. It recognizes library filtering via scry, surveil, and top-library inspection/choice, plus hand filtering via looting (draw then discard) and rummaging (discard then draw). Those signals are separate from raw card draw, milling, library tutoring, and graveyard recursion. The fixture itself remains scorer-neutral and does not encode weights.

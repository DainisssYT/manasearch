# Mechanical-ranking benchmark

This benchmark measures **mechanic equivalence**, not broad strategic-role similarity. Each case has one source card and four manually labeled candidates: two **same-mechanic** positives and two **hard-negative** controls. Expected order is explicit so the report can show both positive-versus-negative separation and within-label ordering.

## Fixture and splits

The source data is `tests/fixtures/mtg-mechanical-ranking-benchmark.json`.

| Split | Cases | Card records | Candidate pairs | Purpose |
|---|---:|---:|---:|---|
| Development | 9 | 43 | 36 | Original curated cases used for the initial evaluation and threshold calibration |
| Held-out | 3 | 15 new, disjoint records | 12 | Fresh-card checks for three families with previously observed ranking failures |
| **Total** | **12** | **58** | **48** | 24 positives and 24 hard negatives |

Every case is 2:2 label-balanced. Held-out card IDs are disjoint from every source and candidate card ID in the development split. The held-out cards are also unique across the three new cases, so the evaluator cannot accidentally benefit from reusing a development example.

### Held-out cases

| Case | Source | Same-mechanic positives | Hard negatives | Contrast being tested |
|---|---|---|---|---|
| `removal-permanent-destruction-held-out` | Beast Within | Generous Gift, Putrefy | Chaos Warp, Reality Shift | Destroying a permanent versus shuffling or exiling it; target-scope differences |
| `reanimation-single-creature-to-battlefield-held-out` | Dread Return | Zombify, Blood for Bones | Gravedigger, Raise Dead | Graveyard-to-battlefield reanimation versus returning a creature to hand |
| `mana-acceleration-reusable-artifact-rock-held-out` | Mind Stone | Thought Vessel, Prismatic Lens | Lotus Petal, Wayfarer's Bauble | Reusable direct tap-for-mana rocks versus a one-shot mana source or artifact-based land ramp |

The three cases use different cards from the original failure examples. Each card record includes its type line, Oracle text, and exact-name Scryfall lookup URL. Case-level and candidate-level rationales explain why an effect is considered equivalent or a hard negative, and hard negatives identify the relevant contrast axes.

The original nine cases remain the **development** split. Their labels and historical threshold calibration are not rewritten when held-out scores are observed. Do not tune expected order, labels, or the threshold file simply to make the held-out results pass. A change to a held-out label is appropriate only to correct a demonstrable card-text or rules interpretation error, and should be documented.

## Validation and evaluation

Run the dependency-free fixture validator from the repository root:

```sh
node tests/validate-mechanical-ranking-benchmark.cjs
```

It checks fixture metadata, unique card/case IDs, valid card references, Scryfall source links, exact 2:2 label balance, candidate rationales, expected-order consistency, contrast-axis coverage, required family coverage, and held-out/development card disjointness. It also requires exactly three held-out cases covering removal, reanimation, and mana acceleration.

For production scoring evaluation, install the browser dependencies and run:

```sh
npm install --no-save playwright@1.55.0
npx playwright install chromium
node tests/run-mechanical-ranking-evaluator.cjs
```

The evaluator sends every source/candidate pair through the existing production `runManaSearchRealCardBenchmarkSuite` entry point, which calls `calculateMechanicalSimilarityDetailed`. It writes `tests/reports/mechanical-ranking-evaluation.json`. The report includes an explicit `split` on each case and separate `development` and `held-out` summaries, including per-family strict-separation and pairwise-accuracy diagnostics. Overall family thresholds remain the existing frozen gates; the held-out summary is visible independently so it cannot be mistaken for more development examples.

The fixture validator is part of the dependency-free regression workflow. The production evaluator runs in the browser regression workflow and its JSON report is uploaded as a GitHub Actions artifact. These tests are offline: fixture Scryfall links are provenance references, not runtime card-data requests.

## Label interpretation

- **Same-mechanic:** preserves the queried rules action and essential zone/target behavior. A drawback, extra rider, narrower but still materially equivalent target scope, or additional activation cost may be documented without changing the core action.
- **Hard-negative:** looks related or may serve a similar broad role, but changes a defining action, target class, zone transition, restriction, cost, or timing property.
- **Expected order:** both same-mechanic candidates rank above both hard negatives. Rank 1 versus rank 2 is a manually curated preference, reported as an additional diagnostic; positive-over-negative separation is the more robust primary signal for this small benchmark.

This fixture intentionally remains separate from the strategic-role baseline and the 12-scenario live-search retrieval benchmark. It evaluates mechanical scoring on known source/candidate pairs; it does not measure candidate retrieval or deck-role similarity.

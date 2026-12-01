# ManaSearch automated regression tests

These checks exercise the **production** `app.js` parsing, ranking, repeatability and highlight logic.

## 1. Fast, dependency-free checks

Run from the repository root:

```sh
node --check --input-type=module < app.js
node tests/run-static-regression.cjs
node tests/run-core-unit-regression.cjs
node tests/run-card-benchmark-data.cjs
node tests/run-scoring-baseline-data.cjs
```

## 2. Full browser regression + performance benchmark

Requires Node.js 24+ and network access to install Playwright/Chromium:

```sh
npm install --no-save playwright@1.55.0
npx playwright install chromium
node tests/run-browser-regression.cjs
```

The dependency-free core unit checks execute the new production contrast/ranking helpers. The browser runner executes the full production scorer suites:
- `runMechanicalRegressionSuite`
- `runManaSearchMechanicalRegressionSuite`
- `runManaSearchRepeatabilityRegressionSuite`
- `runManaSearchHighlightIsolationSuite`
- `runManaSearchPerformanceSuite`

The performance suite benchmarks real parser/profile/scorer code with fixed rules-text examples. It reports total elapsed time, average time per card pair, and p95 pair latency. It uses a generous hard threshold to catch severe regressions, not to promise exact timing on every machine.

GitHub Actions runs both the dependency-free checks and the browser suite automatically on pushes and pull requests to `main`. No paid API or Scryfall request is needed for the scorer regression fixtures.

## 3. Real-card mechanical benchmark

A curated, offline fixture set at `tests/fixtures/mtg-mechanical-benchmark.json` contains 31 real card names, type lines, Oracle text, source links, and 22 expected pairwise ranking/contrast comparisons spanning 17 mechanic categories. It includes cases for:
- mana rocks and colorless versus color-flexible mana,
- blink effects versus exile removal,
- token-creation replacement effects versus token-making spells,
- counter replacement effects,
- sacrifice outlets versus sacrifice-as-additional-cost spells,
- repeatable card-draw triggers versus one-time ETB draw,
- death-triggered draw and upkeep draw,
- enter-the-battlefield damage triggers,
- counterspells versus unrelated removal,
- graveyard-to-battlefield reanimation versus graveyard-to-hand recovery,
- replacement effects versus triggered effects.

Run fixture schema/coverage checks without a browser:

```sh
node tests/run-card-benchmark-data.cjs
```

The browser runner loads the JSON fixture and passes it to `runManaSearchRealCardBenchmarkSuite`, which uses production parsing, repeatability annotation, profile construction, and scoring. It also executes the 12-case `runLocalBenchmarkInApp()` end-to-end retrieval/ranking benchmark with bundled local assets, then verifies that the developer inspector captures request-scoped progress, stream/preview events, run outcomes, and a real run-to-run comparison. Fixture card pages are provenance links only; the tests are deterministic/offline and do not fetch card data during runs. When modifying a card Oracle-text fixture, recheck its linked reference page and retain the card source URL.


### Independent mechanical-ranking benchmark

The separate `tests/fixtures/mtg-mechanical-ranking-benchmark.json` is a 12-case / 58-card mechanical-equivalence set with 48 candidate pairs (24 same-mechanic positives and 24 hard negatives). It keeps the original nine development cases and adds three **held-out** cases on removal, reanimation, and mana acceleration. All 15 held-out card records are disjoint from the development set. The production evaluator reports development and held-out results separately; the original threshold calibration remains unchanged.

See [Mechanical-ranking benchmark documentation](../docs/mechanical-ranking-benchmark.md) for the case rationales, split policy, validation rules, and production evaluation commands. Run the dependency-free validator with:

```sh
node tests/validate-mechanical-ranking-benchmark.cjs
```


### Balanced scoring and strategic-role baselines

The fixture `tests/fixtures/mtg-scoring-baseline.json` contains two complementary, manually labeled sets, while card selection has its own independent fixture:

- Eight four-candidate scenarios with an exact 8-per-class balance across **same mechanic**, **same role/different mechanic**, **surface-only**, and **poor match**. Four scenarios are mechanic-equivalence queries and four are deck-role queries. It includes a same-power/toughness creature decoy (Llanowar Elves vs. Soul Warden).
- Thirty-six explicit strategic-role pairs. The original 24 development pairs cover **mana acceleration**, **repeatable card advantage**, **token production**, and **sacrifice outlets**. A separate 12-pair held-out split adds **library tutoring** and **protection**, with three positive alternatives and three hard negatives for each new family. Every pair has a rationale; the held-out card records are disjoint from development scenarios and role pairs. The development labels and existing calibration remain unchanged.

These labels are manually curated expectations, not guessed relevance scores. The browser runner measures mechanical, functional, strategic-role, creature-stat, type-line, and card-proximity channels independently, so an improvement in one kind of relevance cannot hide a regression in another. Strategic-role scores now use structured evidence rather than treating a shared role label as sufficient by itself.

The role-pair fixture marks every record as `development` or `held-out`; `node tests/run-scoring-baseline-data.cjs` enforces split membership, held-out card disjointness, and 3:3 positive/hard-negative balance for library tutoring and protection. These two new families add benchmark coverage only: they do not enable new scoring weights or change production scoring.

Strategic-role profiles now retain multiple supported labels rather than truncating to four. Each role includes an independent confidence estimate and structured evidence for **actions**, **resources**, **timing**, **repeatability**, **costs**, and **restrictions**. The confidence estimate reflects the number of evidence facets present, repeatability-parser confidence, and the number of role-specific anchors. The strategic-role scorer compares resources, role-level action families, repeatability, activation costs, timing, and restrictions. Evidence-based tuning is currently enabled only for the four benchmarked role groups: mana acceleration, card advantage, tokens, and sacrifice outlets. It normalizes different implementations of those deck jobs (for example, a mana dork and a land aura) only within the role channel; all other role families retain their previous scoring formula until they have equivalent labeled coverage. Mechanical graph/function scores remain independent. Activated sacrifice costs are distinguished from one-shot spell additional costs, and one-shot token creation is recorded separately from repeatable token engines.

The browser runner records ranks and score summaries for the four-class scenarios, plus per-pair role scores and the full source/candidate role evidence. It still measures creature Power/Toughness independently from type-line similarity and full card proximity, and records zero-score channels as no rank. The full 12-scenario local retrieval benchmark remains a separate end-to-end measure.

Run the fixture validation:

```sh
node tests/run-scoring-baseline-data.cjs
```

The browser regression verifies the structured role-evidence shape, representative role recognition, the draw-trigger/card-advantage distinction, the equal-stat decoy, and no-evidence ranking behavior. It also enforces a minimum positive-pair mean for each role family, checks that positive pairs beat negative controls, asserts that Llanowar Elves/Wild Growth receive meaningful role similarity without becoming mechanically equivalent, and guards against evidence-score changes leaking into unbenchmarked role families. It creates `tests/baselines/scoring-baseline-current.json`; GitHub Actions uploads it as `manasearch-scoring-baseline-<commit>` for 90 days. These role-channel adjustments leave mechanical and functional scoring weights untouched.

### Card-selection benchmark

The standalone `tests/fixtures/mtg-card-selection-benchmark.json` contains 4 cases / 28 cards / 24 source-candidate pairs. Its development and held-out splits each contain 12 pairs, balanced at 6 card-selection positives and 6 hard negatives. Each case includes one raw-draw, one mill, and one graveyard-recursion negative. All card records are disjoint between splits. The browser regression passes this fixture directly into the production strategic-role scorer and reports development and held-out scores separately.

Run its dependency-free validator:

```sh
node tests/validate-card-selection-benchmark.cjs
```

The validator checks label definitions, the two splits, balanced positives/negatives, all three hard-negative kinds, per-case expected ordering, rationales, card references, and held-out disjointness. The production scorer now assigns a separate `card_selection` profile for scry, surveil, top-library filtering/reordering, and hand loot/rummaging. The browser report includes per-candidate method/scope/operation/destination evidence and requires every positive to score above every hard negative within its case, with development and held-out metrics reported independently. See [Card-selection benchmark documentation](../docs/card-selection-benchmark.md) for the labels, cases, scoring contract, and holdout policy.

## 4. Run the benchmarks from the deployed browser console

After the current build has deployed, open ManaSearch, open DevTools, and run:

```js
await runManaSearchRealCardBenchmark()
// The suite-named entry point also works without passing a fixture:
await runManaSearchRealCardBenchmarkSuite()
```

Both no-argument entry points download the small JSON benchmark fixture from the same GitHub Pages deployment, then run the production parser/profile/mechanical scorer in the current browser tab. They make no Scryfall requests and require no backend, paid service, or additional hosting. The returned report includes `pass`, `passed`, `total`, `cardChecks`, `pairChecks`, `categories`, and `failures`.

To run the other local suites individually in the console:

```js
runMechanicalRegressionSuite()
runManaSearchMechanicalRegressionSuite()
runManaSearchRepeatabilityRegressionSuite()
runManaSearchHighlightIsolationSuite()
runManaSearchPerformanceSuite()
```

The console helper requires the Pages artifact to include `tests/fixtures/mtg-mechanical-benchmark.json`; the deployment workflow now copies that fixture and `pako.min.js` to the published site. The repo remains a static GitHub Pages site: the benchmark uses a same-origin static JSON download, and all parsing/scoring happens locally in the browser.


## GitHub Pages deployment failures

The site itself is static: Node.js is not installed on or required by visitor devices. The separate regression workflow uses Node 24 only to run automated tests on GitHub-hosted runners. The Pages workflow assembles and uploads static files without a Node setup step.

The deploy workflow uses `cancel-in-progress: false` to avoid canceling a live Pages deployment and leaving it blocked. If a pre-existing stale deployment still blocks the first run, copy the exact 40-character ID shown after `Please cancel` in the deploy log, then manually run `.github/workflows/recover-stuck-pages-deployment.yml` with that ID. It cancels only the specified deployment; then rerun the deployment workflow. Do not provide an arbitrary ID.


### Which benchmark should I run?

- `await runLocalBenchmarkInApp()` is the end-to-end search/retrieval benchmark. It intentionally runs the 12 predefined scenarios in `BENCHMARK_SUITE` (including Counterspell twice for different highlight/constraint conditions). It is not intended to iterate over every card fixture in the scorer corpus, and it changes the active source card/search UI as it runs.
- `await runManaSearchRealCardBenchmark()` and `await runManaSearchRealCardBenchmarkSuite()` run the offline mechanical-scoring benchmark: currently 31 card parsing checks plus 22 pairwise comparisons (53 checks total across 17 categories). They do not launch full similarity searches or mutate the UI search state.
- `runManaSearchRealCardBenchmarkSuite({ benchmark: fixture })` remains available for callers that already loaded the fixture; with an explicit fixture the core suite stays synchronous. With no argument it now loads the static fixture and returns a Promise, so use `await`.

### Optional Search intent UI regression

In the live browser console, call `runManaSearchIntentRegressionSuite()` to exercise the production search-intent model against Rhystic Study and Chronicler of Heroes, including Exact vs Flexible highlights. To see the panel itself, enable **Show Search intent panel** in Preferences. The regression suite does not start a search or change ranking weights.


## 5. End-to-end retrieval quality metrics

The `runLocalBenchmarkInApp()` benchmark exercises the full local retrieval and ranking path.
Its report includes Recall@20/@50/@100, Precision@10/@20, MRR, nDCG@10/@20, retrieval-stage
candidate-pool recall, and semantic ability coverage/query-view provenance. Use the stage metrics
to tell whether an expected card was missed by retrieval or found and then ranked too low. This
benchmark is separate from the offline 31-card/22-pair mechanical scorer benchmark above.

### Running the full live-search benchmark in Chromium

Run from the repository root after installing Playwright and Chromium:

```sh
npm install --no-save playwright@1.55.0
npx playwright install chromium
node tests/run-live-search-benchmark.cjs
```

This opens ManaSearch in headless Chromium and calls the production `runLocalBenchmarkInApp()` entry point. It runs the 12 configured end-to-end search scenarios against the bundled `cards.bin` and `semantic-index.bin` assets, without runtime Scryfall/card API requests. It writes `search-quality-benchmark.json` with per-scenario Recall@K, retrieval/filter/scoring/pruning recall, MRR, NDCG, precision, expected-card ranks, semantic-retrieval provenance, and retrieval-stream coverage.

GitHub Actions runs the same benchmark on pushes to `feature/search-debug-inspector` and pull requests to `main`. Download the `manasearch-live-search-quality-<commit>` artifact to compare scenario-level results across algorithm builds. An incomplete, blocked, errored, or runtime-card-API-backed run fails the workflow; low relevance metrics remain visible in the report rather than being hidden behind a simple pass/fail threshold.

The semantic unit tests use a deterministic fake tokenizer to verify that the builder's guard
splits oversized documents without truncating the final ability text. GitHub Actions also runs the
browser regression, where the local test server must serve `.mjs` files with a JavaScript MIME type
so the shared semantic module loads as a browser ES module.


## Developer search inspector

The feature branch includes a floating **Developer inspector**. Run a normal Find Similar Cards search, then inspect **Pipeline**, **Candidates**, and **Exclusions** to follow the real retrieval and scoring path. The Candidates view includes pre-relevance-floor score snapshots; Exclusions compares candidate membership across pipeline stages and shows hard-filter reasons. **Copy JSON** exports the UI state, production diagnostics, worker messages, and event timeline together.

See [developer-search-inspector.md](../docs/developer-search-inspector.md) for the full workflow, field meanings, and interpretation limits. The inspector is passive and must not be used as a substitute for the existing regression and retrieval-quality benchmarks.


Recent parser guards also distinguish explicit `{T}: Add one mana` abilities (including unrestricted one-mana rocks such as Arcane Signet) from parser fallbacks, and require token-specific replacement text before assigning the `token_multiplier` function. Counter-doubling cards such as Vorinclex, Monstrous Raider must not be labeled as token producers.

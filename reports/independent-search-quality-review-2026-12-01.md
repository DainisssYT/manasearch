# ManaSearch search-quality review (read-only)

**Review date:** 2026-12-01  
**Requested source snapshot:** b28ff613662e4eb5fcf4a573132d07d9657b6d2f  
**Repository:** DainisssYT/manasearch  
**Scope:** search quality, failure attribution, benchmark coverage and evidence limitations. No implementation or benchmark changes were made.

## Executive assessment

The strongest supported conclusion is **ranking quality, not retrieval coverage, is the limiting factor in the observed live-search suite**. In the preserved 12-scenario run, every labeled expected card was present by the retrieval stage and survived filtering, deduplication, scoring and pruning (retrievalRecall, filterRecall, dedupRecall, scoringRecall and pruningRecall are all 1.0). Yet mean Recall@20 is only 0.528, nDCG@20 is 0.459, and Precision@20 is 0.15. Three scenarios have zero expected cards in the top 20.

The clearest query groups to investigate are (1) broad, intent-sensitive semantic searches—life-for-card-advantage and fast mana; (2) constrained interaction searches—low-cost counterspells and low-cost burn; and (3) subtype/condition-sensitive searches—Merfolk lords and spell-cost reduction. The expected cards are retrieved in each case, but are frequently outranked by broad lexical or functional neighbors.

There is also a material **benchmark-label integrity** issue. A same-baseline linter flags some expected cards as incompatible with active search filters/highlights. Those cases should not be used as clean ranker evidence until their intent and strictness are reconciled. This especially affects the reanimation and fast-mana scenarios. The live benchmark also has sparse positive-only gold sets, so its precision metrics do not represent fully judged relevance.

## Snapshot, method and provenance

- Inspected the requested commit tree and existing documentation/fixtures at b28ff613662e4eb5fcf4a573132d07d9657b6d2f.
- Read the preserved GitHub Actions live-search report and logs from run [46493718690](https://github.com/DainisssYT/manasearch/actions/runs/46493718690), plus regression run [46493718724](https://github.com/DainisssYT/manasearch/actions/runs/46493718724) and their uploaded benchmark artifacts.
- The live-search artifact records app build 20261130-2054, with cards.bin and semantic-index.bin; it reports runtimeCardApiUsed: false. The bundled static corpus metadata lists 39,412 cards and 82,582 semantic documents (generated 2026-11-29).
- **Commit provenance caveat:** the workflow run is associated with PR head b28ff613…, but the artifact naming and scoring snapshot record the PR merge-test commit 9bf4d13f8d6a8eb4995055b0d0b4cd06b81f10f0. GitHub pull-request workflows check out a merge test tree by default. I therefore treat these as the preserved CI measurements associated with the requested PR head, not as a separately reproduced run of the bare head tree.
- This is an artifact/log review, not a fresh benchmark execution. No query corpus, weights, fixtures, application files, workflow files or PR content were edited. No benchmark was rerun locally.

## Live-search baseline metrics

The primary uploaded report contains three passes against the same app build. The first pass is the run-level point estimate below; three-pass spread is shown separately.

| Metric | First pass | Three-pass summary / context |
|---|---:|---:|
| Scenarios measured | 12 / 12 | 0 blocked; 0 errored |
| Recall@5 | 0.4389 | — |
| Recall@10 | 0.4389 | — |
| Recall@20 | 0.5278 | mean 0.5463; range 0.5278–0.5833; SD 0.0262 |
| Recall@50 | 0.8000 | — |
| Recall@100 | 0.8861 | — |
| MRR | 0.4960 | mean 0.4968; range 0.4960–0.4982; SD 0.0010 |
| nDCG@10 | 0.4231 | — |
| nDCG@20 | 0.4587 | mean 0.4650; range 0.4587–0.4778; SD 0.0090 |
| Precision@10 | 0.1667 | — |
| Precision@20 | 0.1500 | — |
| Retrieval-stage recall | 1.0000 | 1.0000 in all three passes |

The search benchmark used the standard overall-match configuration, default weight offsets, and no matrix-sweep or diverse-spread option. The benchmark runner reports no page errors, console errors or failed requests. Four scenarios achieved full Recall@20 in the first pass, but two of these are weak quality tests because they have only one or two expected positives and/or extremely small candidate sets.

### Representative live-search outcomes

Ranks below are the final ranks recorded in pass 1. All listed expected cards are marked as retrieved, filtered, deduplicated, scored, retained past the relevance floor and finally ranked. Candidate counts are scored candidates unless otherwise indicated.

| Query group / scenario | Expected-card ranks | Recall@20; MRR; nDCG@20 | Candidate pool | Classification and confidence |
|---|---|---|---:|---|
| **Low-cost blue interaction** (Deprive, Logic Knot, Memory Lapse) | 25, 196, 30 | 0.000; 0.040; 0.000 | 230 | **Ranking error, medium-high.** All three targets survive every pipeline stage but sit below the top 20. Top results include several narrower or otherwise different counterspells. Query text is essentially “Counter target spell”; the “low-cost” distinction is not explicit in the recorded Search A/B query, so the benchmark intent needs tightening too. |
| **Red low-cost instant burn** (Shard Volley, Galvanic Blast, Play with Fire, Fiery Impulse, Wild Slash) | 5, 35, 11, 170, 37 | 0.400; 0.200; 0.226 | 1,517 | **Ranking error plus one known label conflict, medium.** Four other expected cards are all retrieved, but only two rank in the top 20. Fiery Impulse is explicitly declared an intentional exact-highlight conflict and should not count as a strict ranker failure. The broad recorded query is oracle:lightning OR oracle:bolt; it does not explicitly encode “low-cost instant”. |
| **Blue Merfolk tribal lords** (Master of the Pearl Trident, Merfolk Sovereign, Merrow Reejerey) | 3, 24, 25 | 0.333; 0.333; 0.235 | 1,677 | **Ranking error, high.** Generic blue anthem/tribal cards (e.g. Favorable Winds, Supreme Phantom) outrank the more specific Merfolk candidates. The retrieved-card set is broad and the query expansion (merfolk OR get OR islandwalk) does not enforce creature subtype or tribe-target scope strongly enough. The gold list may also omit other valid Merfolk lords. |
| **Recurring card advantage for life** (Dark Confidant, Necropotence) | 57, 288 | 0.000; 0.018; 0.000 | 3,540 | **Ranking error plus incomplete/ambiguous gold, medium.** Both targets are present, but neither reaches the top 50. The expansion combines broad beginning/upkeep/draw/lose terms and admits many unrelated high scorers. Only two positives are labeled for a broad semantic-analogy query. |
| **Grand Arbiter cost-reduction line** (Pearl Medallion, Thornscape Familiar, The Wind Crystal) | 11, 17, 36 | 0.667; 0.091; 0.243 | 2,970 | **Ranking error, medium.** All targets survive the pipeline, but unrelated or differently scoped cost reducers occupy the first ten positions. This points to weak preference for the source’s “white spells you cast” applicability rather than lack of cost-reduction retrieval. |
| **Unconditional counter exact sentence** (Cancel, Arcane Denial, Dissolve, Dissipate, Dismiss) | 1, 3, 13, 43, 55 | 0.600; 1.000; 0.598 | 123 | **Partial ranking issue, medium-low.** The first relevant result is rank 1, so MRR is perfect, while two of five labels remain outside the top 20. This is a useful reminder that MRR alone hides incomplete top-k coverage. |
| **Black cheap reanimation engines** (Persist, Animate Dead, Exhume) | 4, 81, 106 | 0.333; 0.250; 0.202 | 2,218 | **Benchmark/data gap; ranker conclusion withheld.** Although the raw ranks are poor for two labels, the linter marks all three expected cards as incompatible with the active exact-highlight constraint. Resolve the label/constraint conflict before treating these ranks as a valid failure measurement. |
| **Fast mana artifacts** (Mana Vault) | 49 | 0.000; 0.020; 0.000 | 3,370 | **Benchmark/data gap; likely ranking concern, low-medium.** The candidate appears at rank 49 after broad artifact/mana retrieval, but the linter says the expected Mana Vault label conflicts with the active exact-highlight constraint. If the task is archetypal “fast mana” rather than exact text, the benchmark needs a role-level contract and relevant speed/cost judgments. |

**Useful controls, but weak generalization evidence:** White board-wipe matching ranks all three expected cards 1–3; white catch-up land ramp ranks its single expected card first; modal blue instants ranks Cryptic Command first. The token-engine scenario returns only two candidates for two expected cards, and its linter flags Doubling Season as rejected by active filters. The modal and catch-up cases each have only one labeled positive. These controls demonstrate that narrow, specific retrieval can work, but do not establish broad precision.

### Repeatability

Most weak scenarios are stable across the three same-build passes: red burn, reanimation, Merfolk, fast mana, card advantage, cost reduction and exact counter retain identical expected ranks. **Low-cost blue interaction is the exception:** Recall@20 is 0.000, 0.667, 0.000 across passes; the three expected ranks move from 25/196/30 to 15/180/17 and back. Overall MRR barely moves, so an aggregate stability check can hide a threshold-crossing per-query fluctuation.

## Failure taxonomy

### 1. Retrieval misses: none observed in this 12-query artifact

Every expected item in every live scenario has retrievalRecall = 1, and the same is true for filter, deduplication, scoring and pruning recall. The per-card stage evidence reports all expected examples as present through final ranking. The listed retrieval streams also report full coverage without retry exhaustion. **There are zero observed expected-card retrieval misses in this sample.**

This does not show that retrieval is generally solved: the benchmark only has 12 curated cases, the expected sets are sparse, and the corpus is a single bundled static snapshot. There is no deliberately designed “should retrieve but missing” challenge set here. Do not extrapolate 100% to new vocabulary, newly printed cards, other query families or production traffic.

### 2. Ranking errors: strongest evidence

The cleanest evidence comes from blue interaction, Merfolk, red burn (excluding the declared Fiery Impulse conflict), card-advantage-for-life and cost reduction. In these cases expected cards make it through the complete pipeline, but other candidates rank ahead of them. Several candidate pools are large (1,517–3,540 scored cards), and recorded query expansions use broad OR terms. The dominant failure pattern is **intent specificity is not preserved strongly enough at final ranking**: mana cost, subtype/tribe, target applicability, or semantic “draw in exchange for life” context gets diluted by generic textual/function similarity.

Confidence is highest where the candidate ranks and intent mismatch are unambiguous (Merfolk and cost reduction), and lower where the query/gold contract itself is under-specified (low-cost interaction and card advantage).

### 3. Benchmark/data gaps: substantial and directly evidenced

The regression log’s label-lint output identifies six rows needing adjudication:

| Scenario | Expected item | Linter classification |
|---|---|---|
| Token engine (test 2) | Doubling Season | Potentially impossible label: active benchmark filters reject it |
| Red burn (test 4) | Fiery Impulse | Declared intentional conflict: exact-highlight constraint rejects it |
| Reanimation (test 5) | Animate Dead, Exhume, Persist | Potentially impossible labels: exact-highlight constraint rejects them |
| Fast mana (test 8) | Mana Vault | Potentially impossible label: exact-highlight constraint rejects it |

These are not reasons to alter the implementation during this review; they are reasons to clarify which benchmark task is being measured. A strict exact-highlight benchmark and a broad role/analogy benchmark cannot share positive labels without recording exceptions or separating metric tracks.

Other material data gaps:

- Live scenarios are judged mainly against small positive lists (1–5 cards) without a comprehensive graded relevance set or explicit hard-negative list. Unlisted alternatives may be useful, which makes Precision@k incomplete and makes rank failures harder to diagnose.
- “Low-cost”, “fast mana”, “tribal lord” and broad semantic analogy are not consistently translated into explicit machine-testable criteria in the recorded query constraints.
- Green token engine returns exactly two candidates for two expected cards; this tests exact recovery of a tiny set, not candidate discrimination.
- Modal blue and catch-up ramp each have only one expected positive; full recall can coexist with very low precision against the sparse gold list.
- Strategic-role and card-selection fixtures evaluate known source/candidate pairs in the scorer. They do **not** test end-to-end search recall over the full corpus for library selection, tutoring, or protection queries.

## Existing scorer baselines: useful, but a different test surface

The regression artifacts show strong pairwise separation on curated scorer inputs:

- **Mechanical ranking:** 12 cases / 48 candidate pairs; 12/12 strict positive-vs-negative separations and 48/48 pairwise wins. Development: 9/9 cases and 36/36 comparisons. Held-out: 3/3 cases and 12/12 comparisons. Exact expected ordering matched in 9/12 cases. Counterspell family is the weakest margin: positive mean 0.9334 vs hard-negative mean 0.8031, gap 0.1303 and worst-case margin only 0.0103; no held-out counterspell case exists.
- **Strategic-role scoring:** 36 pairs across six roles (six pairs per role; development 24, held-out 12). Same-role mean vs not-same-role mean: mana acceleration 0.6623 vs 0; repeatable card advantage 0.8371 vs 0; token production 0.7561 vs 0; sacrifice outlet 0.7801 vs 0; library tutoring 0.8839 vs 0; protection 0.7254 vs 0.
- **Card-selection scoring:** four cases / 24 pairs; pairwise accuracy 1.0 and strict separation in all four cases, including both held-out cases.

These results suggest that the structured scorer can separate carefully chosen positive/negative pairs. They do not contradict the live-search failures: the scorer fixtures score preselected pairs, whereas live search must retrieve, score and order thousands of plausible candidates. The negative means of exactly zero and the small hand-curated sets also make these optimistic diagnostic baselines, not broad estimates of production ranking accuracy.

## Prioritized follow-up work (each tied to observed evidence)

1. **Resolve benchmark contract conflicts before tuning.** Reconcile the six linter rows above. Split strict exact-highlight evaluation from broader mechanic/role similarity evaluation, or encode explicitly accepted exceptions. Re-run the label linter and only use conflict-free expected positives in strict ranking metrics. This is required to interpret the current reanimation, fast-mana, token and burn figures.
2. **Add intent-aware ranking judgments for interaction, burn and tribal queries.** Use the observed ranks in Low-Cost Blue Interaction (25/196/30), Red Burn (5/35/11/170/37, excluding Fiery Impulse) and Merfolk (3/24/25) as regression examples. Label the relevant mana-value band, spell speed, target class and creature subtype/tribe; add hard negatives and valid alternatives; report per-intent Recall@k, nDCG and precision with judged candidates. The recorded queries currently under-specify one or more of these dimensions.
3. **Strengthen semantic-role evaluation for life-for-cards and cost reduction.** Expand the two-card card-advantage gold set and three-card cost-reduction set; label recurring trigger, life payment, target spell color/type and conditional applicability. Preserve the observed Dark Confidant / Necropotence ranks (57/288) and Grand Arbiter ranks (11/17/36) as regression cases, but do not treat unjudged top results as confirmed negatives.
4. **Add an actual end-to-end retrieval benchmark for card-selection, tutoring and protection.** The current 24-pair selection suite and held-out tutoring/protection role pairs are scorer-only. Add realistic query scenarios over the full corpus with expected target sets and genuine retrieval-miss examples, not just fixed source/candidate pairs.
5. **Track per-scenario volatility, not only suite averages.** Preserve multiple fresh-context runs and publish per-query rank distributions. Low-Cost Blue Interaction crossed the top-20 boundary across passes while aggregate MRR remained nearly unchanged.
6. **Only after quality labels are sound, revisit broad candidate pools.** The card-advantage, fast-mana, cost-reduction and burn cases score 1,500–3,540 candidates. Investigate whether query expansion and intent-aware ordering can reduce noise without dropping expected cards. Do not optimize retrieval recall based on this evidence alone: no live-query expected target was lost before ranking in this sample.

## Conclusions withheld / limitations

- There is insufficient evidence here to claim a systematic retrieval-recall problem or, conversely, that production retrieval never misses.
- There is insufficient gold coverage to quantify true precision for broad role/analogy queries. Unlisted candidates are not proven negatives.
- The fast-mana and reanimation live results are not clean ranker evaluations until their exact-highlight label conflicts are resolved. Fiery Impulse is explicitly intentional conflict; Doubling Season is flagged by filter conflict.
- Pairwise mechanical/role/selection benchmarks are small, hand-curated and scorer-only. They should be treated as diagnostic evidence, not estimates of user-level query success.
- The benchmark uses a bundled 2026-11-29 card/semantic snapshot, not runtime card API retrieval or a sample of production user traffic.
- The live-search benchmark’s CI merge-test commit marker is 9bf4d13f…; the requested PR head is b28ff613…. No independent local replay was performed against a detached bare b28ff613… checkout.

## Evidence references

- Requested source tree: [b28ff613662e4eb5fcf4a573132d07d9657b6d2f](https://github.com/DainisssYT/manasearch/tree/b28ff613662e4eb5fcf4a573132d07d9657b6d2f)
- Live-search run and uploaded raw report: [workflow run 46493718690](https://github.com/DainisssYT/manasearch/actions/runs/46493718690)
- Regression run, including label lint, scoring baseline and mechanical evaluation: [workflow run 46493718724](https://github.com/DainisssYT/manasearch/actions/runs/46493718724)
- Related baseline fixtures/docs: tests/fixtures/mtg-scoring-baseline.json, tests/fixtures/mtg-mechanical-ranking-benchmark.json, tests/fixtures/mtg-card-selection-benchmark.json, docs/mechanical-ranking-benchmark.md, docs/card-selection-benchmark.md, docs/live-search-benchmark-stability.md, and static-data-meta.json.

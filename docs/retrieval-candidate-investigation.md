# ManaSearch candidate-retrieval investigation

## Scope and method

- Read-only reference: `b28ff613662e4eb5fcf4a573132d07d9657b6d2f` (the head of PR #20 at the time of this investigation).
- Investigation uses the exact-head GitHub Actions live-search quality artifact from run [46493718690](https://github.com/DainisssYT/manasearch/actions/runs/46493718690), created for that SHA. The report's build is `20261130-2054`.
- Runtime data source: bundled `cards.bin` and `semantic-index.bin`; the benchmark reports no runtime card API use.
- Evaluation: 12 end-to-end search scenarios with 32 expected cards, including retrieval-stage membership and later pipeline-stage membership.

The benchmark completed all 12/12 scenarios with zero blocked or errored tests. It reported mean retrieval recall **1.000**, versus final Recall@20 **0.5278**, MRR **0.4960**, and nDCG@20 **0.4587**. The report also includes three same-build repetitions: retrieval recall was **1.000 in all three runs** (range 0, standard deviation 0); Recall@20 ranged from 0.5278 to 0.5833.

## Candidate-generation misses versus ranking mistakes

All **32/32 expected cards** were marked present at every recorded stage:

| Stage | Expected cards retained |
|---|---:|
| Raw retrieval | 32/32 |
| Passed hard filters | 32/32 |
| Deduplicated | 32/32 |
| Meaningful parse | 32/32 |
| Scored | 32/32 |
| Passed relevance floor | 32/32 |
| Final ranking | 32/32 |

This is the key separation for this data set: none of the labeled expected cards was lost in candidate generation, filtering, deduplication, parse qualification, scoring admission, or relevance-floor pruning. The low top-20 recall is therefore a **ranking/order problem after retrieval**, not evidence that the retrieval stage failed to generate the expected cards.

Representative cases:

- **Low-Cost Blue Interaction:** Deprive ranked 25, Memory Lapse 30, and Logic Knot 196. All three were retrieved, passed filters, were scored, passed the relevance floor, and were present in final ranking. Logic Knot's recorded similarity score was about 0.869 and its mechanical score about 0.801, but it still landed at 196.
- **Black Cheap Reanimation Engines:** Persist ranked 4, while Animate Dead ranked 81 and Exhume 106. All three cleared every recorded pipeline stage.
- **Fast Mana Artifacts (Archetypal Role):** Mana Vault was retrieved and scored, but ranked 49.
- **Recurring Card Advantage For Life (Semantic Analogy):** Dark Confidant ranked 57 and Necropotence 288; both remained in the final ranking after passing retrieval and the intervening stages.

These examples should not be “fixed” by raising retrieval limits or lowering similarity floors: the benchmark already demonstrates those candidates reached ranking. Such a retrieval change would enlarge candidate pools without addressing the observed ordering error.

## Retrieval implementation inspected

The baseline has several mechanisms specifically intended to protect candidate recall:

1. `scripts/build-static-data.mjs` builds one semantic document per card face / Oracle ability chunk, using the shared `scripts/semantic-text.mjs` construction and the model's real tokenizer. It rejects over-budget documents rather than silently truncating them.
2. `semantic-search-worker.js` scans semantic rows, aggregates the strongest row by normalized card name in a map shared across index chunks, and only then sorts and applies the per-query unique-card limit. Duplicate ability rows therefore do not consume multiple result slots.
3. `mergeSemanticRetrievalRanks` in `scripts/semantic-text.mjs` unions card hits across the intent and ability-query views using reciprocal-rank fusion, retaining cards discovered by a single view and recording source-ability coverage.

The investigation did not find evidence in the measured cases that an expected card was missing from those retrieval paths. The current targeted regression suite already covered repeated rows within one index chunk; the added test in this branch extends that contract to duplicate card names that appear in separate index chunks.

## Root cause and decision

**Root cause of the measured top-20 deficit:** expected candidates are being retrieved, retained, and scored, but many are ordered too low in the final result list. The clearest measured symptoms are ranks 81/106 for Animate Dead/Exhume and 57/288 for Dark Confidant/Necropotence despite complete retrieval-stage coverage.

**Candidate-generation root cause:** not established by this benchmark. There are no labeled expected-card retrieval misses in its 12 scenarios, so attributing these low ranks to query generation, index coverage, semantic cutoff, or per-query candidate caps would contradict the measured stage evidence.

**Change decision:** no production retrieval algorithm change is warranted by this evidence. In particular, this branch does not alter thresholds, retrieval result limits, the semantic index, ranking/scoring code, benchmark definitions, or shared benchmark assets. It adds only a retrieval regression test for global unique-card aggregation and this report. A future reproducible case in which a relevant card is absent from every retrieval stream should be traced at the retrieval boundary before considering an algorithm change.

## Files changed on this branch

- `tests/retrieval-candidate-regression.test.mjs` — regression test that places duplicate rows for the same normalized card in separate worker index chunks and verifies deduplication happens before applying the unique-card result limit.
- `docs/retrieval-candidate-investigation.md` — this evidence and root-cause report.

## Validation limits

The numerical comparisons above come from the exact-baseline CI artifact. This execution environment did not provide a local checkout of the full repository or a way to run its Node/Chromium workflow, so the new test has not been executed here. The branch is based directly on the specified baseline and the new test is additive; CI execution remains the next verification step. The 12-scenario fixture is a finite sample and does not prove that retrieval never misses a relevant card for arbitrary user queries.

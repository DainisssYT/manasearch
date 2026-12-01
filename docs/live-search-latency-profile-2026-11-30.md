# Live-search latency profile

- Generated: 2026-11-30T18:58:50.668Z
- Baseline commit: `7d7d155d5d2afbee27f4d328ad216148f58483f1`
- Candidate commit: `39a9bc674d428db69506e54e8e0215370caf01f0`
- Environment: Linux, Node v24.22.3, Playwright 1.55.0, Playwright-managed Chromium 140.0.7339.16 (Playwright build v1187)
- Measurement: 5 independent one-pass Chromium runs per build, 12 identical scenarios per run; medians/ranges/SD below use the five run samples.
- The per-scenario stage times are read from the preserved raw benchmark reports. This analysis does not invoke application code or rerun the benchmark.

## Suite-level stage budget

Stage durations are summed over the 12 scenarios within each independent run, then summarized across five runs. Share uses candidate median stage sum divided by candidate median instrumented total. Individual stage medians are summarized independently, so shares may not sum to exactly 100%.

| Stage | Baseline median ms | Candidate median ms | Δ ms | Δ % | Candidate share | Candidate range ms | Candidate SD ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| Retrieval | 38,119 | 38,063 | -56 | -0.15% | 29.19% | 602 | 220.6 |
| Semantic hydration | 25,665 | 25,679 | +14 | +0.05% | 19.69% | 455 | 175.8 |
| Scoring | 65,280 | 65,598 | +318 | +0.49% | 50.30% | 488 | 178.9 |
| Ranking | 196 | 204 | +8 | +4.08% | 0.16% | 30 | 11.3 |
| Render | 275 | 297 | +22 | +8.00% | 0.23% | 83 | 32.1 |
| Instrumented total | 129,600 | 130,407 | +807 | +0.62% | 100.0% | 1,535 | 547.8 |

Candidate median instrumented total across scenarios: **130,407 ms** per 12-scenario run. Median outer runner duration: **135,832 ms**. The remaining **5,493 ms** is harness/browser overhead not represented by the per-scenario stage timers.

## Slowest candidate scenarios

Sorted by candidate median `totalMs`. Values and ranges are across five independent runs.

| Scenario | Median total ms | Retrieval | Hydration | Scoring | Ranking | Render | Scored candidates | Total range ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| White Board Wipe Rule Matcher | 22,332 | 21,877 | 9 | 426 | 3 | 6 | 12 | 525 |
| Fast Mana Artifacts (Archetypal Role) | 17,029 | 1,483 | 5,446 | 9,961 | 41 | 39 | 3,370 | 180 |
| Recurring Card Advantage For Life (Semantic Analogy) | 16,924 | 1,185 | 4,672 | 10,944 | 34 | 34 | 3,540 | 427 |
| Grand Arbiter Cost-Reduction Line | 14,599 | 1,443 | 4,063 | 8,982 | 17 | 24 | 2,970 | 287 |
| Black Cheap Reanimation Engines | 13,816 | 1,666 | 3,565 | 8,378 | 23 | 25 | 2,218 | 212 |
| Blue Merfolk Tribal Lords | 12,556 | 1,182 | 3,083 | 8,204 | 25 | 24 | 1,677 | 221 |
| Modal Blue Instants (Modal Cards) | 10,483 | 1,089 | 2,578 | 6,703 | 21 | 36 | 2,052 | 86 |
| Red Low-Cost Instant Burn Spells | 9,531 | 1,412 | 1,960 | 6,021 | 23 | 31 | 1,517 | 155 |
| Low-Cost Blue Interaction | 4,478 | 1,240 | 298 | 2,877 | 5 | 28 | 230 | 99 |
| Unconditional Counter Exact Sentence | 3,446 | 1,737 | 19 | 1,644 | 2 | 18 | 123 | 38 |
| White Catch-Up Land Ramp | 3,255 | 1,879 | 12 | 1,334 | 1 | 11 | 31 | 67 |
| Green Token Engine Synergies | 2,062 | 1,897 | 35 | 118 | 0 | 1 | 2 | 71 |

## All scenario stage medians

| Scenario | Retrieval ms | Hydration ms | Scoring ms | Ranking ms | Render ms | Total ms | Scoring candidates |
|---|---:|---:|---:|---:|---:|---:|---:|
| White Board Wipe Rule Matcher | 21,877 | 9 | 426 | 3 | 6 | 22,332 | 12 |
| Green Token Engine Synergies | 1,897 | 35 | 118 | 0 | 1 | 2,062 | 2 |
| Low-Cost Blue Interaction | 1,240 | 298 | 2,877 | 5 | 28 | 4,478 | 230 |
| Red Low-Cost Instant Burn Spells | 1,412 | 1,960 | 6,021 | 23 | 31 | 9,531 | 1,517 |
| Black Cheap Reanimation Engines | 1,666 | 3,565 | 8,378 | 23 | 25 | 13,816 | 2,218 |
| Blue Merfolk Tribal Lords | 1,182 | 3,083 | 8,204 | 25 | 24 | 12,556 | 1,677 |
| White Catch-Up Land Ramp | 1,879 | 12 | 1,334 | 1 | 11 | 3,255 | 31 |
| Fast Mana Artifacts (Archetypal Role) | 1,483 | 5,446 | 9,961 | 41 | 39 | 17,029 | 3,370 |
| Recurring Card Advantage For Life (Semantic Analogy) | 1,185 | 4,672 | 10,944 | 34 | 34 | 16,924 | 3,540 |
| Modal Blue Instants (Modal Cards) | 1,089 | 2,578 | 6,703 | 21 | 36 | 10,483 | 2,052 |
| Grand Arbiter Cost-Reduction Line | 1,443 | 4,063 | 8,982 | 17 | 24 | 14,599 | 2,970 |
| Unconditional Counter Exact Sentence | 1,737 | 19 | 1,644 | 2 | 18 | 3,446 | 123 |

## Focused findings

- **White Board Wipe Rule Matcher** is the slowest case: 22,332 ms median (range 525 ms), of which 21,877 ms (98.0%; run-to-run range 501 ms) is retrieval. It returns/scored only 12 candidates, while its query plan has 5 functional query clauses. Its local retrieval streams report fully covered searches against a 39,412-card corpus. This is a query-planning/index-execution hotspot, not a result-volume or scoring hotspot.
- **Fast Mana Artifacts (Archetypal Role)** takes 17,029 ms median (total range 180 ms); semantic hydration is 5,446 ms (stage range 91 ms; 32.0%) and scoring is 9,961 ms (stage range 70 ms; 58.5%) across 3,370 scored candidates. The dominant opportunity is reusing hydrated/parsed candidate data and reducing expensive per-candidate score work without sacrificing recall.
- **Recurring Card Advantage For Life (Semantic Analogy)** takes 16,924 ms median (total range 427 ms); semantic hydration is 4,672 ms (stage range 163 ms; 27.6%) and scoring is 10,944 ms (stage range 199 ms; 64.7%) across 3,540 scored candidates. The dominant opportunity is reusing hydrated/parsed candidate data and reducing expensive per-candidate score work without sacrificing recall.
- **Grand Arbiter Cost-Reduction Line** takes 14,599 ms median (total range 287 ms); semantic hydration is 4,063 ms (stage range 90 ms; 27.8%) and scoring is 8,982 ms (stage range 184 ms; 61.5%) across 2,970 scored candidates. The dominant opportunity is reusing hydrated/parsed candidate data and reducing expensive per-candidate score work without sacrificing recall.
- **Ranking and render are not current bottlenecks.** Across the candidate suite they account for about 0.2% each of the instrumented stage budget; improving sort speed will not materially move end-to-end search latency.
- Candidate-vs-baseline suite stage medians are close: the overall instrumented total moves by +0.62%. Treat the per-stage deltas as profiling context, not a statistically powered performance claim.

## Recommended optimization order

1. **Instrument retrieval at query/stream granularity first.** The current aggregate retrieval timer cannot attribute the 21.9-second White Board Wipe cost among Search A/B/C/E and its functional query clauses. Record each query’s elapsed time, examined postings/corpus rows, returned rows, cache hit/miss and merge/dedup cost. Then optimize repeated broad scans: compile/normalize equivalent query clauses once, reuse postings/intermediate candidate sets across streams, and execute the most selective filters before broad OR branches.
2. **Reduce hydration and scoring cost for broad candidate pools.** Fast Mana, Recurring Card Advantage and Grand Arbiter score roughly 3,000–3,500 candidates. Add safe memoization for card hydration, parsed Oracle/effect profiles and reusable source-vs-candidate feature extraction. Consider a cheap, recall-preserving prepass before expensive detailed scoring; retain a regression guard that expected cards are never dropped before scoring.
3. **Do not prioritize final sorting/rendering yet.** Their measured budget is tiny relative to retrieval, hydration and scoring.

## Reproducibility and caveats

- Both builds have 5/5 completed runs, identical scenario ID sets and zero blocked/errored tests. The same runner, Playwright/Chromium versions and Ubuntu 24.04 host class were used by the preserved stability workflow.
- Stage medians, minima, maxima, ranges and population standard deviations are reported from n=5 independent process/browser runs. Stage timers are per scenario; suite stage totals sum the 12 scenario timers inside each run.
- `totalMs` is the benchmark’s instrumented per-scenario total. Outer run duration is longer because browser setup, app load and orchestration are not included in those stage timers.
- The benchmark runs the offline `cards.bin` + `semantic-index.bin` corpus and does not use the runtime card API. Results describe this benchmark environment and query set, not every production device or user query.

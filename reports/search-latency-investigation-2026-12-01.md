# ManaSearch search-latency investigation — 2026-12-01

## Outcome

This branch contains an investigation note only. No application, scoring, retrieval, test, or benchmark-data files were changed, and no performance improvement is claimed.

The historical stage profile currently available in the repository workstream attributes approximately 79.49% of elapsed time to scoring and retrieval. Both areas are explicitly outside this task's edit boundary. The remaining semantic-hydration stage is a plausible area for follow-up, but the available evidence is not a fresh controlled baseline run and does not justify a patch by itself.

## Scope and isolation

- Repository: `DainisssYT/manasearch`
- Baseline: `b28ff613662e4eb5fcf4a573132d07d9657b6d2f`
- Branch: `agent/manasearch-search-latency`
- PR #20 was not modified.
- No scoring, retrieval, benchmark fixture, benchmark runner, or Agent 2 report file was edited.
- PR #20's changed-file set includes `app.js`, `index.html`, multiple `tests/` assets, and its own benchmark/profile documentation. This note uses a separate path and does not overlap those paths.

## Existing timing evidence (historical, not reproduced here)

The historical five-run profile dated 2026-11-30 reports these stage medians:

| Stage | Median | Share |
| --- | ---: | ---: |
| Scoring | 65.60 s | 50.30% |
| Retrieval | 38.06 s | 29.19% |
| Semantic hydration | 25.68 s | 19.69% |
| Ranking | 204 ms | 0.16% |
| Rendering | 297 ms | 0.23% |

For the White Board Wipe workload, retrieval was reported at 21.88 s of 22.33 s total (about 98% of that case).

These values are retained as directional evidence only. They are not a new measurement against this branch's baseline, and they must not be presented as a before/after result for this work.

## Source inspection and follow-up hypothesis

The baseline `semantic-search-worker.js` contains an independent data-loading path in `loadSemanticIndex()`. After fetching the binary index, it currently slices the vector region from the fetched buffer and later slices the resulting `Int8Array` again to create a transferable buffer for the main thread. That appears to create two full vector-region copies during initial hydration.

A possible infrastructure-only experiment would be to use a typed-array view into the fetched buffer for the worker-retained vectors, while continuing to make the one copy required for transfer to the main thread. This would trade retaining the original fetched buffer (including its names section) for avoiding the first vector-region copy.

I did not make this change because:
1. There is no fresh profile showing that this specific copy is material in the current workload.
2. The worker also implements semantic retrieval; changing the file without an executed equivalence/performance check risks crossing the prohibited retrieval boundary.
3. No runtime is available in this task session to validate transferred-buffer lifetime, worker readiness, result equivalence, or latency.

The cached-index branch also copies vectors and norm data before transfer. Whether that path is reached repeatedly during a normal search, and whether it is on the measured critical path, must be established before considering a change.

## Measurement and validation status

| Requirement | Status |
| --- | --- |
| New branch created from the requested baseline | Complete |
| End-to-end baseline profile on this branch | Not run |
| Before/after latency comparison | Not available |
| Same-workload output/order equivalence check | Not run |
| Application or benchmark tests | Not run |
| Source optimization justified by new measurements | None identified |

The connected GitHub interface allowed repository inspection and branch/file commits, but this session did not provide a local checkout, shell, Node.js runtime, browser automation, or a way to execute the benchmark workflow. Therefore I could not create a reproducible latency result. The absence of a code patch is deliberate rather than a claim that the current search is already optimized.

## Reproduction plan for a runtime-enabled checkout

1. Create a local worktree at the exact baseline:
   ```bash
   git worktree add ../manasearch-search-latency \
     -b agent/manasearch-search-latency \
     b28ff613662e4eb5fcf4a573132d07d9657b6d2f
   ```
2. Install the repository's pinned dependencies using the lockfile and record the Node.js version, browser/version, OS, CPU, and memory.
3. Run the same end-to-end search corpus and settings for at least five measured repetitions, keeping cold-cache and warm-cache runs distinct. Record each stage, total elapsed time, and the final ordered card IDs for each scenario.
4. Only if the hydration allocation is shown to be a meaningful portion of the critical path, apply the isolated typed-array-view experiment on a separate commit.
5. Repeat the identical workload and compare stage medians and exact result ordering/membership. Keep scoring/retrieval implementation and benchmark fixtures unchanged. Revert the experiment if the measured improvement is within run-to-run noise or results diverge.

## Final disposition

No safe measurement-justified source optimization was completed in this environment. The next actionable step is a controlled run in a runtime-enabled checkout; the semantic-index copy is a specific, bounded hypothesis to test, not a proven bottleneck or a claimed fix.

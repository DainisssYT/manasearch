# Repeated live-search benchmark runs

The existing tests/run-live-search-benchmark.cjs runs the 12-scenario local retrieval/ranking benchmark once. To measure run-to-run variance without changing that runner, use the standalone stability wrapper:

~~~sh
npm install --no-save playwright@1.55.0
npx playwright install chromium
node tests/run-live-search-stability.cjs
~~~

Run it from the repository root. It launches the existing benchmark runner five times in separate Node processes and sets its optional internal repeat count to one, so each process performs one 12-scenario measurement. Each attempt starts and closes its own headless Chromium process and uses a new, empty Playwright browser context and page; cookies, local storage, session storage, and browser cache are not shared between attempts. Every run serves the same local checkout and offline cards.bin / semantic-index.bin assets. A SHA-256 fingerprint of the application assets and both benchmark scripts is checked before and after each run. If the checkout changes during the sequence, the wrapper stops instead of mixing measurements from different builds.

## Output

By default, results are written to a timestamped folder under search-quality-stability/:

- run-01.json through run-05.json: the unmodified JSON reports produced by the existing benchmark runner.
- run-01.log through run-05.log: stdout, stderr, exit status, and timing for each attempt.
- summary.json: machine-readable aggregate, run statuses, build marker, and build fingerprint.
- summary.md: readable overall and per-scenario statistics.

Set MANASEARCH_STABILITY_OUTPUT_DIR to choose another output directory. It must not already contain any of the runner's output filenames. For example, in PowerShell:

~~~powershell
$env:MANASEARCH_STABILITY_OUTPUT_DIR = "$PWD\benchmark-results\build-a"
node tests/run-live-search-stability.cjs
Remove-Item Env:MANASEARCH_STABILITY_OUTPUT_DIR
~~~

The report calculates mean, median, minimum, maximum, range (max - min), and population standard deviation for Recall@20, MRR, and nDCG@20. It reports these for each scenario and for the overall benchmark. An overall observation is the arithmetic mean of the 12 scenario values from one run; the summary statistics are then calculated across complete runs. Failed and incomplete runs are listed separately and excluded from the statistics. Incomplete runs include missing scenarios/metrics, blocked or errored scenarios, incomplete benchmark flags, or browser page errors. Low relevance scores alone do not make a run incomplete.

The process exits with a non-zero status unless all five runs complete successfully. The summaries still get written when one or more attempts fail, so partial measurements and diagnostics remain available.

## Comparing two builds

1. Check out build A and run the five-run stability command. Save its entire output folder under a distinct name (for example, benchmark-results/build-a).
2. Check out build B and run the same command, saving to benchmark-results/build-b.
3. Compare the two summary.md files, then use summary.json for exact values. Confirm that both reports have five complete runs, the same scenario IDs, and the same benchmark environment (Node.js, Playwright, Chromium, and host machine). The build markers and fingerprints should differ when the application build differs.
4. Compare the overall means and standard deviations first, then inspect the per-scenario rows to find which cases account for a change. Treat a mean shift cautiously when it is small relative to the run-to-run standard deviation or the observed ranges. Do not compare aggregates that have different complete-run counts as though they had equal confidence.

For fair comparisons, do not change the benchmark fixtures, browser version, machine, or environment between A and B. The stability tool itself and the existing single-run benchmark runner should be the same versions for both comparisons.

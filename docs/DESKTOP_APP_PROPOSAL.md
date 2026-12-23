# Desktop App Proposal (Windows + Linux)

**Status:** Idea / planning document only. This is not approval to start implementation.
**Priority:** Future work, after the website's search quality, correctness, and reliability are in a good place.
**Scope:** A Windows and Linux desktop edition of ManaSearch that can search locally after installation and can be updated by the user from inside the app.

## 1. The idea

Make ManaSearch available as an installable desktop application for Windows and Linux while keeping the existing website available.

The desktop edition should feel like the same ManaSearch product, not a separate search engine. It should reuse the existing interface, ranking rules, filters, highlighted-text behavior, and search tests wherever possible.

The installer should include the data and runtime assets required for a working first launch. Once installed, the user should be able to disconnect from the internet and still:

- Open ManaSearch.
- Browse and search the installed card catalog.
- Highlight Oracle Text and run focused similarity searches.
- Use the normal filters, preferences, history, and other features that do not inherently need an online service.

An internet connection should only be needed for optional online content and for checking/downloading updates. The app must not depend on Scryfall, a model-hosting site, a CDN, or a remote server to perform an ordinary search.

## 2. A possible technical direction

**Preferred option to investigate: Tauri 2.** It can package an HTML/CSS/JavaScript interface in a desktop window and provide a native backend for desktop-specific tasks. This is a candidate, not a final technology decision; a small proof of concept should confirm that the existing frontend and its local search engine work reliably in the Windows and Linux webviews.

The guiding architecture should be:

- **Shared frontend:** Keep the current ManaSearch UI and JavaScript search/ranking logic as the common product implementation.
- **Thin desktop layer:** Add only the native capabilities needed for local asset access, update checks, safe data replacement, and platform integration.
- **One search engine:** Website and desktop builds should use the same ranking behavior and share regression fixtures. Do not fork the scoring rules for desktop.
- **No mandatory backend:** Do not introduce a hosted search API, account system, paid service, or server that must be running for users to search.

Tauri's official documentation describes Windows installers and Linux packaging options, and its updater documentation covers signed update artifacts. The current updater documentation describes Windows NSIS/MSI and Linux AppImage, DEB, and RPM support. These details should be rechecked when implementation actually begins:
- [Tauri 2 documentation](https://v2.tauri.app/)
- [Tauri updater plugin](https://v2.tauri.app/plugin/updater/)
- [Tauri AppImage distribution notes](https://v2.tauri.app/distribute/appimage/)

## 3. Offline-first installation

### Assets that must be available locally

The current project already builds and consumes local card and semantic data. The desktop installer should ship a mutually compatible set of at least:

- `cards.bin`
- `semantic-index.bin`
- `static-data-meta.json`

The installer must also include every runtime dependency required to search. In particular, the current app initializes the `Xenova/all-MiniLM-L6-v2` feature-extraction model, while its current Transformers.js setup disables local models. The desktop build must therefore be audited and changed so that the required model files, tokenizer/configuration files, Transformers.js code, and any required ONNX/WASM runtime assets are packaged locally and loaded from the installation or app-data directory. It must not silently fall back to downloading them.

Useful implementation references:
- [`app.js`](../app.js) — current model initialization and static asset loading.
- [`scripts/build-static-data.mjs`](../scripts/build-static-data.mjs) — card/index generation and model identifier.
- [`package.json`](../package.json) — current JavaScript dependencies.

The exact bundled asset list should be determined by tracing the actual runtime network requests and testing with network access blocked. Do not bundle build-time tools or model files that are not needed by users at runtime.

### First installation

The Windows and Linux installers should contain a complete, internally consistent data snapshot. A clean installation must not need to download the card catalog, semantic index, model, tokenizer, or search runtime before the first search.

The installer may be larger because it contains the data. That is an intentional trade-off for reliable offline use. Before release, publish the approximate installer size and the installed disk-space requirement so users know what to expect.

Linux packaging must state its supported distributions and any system webview/runtime prerequisites. A package format should not be advertised as universally portable unless it is tested on the distributions it claims to support.

### Optional online content

Card artwork, external links, and other nonessential online content should never block search. Prefer a local cache for content the user has already viewed and a clear placeholder when something is not available offline. Do not attempt to bundle the entire image library unless a later size/copyright review makes that a sensible choice.

## 4. In-app update button

Add an **Updates** area in the app, reachable from Preferences or another obvious location. The user should be able to press **Check for updates** whenever they choose. Do not require a constant internet connection or force an update check on every launch.

The update screen should check two independent things:

1. **Application update** — a newer desktop program version is available.
2. **Card/index data update** — newer card records or semantic vectors are available, even when the application itself has not changed.

Show the current installed app version and data version/build ID, the available version, a brief change summary, and the download size when known. Let the user start or cancel the download. Clearly distinguish “up to date”, “update available”, “offline”, and “update failed”.

### Application updates

Use signed release artifacts and a trusted public signing key embedded in the application. The matching private signing key must remain secret and must never be committed to this repository. Downloads must use HTTPS and be verified before installation.

The app update should:
- Detect the correct Windows or Linux build and architecture.
- Show release notes and download progress.
- Verify the signed package before applying it.
- Ask the user before installing and restarting.
- Preserve user preferences, history, and the separately managed card/index data.
- Recover cleanly when a download is cancelled, interrupted, invalid, or incompatible.

GitHub Releases could host the application packages and update metadata initially, avoiding a paid update server. Reassess hosting only if release size, bandwidth, or reliability becomes a real problem.

### Card/index-only updates

Data updates should be independent of application updates. A new card dataset should not require reinstalling the entire app when the existing app can read its format.

Publish a small versioned manifest describing:
- Data build/version ID and release date.
- Card-corpus and semantic-index format versions.
- Required minimum application version.
- File names, download URLs, byte sizes, and SHA-256 checksums.
- Card count or other useful dataset metadata.

The app should compare the manifest with the installed data and download only files that changed. For the first version, downloading the full changed data files is safer and simpler than implementing delta patches. Delta updates can be considered later if the full downloads prove too large.

Install data safely: download into a temporary versioned directory, verify checksums and metadata, validate that the files belong to the same build, and only then switch the app to the new data. Keep the previous working data until the new set has passed validation and loaded successfully. A failed or interrupted update must leave the previous dataset usable.

An application update may ship a newer bundled dataset too, but the standalone data-update path must continue to work when only the index changes.

## 5. Making search faster than the website

A desktop wrapper alone does not guarantee faster searching. The desktop build should be considered successful only if measurements show a real improvement without changing which cards the search engine ranks correctly.

The performance work should be shared with the website wherever possible, so improvements benefit both editions.

Potential areas to investigate:

- Load the local catalog and semantic index from disk rather than waiting for remote static-asset requests.
- Parse and initialize large data only once per app session; avoid unnecessary repeated decompression, parsing, and copying.
- Keep expensive search work off the UI thread, using a worker or another measured approach, so typing and scrolling remain responsive.
- Reuse the already loaded semantic model and cached query embeddings when valid.
- Initialize large optional components lazily, while making the first search ready as quickly as possible.
- Profile candidate retrieval, embedding generation, filtering, scoring, sorting, and result rendering separately. Optimize the measured bottleneck rather than guessing.
- Consider a native/Rust implementation only for a proven bottleneck. It should not be added merely because the desktop app uses Tauri.

### Performance acceptance target

Before implementation, record a repeatable website baseline using the same machine, card corpus, search fixtures, and settings that will be used for desktop tests. Measure cold launch, warm launch, first search, and repeated search separately.

A reasonable **proposed target**, not a current claim, is at least a 20% reduction in median and p95 warm-search latency compared with the website on the same test machine. Also report cold-start time and memory use; do not hide a slower first launch behind a faster repeated search.

The desktop build must not achieve speed by skipping ranking stages, changing scores, reducing the candidate set in a way that harms recall, or weakening selected-text matching. The existing mechanical and live-search ranking tests should remain green, and the same inputs should produce equivalent rankings in website and desktop builds.

## 6. Reliability and security requirements

- The app must launch and complete normal searches with network access disabled after installation.
- No search-time Scryfall requests or model-hosting/CDN requests should occur.
- Missing optional online content must not break search.
- App and data updates must be HTTPS-delivered, integrity-checked, and version-compatible.
- A failed update must not corrupt the currently installed program or dataset.
- User settings, preferences, favorites, and history must survive application and index updates.
- The app should show whether the installed card/index data is current, without making internet access mandatory.
- Build artifacts and update manifests must be generated reproducibly by CI where practical.
- Windows and the chosen Linux package targets need automated build checks plus manual clean-install, upgrade, offline, and rollback tests.

## 7. Suggested implementation stages (future work only)

1. **Finish the website first.** Continue improving search correctness, highlighted-effect ranking, result quality, and general reliability. Keep the website as the reference implementation.
2. **Benchmark and audit.** Record website performance, identify the exact runtime network requests, list all required assets, and measure current cold/warm initialization costs.
3. **Desktop proof of concept.** After the core website is dependable, package the existing UI in a minimal Tauri shell for Windows and one selected Linux target. Do not change ranking behavior.
4. **Offline packaging.** Bundle card data, semantic index, model/runtime assets, and other mandatory resources. Prove a fresh install and ordinary searches work with the network disabled.
5. **Update system.** Add separate user-triggered application and data update checks, signed app packages, checksummed data manifests, safe installation, and rollback.
6. **Performance and compatibility.** Profile desktop performance, optimize shared bottlenecks, and test supported Windows/Linux versions and architectures.
7. **Release only after acceptance tests.** Keep the website available. Treat desktop as an additional distribution option, not a replacement.

## 8. Explicit non-goals for now

Until the website works reliably and this proposal is deliberately approved for implementation:

- Do not add Tauri, Rust desktop code, installers, or updater code.
- Do not change the live website's architecture just to prepare for desktop packaging.
- Do not split the search engine into two independently evolving implementations.
- Do not add accounts, telemetry, paid hosting, or a mandatory online service.
- Do not promise that the desktop app is faster until benchmark results demonstrate it.
- Do not remove or reduce existing website features to make the future desktop port easier.

**Decision:** Keep this document as a future technical direction. The immediate project priority remains making ManaSearch's existing search experience accurate, dependable, and fast.

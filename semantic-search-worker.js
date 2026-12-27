/* ManaSearch dedicated local-data and semantic-search worker.
 * No remote card API is used at runtime. Binary assets are fetched from the same static site.
 */
let indexChunks = [];
let indexDim = 384;
let semanticIndexUrl = '';
let ready = false;
let latestGeneration = -1;

function normalizeCardName(name) {
    return String(name || '').toLowerCase().trim().replace(/\s+/g, ' ');
}

async function fetchArrayBuffer(url, timeoutMs = 60000, cacheMode = 'force-cache') {
    if (typeof AbortController !== 'function') {
        const response = await fetch(url, { method: 'GET', cache: cacheMode });
        if (!response.ok) throw new Error(`Request failed (${response.status}) for ${url}`);
        return response.arrayBuffer();
    }
    const controller = new AbortController();
    let timedOut = false;
    const timeout = setTimeout(() => {
        timedOut = true;
        try { controller.abort(); } catch (_) {}
    }, Math.max(1000, Number(timeoutMs) || 60000));
    try {
        const response = await fetch(url, { method: 'GET', cache: cacheMode, signal: controller.signal });
        if (!response.ok) throw new Error(`Request failed (${response.status}) for ${url}`);
        return await response.arrayBuffer();
    } catch (error) {
        if (timedOut) throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)} seconds.`);
        throw error;
    } finally {
        clearTimeout(timeout);
    }
}

async function* decompressCardJsonChunks(buffer, payloadBytes) {
    const compressed = new Uint8Array(buffer, 24, payloadBytes);
    if (typeof DecompressionStream === 'function' && typeof ReadableStream !== 'undefined') {
        let offset = 0;
        const compressedStream = new ReadableStream({
            pull(controller) {
                if (offset >= compressed.length) {
                    controller.close();
                    return;
                }
                const end = Math.min(offset + 64 * 1024, compressed.length);
                controller.enqueue(compressed.subarray(offset, end));
                offset = end;
            }
        });
        const reader = compressedStream.pipeThrough(new DecompressionStream('gzip')).getReader();
        const decoder = new TextDecoder();
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            const text = decoder.decode(value, { stream: true });
            if (text) yield text;
        }
        const tail = decoder.decode();
        if (tail) yield tail;
        return;
    }

    // Compatibility fallback for older worker implementations without DecompressionStream.
    if (!self.pako) {
        try { importScripts(new URL('./pako.min.js', self.location.href).href); } catch (_) {}
    }
    if (!self.pako?.ungzip) throw new Error('This browser cannot decompress cards.bin in a worker.');
    const text = self.pako.ungzip(compressed, { to: 'string' });
    for (let offset = 0; offset < text.length; offset += 64 * 1024) {
        yield text.slice(offset, offset + 64 * 1024);
    }
}

async function loadCards(data) {
    const buffer = await fetchArrayBuffer(data.url, data.timeoutMs, data.cacheMode);
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 24) throw new Error('cards.bin is too small or empty.');
    const bytes = new Uint8Array(buffer, 0, 8);
    if (new TextDecoder().decode(bytes) !== 'MSCARD1G') throw new Error('cards.bin has an unknown binary format.');
    const view = new DataView(buffer);
    const version = view.getUint32(8, true);
    const payloadBytes = view.getUint32(12, true);
    const declaredCount = view.getUint32(16, true);
    const flags = view.getUint32(20, true);
    if (version !== 1) throw new Error(`cards.bin version ${version} is not supported.`);
    if (!payloadBytes || 24 + payloadBytes !== buffer.byteLength || flags !== 1) {
        throw new Error('cards.bin header or compressed payload length is invalid.');
    }

    let sourceCardCount = 0;
    let payloadBuildId = '';
    let prefix = '';
    let foundCardsArray = false;
    let cardsArrayClosed = false;
    let inCard = false;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let currentCardParts = [];
    let batch = [];
    const flushBatch = () => {
        if (!batch.length) return;
        self.postMessage({ type: 'cards-chunk', requestId: data.requestId, cards: batch });
        batch = [];
    };
    const parseCardObject = raw => {
        const card = JSON.parse(raw);
        sourceCardCount++;
        if (card?.name) batch.push(card);
        if (batch.length >= 128) flushBatch();
    };

    for await (let text of decompressCardJsonChunks(buffer, payloadBytes)) {
        if (!foundCardsArray) {
            prefix += text;
            const marker = /"cards"\s*:\s*\[/.exec(prefix);
            if (!marker) {
                if (prefix.length > 1024 * 1024) throw new Error('cards.bin JSON header is unexpectedly large or missing the cards array.');
                continue;
            }
            const buildMatch = /"build_id"\s*:\s*("(?:\\.|[^"\\])*")/.exec(prefix.slice(0, marker.index));
            if (buildMatch) {
                try { payloadBuildId = String(JSON.parse(buildMatch[1]) || '').trim(); } catch (_) { payloadBuildId = ''; }
            }
            const expectedBuildId = String(data.expectedBuildId || '').trim();
            if (expectedBuildId && payloadBuildId && payloadBuildId !== expectedBuildId) {
                throw new Error('cards.bin build ID does not match static-data-meta.json.');
            }
            text = prefix.slice(marker.index + marker[0].length);
            prefix = '';
            foundCardsArray = true;
        }
        if (cardsArrayClosed) continue;

        let i = 0;
        let segmentStart = inCard ? 0 : -1;
        while (i < text.length) {
            if (!inCard) {
                const ch = text[i];
                if (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t' || ch === ',') { i++; continue; }
                if (ch === ']') { cardsArrayClosed = true; i++; break; }
                if (ch !== '{') throw new Error(`cards.bin card array is malformed near item ${sourceCardCount + 1}.`);
                inCard = true;
                depth = 1;
                inString = false;
                escaped = false;
                segmentStart = i;
                i++;
                continue;
            }

            const ch = text[i];
            if (inString) {
                if (escaped) escaped = false;
                else if (ch === '\\') escaped = true;
                else if (ch === '"') inString = false;
            } else {
                if (ch === '"') inString = true;
                else if (ch === '{') depth++;
                else if (ch === '}') {
                    depth--;
                    if (depth === 0) {
                        currentCardParts.push(text.slice(segmentStart, i + 1));
                        parseCardObject(currentCardParts.join(''));
                        currentCardParts = [];
                        inCard = false;
                        segmentStart = -1;
                        i++;
                        continue;
                    }
                }
            }
            i++;
        }
        if (inCard && segmentStart >= 0) currentCardParts.push(text.slice(segmentStart));
    }

    flushBatch();
    if (!foundCardsArray) throw new Error('cards.bin JSON does not contain a cards array.');
    if (inCard) throw new Error('cards.bin ended in the middle of a card record.');
    if (!cardsArrayClosed) throw new Error('cards.bin cards array is truncated.');
    if (declaredCount && sourceCardCount !== declaredCount) {
        throw new Error(`cards.bin card count mismatch (${sourceCardCount} vs ${declaredCount}).`);
    }
    self.postMessage({
        type: 'cards-ready',
        requestId: data.requestId,
        version,
        payloadBuildId,
        sourceCardCount,
        byteLength: buffer.byteLength
    });
}

function cosineSimilarityQuantized(query, vector, dim, queryInverseNorm, vectorInverseNorm) {
    let dot = 0;
    for (let i = 0; i < dim; i++) dot += query[i] * vector[i];
    if (!(queryInverseNorm > 0) || !(vectorInverseNorm > 0)) return 0;
    return dot * queryInverseNorm * vectorInverseNorm;
}

function calibrateSemanticBaseline(vectors, count, dim, normSquares) {
    const vectorCount = Math.min(96, count);
    if (vectorCount < 12) return 0.30;
    const sample = [];
    // Spread calibration rows over the entire index. With per-ability documents, adjacent rows
    // can belong to the same card; sampling only the first 96 rows overweights early cards and
    // makes the estimated background cosine artificially high.
    for (let i = 0; i < vectorCount; i++) {
        const rowIndex = vectorCount === count
            ? i
            : Math.floor(i * (count - 1) / (vectorCount - 1));
        const row = vectors.subarray(rowIndex * dim, (rowIndex + 1) * dim);
        const f = new Float32Array(dim);
        for (let j = 0; j < dim; j++) f[j] = row[j] / 127;
        sample.push(f);
    }
    const sampleCount = Math.min(96, Math.floor(sample.length / 2));
    let sum = 0;
    let pairs = 0;
    for (let i = 0; i < sampleCount; i++) {
        const a = sample[(i * 17) % sample.length];
        const b = sample[(i * 43 + 11) % sample.length];
        if (!a || !b || a === b) continue;
        let dot = 0;
        let normA = 0;
        let normB = 0;
        for (let j = 0; j < dim; j++) {
            dot += a[j] * b[j];
            normA += a[j] * a[j];
            normB += b[j] * b[j];
        }
        if (normA > 0 && normB > 0) {
            sum += dot / (Math.sqrt(normA) * Math.sqrt(normB));
            pairs++;
        }
    }
    if (pairs < 12) return 0.30;
    return Math.max(0.18, Math.min(0.52, sum / pairs));
}

async function loadSemanticIndex(data) {
    if (semanticIndexUrl === data.url && ready && indexChunks.length) {
        const chunk = indexChunks[0];
        const vectorCopy = chunk.vectors.slice();
        const normCopy = chunk.vectorNormSquares.slice();
        self.postMessage({
            type: 'semantic-ready',
            requestId: data.requestId,
            dim: indexDim,
            count: chunk.count,
            names: chunk.names,
            normalizedNames: chunk.normalizedNames,
            vectorBuffer: vectorCopy.buffer,
            normBuffer: normCopy.buffer,
            baseline: Number(data.baseline) || 0.30,
            byteLength: Number(data.byteLength) || 0
        }, [vectorCopy.buffer, normCopy.buffer]);
        return;
    }
    const buffer = await fetchArrayBuffer(data.url, data.timeoutMs, data.cacheMode);
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 32) throw new Error('semantic-index.bin is too small or empty.');
    const bytes = new Uint8Array(buffer);
    const magic = String.fromCharCode(...bytes.subarray(0, 6));
    if (magic !== 'MSIDX1') throw new Error('semantic-index.bin has an unknown binary format.');
    const view = new DataView(buffer);
    const version = view.getUint32(8, true);
    const dim = view.getUint32(12, true);
    const count = view.getUint32(16, true);
    const namesBytes = view.getUint32(20, true);
    const vectorsBytes = view.getUint32(24, true);
    if (version !== 1) throw new Error(`semantic-index.bin version ${version} is not supported.`);
    if (!dim || dim > 2048 || !count || !namesBytes || vectorsBytes !== count * dim) {
        throw new Error('semantic-index.bin metadata is invalid.');
    }
    const namesEnd = 32 + namesBytes;
    if (namesEnd > buffer.byteLength || namesEnd + vectorsBytes !== buffer.byteLength) {
        throw new Error('semantic-index.bin names or vector table is truncated.');
    }
    const decoder = new TextDecoder();
    const names = [];
    const normalizedNames = [];
    let cursor = 32;
    while (cursor < namesEnd && names.length < count) {
        if (cursor + 2 > namesEnd) throw new Error('semantic-index.bin name length is truncated.');
        const byteLength = view.getUint16(cursor, true);
        cursor += 2;
        if (cursor + byteLength > namesEnd) throw new Error('semantic-index.bin contains a truncated card name.');
        const name = decoder.decode(new Uint8Array(buffer, cursor, byteLength));
        names.push(name);
        normalizedNames.push(normalizeCardName(name));
        cursor += byteLength;
    }
    if (names.length !== count || cursor !== namesEnd) throw new Error('semantic-index.bin name table count does not match its metadata.');

    // The source embeddings are normalized by the index builder before Int8 quantization.
    // Quantization slightly perturbs their norms, so cache each inverse norm once here. Each
    // subsequent nearest-neighbour query is only a dot product plus two multiplications.
    // Keep the vector table as a view into the fetched file. Only the transferable page copy below is allocated.
    const vectors = new Int8Array(buffer, namesEnd, vectorsBytes);
    const vectorNormSquares = new Float32Array(count);
    const vectorInverseNorms = new Float32Array(count);
    for (let row = 0; row < count; row++) {
        let normSquared = 0;
        const offset = row * dim;
        for (let j = 0; j < dim; j++) {
            const component = vectors[offset + j] || 0;
            normSquared += component * component;
        }
        vectorNormSquares[row] = normSquared;
        vectorInverseNorms[row] = normSquared > 0 ? 1 / Math.sqrt(normSquared) : 0;
    }

    const baseline = calibrateSemanticBaseline(vectors, count, dim, vectorNormSquares);
    const chunk = { names, normalizedNames, ids: [], vectors, vectorNormSquares, vectorInverseNorms, count };
    indexDim = dim;
    indexChunks = [chunk];
    semanticIndexUrl = data.url;
    ready = true;

    const vectorCopy = vectors.slice();
    const normCopy = vectorNormSquares.slice();
    self.postMessage({
        type: 'semantic-ready',
        requestId: data.requestId,
        dim,
        count,
        names,
        normalizedNames,
        vectorBuffer: vectorCopy.buffer,
        normBuffer: normCopy.buffer,
        baseline,
        byteLength: buffer.byteLength
    }, [vectorCopy.buffer, normCopy.buffer]);
}

function heapSwap(heap, a, b) {
    const value = heap[a];
    heap[a] = heap[b];
    heap[b] = value;
}
// The root is the worst retained result: lower similarity first, then later first-seen
// candidates. This exactly preserves the previous stable full-sort ordering when scores tie.
function isWorseTopCandidate(a, b) {
    return a.similarity < b.similarity ||
        (a.similarity === b.similarity && a.firstSeenOrdinal > b.firstSeenOrdinal);
}
function heapUp(heap, index) {
    while (index > 0) {
        const parent = Math.floor((index - 1) / 2);
        if (!isWorseTopCandidate(heap[index], heap[parent])) break;
        heapSwap(heap, parent, index);
        index = parent;
    }
}
function heapDown(heap, index) {
    while (true) {
        const left = index * 2 + 1;
        const right = left + 1;
        let worst = index;
        if (left < heap.length && isWorseTopCandidate(heap[left], heap[worst])) worst = left;
        if (right < heap.length && isWorseTopCandidate(heap[right], heap[worst])) worst = right;
        if (worst === index) break;
        heapSwap(heap, worst, index);
        index = worst;
    }
}
function heapPushTop(heap, item, cap) {
    if (heap.length < cap) {
        heap.push(item);
        heapUp(heap, heap.length - 1);
        return;
    }
    if (!isWorseTopCandidate(heap[0], item)) return;
    heap[0] = item;
    heapDown(heap, 0);
}

function initializeTransferredIndex(data) {
    indexDim = Number(data.dim) || 384;
    indexChunks = (data.chunks || []).map(chunk => {
        const vectors = new Int8Array(chunk.buffer, chunk.byteOffset || 0, chunk.byteLength);
        const vectorNormSquares = chunk.normBuffer ? new Float32Array(chunk.normBuffer) : (chunk.vectorNormSquares || null);
        const count = Number(chunk.count) || (chunk.names || []).length;
        const vectorInverseNorms = new Float32Array(count);
        for (let i = 0; i < count; i++) {
            const norm = vectorNormSquares?.[i] || 0;
            vectorInverseNorms[i] = norm > 0 ? 1 / Math.sqrt(norm) : 0;
        }
        return {
            names: chunk.names || [],
            normalizedNames: chunk.normalizedNames || null,
            ids: chunk.ids || [],
            vectors,
            vectorNormSquares,
            vectorInverseNorms,
            count
        };
    });
    ready = indexChunks.length > 0;
}

self.onmessage = async function(event) {
    const data = event.data || {};
    if (Number.isFinite(data.generation)) latestGeneration = Math.max(latestGeneration, Number(data.generation));
    try {
        if (data.type === 'load-cards') {
            await loadCards(data);
            return;
        }
        if (data.type === 'load-semantic-index') {
            await loadSemanticIndex(data);
            return;
        }
        if (data.type === 'init') {
            initializeTransferredIndex(data);
            if (!ready) throw new Error('Semantic index has no transferable vectors.');
            self.postMessage({ type: 'ready', requestId: data.requestId });
            return;
        }
        if (!ready || !['query', 'query-batch'].includes(data.type)) return;
        const dim = indexDim;
        if (data.type === 'query-batch') {
            const queryStates = (Array.isArray(data.queries) ? data.queries : []).map(config => {
                const query = new Float32Array(config.queryBuffer);
                let queryNormSquared = 0;
                for (let i = 0; i < dim; i++) {
                    const value = Number(query[i]) || 0;
                    queryNormSquared += value * value;
                }
                return {
                    query,
                    queryInverseNorm: queryNormSquared > 0 ? 1 / Math.sqrt(queryNormSquared) : 0,
                    limit: Math.max(1, Number(config.limit) || 72),
                    minSimilarity: Number.isFinite(config.minSimilarity) ? config.minSimilarity : 0.42,
                    baseline: Number.isFinite(config.baseline) ? config.baseline
                        : (Number.isFinite(data.baseline) ? data.baseline : 0.30),
                    nextFirstSeenOrdinal: 0
                };
            });
            if (!queryStates.length) {
                self.postMessage({ type: 'result', requestId: data.requestId, results: [], resultsByQuery: [] });
                return;
            }
            if (queryStates.length > 4) {
                throw new Error('Batched semantic queries are limited to four views per scan.');
            }

            // Keep stable references to the small, bounded query set. Explicit accumulators
            // avoid repeatedly indexing query-state objects in the document × dimension loop.
            const queryCount = queryStates.length;
            const query0 = queryStates[0].query;
            const query1 = queryStates[1]?.query || null;
            const query2 = queryStates[2]?.query || null;
            const query3 = queryStates[3]?.query || null;
            const dots = new Float64Array(queryCount);
            const excludeKey = String(data.excludeKey || '');

            // One map entry per card, with independent best-row records for each query.
            // This avoids up to four Map lookups/insertions per indexed ability document.
            const bestByCard = new Map();
            for (const chunk of indexChunks) {
                if (Number.isFinite(data.generation) && data.generation < latestGeneration) {
                    self.postMessage({ type: 'result', requestId: data.requestId, results: [], resultsByQuery: [], cancelled: true });
                    return;
                }
                for (let i = 0; i < chunk.count; i++) {
                    if ((i & 2047) === 0 && Number.isFinite(data.generation) && data.generation < latestGeneration) {
                        self.postMessage({ type: 'result', requestId: data.requestId, results: [], resultsByQuery: [], cancelled: true });
                        return;
                    }
                    const name = chunk.names[i] || '';
                    if (!name) continue;
                    const normalizedName = chunk.normalizedNames?.[i] || normalizeCardName(name);
                    if (!normalizedName || normalizedName === excludeKey) continue;

                    const vectorOffset = i * dim;
                    let inverseNorm = chunk.vectorInverseNorms?.[i] || 0;
                    if (!(inverseNorm > 0)) {
                        const normSquared = chunk.vectorNormSquares?.[i] || 0;
                        inverseNorm = normSquared > 0 ? 1 / Math.sqrt(normSquared) : 0;
                    }

                    dots[0] = 0;
                    if (queryCount > 1) dots[1] = 0;
                    if (queryCount > 2) dots[2] = 0;
                    if (queryCount > 3) dots[3] = 0;
                    for (let j = 0; j < dim; j++) {
                        const component = chunk.vectors[vectorOffset + j];
                        dots[0] += query0[j] * component;
                        if (query1) dots[1] += query1[j] * component;
                        if (query2) dots[2] += query2[j] * component;
                        if (query3) dots[3] += query3[j] * component;
                    }

                    let perCard = null;
                    let changed = false;
                    for (let queryIndex = 0; queryIndex < queryCount; queryIndex++) {
                        const state = queryStates[queryIndex];
                        const rawCos = state.queryInverseNorm > 0 && inverseNorm > 0
                            ? dots[queryIndex] * state.queryInverseNorm * inverseNorm
                            : 0;
                        const calibrated = Math.max(0, Math.min(1,
                            (rawCos - state.baseline) / Math.max(0.05, 1 - state.baseline)
                        ));
                        if (calibrated < state.minSimilarity) continue;

                        if (!perCard) perCard = bestByCard.get(normalizedName) || null;
                        if (!perCard) perCard = new Array(queryCount).fill(null);
                        const previous = perCard[queryIndex];
                        if (!previous || calibrated > previous.similarity) {
                            perCard[queryIndex] = {
                                name,
                                id: chunk.ids?.[i] || previous?.id || null,
                                similarity: calibrated,
                                firstSeenOrdinal: previous?.firstSeenOrdinal ?? state.nextFirstSeenOrdinal++
                            };
                            changed = true;
                        }
                    }
                    if (changed) bestByCard.set(normalizedName, perCard);
                }
            }

            const resultsByQuery = queryStates.map((state, queryIndex) => {
                const topCandidates = [];
                for (const perQuery of bestByCard.values()) {
                    const item = perQuery[queryIndex];
                    if (item) heapPushTop(topCandidates, item, state.limit);
                }
                topCandidates.sort((a, b) =>
                    b.similarity - a.similarity || a.firstSeenOrdinal - b.firstSeenOrdinal
                );
                return topCandidates.map(({ firstSeenOrdinal, ...item }) => item);
            });
            self.postMessage({ type: 'result', requestId: data.requestId, results: [], resultsByQuery });
            return;
        }

        if (data.type !== 'query') return;

        const query = new Float32Array(data.queryBuffer);
        let queryNormSquared = 0;
        for (let i = 0; i < dim; i++) {
            const q = Number(query[i]) || 0;
            queryNormSquared += q * q;
        }
        const queryInverseNorm = queryNormSquared > 0 ? 1 / Math.sqrt(queryNormSquared) : 0;
        const excludeKey = String(data.excludeKey || '');
        const limit = Math.max(1, Number(data.limit) || 72);
        const minSimilarity = Number.isFinite(data.minSimilarity) ? data.minSimilarity : 0.42;
        const baseline = Number.isFinite(data.baseline) ? data.baseline : 0.30;
        // Several ability/face documents intentionally share one card name.
        // Aggregate their strongest hit before limiting cards; otherwise a card with
        // many matching abilities can occupy most of the old row-level heap.
        const bestByCard = new Map();
        let nextFirstSeenOrdinal = 0;

        for (const chunk of indexChunks) {
            if (Number.isFinite(data.generation) && data.generation < latestGeneration) {
                self.postMessage({ type: 'result', requestId: data.requestId, results: [], cancelled: true });
                return;
            }
            for (let i = 0; i < chunk.count; i++) {
                if ((i & 2047) === 0 && Number.isFinite(data.generation) && data.generation < latestGeneration) {
                    self.postMessage({ type: 'result', requestId: data.requestId, results: [], cancelled: true });
                    return;
                }
                const name = chunk.names[i] || '';
                if (!name) continue;
                const normalizedName = chunk.normalizedNames?.[i] || normalizeCardName(name);
                if (!normalizedName || normalizedName === excludeKey) continue;
                const vectorOffset = i * dim;
                let inverseNorm = chunk.vectorInverseNorms?.[i] || 0;
                if (!(inverseNorm > 0)) {
                    const normSquared = chunk.vectorNormSquares?.[i] || 0;
                    inverseNorm = normSquared > 0 ? 1 / Math.sqrt(normSquared) : 0;
                }
                // Inline the quantized cosine dot product to avoid one temporary typed-array
                // view and one helper call for every indexed ability row.
                let dot = 0;
                for (let j = 0; j < dim; j++) dot += query[j] * chunk.vectors[vectorOffset + j];
                const rawCos = queryInverseNorm > 0 && inverseNorm > 0
                    ? dot * queryInverseNorm * inverseNorm
                    : 0;
                const calibrated = Math.max(0, Math.min(1, (rawCos - baseline) / Math.max(0.05, 1 - baseline)));
                if (calibrated < minSimilarity) continue;

                const previous = bestByCard.get(normalizedName);
                if (!previous || calibrated > previous.similarity) {
                    bestByCard.set(normalizedName, {
                        name,
                        id: chunk.ids?.[i] || previous?.id || null,
                        similarity: calibrated,
                        firstSeenOrdinal: previous?.firstSeenOrdinal ?? nextFirstSeenOrdinal++
                    });
                }
            }
        }

        // Keep only the best unique cards while preserving the previous stable tie order.
        // This replaces O(U log U) final sorting with O(U log K), where K is the small
        // result limit, without changing which documents are scanned or which rows qualify.
        const topCandidates = [];
        for (const item of bestByCard.values()) heapPushTop(topCandidates, item, limit);
        topCandidates.sort((a, b) =>
            b.similarity - a.similarity || a.firstSeenOrdinal - b.firstSeenOrdinal
        );
        const results = topCandidates.map(({ firstSeenOrdinal, ...item }) => item);
        self.postMessage({ type: 'result', requestId: data.requestId, results });
    } catch (error) {
        const message = error?.message || String(error);
        const type = data.type === 'init' ? 'init-error'
            : ['query', 'query-batch'].includes(data.type) ? 'query-error'
            : 'load-error';
        self.postMessage({ type, requestId: data.requestId, error: message });
    }
};

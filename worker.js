// ============================================================================
// STOCK ID CLOUDFLARE WORKER - LIVE 3 MENIT (JAM BURSA) + SNAPSHOT KV (DI LUAR JAM BURSA)
// Bursa buka  : cron 3 menit -> snapshot KV, data maksimal ~4 menit
// Bursa tutup : sajikan snapshot tersimpan secara instan
// Belum ada   : sajikan cache instan lalu refresh di latar belakang agar pencarian berikutnya terbaru
// ============================================================================

const memoryCache = new Map();
const inFlightRequests = new Map();
const rateLimitMap = new Map();
const kvMemory = new Map();
let indexMemory = null;

const ALLOWED_HOSTNAME = 'webstockid.github.io';
const TICKER_SOURCE_URL = 'https://webstockid.github.io/ticker.js';	// Sesuaikan jika ticker.js ada di sub-folder repo
const CLOSING_CRON = '30 10 * * 1-5';									// 17:30 WIB: snapshot penutupan final

const RATE_LIMIT_WINDOW = 60 * 1000;
const MAX_REQUESTS_PER_MIN = 150;
const MAX_BATCH_SYMBOLS = 15;
const FETCH_TIMEOUT_MS = 8000;

const FRESH_OPEN_SECONDS = 180;				// Bursa buka: data maksimal 3 menit
const GRACE_OPEN_SECONDS = 60;				// Toleransi jeda cron
const STALE_INSTANT_MAX_SECONDS = 900;		// Bursa buka: data 4-15 menit disajikan instan + refresh latar belakang
const EDGE_CLOSED_SECONDS = 300;			// TTL cache memory/edge untuk chart saat bursa tutup

const DEFAULT_INTERVAL = '15m';
const DEFAULT_RANGE = '1mo';

const SHARD_SIZE = 10;						// 10 emiten per key KV (hemat subrequest & write)
const SUBREQUEST_BUDGET = 950;				// Batas aman 1000 subrequest/invokasi (Workers Paid)
const KV_TTL_SECONDS = 86400;
const TICKER_LIST_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const INDEX_MEMORY_MS = 60 * 1000;
const KV_MEMORY_MS = 20 * 1000;

const ALLOWED_INTERVALS = new Set(['1m', '2m', '5m', '15m', '30m', '60m', '1h', '1d', '1wk']);
const ALLOWED_RANGES = new Set(['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y']);

const USER_AGENTS = [
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15',
	'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36'
];

// ----------------------------------------------------------------------------
// HELPER UMUM
// ----------------------------------------------------------------------------

// Waktu (ms) penutupan bursa terakhir: 16:00 WIB pada hari kerja terakhir yang sudah lewat
function getLastCloseMs(nowMs) {
	const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
	let cursor = new Date(nowMs + WIB_OFFSET_MS);

	for (let i = 0; i < 8; i++) {
		const day = cursor.getUTCDay();
		const closeMs = Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth(), cursor.getUTCDate(), 16, 0, 0) - WIB_OFFSET_MS;
		if (day >= 1 && day <= 5 && closeMs <= nowMs) return closeMs;
		cursor = new Date(cursor.getTime() - 24 * 60 * 60 * 1000);
	}
	return 0;
}

// Status jam bursa BEI: Senin - Jumat, 09:00 - 16:00 WIB
function getMarketSessionConfig() {
	const parts = new Intl.DateTimeFormat('en-GB', {
		timeZone: 'Asia/Jakarta',
		weekday: 'short',
		hour: '2-digit',
		minute: '2-digit',
		hour12: false
	}).formatToParts(new Date());

	const partMap = Object.fromEntries(parts.map(p => [p.type, p.value]));
	const isWeekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(partMap.weekday);
	const totalMinutes = (parseInt(partMap.hour, 10) % 24) * 60 + parseInt(partMap.minute, 10);

	const isOpen = isWeekday && totalMinutes >= 540 && totalMinutes < 960;			// 09:00 - 16:00
	const inCronWindow = isWeekday && totalMinutes >= 540 && totalMinutes <= 970;	// +10 menit untuk snapshot penutupan

	return {
		session: isOpen ? 'OPEN' : 'CLOSED',
		isOpen,
		inCronWindow,
		lastCloseMs: getLastCloseMs(Date.now()),
		edgeSeconds: isOpen ? FRESH_OPEN_SECONDS : EDGE_CLOSED_SECONDS
	};
}

// Data tersimpan dianggap segar: saat buka maksimal 4 menit, saat tutup selama sudah mencakup penutupan terakhir
function isEntryFresh(storedAt, marketConfig) {
	if (marketConfig.isOpen) return Date.now() - storedAt < (FRESH_OPEN_SECONDS + GRACE_OPEN_SECONDS) * 1000;
	return storedAt >= marketConfig.lastCloseMs;
}

// Data lama masih boleh disajikan instan sambil direfresh di latar belakang
function isStaleServable(storedAt, marketConfig) {
	if (marketConfig.isOpen) return Date.now() - storedAt < STALE_INSTANT_MAX_SECONDS * 1000;
	return true;
}

function buildCacheControl(marketConfig) {
	return marketConfig.isOpen
		? 'public, max-age=30'
		: 'public, max-age=300';
}

function isValidOrigin(request) {
	const rawOrigin = request.headers.get('Origin') || request.headers.get('Referer');
	if (!rawOrigin) return false;
	try {
		return new URL(rawOrigin).hostname === ALLOWED_HOSTNAME;
	} catch {
		return false;
	}
}

function sanitizeSymbol(raw) {
	if (!raw || typeof raw !== 'string') return null;
	const clean = raw.trim().toUpperCase();
	if (!/^[A-Z0-9.-]{1,15}$/.test(clean)) return null;
	return clean;
}

function checkRateLimit(clientIP) {
	const now = Date.now();
	const entry = rateLimitMap.get(clientIP);

	if (entry && (now - entry.startTime < RATE_LIMIT_WINDOW)) {
		if (entry.count >= MAX_REQUESTS_PER_MIN) return false;
		entry.count++;
	} else {
		if (rateLimitMap.size > 5000) {
			for (const [ip, data] of rateLimitMap.entries()) {
				if (now - data.startTime >= RATE_LIMIT_WINDOW) rateLimitMap.delete(ip);
			}
		}
		rateLimitMap.set(clientIP, { count: 1, startTime: now });
	}
	return true;
}

function chunkArray(list, size) {
	const chunks = [];
	for (let i = 0; i < list.length; i += size) chunks.push(list.slice(i, i + size));
	return chunks;
}

function jsonResponse(body, status, headers) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { ...headers, 'Content-Type': 'application/json' }
	});
}

// ----------------------------------------------------------------------------
// FETCH YAHOO FINANCE
// ----------------------------------------------------------------------------

// Mode live (pengguna): failover query1 -> query2. Mode cron: 1x percobaan agar hemat subrequest.
async function fetchYahooText(symbol, interval, range, allowFailover = true) {
	const hosts = allowFailover
		? ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']
		: ['query1.finance.yahoo.com'];
	const randomUA = USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
	let lastError = null;

	for (const host of hosts) {
		const targetUrl = `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}&includePrePost=true`;
		try {
			const res = await fetch(targetUrl, {
				headers: {
					'User-Agent': randomUA,
					'Accept': 'application/json',
					'Accept-Language': 'en-US,en;q=0.9'
				},
				signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
			});

			if (res.ok) return await res.text();
			lastError = new Error(`Upstream ${host} status ${res.status}`);
			if (res.status === 404 || res.status === 429) break;
		} catch (err) {
			lastError = err;
		}
	}

	throw lastError || new Error('Gagal terhubung ke sumber data bursa.');
}

async function fetchFromYahooWithFailover(symbol, interval, range) {
	return JSON.parse(await fetchYahooText(symbol, interval, range, true));
}

// ----------------------------------------------------------------------------
// DAFTAR TICKER (DIBACA OTOMATIS DARI ticker.js)
// ----------------------------------------------------------------------------

function extractTickerArray(sourceText, arrayName) {
	const match = sourceText.match(new RegExp(`const\\s+${arrayName}\\s*=\\s*\\[([\\s\\S]*?)\\]\\s*;`));
	if (!match) return [];
	return [...match[1].matchAll(/["']([A-Za-z0-9.-]{1,15})["']/g)].map(m => m[1].toUpperCase());
}

function toYahooSymbol(ticker) {
	return ticker.endsWith('.JK') ? ticker : `${ticker}.JK`;
}

// Ambil daftar emiten (reguler + waran) dari ticker.js, simpan di KV agar tahan jika GitHub Pages gagal
async function loadTickerSymbols(env) {
	let stored = null;
	try {
		stored = await env.STOCK_KV.get('tickers:v1', 'json');
	} catch {
		stored = null;
	}

	if (stored && Array.isArray(stored.symbols) && Date.now() - stored.updatedAt < TICKER_LIST_MAX_AGE_MS) {
		return stored.symbols;
	}

	try {
		const res = await fetch(`${TICKER_SOURCE_URL}?t=${Date.now()}`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
		if (!res.ok) throw new Error(`ticker.js status ${res.status}`);
		const text = await res.text();

		const merged = [
			...extractTickerArray(text, 'radarWatchlist'),
			...extractTickerArray(text, 'warrantWatchlist')
		].map(sanitizeSymbol).filter(Boolean).map(toYahooSymbol);

		const symbols = [...new Set(merged)].sort();
		if (symbols.length === 0) throw new Error('Daftar ticker kosong.');

		await env.STOCK_KV.put('tickers:v1', JSON.stringify({ updatedAt: Date.now(), symbols }), { expirationTtl: KV_TTL_SECONDS * 7 });
		return symbols;
	} catch {
		return stored && Array.isArray(stored.symbols) ? stored.symbols : [];
	}
}

// ----------------------------------------------------------------------------
// CRON: SNAPSHOT SELURUH EMITEN KE KV
// ----------------------------------------------------------------------------

async function runScheduledRefresh(env, force = false) {
	if (!env.STOCK_KV) return;
	const marketConfig = getMarketSessionConfig();

	// Di luar jam cron hanya berjalan jika dipaksa (cron penutupan) atau snapshot belum pernah ada
	if (!force && !marketConfig.inCronWindow) {
		const existingIndex = await env.STOCK_KV.get('index:v1', 'text');
		if (existingIndex) return;
	}

	const symbols = await loadTickerSymbols(env);
	if (symbols.length === 0) return;

	const shards = chunkArray(symbols, SHARD_SIZE);
	const indexMap = {};
	shards.forEach((list, shardNo) => list.forEach(sym => { indexMap[sym] = shardNo; }));

	let usedSubrequests = 6;	// get index, get/put tickers, fetch ticker.js, put index, cadangan
	let nextShard = 0;

	async function processShard(shardNo) {
		const list = shards[shardNo];
		const cost = list.length + 1;
		if (usedSubrequests + cost > SUBREQUEST_BUDGET) return;
		usedSubrequests += cost;

		const parts = [];
		await Promise.all(list.map(async (sym) => {
			try {
				const text = await fetchYahooText(sym, DEFAULT_INTERVAL, DEFAULT_RANGE, false);
				if (text.includes('"result":[')) parts.push(`${JSON.stringify(sym)}:${text}`);
			} catch {
				// Emiten gagal dilewati; akan diambil live saat pengguna mencarinya
			}
		}));

		if (parts.length === 0) return;
		const payload = `{"t":${Date.now()},"d":{${parts.join(',')}}}`;
		await env.STOCK_KV.put(`shard:${shardNo}`, payload, { expirationTtl: KV_TTL_SECONDS });
	}

	async function poolWorker() {
		while (nextShard < shards.length) {
			const current = nextShard++;
			await processShard(current);
		}
	}

	await Promise.all([poolWorker(), poolWorker(), poolWorker()]);
	await env.STOCK_KV.put('index:v1', JSON.stringify({ updatedAt: Date.now(), total: symbols.length, map: indexMap }), { expirationTtl: KV_TTL_SECONDS });
}

// ----------------------------------------------------------------------------
// BACA DATA TERSIMPAN (SHARD CRON + KEY PER EMITEN HASIL PENCARIAN)
// ----------------------------------------------------------------------------

async function loadIndex(env) {
	if (indexMemory && Date.now() - indexMemory.at < INDEX_MEMORY_MS) return indexMemory.value;
	let value = null;
	try {
		value = await env.STOCK_KV.get('index:v1', { type: 'json', cacheTtl: 60 });
	} catch {
		value = null;
	}
	indexMemory = { at: Date.now(), value };
	return value;
}

// Baca key KV dengan memo singkat agar request kembar tidak membaca KV berulang
function readKvJson(env, key) {
	const hit = kvMemory.get(key);
	if (hit && Date.now() - hit.at < KV_MEMORY_MS) return hit.promise;

	if (kvMemory.size > 200) kvMemory.delete(kvMemory.keys().next().value);
	const promise = env.STOCK_KV.get(key, 'json').catch(() => null);
	kvMemory.set(key, { at: Date.now(), promise });
	return promise;
}

// Ambil data emiten terbaru dari shard cron atau key per emiten, pilih yang paling baru
async function getStoredSymbol(env, symbol, marketConfig) {
	if (!env.STOCK_KV) return null;

	let best = null;
	const index = await loadIndex(env);
	const shardNo = index && index.map ? index.map[symbol] : undefined;

	if (shardNo !== undefined) {
		const shard = await readKvJson(env, `shard:${shardNo}`);
		if (shard && shard.d && shard.d[symbol]) best = { data: shard.d[symbol], t: shard.t };
	}

	if (!best || !isEntryFresh(best.t, marketConfig)) {
		const single = await readKvJson(env, `sym:${symbol}`);
		if (single && single.d && (!best || single.t > best.t)) best = { data: single.d, t: single.t };
	}
	return best;
}

// ----------------------------------------------------------------------------
// PIPELINE DATA 1 EMITEN: Memory -> KV -> (Cache Instan + Refresh Latar Belakang) -> Edge -> Live
// ----------------------------------------------------------------------------

function edgeKeyFor(workerOrigin, symbol, interval, range) {
	return new Request(`${workerOrigin}/__cache/v5?symbol=${encodeURIComponent(symbol)}&interval=${interval}&range=${range}`, { method: 'GET' });
}

// Refresh 1 emiten dengan penggabungan request kembar
function refreshOnce(symbol, interval, range, workerOrigin, cacheKeyId, marketConfig, env, ctx) {
	if (inFlightRequests.has(cacheKeyId)) return inFlightRequests.get(cacheKeyId);

	const promise = refreshAndStoreData(symbol, interval, range, workerOrigin, cacheKeyId, marketConfig, env, ctx)
		.finally(() => inFlightRequests.delete(cacheKeyId));
	inFlightRequests.set(cacheKeyId, promise);
	return promise;
}

async function getTickerData(symbol, interval, range, workerOrigin, ctx, marketConfig, forceFresh, env) {
	const cacheKeyId = `${symbol}:${interval}:${range}`;
	const now = Date.now();
	const memoryTtlMs = marketConfig.edgeSeconds * 1000;
	const isDefaultSeries = interval === DEFAULT_INTERVAL && range === DEFAULT_RANGE;

	if (!forceFresh) {
		// 1. In-Memory (isolate)
		const memEntry = memoryCache.get(cacheKeyId);
		if (memEntry) {
			if (now - memEntry.timestamp < memoryTtlMs) {
				return { data: memEntry.data, cacheStatus: 'HIT-MEMORY' };
			}
			memoryCache.delete(cacheKeyId);
		}

		// 2. Data tersimpan di Cloudflare KV (hanya seri default 15m / 1mo)
		if (isDefaultSeries) {
			const stored = await getStoredSymbol(env, symbol, marketConfig);
			if (stored) {
				if (isEntryFresh(stored.t, marketConfig)) {
					memoryCache.set(cacheKeyId, { timestamp: now, data: stored.data });
					return { data: stored.data, cacheStatus: 'HIT-SNAPSHOT' };
				}
				if (isStaleServable(stored.t, marketConfig)) {
					// Cache instan: tampilkan dulu, lalu Worker mengambil data terbaru agar pencarian berikutnya sudah update
					ctx.waitUntil(refreshOnce(symbol, interval, range, workerOrigin, cacheKeyId, marketConfig, env, ctx).catch(() => {}));
					return { data: stored.data, cacheStatus: 'STALE-INSTANT' };
				}
			}
		}

		// 3. Edge Cache (cache instan untuk chart interval/range lain)
		const edgeRes = await caches.default.match(edgeKeyFor(workerOrigin, symbol, interval, range));
		if (edgeRes) {
			const data = await edgeRes.json();
			memoryCache.set(cacheKeyId, { timestamp: now, data });
			if (isDefaultSeries) {
				ctx.waitUntil(refreshOnce(symbol, interval, range, workerOrigin, cacheKeyId, marketConfig, env, ctx).catch(() => {}));
			}
			return { data, cacheStatus: 'HIT-EDGE' };
		}
	}

	// 4. Belum ada data sama sekali: ambil live (otomatis disimpan ke KV untuk pencarian berikutnya)
	const data = await refreshOnce(symbol, interval, range, workerOrigin, cacheKeyId, marketConfig, env, ctx);
	return { data, cacheStatus: forceFresh ? 'BYPASS-REFRESH' : 'MISS-LIVE' };
}

// Ambil data baru dari Yahoo, simpan ke Memory, Edge Cache, dan KV per emiten (tanpa menunda respons)
async function refreshAndStoreData(symbol, interval, range, workerOrigin, cacheKeyId, marketConfig, env, ctx) {
	const data = await fetchFromYahooWithFailover(symbol, interval, range);
	const storedAt = Date.now();

	if (memoryCache.size > 1500) {
		memoryCache.delete(memoryCache.keys().next().value);
	}
	memoryCache.set(cacheKeyId, { timestamp: storedAt, data });

	ctx.waitUntil(caches.default.put(
		edgeKeyFor(workerOrigin, symbol, interval, range),
		new Response(JSON.stringify(data), {
			status: 200,
			headers: {
				'Content-Type': 'application/json',
				'Cache-Control': `public, max-age=${marketConfig.edgeSeconds}, s-maxage=${marketConfig.edgeSeconds}`
			}
		})
	).catch(() => {}));

	if (env.STOCK_KV && interval === DEFAULT_INTERVAL && range === DEFAULT_RANGE) {
		const singleKey = `sym:${symbol}`;
		kvMemory.delete(singleKey);
		ctx.waitUntil(env.STOCK_KV.put(singleKey, JSON.stringify({ t: storedAt, d: data }), { expirationTtl: KV_TTL_SECONDS }).catch(() => {}));
	}
	return data;
}

// ----------------------------------------------------------------------------
// ENTRY POINT
// ----------------------------------------------------------------------------

export default {
	async fetch(request, env, ctx) {
		const startTime = Date.now();
		const allowedOrigin = `https://${ALLOWED_HOSTNAME}`;
		const clientIP = request.headers.get('CF-Connecting-IP') || 'unknown';

		const corsHeaders = {
			'Access-Control-Allow-Origin': allowedOrigin,
			'Access-Control-Allow-Methods': 'GET, OPTIONS',
			'Access-Control-Allow-Headers': 'Content-Type, X-Requested-With, Authorization',
			'Access-Control-Max-Age': '86400',
			'Vary': 'Origin'
		};

		if (request.method === 'OPTIONS') {
			return new Response(null, { status: 204, headers: corsHeaders });
		}

		if (request.method !== 'GET') {
			return jsonResponse({ error: 'Metode tidak diizinkan.' }, 405, corsHeaders);
		}

		if (!isValidOrigin(request)) {
			return jsonResponse({ error: 'Akses Ditolak: Origin tidak valid.' }, 403, corsHeaders);
		}

		if (!checkRateLimit(clientIP)) {
			return jsonResponse({ error: 'Terlalu banyak permintaan. Tunggu sebentar.' }, 429, { ...corsHeaders, 'Retry-After': '15' });
		}

		const url = new URL(request.url);
		const rawInterval = url.searchParams.get('interval') || DEFAULT_INTERVAL;
		const rawRange = url.searchParams.get('range') || DEFAULT_RANGE;
		const interval = ALLOWED_INTERVALS.has(rawInterval) ? rawInterval : DEFAULT_INTERVAL;
		const range = ALLOWED_RANGES.has(rawRange) ? rawRange : DEFAULT_RANGE;
		const forceFresh = url.searchParams.get('fresh') === '1' || url.searchParams.get('nocache') === '1';
		const marketConfig = getMarketSessionConfig();
		const cacheControl = buildCacheControl(marketConfig);

		// MODE A: BATCH MULTI-SYMBOL (?symbols=BBCA.JK,BBRI.JK)
		const batchParam = url.searchParams.get('symbols');
		if (batchParam) {
			const uniqueSymbols = [...new Set(
				batchParam.split(',').map(sanitizeSymbol).filter(Boolean)
			)].slice(0, MAX_BATCH_SYMBOLS);

			if (uniqueSymbols.length === 0) {
				return jsonResponse({ error: 'Daftar simbol tidak valid.' }, 400, corsHeaders);
			}

			const results = {};
			let hitCount = 0;

			await Promise.all(
				uniqueSymbols.map(async (sym) => {
					try {
						const res = await getTickerData(sym, interval, range, url.origin, ctx, marketConfig, forceFresh, env);
						results[sym] = res.data;
						if (res.cacheStatus.startsWith('HIT')) hitCount++;
					} catch (err) {
						results[sym] = { error: err.message };
					}
				})
			);

			return new Response(JSON.stringify({
				status: 'ok',
				marketSession: marketConfig.session,
				cacheTtlSeconds: marketConfig.edgeSeconds,
				count: uniqueSymbols.length,
				results
			}), {
				status: 200,
				headers: {
					...corsHeaders,
					'Content-Type': 'application/json',
					'Cache-Control': cacheControl,
					'X-Cache-Status': `BATCH-${hitCount}/${uniqueSymbols.length}`,
					'X-Market-Session': marketConfig.session,
					'X-Response-Time': `${Date.now() - startTime}ms`
				}
			});
		}

		// MODE B: SINGLE SYMBOL (?symbol=BBCA.JK)
		const symbol = sanitizeSymbol(url.searchParams.get('symbol') || 'MDIA.JK');
		if (!symbol) {
			return jsonResponse({ error: 'Format kode saham tidak valid.' }, 400, corsHeaders);
		}

		try {
			const { data, cacheStatus } = await getTickerData(symbol, interval, range, url.origin, ctx, marketConfig, forceFresh, env);

			return new Response(JSON.stringify(data), {
				status: 200,
				headers: {
					...corsHeaders,
					'Content-Type': 'application/json',
					'Cache-Control': cacheControl,
					'X-Cache-Status': cacheStatus,
					'X-Market-Session': marketConfig.session,
					'X-Response-Time': `${Date.now() - startTime}ms`
				}
			});
		} catch (error) {
			return jsonResponse({ error: 'Gagal mengambil data dari bursa.', details: error.message }, 502, corsHeaders);
		}
	},

	// Dipanggil otomatis oleh Cron Trigger (tanpa perlu dipicu pengguna)
	async scheduled(event, env, ctx) {
		ctx.waitUntil(runScheduledRefresh(env, event.cron === CLOSING_CRON));
	}
};
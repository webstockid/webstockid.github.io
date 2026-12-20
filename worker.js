// ============================================================================

// STOCK ID CLOUDFLARE WORKER - HIGH PERFORMANCE & RESILIENT MARKET PROXY

// Cache Terpadu 5 Menit (24 Jam) + Baseline 1 Bulan + Subrequest-Safe Batch

// ============================================================================



const memoryCache = new Map();

const inFlightRequests = new Map();

const rateLimitMap = new Map();



const ALLOWED_HOSTNAME = 'webstockid.github.io';

const RATE_LIMIT_WINDOW = 60 * 1000;	// Jendela waktu 1 menit

const MAX_REQUESTS_PER_MIN = 150;		// 150 req/menit per IP (aman untuk batch 15 emiten)

const MAX_BATCH_SYMBOLS = 15;			// Maksimal 15 emiten per batch (aman batas 50 subrequest CF)

const FETCH_TIMEOUT_MS = 8000;			// Timeout upstream 8 detik



const CACHE_FRESH_SECONDS = 300;		// 5 menit (aktif 24 jam penuh)

const CACHE_STALE_SECONDS = 600;		// Toleransi Stale-While-Revalidate 10 menit



const DEFAULT_INTERVAL = '15m';

const DEFAULT_RANGE = '1mo';			// 1 bulan (~20-22 hari bursa) untuk akurasi MA20 & Vol Ratio



const ALLOWED_INTERVALS = new Set(['1m', '2m', '5m', '15m', '30m', '60m', '1h', '1d', '1wk']);

const ALLOWED_RANGES = new Set(['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y']);



const USER_AGENTS = [

	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',

	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15',

	'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36'

];



// Mengecek status jam bursa BEI (WIB) untuk header informasi & konfigurasi cache 5 menit 24 jam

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

	const totalMinutes = (parseInt(partMap.hour, 10) * 60) + parseInt(partMap.minute, 10);



	// Jam bursa BEI aktif: Senin - Jumat, 08:55 - 16:20 WIB

	const isOpen = isWeekday && totalMinutes >= 535 && totalMinutes <= 980;



	return {

		session: isOpen ? 'OPEN' : 'CLOSED',

		freshSeconds: CACHE_FRESH_SECONDS,

		staleSeconds: CACHE_STALE_SECONDS

	};

}



// Validasi Origin/Referer secara ketat berdasarkan hostname persis

function isValidOrigin(request) {

	const rawOrigin = request.headers.get('Origin') || request.headers.get('Referer');

	if (!rawOrigin) return false;

	try {

		const parsed = new URL(rawOrigin);

		return parsed.hostname === ALLOWED_HOSTNAME;

	} catch {

		return false;

	}

}



// Sanitasi simbol emiten agar aman dari injeksi URL

function sanitizeSymbol(raw) {

	if (!raw || typeof raw !== 'string') return null;

	const clean = raw.trim().toUpperCase();

	if (!/^[A-Z0-9.-]{1,15}$/.test(clean)) return null;

	return clean;

}



// Rate limiter per IP dengan pembersihan otomatis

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



// Fetch ke Yahoo Finance dengan failover cerdas query1 -> query2 & timeout

async function fetchFromYahooWithFailover(symbol, interval, range) {

	const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];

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



			if (res.ok) {

				return await res.json();

			}

			lastError = new Error(`Upstream ${host} status ${res.status}`);

			// Jika 404 (ticker tidak ditemukan) atau 429 (rate limit), hentikan retry agar hemat subrequest

			if (res.status === 404 || res.status === 429) break;

		} catch (err) {

			lastError = err;

		}

	}



	throw lastError || new Error('Gagal terhubung ke sumber data bursa.');

}



// Pipeline pengambilan data 1 emiten (Memory Cache -> SWR -> Edge Cache -> Deduplicated Fetch)

async function getTickerData(symbol, interval, range, workerOrigin, ctx, marketConfig, forceFresh = false) {

	const cacheKeyId = `${symbol}:${interval}:${range}`;

	const now = Date.now();

	const freshMs = marketConfig.freshSeconds * 1000;

	const staleMs = marketConfig.staleSeconds * 1000;



	if (!forceFresh) {

		// 1. Cek In-Memory Cache (5 menit 24 jam)

		const memEntry = memoryCache.get(cacheKeyId);

		if (memEntry) {

			const age = now - memEntry.timestamp;

			if (age < freshMs) {

				return { data: memEntry.data, cacheStatus: 'HIT-MEMORY' };

			}

			if (age < staleMs) {

				ctx.waitUntil(

					refreshAndStoreData(symbol, interval, range, workerOrigin, cacheKeyId, marketConfig).catch(() => {})

				);

				return { data: memEntry.data, cacheStatus: 'STALE-MEMORY' };

			}

			memoryCache.delete(cacheKeyId);

		}



		// 2. Cek Cloudflare Edge Cache (Key dinormalisasi tanpa header browser)

		const cache = caches.default;

		const normalizedUrl = `${workerOrigin}/__cache/v3?symbol=${encodeURIComponent(symbol)}&interval=${interval}&range=${range}`;

		const edgeCacheKey = new Request(normalizedUrl, { method: 'GET' });

		const edgeRes = await cache.match(edgeCacheKey);



		if (edgeRes) {

			const data = await edgeRes.json();

			memoryCache.set(cacheKeyId, { timestamp: now, data });

			return { data, cacheStatus: 'HIT-EDGE' };

		}

	}



	// 3. Request Coalescing: Gabungkan request kembar yang masuk bersamaan

	if (inFlightRequests.has(cacheKeyId)) {

		const data = await inFlightRequests.get(cacheKeyId);

		return { data, cacheStatus: 'COALESCED' };

	}



	const fetchPromise = refreshAndStoreData(symbol, interval, range, workerOrigin, cacheKeyId, marketConfig);

	inFlightRequests.set(cacheKeyId, fetchPromise);



	try {

		const data = await fetchPromise;

		return { data, cacheStatus: forceFresh ? 'BYPASS-REFRESH' : 'MISS' };

	} finally {

		inFlightRequests.delete(cacheKeyId);

	}

}



// Mengambil data baru dari upstream lalu menyimpannya ke Memory & Edge Cache (5 menit)

async function refreshAndStoreData(symbol, interval, range, workerOrigin, cacheKeyId, marketConfig) {

	const data = await fetchFromYahooWithFailover(symbol, interval, range);



	// Batasi ukuran memoryCache agar memori isolate tetap ringan

	if (memoryCache.size > 1500) {

		const oldestKey = memoryCache.keys().next().value;

		memoryCache.delete(oldestKey);

	}

	memoryCache.set(cacheKeyId, { timestamp: Date.now(), data });



	const cache = caches.default;

	const normalizedUrl = `${workerOrigin}/__cache/v3?symbol=${encodeURIComponent(symbol)}&interval=${interval}&range=${range}`;

	const edgeCacheKey = new Request(normalizedUrl, { method: 'GET' });



	const responseToCache = new Response(JSON.stringify(data), {

		status: 200,

		headers: {

			'Content-Type': 'application/json',

			'Cache-Control': `public, max-age=${marketConfig.freshSeconds}, s-maxage=${marketConfig.freshSeconds}`

		}

	});



	await cache.put(edgeCacheKey, responseToCache);

	return data;

}



// ============================================================================
// SNAPSHOT 3 MENIT (CRON) - Prefetch seluruh emiten ticker.js ke Cloudflare KV
// ============================================================================
const TICKER_SOURCE_URL = `https://${ALLOWED_HOSTNAME}/ticker.js`;	// Lokasi ticker.js di GitHub Pages
const TICKER_ARRAY_NAMES = ['radarWatchlist', 'warrantWatchlist'];

const SNAPSHOT_INDEX_KEY = 'snap:index';
const SNAPSHOT_CHUNK_PREFIX = 'snap:chunk:';
const SNAPSHOT_CHUNK_SIZE = 15;				// 15 emiten per kunci KV (sejajar dengan batch client)
const SNAPSHOT_KV_TTL_SECONDS = 7 * 24 * 60 * 60;	// Data bertahan 7 hari (aman untuk libur panjang)
const SNAPSHOT_REFRESH_SECONDS = 180;			// Refresh 3 menit saat bursa buka
const SNAPSHOT_MAX_AGE_OPEN_MS = 8 * 60 * 1000;		// Jika cron macet, data > 8 menit dianggap basi saat bursa buka
const SNAPSHOT_CONCURRENCY = 8;				// Jumlah request paralel ke Yahoo per proses cron
const SNAPSHOT_YAHOO_BUDGET = 800;			// Batas subrequest Yahoo per proses cron (Workers Paid: 1000)

const CLOSED_FRESH_SECONDS = 1800;			// Bursa tutup: cache instan 30 menit
const CLOSED_STALE_SECONDS = 7200;
const BROWSER_MAX_AGE_OPEN = 60;			// Browser cache 1 menit saat bursa buka (agar tetap terasa live)
const BROWSER_MAX_AGE_CLOSED = 300;

const MARKET_OPEN_MINUTE = 9 * 60;			// 09:00 WIB
const MARKET_CLOSE_MINUTE = 16 * 60 + 5;		// 16:05 WIB (toleransi 5 menit untuk data penutupan)

// Status bursa BEI (Senin-Jumat, 09:00-16:00 WIB) beserta konfigurasi cache-nya
function getMarketStatus(date = new Date()) {
	const parts = new Intl.DateTimeFormat('en-GB', {
		timeZone: 'Asia/Jakarta',
		weekday: 'short',
		hour: '2-digit',
		minute: '2-digit',
		hour12: false
	}).formatToParts(date);

	const partMap = Object.fromEntries(parts.map(p => [p.type, p.value]));
	const isWeekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(partMap.weekday);
	const totalMinutes = ((parseInt(partMap.hour, 10) % 24) * 60) + parseInt(partMap.minute, 10);
	const isOpen = isWeekday && totalMinutes >= MARKET_OPEN_MINUTE && totalMinutes <= MARKET_CLOSE_MINUTE;

	return {
		isOpen,
		session: isOpen ? 'OPEN' : 'CLOSED',
		freshSeconds: isOpen ? SNAPSHOT_REFRESH_SECONDS : CLOSED_FRESH_SECONDS,
		staleSeconds: isOpen ? SNAPSHOT_REFRESH_SECONDS * 2 : CLOSED_STALE_SECONDS,
		browserSeconds: isOpen ? BROWSER_MAX_AGE_OPEN : BROWSER_MAX_AGE_CLOSED
	};
}

// Normalisasi kode emiten (BSBKW -> BSBK-W, hapus .JK / IDX:) sama seperti ticker.js
function normalizeTicker(raw) {
	if (!raw || typeof raw !== 'string') return '';
	let clean = raw.trim().toUpperCase().replace(/\.JK$/, '').replace(/^IDX:/, '');
	if (/^[A-Z]{4}W\d*$/.test(clean)) {
		clean = clean.replace(/^([A-Z]{4})(W\d*)$/, '$1-$2');
	}
	return clean;
}

// Membaca seluruh daftar emiten (reguler + waran) langsung dari ticker.js
async function loadTickerUniverse() {
	const res = await fetch(TICKER_SOURCE_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
	if (!res.ok) throw new Error(`ticker.js status ${res.status}`);

	const source = await res.text();
	const universe = new Set();

	for (const arrayName of TICKER_ARRAY_NAMES) {
		const match = source.match(new RegExp(`const\\s+${arrayName}\\s*=\\s*\\[([\\s\\S]*?)\\]`));
		if (!match) continue;
		for (const token of match[1].matchAll(/["']([A-Za-z0-9.-]+)["']/g)) {
			const symbol = sanitizeSymbol(normalizeTicker(token[1]));
			if (symbol) universe.add(`${symbol}.JK`);
		}
	}
	return [...universe].sort();
}

// Mengacak urutan emiten agar jika budget habis, yang tertinggal selalu berbeda tiap proses
function shuffleList(list) {
	const arr = [...list];
	for (let i = arr.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[arr[i], arr[j]] = [arr[j], arr[i]];
	}
	return arr;
}

// Menjalankan pekerjaan dengan batas paralel tertentu
async function runWithConcurrency(items, limit, task) {
	let cursor = 0;
	const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (cursor < items.length) {
			const item = items[cursor++];
			await task(item);
		}
	});
	await Promise.all(runners);
}

// Fetch 1 emiten ke Yahoo untuk snapshot, dengan penghitung budget subrequest
async function fetchSnapshotSymbol(symbol, budget) {
	const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
	const randomUA = USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
	let lastError = null;

	for (const host of hosts) {
		if (budget.used >= budget.max) throw new Error('Budget subrequest habis');
		budget.used++;

		try {
			const targetUrl = `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${DEFAULT_INTERVAL}&range=${DEFAULT_RANGE}&includePrePost=true`;
			const res = await fetch(targetUrl, {
				headers: {
					'User-Agent': randomUA,
					'Accept': 'application/json',
					'Accept-Language': 'en-US,en;q=0.9'
				},
				signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
			});

			if (res.ok) {
				const data = await res.json();
				if (data && data.chart && Array.isArray(data.chart.result) && data.chart.result.length) return data;
				throw new Error('Respons Yahoo kosong');
			}
			lastError = new Error(`Upstream ${host} status ${res.status}`);
			if (res.status === 404 || res.status === 429) break;
		} catch (err) {
			lastError = err;
		}
	}
	throw lastError || new Error('Gagal terhubung ke sumber data bursa.');
}

// Proses cron: ambil semua emiten (acak) lalu simpan ke KV per chunk
async function runScheduledSnapshot(env, scheduledTime) {
	if (!env.STOCK_KV) return;
	if (!getMarketStatus(new Date(scheduledTime)).isOpen) return;

	const symbols = await loadTickerUniverse();
	if (symbols.length === 0) return;

	const chunkOf = {};
	symbols.forEach((symbol, i) => {
		chunkOf[symbol] = Math.floor(i / SNAPSHOT_CHUNK_SIZE);
	});
	const chunkCount = Math.ceil(symbols.length / SNAPSHOT_CHUNK_SIZE);

	// 1. Ambil data terbaru secara acak dengan paralel terbatas
	const fresh = {};
	const budget = { used: 0, max: SNAPSHOT_YAHOO_BUDGET };

	await runWithConcurrency(shuffleList(symbols), SNAPSHOT_CONCURRENCY, async (symbol) => {
		if (budget.used >= budget.max) return;
		try {
			fresh[symbol] = { t: Date.now(), d: await fetchSnapshotSymbol(symbol, budget) };
		} catch {
			// Gagal: data lama (jika ada) dipertahankan pada tahap penyimpanan
		}
	});

	if (Object.keys(fresh).length === 0) return;

	// 2. Simpan per chunk; emiten yang gagal dilengkapi dari data lama agar tidak hilang
	for (let id = 0; id < chunkCount; id++) {
		const chunkKey = `${SNAPSHOT_CHUNK_PREFIX}${id}`;
		const members = symbols.slice(id * SNAPSHOT_CHUNK_SIZE, (id + 1) * SNAPSHOT_CHUNK_SIZE);
		const missing = members.filter(symbol => !fresh[symbol]);
		const items = {};

		members.forEach(symbol => {
			if (fresh[symbol]) items[symbol] = fresh[symbol];
		});

		if (missing.length > 0) {
			const old = await env.STOCK_KV.get(chunkKey, { type: 'json' });
			missing.forEach(symbol => {
				if (old && old.items && old.items[symbol]) items[symbol] = old.items[symbol];
			});
		}

		if (Object.keys(items).length === 0) continue;
		await env.STOCK_KV.put(chunkKey, JSON.stringify({ updatedAt: Date.now(), items }), {
			expirationTtl: SNAPSHOT_KV_TTL_SECONDS
		});
	}

	await env.STOCK_KV.put(SNAPSHOT_INDEX_KEY, JSON.stringify({ updatedAt: Date.now(), chunks: chunkOf }), {
		expirationTtl: SNAPSHOT_KV_TTL_SECONDS
	});
}

// Membaca snapshot untuk daftar simbol yang diminta (hasil: { 'BBCA.JK': { t, d } })
async function readSnapshot(env, symbols) {
	const index = await env.STOCK_KV.get(SNAPSHOT_INDEX_KEY, { type: 'json', cacheTtl: 60 });
	if (!index || !index.chunks) return {};

	const chunkIds = [...new Set(
		symbols.map(symbol => index.chunks[symbol]).filter(id => id !== undefined)
	)];

	const chunks = await Promise.all(
		chunkIds.map(id => env.STOCK_KV.get(`${SNAPSHOT_CHUNK_PREFIX}${id}`, { type: 'json', cacheTtl: 60 }))
	);

	const items = {};
	for (const chunk of chunks) {
		if (chunk && chunk.items) Object.assign(items, chunk.items);
	}
	return items;
}

export default {
	// Cron Trigger: dijalankan tiap 3 menit, hanya bekerja saat bursa buka
	async scheduled(event, env, ctx) {
		ctx.waitUntil(
			runScheduledSnapshot(env, event.scheduledTime).catch(err => console.error('Snapshot gagal:', err.message))
		);
	},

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

		// 1. Preflight CORS
		if (request.method === 'OPTIONS') {
			return new Response(null, { status: 204, headers: corsHeaders });
		}

		// 2. Hanya izinkan metode GET
		if (request.method !== 'GET') {
			return new Response(JSON.stringify({ error: 'Metode tidak diizinkan.' }), {
				status: 405,
				headers: { ...corsHeaders, 'Content-Type': 'application/json' }
			});
		}

		// 3. Validasi Domain Ketat
		if (!isValidOrigin(request)) {
			return new Response(JSON.stringify({ error: 'Akses Ditolak: Origin tidak valid.' }), {
				status: 403,
				headers: { ...corsHeaders, 'Content-Type': 'application/json' }
			});
		}

		// 4. Rate Limiting per IP
		if (!checkRateLimit(clientIP)) {
			return new Response(JSON.stringify({ error: 'Terlalu banyak permintaan. Tunggu sebentar.' }), {
				status: 429,
				headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Retry-After': '15' }
			});
		}

		const url = new URL(request.url);
		const rawInterval = url.searchParams.get('interval') || DEFAULT_INTERVAL;
		const rawRange = url.searchParams.get('range') || DEFAULT_RANGE;
		const interval = ALLOWED_INTERVALS.has(rawInterval) ? rawInterval : DEFAULT_INTERVAL;
		const range = ALLOWED_RANGES.has(rawRange) ? rawRange : DEFAULT_RANGE;
		const forceFresh = url.searchParams.get('fresh') === '1' || url.searchParams.get('nocache') === '1';
		const marketConfig = getMarketStatus();

		// Snapshot KV hanya berlaku untuk interval & range default dan bukan permintaan fresh
		const canUseSnapshot = !!env.STOCK_KV && !forceFresh && interval === DEFAULT_INTERVAL && range === DEFAULT_RANGE;
		const maxSnapshotAgeMs = marketConfig.isOpen ? SNAPSHOT_MAX_AGE_OPEN_MS : Infinity;

		const cacheControl = `public, max-age=${marketConfig.browserSeconds}`;

		// ====================================================================
		// MODE A: BATCH MULTI-SYMBOL (?symbols=BBCA.JK,BBRI.JK,TLKM.JK)
		// ====================================================================
		const batchParam = url.searchParams.get('symbols');
		if (batchParam) {
			const uniqueSymbols = [...new Set(
				batchParam.split(',').map(sanitizeSymbol).filter(Boolean)
			)].slice(0, MAX_BATCH_SYMBOLS);

			if (uniqueSymbols.length === 0) {
				return new Response(JSON.stringify({ error: 'Daftar simbol tidak valid.' }), {
					status: 400,
					headers: { ...corsHeaders, 'Content-Type': 'application/json' }
				});
			}

			const snapshot = canUseSnapshot ? await readSnapshot(env, uniqueSymbols).catch(() => ({})) : {};
			const results = {};
			let hitCount = 0;
			let oldestSnapshotMs = 0;

			await Promise.all(
				uniqueSymbols.map(async (sym) => {
					const snap = snapshot[sym];
					if (snap && snap.d && (Date.now() - snap.t) <= maxSnapshotAgeMs) {
						results[sym] = snap.d;
						hitCount++;
						oldestSnapshotMs = Math.max(oldestSnapshotMs, Date.now() - snap.t);
						return;
					}

					// Belum ada di snapshot (emiten baru / cron belum jalan): ambil langsung lalu simpan di cache
					try {
						const res = await getTickerData(sym, interval, range, url.origin, ctx, marketConfig, forceFresh);
						results[sym] = res.data;
						if (res.cacheStatus !== 'MISS' && res.cacheStatus !== 'BYPASS-REFRESH') hitCount++;
					} catch (err) {
						results[sym] = { error: err.message };
					}
				})
			);

			return new Response(JSON.stringify({
				status: 'ok',
				marketSession: marketConfig.session,
				cacheTtlSeconds: marketConfig.freshSeconds,
				snapshotAgeSeconds: Math.round(oldestSnapshotMs / 1000),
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

		// ====================================================================
		// MODE B: SINGLE SYMBOL (?symbol=BBCA.JK)
		// ====================================================================
		const symbol = sanitizeSymbol(url.searchParams.get('symbol') || 'MDIA.JK');
		if (!symbol) {
			return new Response(JSON.stringify({ error: 'Format kode saham tidak valid.' }), {
				status: 400,
				headers: { ...corsHeaders, 'Content-Type': 'application/json' }
			});
		}

		try {
			let data = null;
			let cacheStatus = 'SNAPSHOT';

			if (canUseSnapshot) {
				const snapshot = await readSnapshot(env, [symbol]).catch(() => ({}));
				const snap = snapshot[symbol];
				if (snap && snap.d && (Date.now() - snap.t) <= maxSnapshotAgeMs) data = snap.d;
			}

			if (!data) {
				const live = await getTickerData(symbol, interval, range, url.origin, ctx, marketConfig, forceFresh);
				data = live.data;
				cacheStatus = live.cacheStatus;
			}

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
			return new Response(JSON.stringify({
				error: 'Gagal mengambil data dari bursa.',
				details: error.message
			}), {
				status: 502,
				headers: { ...corsHeaders, 'Content-Type': 'application/json' }
			});
		}
	}
};
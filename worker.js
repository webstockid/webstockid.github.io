// ============================================================================
// STOCK ID CLOUDFLARE WORKER - HIGH PERFORMANCE & RESILIENT MARKET PROXY
// Cache Terpadu 5 Menit (24 Jam) + Baseline 1 Bulan + Subrequest-Safe Batch
// ============================================================================

const memoryCache = new Map();
const inFlightRequests = new Map();
const rateLimitMap = new Map();

const ALLOWED_HOSTNAME = 'stockid.web.id';
const RATE_LIMIT_WINDOW = 60 * 1000;	// Jendela waktu 1 menit
const MAX_REQUESTS_PER_MIN = 200;		// 150 req/menit per IP (aman untuk batch 15 emiten)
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
// SNAPSHOT 3 MENIT (CRON) - Pengumpulan data seluruh emiten ticker.js ke Cloudflare D1
// Tabel: chunks (data per 15 emiten) & meta (daftar emiten). Aman untuk Workers Free.
// ============================================================================
const TICKER_SOURCE_URL = `https://${ALLOWED_HOSTNAME}/ticker.js`;	// Lokasi ticker.js di GitHub Pages
const TICKER_ARRAY_NAMES = ['radarWatchlist', 'warrantWatchlist'];

// Daftar Cron Trigger (UTC). Harus SAMA PERSIS dengan yang didaftarkan di dashboard.
// 02:00-09:59 UTC = 09:00-16:59 WIB, Senin-Jumat. Tiap trigger menggarap 3 chunk (45 emiten) per menit.
const CRON_SLOTS = [
	'* 2-9 * * 1-5',
	'*/1 2-9 * * 1-5',
	'* 2-9 * * MON-FRI',
	'*/1 2-9 * * MON-FRI',
	'0-59 2-9 * * 1-5'
];

const CHUNK_SIZE = 15;						// 15 emiten per baris D1 (sejajar batch client)
const CHUNKS_PER_RUN = 3;					// 3 x 15 = 45 emiten per eksekusi (batas Free: 50 subrequest eksternal)
const SNAPSHOT_YAHOO_BUDGET = 48;				// Batas subrequest Yahoo per eksekusi cron
const SNAPSHOT_CONCURRENCY = 6;					// Batas koneksi keluar bersamaan di Workers
const UNIVERSE_REFRESH_MS = 6 * 60 * 60 * 1000;			// Daftar emiten disinkronkan dari ticker.js tiap 6 jam
const UNIVERSE_MEMORY_TTL_MS = 5 * 60 * 1000;			// Daftar emiten di memori isolate (hemat query D1)
const SNAPSHOT_REFRESH_SECONDS = 180;				// Target pembaruan 3 menit saat bursa buka
const LIVE_FALLBACK_WHEN_NO_DATA = true;				// true: emiten yang belum pernah terkumpul diambil live 1 kali (isi awal)

const CLOSED_FRESH_SECONDS = 1800;				// Bursa tutup: cache instan 30 menit
const CLOSED_STALE_SECONDS = 7200;
const BROWSER_MAX_AGE_OPEN = 60;				// Browser cache 1 menit saat bursa buka
const BROWSER_MAX_AGE_CLOSED = 300;

const MARKET_OPEN_MINUTE = 9 * 60;				// 09:00 WIB
const MARKET_CLOSE_MINUTE = 17 * 60;				// 17:00 WIB

let universeCache = { loadedAt: 0, list: [], pos: new Map() };

// Status bursa (Senin-Jumat, 09:00-17:00 WIB) beserta konfigurasi cache-nya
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
	const isOpen = isWeekday && totalMinutes >= MARKET_OPEN_MINUTE && totalMinutes < MARKET_CLOSE_MINUTE;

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

// Daftar emiten untuk proses cron: dari D1 (meta) jika masih baru, selain itu sinkron ulang dari ticker.js
async function refreshUniverse(env) {
	const row = await env.STOCK_DB.prepare('SELECT v, updated_at FROM meta WHERE k = ?').bind('universe').first();
	if (row && row.v && (Date.now() - row.updated_at) < UNIVERSE_REFRESH_MS) return row.v.split(',');

	try {
		const list = await loadTickerUniverse();
		if (list.length > 0) {
			await env.STOCK_DB
				.prepare('INSERT OR REPLACE INTO meta (k, v, updated_at) VALUES (?, ?, ?)')
				.bind('universe', list.join(','), Date.now())
				.run();
			return list;
		}
	} catch {
		// Gagal sinkron: pakai daftar lama jika ada
	}
	return row && row.v ? row.v.split(',') : [];
}

// Daftar emiten + posisi (untuk menentukan chunk) dari memori isolate / D1
async function getUniverseIndex(env) {
	if (universeCache.list.length > 0 && (Date.now() - universeCache.loadedAt) < UNIVERSE_MEMORY_TTL_MS) {
		return universeCache;
	}
	const row = await env.STOCK_DB.prepare('SELECT v FROM meta WHERE k = ?').bind('universe').first();
	if (row && row.v) {
		const list = row.v.split(',');
		universeCache = { loadedAt: Date.now(), list, pos: new Map(list.map((symbol, i) => [symbol, i])) };
	}
	return universeCache;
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

// Fetch 1 emiten ke Yahoo; mengembalikan TEKS JSON mentah (tanpa parse, hemat CPU Free 10 ms)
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
				let text = await res.text();
				if (!text.includes('"result":[{')) throw new Error('Respons Yahoo kosong');
				if (text.indexOf('\n') !== -1) text = text.replace(/\r?\n/g, '');
				return text;
			}
			lastError = new Error(`Upstream ${host} status ${res.status}`);
			if (res.status === 404 || res.status === 429) break;
		} catch (err) {
			lastError = err;
		}
	}
	throw lastError || new Error('Gagal terhubung ke sumber data bursa.');
}

// Membaca baris chunk dari D1 berdasarkan daftar id
async function readChunkRows(env, chunkIds) {
	if (chunkIds.length === 0) return [];
	const placeholders = chunkIds.map(() => '?').join(',');
	const { results } = await env.STOCK_DB
		.prepare(`SELECT id, symbols, times, payload, updated_at FROM chunks WHERE id IN (${placeholders})`)
		.bind(...chunkIds)
		.all();
	return results || [];
}

// Memecah 1 baris chunk menjadi daftar { symbol, time, text }
function parseChunkRow(row) {
	const symbols = row.symbols.split(',');
	const times = row.times.split(',');
	const pieces = row.payload.split('\n');
	return symbols.map((symbol, i) => ({
		symbol,
		time: Number(times[i]) || 0,
		text: pieces[i] || ''
	}));
}

// Proses cron: tiap eksekusi mengambil 3 chunk (bergiliran) lalu menyimpannya ke D1
async function runScheduledSnapshot(env, event) {
	if (!env.STOCK_DB) return;
	if (!getMarketStatus(new Date(event.scheduledTime)).isOpen) return;

	const universe = await refreshUniverse(env);
	if (universe.length === 0) return;

	// Giliran chunk ditentukan dari menit + nomor slot cron, sehingga semua eksekusi tidak saling tumpang tindih
	const slot = Math.max(0, CRON_SLOTS.indexOf(event.cron));
	const chunkCount = Math.ceil(universe.length / CHUNK_SIZE);
	const minuteIndex = Math.floor(event.scheduledTime / 60000);
	const startChunk = ((minuteIndex * CRON_SLOTS.length + slot) * CHUNKS_PER_RUN) % chunkCount;

	const chunkIds = [];
	for (let i = 0; i < CHUNKS_PER_RUN && i < chunkCount; i++) {
		chunkIds.push((startChunk + i) % chunkCount);
	}

	// Data lama dipakai untuk mempertahankan emiten yang gagal diambil
	const oldPieces = {};
	for (const row of await readChunkRows(env, chunkIds)) {
		parseChunkRow(row).forEach(piece => {
			oldPieces[piece.symbol] = piece;
		});
	}

	const targets = [];
	chunkIds.forEach(id => {
		universe.slice(id * CHUNK_SIZE, (id + 1) * CHUNK_SIZE).forEach(symbol => targets.push(symbol));
	});

	const fresh = {};
	const budget = { used: 0, max: SNAPSHOT_YAHOO_BUDGET };
	await runWithConcurrency(targets, SNAPSHOT_CONCURRENCY, async (symbol) => {
		if (budget.used >= budget.max) return;
		try {
			fresh[symbol] = await fetchSnapshotSymbol(symbol, budget);
		} catch {
			// Gagal: data lama (jika ada) dipertahankan
		}
	});

	const statements = [];
	for (const id of chunkIds) {
		const members = universe.slice(id * CHUNK_SIZE, (id + 1) * CHUNK_SIZE);
		if (!members.some(symbol => fresh[symbol])) continue;

		const now = Date.now();
		const times = [];
		const pieces = [];
		for (const symbol of members) {
			if (fresh[symbol]) {
				times.push(now);
				pieces.push(fresh[symbol]);
			} else {
				const old = oldPieces[symbol];
				times.push(old ? old.time : 0);
				pieces.push(old ? old.text : '');
			}
		}

		statements.push(
			env.STOCK_DB
				.prepare('INSERT OR REPLACE INTO chunks (id, symbols, times, payload, updated_at) VALUES (?, ?, ?, ?, ?)')
				.bind(id, members.join(','), times.join(','), pieces.join('\n'), now)
		);
	}

	if (statements.length > 0) await env.STOCK_DB.batch(statements);
}

// Membaca snapshot D1 untuk daftar simbol; unknown = simbol di luar daftar ticker.js
async function readSnapshot(env, symbols) {
	const universe = await getUniverseIndex(env);
	const items = {};
	const unknown = [];
	const chunkIds = new Set();

	for (const symbol of symbols) {
		const pos = universe.pos.get(symbol);
		if (pos === undefined) unknown.push(symbol);
		else chunkIds.add(Math.floor(pos / CHUNK_SIZE));
	}

	if (chunkIds.size > 0) {
		for (const row of await readChunkRows(env, [...chunkIds])) {
			for (const piece of parseChunkRow(row)) {
				if (piece.text) items[piece.symbol] = piece;
			}
		}
	}
	return { items, unknown };
}

export default {
	// Cron Trigger: tiap menit saat bursa buka, mengumpulkan data emiten secara bergiliran
	async scheduled(event, env, ctx) {
		ctx.waitUntil(
			runScheduledSnapshot(env, event).catch(err => console.error('Snapshot gagal:', err.message))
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
		const marketConfig = getMarketStatus();

		// Snapshot D1 hanya untuk interval & range default (data harga/volume/MA/valuasi). Grafik interval lain tetap on-demand.
		const canUseSnapshot = !!env.STOCK_DB && interval === DEFAULT_INTERVAL && range === DEFAULT_RANGE;
		const cacheControl = `public, max-age=${marketConfig.browserSeconds}`;

		// ====================================================================
		// MODE NEWS (?news=kata+kunci): RSS diambil server agar tidak bergantung pada proxy publik
		// ====================================================================
		const newsQuery = (url.searchParams.get('news') || '').slice(0, 150);
		if (newsQuery) {
			const q = encodeURIComponent(newsQuery);
			const feeds = [
				`https://news.google.com/rss/search?q=${q}&hl=id&gl=ID&ceid=ID:id`,
				`https://www.bing.com/news/search?q=${q}&format=rss`
			];
			for (const feed of feeds) {
				try {
					const res = await fetch(feed, {
						headers: { 'User-Agent': USER_AGENTS[0] },
						signal: AbortSignal.timeout(4000),
						cf: { cacheTtlByStatus: { '200-299': 600, '300-599': 0 } }
					});
					const xml = res.ok ? await res.text() : '';
					if (xml.includes('<item')) {
						return new Response(xml, {
							headers: { ...corsHeaders, 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=600' }
						});
					}
				} catch {
					// Lanjut ke sumber berikutnya
				}
			}
			return new Response('Berita tidak tersedia', { status: 502, headers: corsHeaders });
		}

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

			const snapshot = canUseSnapshot
				? await readSnapshot(env, uniqueSymbols).catch(() => ({ items: {}, unknown: uniqueSymbols }))
				: { items: {}, unknown: uniqueSymbols };

			const rawResults = {};
			const times = {};
			let snapshotHits = 0;
			let oldestSnapshotMs = 0;

			await Promise.all(
				uniqueSymbols.map(async (sym) => {
					const piece = snapshot.items[sym];
					if (piece) {
						rawResults[sym] = piece.text;
						times[sym] = piece.time;
						snapshotHits++;
						if (piece.time > 0) oldestSnapshotMs = Math.max(oldestSnapshotMs, Date.now() - piece.time);
						return;
					}

					// Belum ada di D1: ambil langsung hanya untuk emiten di luar ticker.js / yang belum pernah terkumpul
					const isKnownButEmpty = canUseSnapshot && !snapshot.unknown.includes(sym);
					if (isKnownButEmpty && !LIVE_FALLBACK_WHEN_NO_DATA) {
						rawResults[sym] = JSON.stringify({ error: 'Data sedang dikumpulkan server.' });
						return;
					}

					try {
						const live = await getTickerData(sym, interval, range, url.origin, ctx, marketConfig, false);
						rawResults[sym] = JSON.stringify(live.data);
					} catch (err) {
						rawResults[sym] = JSON.stringify({ error: err.message });
					}
				})
			);

			const resultsJson = Object.entries(rawResults)
				.map(([sym, text]) => `${JSON.stringify(sym)}:${text}`)
				.join(',');

			const body = `{"status":"ok","marketSession":"${marketConfig.session}","cacheTtlSeconds":${marketConfig.freshSeconds},"snapshotAgeSeconds":${Math.round(oldestSnapshotMs / 1000)},"count":${uniqueSymbols.length},"times":${JSON.stringify(times)},"results":{${resultsJson}}}`;

			return new Response(body, {
				status: 200,
				headers: {
					...corsHeaders,
					'Content-Type': 'application/json',
					'Cache-Control': cacheControl,
					'X-Cache-Status': `SNAPSHOT-${snapshotHits}/${uniqueSymbols.length}`,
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
			let bodyText = null;
			let cacheStatus = 'SNAPSHOT';

			if (canUseSnapshot) {
				const snapshot = await readSnapshot(env, [symbol]).catch(() => ({ items: {}, unknown: [symbol] }));
				if (snapshot.items[symbol]) bodyText = snapshot.items[symbol].text;
			}

			if (!bodyText) {
				const live = await getTickerData(symbol, interval, range, url.origin, ctx, marketConfig, false);
				bodyText = JSON.stringify(live.data);
				cacheStatus = live.cacheStatus;
			}

			return new Response(bodyText, {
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

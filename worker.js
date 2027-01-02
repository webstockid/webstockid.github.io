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

// ====================================================================
// WEB PUSH: NOTIF WHALE SAAT APLIKASI DITUTUP
// ====================================================================
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;
const PUSH_PER_RUN = 4;			// Sisa jatah subrequest paket gratis
const MAX_SUBSCRIBERS = 100;
let pushTablesReady = false;

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const textB64 = (obj) => b64url(new TextEncoder().encode(JSON.stringify(obj)));
const wibDay = (ms) => Math.floor((ms / 1000 + 25200) / 86400);

async function ensurePushTables(env) {
	if (pushTablesReady) return;
	await env.STOCK_DB.batch([
		env.STOCK_DB.prepare('CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, last_ts INTEGER NOT NULL)'),
		env.STOCK_DB.prepare('CREATE TABLE IF NOT EXISTS whale_events (symbol TEXT, day INTEGER, ts INTEGER, price REAL, vol REAL, chg REAL, PRIMARY KEY (symbol, day))'),
		env.STOCK_DB.prepare('CREATE TABLE IF NOT EXISTS pantau (endpoint TEXT PRIMARY KEY, items TEXT NOT NULL, last_sent INTEGER NOT NULL)')
	]);
	pushTablesReady = true;
}

// Kunci VAPID dibuat otomatis sekali, lalu disimpan di D1
async function getVapidKeys(env) {
	const read = () => env.STOCK_DB.prepare('SELECT v FROM meta WHERE k = ?').bind('vapid').first();
	let row = await read();
	if (!row) {
		const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
		const keys = {
			pub: b64url(await crypto.subtle.exportKey('raw', pair.publicKey)),
			jwk: await crypto.subtle.exportKey('jwk', pair.privateKey)
		};
		await env.STOCK_DB.prepare('INSERT OR IGNORE INTO meta (k, v, updated_at) VALUES (?, ?, ?)').bind('vapid', JSON.stringify(keys), Date.now()).run();
		row = await read();
	}
	return JSON.parse(row.v);
}

// Push tanpa isi (tanpa enkripsi payload): service worker mengambil datanya sendiri
async function sendPush(endpoint, keys) {
	const data = `${textB64({ typ: 'JWT', alg: 'ES256' })}.${textB64({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 3600, sub: `https://${ALLOWED_HOSTNAME}` })}`;
	const key = await crypto.subtle.importKey('jwk', keys.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
	const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(data));
	return fetch(endpoint, {
		method: 'POST',
		headers: { Authorization: `vapid t=${data}.${b64url(signature)}, k=${keys.pub}`, TTL: '600', Urgency: 'high' }
	});
}

// Kriteria sama dengan aplikasi: volume > 2x, valuasi > 3 M, perubahan -2% s.d. +3%
function detectWhale(text, now) {
	const result = JSON.parse(text).chart.result[0];
	const quote = result.indicators.quote[0];
	const sessions = [];
	(result.timestamp || []).forEach((ts, i) => {
		const close = quote.close[i];
		if (!(close > 0)) return;
		const volume = quote.volume[i] || 0;
		const value = ((quote.high[i] || close) + (quote.low[i] || close) + close) / 3 * volume;
		const day = wibDay(ts * 1000);
		let last = sessions[sessions.length - 1];
		if (!last || last.day !== day) sessions.push(last = { day, close, volume: 0, value: 0 });
		last.close = close;
		last.volume += volume;
		last.value += value;
	});
	const today = sessions.pop();
	if (!today || today.day !== wibDay(now) || sessions.length === 0) return null;
	const traded = sessions.filter(s => s.volume > 0);
	if (traded.length === 0) return null;
	const avgVolume = traded.reduce((sum, s) => sum + s.volume, 0) / traded.length;
	const price = result.meta.regularMarketPrice || today.close;
	const prev = sessions[sessions.length - 1].close;
	const vol = today.volume / avgVolume;
	const chg = (price - prev) / prev * 100;
	return vol > 2 && today.value > 3e9 && chg >= -2 && chg <= 3 ? { price, vol, chg, day: today.day } : null;
}

// ---- Pantauan Watchlist: disimpan per perangkat, dikirim ulang tiap 5 menit ----
const PANTAU_INTERVAL = 5 * 60 * 1000;

async function runPantauPush(env, used) {
	const room = Math.min(PUSH_PER_RUN, 48 - used);
	if (room <= 0) return 0;
	const now = Date.now();
	const { results } = await env.STOCK_DB.prepare('SELECT endpoint, items FROM pantau WHERE last_sent < ? ORDER BY last_sent LIMIT ?').bind(now - PANTAU_INTERVAL + 30000, room).all();
	if (!results?.length) return 0;
	const keys = await getVapidKeys(env);
	let sent = 0;
	for (const { endpoint, items } of results) {
		await env.STOCK_DB.prepare('UPDATE pantau SET last_sent = ? WHERE endpoint = ?').bind(now, endpoint).run();
		// Semua sedang ditunda: tidak perlu dikirim
		if (JSON.parse(items).every(x => x.until > now)) continue;
		try {
			const res = await sendPush(endpoint, keys);
			sent++;
			if (res.status === 404 || res.status === 410) await env.STOCK_DB.prepare('DELETE FROM pantau WHERE endpoint = ?').bind(endpoint).run();
		} catch (err) {
			console.warn('Push pantauan gagal:', err.message);
		}
	}
	return sent;
}

// POST ?push=pantau { endpoint, action?: add|remove|snooze|resume, symbol? }
async function handlePantau(env, body, json) {
	let url;
	try {
		url = new URL(body.endpoint);
	} catch {
		return json({ error: 'Data tidak valid' }, 400);
	}
	if (url.protocol !== 'https:' || !PUSH_HOSTS.test(url.hostname) || url.href.length > 1000) return json({ error: 'Endpoint ditolak' }, 400);
	const row = await env.STOCK_DB.prepare('SELECT items FROM pantau WHERE endpoint = ?').bind(url.href).first();
	let items = row ? JSON.parse(row.items) : [];
	if (!body.action) return json({ items });

	const symbol = String(body.symbol || '').toUpperCase();
	if (!/^[A-Z]{4}(-W\d?)?$/.test(symbol)) return json({ error: 'Kode saham tidak valid' }, 400);
	const item = items.find(x => x.s === symbol);
	if (body.action === 'add' && !item) {
		if (items.length >= 3) return json({ error: 'Maksimal 3 saham. Hapus salah satu dulu.' }, 400);
		if (!row && (await env.STOCK_DB.prepare('SELECT COUNT(*) AS n FROM pantau').first()).n >= MAX_SUBSCRIBERS) return json({ error: 'Kuota pemantau penuh' }, 429);
		items.push({ s: symbol, until: 0 });
	} else if (body.action === 'remove') {
		items = items.filter(x => x.s !== symbol);
	} else if (item) {
		item.until = body.action === 'snooze' ? Date.now() + 60 * 60 * 1000 : 0;
	}

	if (items.length === 0) await env.STOCK_DB.prepare('DELETE FROM pantau WHERE endpoint = ?').bind(url.href).run();
	else await env.STOCK_DB.prepare('INSERT INTO pantau VALUES (?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET items = excluded.items').bind(url.href, JSON.stringify(items), Date.now()).run();
	return json({ items });
}

async function runWhalePush(env, fresh, symbols, used) {
	await ensurePushTables(env);
	used += await runPantauPush(env, used);
	const now = Date.now();
	const inserts = [];
	for (const symbol of symbols) {
		if (!fresh[symbol]) continue;
		try {
			const w = detectWhale(fresh[symbol], now);
			if (w) inserts.push(env.STOCK_DB.prepare('INSERT OR IGNORE INTO whale_events VALUES (?, ?, ?, ?, ?, ?)').bind(symbol.replace('.JK', ''), w.day, now, w.price, w.vol, w.chg));
		} catch {
			// Data emiten ini rusak: lewati
		}
	}
	if (inserts.length > 0) await env.STOCK_DB.batch(inserts);

	const room = Math.min(PUSH_PER_RUN, 48 - used);
	const latest = (await env.STOCK_DB.prepare('SELECT MAX(ts) AS ts FROM whale_events').first())?.ts || 0;
	if (room <= 0 || latest < now - 10 * 60 * 1000) return;

	const { results } = await env.STOCK_DB.prepare('SELECT endpoint FROM push_subs WHERE last_ts < ? ORDER BY last_ts LIMIT ?').bind(latest, room).all();
	if (!results?.length) return;
	const keys = await getVapidKeys(env);
	for (const { endpoint } of results) {
		try {
			const res = await sendPush(endpoint, keys);
			const sql = res.status === 404 || res.status === 410
				? env.STOCK_DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(endpoint)
				: env.STOCK_DB.prepare('UPDATE push_subs SET last_ts = ? WHERE endpoint = ?').bind(latest, endpoint);
			if (!res.ok) console.warn('Push status', res.status);
			await sql.run();
		} catch (err) {
			console.warn('Push gagal:', err.message);
		}
	}
}

// GET ?push=key | ?push=events, POST ?push=subscribe
async function handlePush(request, env, action, headers) {
	const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
	if (!env.STOCK_DB) return json({ error: 'D1 belum terpasang' }, 500);
	await ensurePushTables(env);

	if (action === 'pantau' && request.method === 'POST') {
		let body;
		try {
			body = await request.json();
		} catch {
			return json({ error: 'Data tidak valid' }, 400);
		}
		return handlePantau(env, body, json);
	}
	if (action === 'key') return json({ key: (await getVapidKeys(env)).pub });
	if (action === 'events') {
		const { results } = await env.STOCK_DB.prepare('SELECT symbol, price, vol, chg, ts FROM whale_events WHERE ts > ? ORDER BY ts DESC LIMIT 5').bind(Date.now() - 15 * 60 * 1000).all();
		return json({ events: results || [] });
	}
	if (action === 'subscribe' && request.method === 'POST') {
		let url;
		try {
			url = new URL((await request.json()).endpoint);
		} catch {
			return json({ error: 'Data tidak valid' }, 400);
		}
		if (url.protocol !== 'https:' || !PUSH_HOSTS.test(url.hostname) || url.href.length > 1000) return json({ error: 'Endpoint ditolak' }, 400);
		const count = await env.STOCK_DB.prepare('SELECT COUNT(*) AS n FROM push_subs').first();
		if (count.n >= MAX_SUBSCRIBERS) return json({ error: 'Kuota pelanggan penuh' }, 429);
		await env.STOCK_DB.prepare('INSERT OR IGNORE INTO push_subs VALUES (?, ?)').bind(url.href, Date.now()).run();
		return json({ ok: true });
	}
	return json({ error: 'Aksi tidak dikenal' }, 400);
}

// ====================================================================
// VIP: TOKEN, BATAS PERANGKAT & LIMIT HARIAN DI SERVER
// ====================================================================
const VIP_LIMITS = { search: 100, radar: 100, customRadar: 100, bsjpRadar: 100, whaleRadar: 100, peer: 100, foreignFlow: 100, valuation: 100, backtest: 100, warrant: 100, news: 100, fundamental: 100, insider: 100 };
const DEFAULT_MAX_DEVICES = 2;
const DEVICE_OPTIONS = [1, 3, 10, 20];
let vipReady = false;

const todayWib = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
const randomHex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');

async function handleVip(request, env, action, headers) {
	const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
	if (request.method !== 'POST' || !env.STOCK_DB) return json({ error: 'Permintaan tidak valid' }, 400);
	const db = env.STOCK_DB;
	const q = (sql, ...args) => db.prepare(sql).bind(...args);
	if (!vipReady) {
		await db.batch([
			q('CREATE TABLE IF NOT EXISTS vip_tokens (token TEXT PRIMARY KEY, expires TEXT NOT NULL, unlimited INTEGER NOT NULL DEFAULT 0, max_devices INTEGER NOT NULL DEFAULT 2, active INTEGER NOT NULL DEFAULT 1)'),
			q('CREATE TABLE IF NOT EXISTS vip_devices (token TEXT, device TEXT, session TEXT, PRIMARY KEY (token, device))'),
			q('CREATE TABLE IF NOT EXISTS vip_usage (token TEXT, day TEXT, feature TEXT, used INTEGER NOT NULL, PRIMARY KEY (token, day, feature))')
		]);
		try {
			await q('ALTER TABLE vip_tokens ADD COLUMN started TEXT').run();
		} catch {
			// Kolom sudah ada
		}
		vipReady = true;
	}
	let body;
	try {
		body = await request.json();
	} catch {
		return json({ error: 'Data tidak valid' }, 400);
	}
	const token = String(body.token || '').trim().toUpperCase().slice(0, 40);
	const device = String(body.device || '').slice(0, 64);

	if (action === 'admin') {
		if (!env.ADMIN_KEY || env.ADMIN_KEY.length < 12 || body.key !== env.ADMIN_KEY) return json({ error: 'Kunci admin salah' }, 401);
		const amount = Math.min(Math.max(parseInt(body.amount, 10) || 1, 1), 3650);
		// Tambah hari / minggu / bulan dari sebuah tanggal (YYYY-MM-DD)
		const addPeriod = (from) => {
			const date = new Date(`${from}T00:00:00Z`);
			if (body.unit === 'month') {
				const day = date.getUTCDate();
				date.setUTCMonth(date.getUTCMonth() + Math.min(amount, 120));
				if (date.getUTCDate() !== day) date.setUTCDate(0);	// 31 Jan + 1 bulan = akhir Feb
			} else {
				date.setUTCDate(date.getUTCDate() + amount * (body.unit === 'week' ? 7 : 1));
			}
			return date.toISOString().slice(0, 10);
		};
		if (body.cmd === 'add') {
			if (body.manual && !/^[A-Z0-9_-]{6,40}$/.test(token)) return json({ error: 'Kode manual 6-40 karakter: huruf, angka, - atau _' }, 400);
			const custom = String(body.date || '');
			if (custom) {
				const time = Date.parse(`${custom}T00:00:00Z`);
				if (!/^\d{4}-\d{2}-\d{2}$/.test(custom) || Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== custom || custom < todayWib()) return json({ error: 'Tanggal tidak valid atau sudah lewat' }, 400);
			}
			const code = body.manual ? token : `SID-${randomHex(5).toUpperCase()}`;
			if (await q('SELECT 1 FROM vip_tokens WHERE token = ?', code).first()) return json({ error: 'Token sudah ada' }, 409);
			await q('INSERT INTO vip_tokens (token, expires, unlimited, max_devices, started) VALUES (?, ?, ?, ?, ?)', code, custom || addPeriod(todayWib()), body.unlimited ? 1 : 0, DEVICE_OPTIONS.includes(Number(body.devices)) ? Number(body.devices) : DEFAULT_MAX_DEVICES, todayWib()).run();
		} else if (body.cmd === 'extend') {
			const row = await q('SELECT expires, started FROM vip_tokens WHERE token = ?', token).first();
			if (!row) return json({ error: 'Token tidak ditemukan' }, 404);
			const from = row.expires > todayWib() ? row.expires : todayWib();
			const started = row.expires < todayWib() ? todayWib() : row.started;
			await q('UPDATE vip_tokens SET expires = ?, started = ? WHERE token = ?', addPeriod(from), started, token).run();
		} else if (body.cmd === 'edit') {
			const date = String(body.date || '');
			const time = Date.parse(`${date}T00:00:00Z`);
			// Tolak format salah dan tanggal yang tidak ada (mis. 31 Februari)
			if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== date) return json({ error: 'Tanggal tidak valid' }, 400);
			await q('UPDATE vip_tokens SET started = CASE WHEN expires < ? THEN ? ELSE started END, expires = ? WHERE token = ?', todayWib(), todayWib(), date, token).run();
		} else if (body.cmd === 'devices') {
			if (!DEVICE_OPTIONS.includes(Number(body.devices))) return json({ error: 'Batas perangkat tidak valid' }, 400);
			await q('UPDATE vip_tokens SET max_devices = ? WHERE token = ?', Number(body.devices), token).run();
		} else if (body.cmd === 'limit') {
			await q('UPDATE vip_tokens SET unlimited = 1 - unlimited WHERE token = ?', token).run();
		} else if (body.cmd === 'toggle') {
			await q('UPDATE vip_tokens SET active = 1 - active WHERE token = ?', token).run();
		} else if (body.cmd === 'reset') {
			await q('DELETE FROM vip_devices WHERE token = ?', token).run();
		} else if (body.cmd === 'delete') {
			await db.batch(['vip_tokens', 'vip_devices', 'vip_usage'].map(t => q(`DELETE FROM ${t} WHERE token = ?`, token)));
		}
		const { results } = await q('SELECT t.*, (SELECT COUNT(*) FROM vip_devices d WHERE d.token = t.token) AS devices FROM vip_tokens t ORDER BY expires DESC').all();
		// Sisa kuota hari ini per fitur untuk setiap token
		const { results: usage } = await q('SELECT token, feature, used FROM vip_usage WHERE day = ?', todayWib()).all();
		const tokens = (results || []).map(t => ({ ...t, remaining: { ...VIP_LIMITS } }));
		const byToken = new Map(tokens.map(t => [t.token, t]));
		for (const u of usage || []) {
			const item = byToken.get(u.token);
			if (item && VIP_LIMITS[u.feature]) item.remaining[u.feature] = Math.max(0, VIP_LIMITS[u.feature] - u.used);
		}
		return json({ tokens });
	}

	const account = await q('SELECT * FROM vip_tokens WHERE token = ?', token).first();
	if (!account || !account.active) return json({ error: 'Akses Token tidak terdaftar / sudah dicabut!' }, 401);
	if (account.expires < todayWib()) return json({ error: 'Akses Token ini sudah kedaluwarsa!' }, 401);
	let row = await q('SELECT session FROM vip_devices WHERE token = ? AND device = ?', token, device).first();

	if (action === 'login') {
		if (device.length < 16) return json({ error: 'Perangkat tidak dikenali' }, 400);
		if (!row) {
			row = { session: randomHex(24) };
			// Hitung dan simpan dalam satu perintah agar batas perangkat tidak bisa diserobot
			await q('INSERT OR IGNORE INTO vip_devices SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM vip_devices WHERE token = ?) < ?', token, device, row.session, token, account.max_devices).run();
			row = await q('SELECT session FROM vip_devices WHERE token = ? AND device = ?', token, device).first();
			if (!row) return json({ error: `Token sudah dipakai di ${account.max_devices} perangkat. Hubungi Admin.` }, 403);
		}
	} else if (!row || row.session !== body.session) {
		return json({ error: 'Sesi berakhir, silakan login ulang.' }, 401);
	}

	if (action === 'logout') {
		await q('DELETE FROM vip_devices WHERE token = ? AND device = ?', token, device).run();
		return json({ ok: true });
	}
	const day = todayWib();
	if (action === 'use' && !account.unlimited && VIP_LIMITS[body.feature]) {
		await q('INSERT INTO vip_usage VALUES (?, ?, ?, 1) ON CONFLICT(token, day, feature) DO UPDATE SET used = used + 1 WHERE used < ?', token, day, body.feature, VIP_LIMITS[body.feature]).run();
	}
	const { results } = await q('SELECT feature, used FROM vip_usage WHERE token = ? AND day = ?', token, day).all();
	const remaining = { ...VIP_LIMITS };
	for (const u of results || []) remaining[u.feature] = Math.max(0, VIP_LIMITS[u.feature] - u.used);
	return json({ session: row.session, expires: account.expires, unlimited: !!account.unlimited, remaining });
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

	// Cek Whale pada 1 chunk saja per eksekusi agar hemat CPU
	await runWhalePush(env, fresh, universe.slice(startChunk * CHUNK_SIZE, (startChunk + 1) * CHUNK_SIZE), budget.used);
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
			'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
			'Access-Control-Allow-Headers': 'Content-Type, X-Requested-With, Authorization',
			'Access-Control-Max-Age': '86400',
			'Vary': 'Origin'
		};

		// 1. Preflight CORS
		if (request.method === 'OPTIONS') {
			return new Response(null, { status: 204, headers: corsHeaders });
		}

		// 2. Hanya izinkan metode GET
		const pushAction = new URL(request.url).searchParams.get('push');
		const vipAction = new URL(request.url).searchParams.get('vip');
		if (request.method !== 'GET' && !(request.method === 'POST' && (pushAction === 'subscribe' || pushAction === 'pantau' || vipAction))) {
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

		if (vipAction) return handleVip(request, env, vipAction, corsHeaders);
		if (pushAction) return handlePush(request, env, pushAction, corsHeaders);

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

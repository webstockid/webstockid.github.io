// ============================================================================
// STOCK ID CLOUDFLARE WORKER - HIGH PERFORMANCE & RESILIENT MARKET PROXY
// ============================================================================

const memoryCache = new Map();
const inFlightRequests = new Map();
const rateLimitMap = new Map();

const ALLOWED_HOSTNAME = 'webstockid.github.io';
const RATE_LIMIT_WINDOW = 60 * 1000;	// Jendela waktu 1 menit
const MAX_REQUESTS_PER_MIN = 120;		// 120 req/menit per IP (aman untuk burst scanner)
const MAX_BATCH_SYMBOLS = 25;			// Maksimal 25 emiten per batch (aman batas subrequest CF)
const FETCH_TIMEOUT_MS = 8000;			// Timeout upstream 8 detik

const ALLOWED_INTERVALS = new Set(['1m', '2m', '5m', '15m', '30m', '60m', '1h', '1d', '1wk']);
const ALLOWED_RANGES = new Set(['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y']);

const USER_AGENTS = [
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
	'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
	'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
];

// Mengecek status sesi bursa BEI (WIB) untuk menentukan durasi cache dinamis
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
		freshSeconds: isOpen ? 90 : 7200,		// 90 detik saat buka, 2 jam saat tutup
		staleSeconds: isOpen ? 300 : 21600		// Toleransi SWR: 5 menit saat buka, 6 jam saat tutup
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

// Fetch ke Yahoo Finance dengan failover otomatis query1 -> query2 & timeout
async function fetchFromYahooWithFailover(symbol, interval, range) {
	const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'];
	const randomUA = USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
	let lastError = null;

	for (const host of hosts) {
		const targetUrl = `https://${host}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}`;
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
			// Jika 404 (ticker tidak ada), tidak perlu coba host kedua
			if (res.status === 404) break;
		} catch (err) {
			lastError = err;
		}
	}

	throw lastError || new Error('Gagal terhubung ke sumber data bursa.');
}

// Pipeline pengambilan data 1 emiten (Memory Cache -> SWR -> Edge Cache -> Deduplicated Fetch)
async function getTickerData(symbol, interval, range, workerOrigin, ctx, marketConfig) {
	const cacheKeyId = `${symbol}:${interval}:${range}`;
	const now = Date.now();
	const freshMs = marketConfig.freshSeconds * 1000;
	const staleMs = marketConfig.staleSeconds * 1000;

	// 1. Cek In-Memory Cache
	const memEntry = memoryCache.get(cacheKeyId);
	if (memEntry) {
		const age = now - memEntry.timestamp;
		if (age < freshMs) {
			return { data: memEntry.data, cacheStatus: 'HIT-MEMORY' };
		}
		if (age < staleMs) {
			// Kirim data lama secara instan sambil refresh di latar belakang (Stale-While-Revalidate)
			ctx.waitUntil(
				refreshAndStoreData(symbol, interval, range, workerOrigin, cacheKeyId, marketConfig).catch(() => {})
			);
			return { data: memEntry.data, cacheStatus: 'STALE-MEMORY' };
		}
		memoryCache.delete(cacheKeyId);
	}

	// 2. Cek Cloudflare Edge Cache (Key dinormalisasi tanpa header browser)
	const cache = caches.default;
	const normalizedUrl = `${workerOrigin}/__cache/v2?symbol=${encodeURIComponent(symbol)}&interval=${interval}&range=${range}`;
	const edgeCacheKey = new Request(normalizedUrl, { method: 'GET' });
	const edgeRes = await cache.match(edgeCacheKey);

	if (edgeRes) {
		const data = await edgeRes.json();
		memoryCache.set(cacheKeyId, { timestamp: now, data });
		return { data, cacheStatus: 'HIT-EDGE' };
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
		return { data, cacheStatus: 'MISS' };
	} finally {
		inFlightRequests.delete(cacheKeyId);
	}
}

// Mengambil data baru dari upstream lalu menyimpannya ke Memory & Edge Cache
async function refreshAndStoreData(symbol, interval, range, workerOrigin, cacheKeyId, marketConfig) {
	const data = await fetchFromYahooWithFailover(symbol, interval, range);

	// Batasi ukuran memoryCache agar memori isolate tetap ringan
	if (memoryCache.size > 1500) {
		const oldestKey = memoryCache.keys().next().value;
		memoryCache.delete(oldestKey);
	}
	memoryCache.set(cacheKeyId, { timestamp: Date.now(), data });

	const cache = caches.default;
	const normalizedUrl = `${workerOrigin}/__cache/v2?symbol=${encodeURIComponent(symbol)}&interval=${interval}&range=${range}`;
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
		const rawInterval = url.searchParams.get('interval') || '15m';
		const rawRange = url.searchParams.get('range') || '5d';
		const interval = ALLOWED_INTERVALS.has(rawInterval) ? rawInterval : '15m';
		const range = ALLOWED_RANGES.has(rawRange) ? rawRange : '5d';
		const marketConfig = getMarketSessionConfig();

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

			const results = {};
			let hitCount = 0;

			await Promise.all(
				uniqueSymbols.map(async (sym) => {
					try {
						const res = await getTickerData(sym, interval, range, url.origin, ctx, marketConfig);
						results[sym] = res.data;
						if (res.cacheStatus !== 'MISS') hitCount++;
					} catch (err) {
						results[sym] = { error: err.message };
					}
				})
			);

			return new Response(JSON.stringify({
				status: 'ok',
				marketSession: marketConfig.session,
				count: uniqueSymbols.length,
				results
			}), {
				status: 200,
				headers: {
					...corsHeaders,
					'Content-Type': 'application/json',
					'Cache-Control': `public, max-age=${marketConfig.freshSeconds}`,
					'X-Cache-Status': `BATCH-${hitCount}/${uniqueSymbols.length}`,
					'X-Market-Session': marketConfig.session,
					'X-Response-Time': `${Date.now() - startTime}ms`
				}
			});
		}

		// ====================================================================
		// MODE B: SINGLE SYMBOL (?symbol=BBCA.JK) - 100% Kompatibel Versi Lama
		// ====================================================================
		const symbol = sanitizeSymbol(url.searchParams.get('symbol') || 'MDIA.JK');
		if (!symbol) {
			return new Response(JSON.stringify({ error: 'Format kode saham tidak valid.' }), {
				status: 400,
				headers: { ...corsHeaders, 'Content-Type': 'application/json' }
			});
		}

		try {
			const { data, cacheStatus } = await getTickerData(symbol, interval, range, url.origin, ctx, marketConfig);

			return new Response(JSON.stringify(data), {
				status: 200,
				headers: {
					...corsHeaders,
					'Content-Type': 'application/json',
					'Cache-Control': `public, max-age=${marketConfig.freshSeconds}, s-maxage=${marketConfig.freshSeconds}`,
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
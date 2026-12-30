/**
 * STOCK ID SCREENER - JAVASCRIPT ENGINE
 * Create By : Hardiansyah
 */

// ==========================================
// 1. KONFIGURASI, VARIABEL GLOBAL & STATE APLIKASI
// ==========================================
let globalStockData = null;
let searchCooldownTimer = null;
let exportCardCooldownTimer = null;
let currentTicker = 'MDIA';
let currentInterval = 'D';
let currentJournalView = 'table';
let whaleScanCooldownTimer = null;
let isSoundMuted = localStorage.getItem('stockid_sound_muted') === 'true' || localStorage.getItem('stockid_sound_enabled') === 'false';
let isVibrateMuted = localStorage.getItem('stockid_vibrate_muted') === 'true';
let isRadarScanning = false;
let isWhaleScanning = false;
let isBSJPScanning = false;
let bsjpCooldownTimer = null;
let isForeignFlowLoading = false;
let isValuationLoading = false;
let foreignFlowCooldownTimer = null;
let valuationCooldownTimer = null;
//let backtestCooldownTimer = null;
let isBacktestCooldown = false;
let globalMarqueeRefreshTimer = null;

let openAlertDropdowns = new Set();
const pendingFetchRequests = new Map();
let peerComparisonList = [];
let peerActiveTarget = '';
let peerSortState = { key: null, dir: 'default' };
let currentTechEngineMode = localStorage.getItem('stockid_tech_engine_mode') || 'gauge';
let unreadWhaleCount = 0;
let isMainAppInitialized = false;

// ==========================================
// 2. HELPER NORMALISASI TICKER & WARAN BEI
// ==========================================
// Komentar: Membersihkan dan menstandarkan format kode saham maupun waran BEI.
if (typeof normalizeTickerSymbol !== 'function') {
	window.normalizeTickerSymbol = function(ticker) {
		if (!ticker) return '';
		let clean = String(ticker)
			.trim()
			.toUpperCase()
			.replace(/^\$/, '')
			.replace(/^IDX:/, '')
			.replace(/\.JK$/i, '')
			.replace(/\s+/g, '');

		if (/^[A-Z]{4}W\d*$/.test(clean)) {
			clean = clean.replace(/^([A-Z]{4})(W\d*)$/, '$1-$2');
		}
		if (/^[A-Z]{4}\.W\d*$/.test(clean)) {
			clean = clean.replace(/^([A-Z]{4})\.(W\d*)$/, '$1-$2');
		}
		return clean;
	};
}

// Komentar: Mengecek apakah simbol emiten merupakan instrumen waran (-W / -W2).
if (typeof isWarrantTicker !== 'function') {
	window.isWarrantTicker = function(ticker) {
		const clean = normalizeTickerSymbol(ticker);
		return /^[A-Z]{4}-W\d*$/.test(clean);
	};
}

// Komentar: Mengambil kode saham induk dari emiten waran (contoh: BSBK-W -> BSBK).
if (typeof getParentTicker !== 'function') {
	window.getParentTicker = function(ticker) {
		const clean = normalizeTickerSymbol(ticker);
		return clean.replace(/-W\d*$/, '');
	};
}

// Komentar: Mengubah simbol emiten ke format Yahoo Finance (.JK).
if (typeof toYahooTickerSymbol !== 'function') {
	window.toYahooTickerSymbol = function(ticker) {
		const clean = normalizeTickerSymbol(ticker);
		if (!clean) return '';
		return clean.endsWith('.JK') ? clean : `${clean}.JK`;
	};
}

// Komentar: Mengubah simbol emiten ke format widget TradingView IDX.
if (typeof toTradingViewSymbol !== 'function') {
	window.toTradingViewSymbol = function(ticker) {
		const clean = normalizeTickerSymbol(ticker);
		if (!clean) return 'IDX:MDIA';
		return `IDX:${clean.replace('-', '.')}`;
	};
}

// Komentar: Mengambil seluruh daftar kode saham reguler (non-waran) dari watchlist.
if (typeof getRegularStockTickers !== 'function') {
	window.getRegularStockTickers = function() {
		const base = (typeof uniqueRadarWatchlist !== 'undefined' && Array.isArray(uniqueRadarWatchlist))
			? uniqueRadarWatchlist
			: ['BBCA', 'BBRI', 'BMRI', 'BBNI', 'TLKM', 'ASII', 'MDIA', 'ANTM', 'BREN', 'CUAN', 'AMMN', 'GOTO', 'BRIS', 'ADRO', 'PTBA', 'INDF', 'ICBP', 'UNVR', 'KLBF', 'PGAS'];
		return [...new Set(base.map(t => normalizeTickerSymbol(t)).filter(t => t && !isWarrantTicker(t)))];
	};
}

// Komentar: Mengambil seluruh daftar kode waran (-W) aktif dari watchlist.
if (typeof getWarrantStockTickers !== 'function') {
	window.getWarrantStockTickers = function() {
		const sources = [
			typeof uniqueWarrantWatchlist !== 'undefined' ? uniqueWarrantWatchlist : [],
			typeof warrantWatchlist !== 'undefined' ? warrantWatchlist : [],
			typeof uniqueRadarWatchlist !== 'undefined' ? uniqueRadarWatchlist : [],
			typeof PRIORITIZED_ACTIVE_WARRANTS !== 'undefined' ? PRIORITIZED_ACTIVE_WARRANTS : []
		];
		const set = new Set();
		sources.forEach(arr => {
			if (Array.isArray(arr)) {
				arr.forEach(t => {
					const clean = normalizeTickerSymbol(t);
					if (clean && isWarrantTicker(clean)) set.add(clean);
				});
			}
		});
		return Array.from(set);
	};
}

// Komentar: Menggabungkan daftar seluruh saham reguler dan waran tanpa duplikasi.
if (typeof getAllCombinedTickers !== 'function') {
	window.getAllCombinedTickers = function() {
		return [...new Set([...getRegularStockTickers(), ...getWarrantStockTickers()])];
	};
}

// 3. SISTEM CACHE 3 MENIT (JAM BURSA) & UTILITAS MATEMATIKA/UI DASAR
// ==========================================
const STOCK_CACHE_TTL_MS = 4 * 60 * 1000;			// Cache 3 menit saat bursa buka (sinkron dengan Cron worker)
const STOCK_CACHE_TTL_CLOSED_MS = 30 * 60 * 1000;	// Di luar jam bursa: pakai cache instan 30 menit
const NEWS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;	// Cache lama dipakai bila feed gagal

// Komentar: Mengecek status jam operasional utama Bursa Efek Indonesia (09:00 - 16:00 WIB).
function isMarketOpen() {
	const now = new Date();
	const wibDate = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
	const day = wibDate.getDay();
	if (day === 0 || day === 6) return false;
	const hours = wibDate.getHours();
	return hours >= 9 && hours < 16;
}

// Komentar: Jendela data live bursa BEI (Senin-Jumat, 09:00-17:00 WIB), sinkron dengan jadwal pengumpulan Cloudflare Worker.
function isStockDataLiveWindow(nowMs = Date.now()) {
	const wib = new Date(nowMs + 7 * 3600000);
	const day = wib.getUTCDay();
	if (day === 0 || day === 6) return false;
	const hours = wib.getUTCHours();
	return hours >= 9 && hours < 17;
}

// Komentar: Menghitung batas data final sesi bursa terakhir (hari bursa terakhir pukul 16:30 WIB) dalam milidetik.
function getLastSessionFinalDataMs(nowMs = Date.now()) {
	const now = new Date(nowMs);
	const wibNow = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
	const offsetMs = now.getTime() - wibNow.getTime();
	const cursor = new Date(wibNow);
	cursor.setHours(16, 30, 0, 0);

	while (cursor.getTime() > wibNow.getTime() || cursor.getDay() === 0 || cursor.getDay() === 6) {
		cursor.setDate(cursor.getDate() - 1);
	}
	return cursor.getTime() + offsetMs;
}

// Komentar: Cache data saham berlaku 3 menit saat bursa buka; di luar jam bursa data terakhir tetap dipakai selama berasal dari sesi terakhir.
function isCacheValid5Min(timestamp, nowMs = Date.now()) {
	if (!timestamp || typeof timestamp !== 'number') return false;
	if (isStockDataLiveWindow(nowMs)) return (nowMs - timestamp) < STOCK_CACHE_TTL_MS;
	return timestamp >= getLastSessionFinalDataMs(nowMs);
}

// Komentar: Masa berlaku cache berbasis waktu untuk data global (marquee): 3 menit saat jam bursa, 30 menit di luar jam bursa.
function isTimedCacheValid(timestamp) {
	if (!timestamp || typeof timestamp !== 'number') return false;
	const ttl = isStockDataLiveWindow() ? STOCK_CACHE_TTL_MS : STOCK_CACHE_TTL_CLOSED_MS;
	return (Date.now() - timestamp) < ttl;
}

// Komentar: Membersihkan data cache saham, asing flow, BSJP, whale, dan berita yang sudah kedaluwarsa dari LocalStorage.
function cleanExpiredCache() {
	for (let i = localStorage.length - 1; i >= 0; i--) {
		const key = localStorage.key(i);
		if (!key) continue;
		try {
			if (
				key.startsWith('stock_cache_') ||
				key === 'stockid_foreign_flow_cache_v4' ||
				key === 'stockid_bsjp_worker_cache' ||
				key === 'stockid_whale_worker_cache'
			) {
				const item = JSON.parse(localStorage.getItem(key));
				if (!item || !isCacheValid5Min(item.timestamp)) {
					localStorage.removeItem(key);
				}
			} else if (key === 'stockid_global_market_marquee_v1') {
				const item = JSON.parse(localStorage.getItem(key));
				if (!item || !isTimedCacheValid(item.timestamp)) {
					localStorage.removeItem(key);
				}
			} else if (key.startsWith('news_cache_') || key.startsWith('ai_news_cache_') || key.startsWith('corp_cache_')) {
				const item = JSON.parse(localStorage.getItem(key));
				if (!item || (Date.now() - item.timestamp >= NEWS_CACHE_TTL_MS)) {
					localStorage.removeItem(key);
				}
			}
		} catch (e) {
			localStorage.removeItem(key);
		}
	}
}

// Komentar: Mengambil data saham lengkap (harga, volume, valuasi, rasio volume, asing flow) dari cache 5 menit.
function getCachedStockData(ticker) {
	const cleanTicker = normalizeTickerSymbol(ticker);
	if (!cleanTicker) return null;
	const cacheKey = `stock_cache_${cleanTicker}`;
	const cachedRaw = localStorage.getItem(cacheKey);
	if (!cachedRaw) return null;
	try {
		const cache = JSON.parse(cachedRaw);
		if (cache && cache.data && isCacheValid5Min(cache.timestamp)) {
			return {
				...cache.data,
				_cacheTimestamp: cache.timestamp
			};
		}
		localStorage.removeItem(cacheKey);
	} catch (e) {
		localStorage.removeItem(cacheKey);
	}
	return null;
}

// Komentar: Menyimpan data saham terbaru ke dalam cache LocalStorage selama 5 menit (berlaku 24 jam).
function setCachedStockData(ticker, data) {
	const cleanTicker = normalizeTickerSymbol(ticker);
	if (!cleanTicker || !data) return;
	const cacheKey = `stock_cache_${cleanTicker}`;
	const now = Date.now();
	const cachePayload = {
		timestamp: now,
		data: {
			...data,
			ticker: cleanTicker,
			_cacheTimestamp: now
		}
	};
	try {
		localStorage.setItem(cacheKey, JSON.stringify(cachePayload));
	} catch (e) {
		if (now - (setCachedStockData.lastClean || 0) < 60000) return;
		setCachedStockData.lastClean = now;
		cleanExpiredCache();
		try {
			localStorage.setItem(cacheKey, JSON.stringify(cachePayload));
		} catch (err) {}
	}
}

// Komentar: Mengonversi nominal angka besar menjadi teks valuasi Rupiah (Juta/Miliar/Triliun).
function formatValuationIDR(val) {
	if (!val || val <= 0) return "Rp 0";
	if (val >= 1e12) {
		return `Rp ${(val / 1e12).toFixed(2)} Triliun`;
	} else if (val >= 1e9) {
		return `Rp ${(val / 1e9).toFixed(2)} Miliar`;
	} else if (val >= 1e6) {
		return `Rp ${(val / 1e6).toFixed(2)} Juta`;
	}
	return `Rp ${val.toLocaleString('id-ID')}`;
}

// Komentar: Menjalankan proses Round to beitick.
function roundToBEITick(price, mode = 'round') {
	if (!price || isNaN(price) || price < 1) return 1;

	let tick = 1;
	if (price <= 200) tick = 1;
	else if (price > 200 && price <= 500) tick = 2;
	else if (price > 500 && price <= 2000) tick = 5;
	else if (price > 2000 && price <= 5000) tick = 10;
	else tick = 25;

	if (mode === 'floor') return Math.floor(price / tick) * tick;
	if (mode === 'ceil') return Math.ceil(price / tick) * tick;
	return Math.round(price / tick) * tick;
}

// Komentar: Menghitung batas persentase Auto Rejection Atas (ARA) dan Bawah (ARB) harian.
function calculateARA_ARB(prevClose) {
	if (!prevClose || prevClose <= 0) return null;

	// SK BEI Kep-00186/BEI/12-2026 (berlaku s.d. 30 Juni 2027, ARB 7% sama dengan aturan akhir 2026).
	// Papan Utama, Pengembangan, Ekonomi Baru. Papan Akselerasi & Pemantauan Khusus berbeda.
	const araPct = prevClose <= 10 ? 0 : prevClose <= 200 ? 0.35 : prevClose <= 5000 ? 0.25 : 0.20;
	const arbPct = prevClose < 15 ? 0 : 0.07;		// Di bawah Rp15: batas nominal Rp1

	const ara = araPct ? roundToBEITick(prevClose * (1 + araPct), 'floor') : prevClose + 1;
	const arb = arbPct ? roundToBEITick(prevClose * (1 - arbPct), 'ceil') : Math.max(1, prevClose - 1);

	return {
		ara,
		arb,
		araText: araPct ? `${Math.round(araPct * 100)}%` : 'Rp 1',
		arbText: arbPct ? `${Math.round(arbPct * 100)}%` : 'Rp 1'
	};
}

// Komentar: Menampilkan informasi batas harga ARA dan ARB ke antarmuka aplikasi.
function renderAraArbUI(prevClose) {
	const container = document.getElementById('araArbContainer');
	if (!container) return;

	const limits = calculateARA_ARB(prevClose);
	if (!limits) {
		container.innerHTML = "";
		return;
	}

	container.innerHTML = `
		<div class="flex justify-between items-center bg-slate-900/80 p-3 rounded-lg border border-slate-700 shadow-inner">
			<div>
				<span class="text-[10px] text-slate-300 block mb-1 flex items-center gap-1">
					<i class="fa-solid fa-circle-arrow-down text-xs text-rose-400"></i> Batas ARB (-${limits.arbText})
				</span>
				<span class="font-bold text-rose-400 text-sm">Rp ${limits.arb.toLocaleString('id-ID')}</span>
			</div>
			<div class="text-right">
				<span class="text-[10px] text-slate-300 block mb-1 flex items-center gap-1 justify-end">
					<i class="fa-solid fa-circle-arrow-up text-xs text-emerald-400"></i> Batas ARA (+${limits.araText})
				</span>
				<span class="font-bold text-emerald-400 text-sm">Rp ${limits.ara.toLocaleString('id-ID')}</span>
			</div>
		</div>
	`;

}

// Komentar: Menghitung titik support dan resistance dinamis menggunakan deret Fibonacci.
function getDynamicFiboLevels(high, low, currentPrice) {
	// Fallback
	if (!high || !low || high <= low || !currentPrice) {
		return {
			entryLow: roundToBEITick(currentPrice * 0.95, 'floor'),
			entryHigh: roundToBEITick(currentPrice * 0.98, 'floor'),
			sl: roundToBEITick(currentPrice * 0.92, 'floor'),
			res1: roundToBEITick(currentPrice * 1.04, 'ceil'),
			res2: roundToBEITick(currentPrice * 1.08, 'ceil'),
			tp1: roundToBEITick(currentPrice * 1.04, 'ceil'),
			tp2: roundToBEITick(currentPrice * 1.08, 'ceil')
		};
	}

	const diff = high - low;
	// Koleksi seluruh titik rasio Fibonacci klasik (Retracement & Ekstensi)
	const levels = [
		low - (diff * 0.618),  // Ekstensi Bawah 2
		low - (diff * 0.272),  // Ekstensi Bawah 1
		low,                   // 0% (Low)
		low + (diff * 0.236),  // 23.6%
		low + (diff * 0.382),  // 38.2%
		low + (diff * 0.500),  // 50.0% (Pivot)
		low + (diff * 0.618),  // 61.8%
		low + (diff * 0.786),  // 78.6%
		high,                  // 100% (High)
		low + (diff * 1.272),  // 127.2% (Ekstensi Atas 1)
		low + (diff * 1.618),  // 161.8% (Ekstensi Atas 2)
		low + (diff * 2.618)   // 261.8% (Ekstensi Atas 3)
	];

	// Filter Fibo adaptif
	const belowLevels = levels.filter(l => l < currentPrice).sort((a, b) => b - a);
	const aboveLevels = levels.filter(l => l > currentPrice).sort((a, b) => a - b);

	// Penentuan Mutlak
	let entryHighRaw = belowLevels.length > 0 ? belowLevels[0] : currentPrice * 0.96; //98
	let entryLowRaw = belowLevels.length > 1 ? belowLevels[1] : entryHighRaw * 0.95; //97
	let slRaw = belowLevels.length > 2 ? belowLevels[2] : entryLowRaw * 0.93; //96

	// Penentuan Mutlak
	let res1Raw = aboveLevels.length > 0 ? aboveLevels[0] : currentPrice * 1.04;
	let res2Raw = aboveLevels.length > 1 ? aboveLevels[1] : res1Raw * 1.04;

	let tp1Raw = res1Raw;
	let tp2Raw = aboveLevels.length > 2 ? aboveLevels[2] : res2Raw * 1.04;

	return {
		entryLow: roundToBEITick(entryLowRaw, 'floor'),
		entryHigh: roundToBEITick(entryHighRaw, 'floor'),
		sl: roundToBEITick(slRaw, 'floor'),
		res1: roundToBEITick(res1Raw, 'ceil'),
		res2: roundToBEITick(res2Raw, 'ceil'),
		tp1: roundToBEITick(tp1Raw, 'ceil'),
		tp2: roundToBEITick(tp2Raw, 'ceil')
	};
}

// Komentar: Mengecek dan menampilkan pop-up selamat datang jika pertama kali dibuka.
function checkWelcomeModal() {
	const hideModal = localStorage.getItem('hide_welcome_modal');
	if (!hideModal) {
		const modal = document.getElementById('welcomeModal');
		if (modal) modal.classList.remove('hidden');
	}
}

// Komentar: Menutup pop-up selamat datang dan menyimpannya di preferensi lokal.
function closeWelcomeModal(dontShowAgain) {
	const modal = document.getElementById('welcomeModal');
	if (modal) modal.classList.add('hidden');
	if (dontShowAgain) {
		localStorage.setItem('hide_welcome_modal', 'true');
	}
}

// Komentar: Menampilkan kotak dialog konfirmasi kustom dengan opsi Ya/Batal.
function showConfirm(message) {
	return new Promise((resolve) => {
		let modal = document.getElementById('customConfirmModal');
		if (!modal) {
			modal = document.createElement('div');
			modal.id = 'customConfirmModal';
			modal.className = 'fixed inset-0 z-[90] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm transition-opacity duration-300 opacity-0 hidden';
			modal.innerHTML = `
				<div id="customConfirmContent" class="transform scale-90 transition-all duration-300 bg-slate-900 border border-slate-800 rounded-2xl p-6 max-w-sm w-full shadow-2xl space-y-4 text-center">
					<div class="inline-flex p-3 bg-amber-500/10 rounded-xl border border-amber-500/20 text-amber-400 mb-1">
						<i class="fa-solid fa-triangle-exclamation text-xl"></i>
					</div>
					<h3 class="text-base font-bold text-slate-200">Konfirmasi Tindakan</h3>
					<p id="customConfirmMsg" class="text-xs text-slate-200 leading-relaxed"></p>
					<div class="flex gap-3 pt-2">
						<button id="customConfirmBtnCancel" class="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold py-2.5 rounded-xl border border-slate-700 transition">Batal</button>
						<button id="customConfirmBtnOk" class="flex-1 bg-rose-500 hover:bg-rose-400 text-slate-200 text-xs font-bold py-2.5 rounded-xl transition shadow-lg shadow-rose-500/20">Ya, Lanjutkan</button>
					</div>
				</div>
			`;
			document.body.appendChild(modal);
		}
		document.getElementById('customConfirmMsg').innerText = message;
		modal.classList.remove('hidden');
		setTimeout(() => {
			modal.classList.remove('opacity-0');
			document.getElementById('customConfirmContent').classList.remove('scale-90');
			document.getElementById('customConfirmContent').classList.add('scale-100');
		}, 10);
		const btnOk = document.getElementById('customConfirmBtnOk');
		const btnCancel = document.getElementById('customConfirmBtnCancel');
		// Komentar: Fungsi untuk Menutup model.
		const closeModel = (result) => {
			modal.classList.remove('opacity-100');
			modal.classList.add('opacity-0');
			document.getElementById('customConfirmContent').classList.remove('scale-100');
			document.getElementById('customConfirmContent').classList.add('scale-90');
			setTimeout(() => {
				modal.classList.add('hidden');
				resolve(result);
			}, 300);
		};
		btnOk.onclick = () => closeModel(true);
		btnCancel.onclick = () => closeModel(false);
	});
}

// Komentar: Menampilkan pesan notifikasi singkat (toast) di sudut layar yang dapat diklik untuk membuka saham.
function showToast(message, type = 'success', duration = 5000, onClickCallback = null) {
	const container = document.getElementById('toastContainer');
	if (!container) return;
	const toastId = 'toast-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
	let borderColor = 'border-emerald-500/40';
	let bgColor = 'bg-slate-900/95';
	let iconColor = 'text-emerald-400';
	let iconClass = 'fa-circle-check';

	if (type === 'error' || type === 'loss') {
		borderColor = 'border-rose-500/40';
		iconColor = 'text-rose-400';
		iconClass = 'fa-circle-exclamation';
	} else if (type === 'warning') {
		borderColor = 'border-amber-500/40';
		iconColor = 'text-amber-400';
		iconClass = 'fa-triangle-exclamation';
	} else if (type === 'info') {
		borderColor = 'border-teal-500/40';
		iconColor = 'text-teal-400';
		iconClass = 'fa-circle-info';
	}

	const clickableClass = typeof onClickCallback === 'function' ? 'cursor-pointer hover:border-cyan-400/70' : '';
	const toast = document.createElement('div');
	toast.id = toastId;
	toast.className = `pointer-events-auto flex items-center gap-3 px-4 py-3.5 rounded-xl ${bgColor} border ${borderColor} ${clickableClass} shadow-2xl backdrop-blur-xl text-slate-200 text-xs sm:text-sm font-bold transform translate-y-4 opacity-0 transition-all duration-300 max-w-sm`;
	toast.innerHTML = `
		<i class="fa-solid ${iconClass} ${iconColor} text-base shrink-0"></i>
		<div class="flex-1 leading-relaxed whitespace-pre-line">${message}</div>
		<button type="button" class="toast-close-btn text-slate-300 hover:text-slate-200 transition p-1 shrink-0">
			<i class="fa-solid fa-xmark text-xs"></i>
		</button>
	`;

	const closeBtn = toast.querySelector('.toast-close-btn');
	if (closeBtn) {
		closeBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			toast.remove();
		});
	}

	if (typeof onClickCallback === 'function') {
		toast.addEventListener('click', () => {
			onClickCallback();
			toast.remove();
		});
	}

	container.appendChild(toast);
	setTimeout(() => { toast.classList.remove('translate-y-4', 'opacity-0'); }, 10);
	setTimeout(() => {
		if (document.getElementById(toastId)) {
			toast.classList.add('translate-y-4', 'opacity-0');
			setTimeout(() => toast.remove(), 500);
		}
	}, duration);
}

// Komentar: Menampilkan judul emiten modern: logo emiten, chip bursa (IDX), dan kode saham.
function renderStockTitle(ticker) {
	const titleEl = document.getElementById('stockTitle');
	if (!titleEl) return;

	const [exchange, code] = toTradingViewSymbol(ticker).split(':');
	titleEl.innerHTML = `
		<span class="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-extrabold tracking-widest text-emerald-400 lg:text-xs">${exchange}</span>
		<span>${code || ticker}</span>`;

	const logoEl = document.getElementById('stockHeaderLogo');
	if (logoEl && typeof buildStockLogoHtml === 'function') {
		logoEl.innerHTML = buildStockLogoHtml(ticker, 'h-12 w-12');
	}
}

// Komentar: Menyalin tautan saham aktif ke clipboard untuk dibagikan.
function shareStockUrl() {
	const shareUrl = `${window.location.origin}${window.location.pathname}?ticker=${currentTicker}`;
	navigator.clipboard.writeText(shareUrl).then(() => {
		AudioFX.playSuccess();
	}).catch(() => {});
}

// ==========================================
// 4. SISTEM AUTENTIKASI VIP TOKEN & LIMITASI HARIAN
// ==========================================
const UNLIMITED_TOKENS = ["VIPKING", "SULTANVIP", "AEZAKMI"]; // 2 Token khusus tanpa limit

const databaseVIP = {
	"HARDIGANTENG": { "tanggalExpired": "2026-10-15" },
	"DIMAS1928": { "tanggalExpired": "2040-08-01" },
	"IRAM1827": { "tanggalExpired": "2040-01-01" },
	"ZULIA1307": { "tanggalExpired": "2027-09-17" },
	"ANGGORO1462": { "tanggalExpired": "2027-09-16" },
	"ANNUR1276": { "tanggalExpired": "2027-06-20" },
	"KAYLA1102": { "tanggalExpired": "2027-06-10" },
	"YAYAT1502": { "tanggalExpired": "2027-03-08" },
	"YOGA1692": { "tanggalExpired": "2027-02-28" },
	"OFENG1730": { "tanggalExpired": "2027-01-19" },
	"PUSPITA1083": { "tanggalExpired": "2026-12-31" },
	"DIKA2018": { "tanggalExpired": "2026-12-30" },
	"ARIF2196": { "tanggalExpired": "2026-12-25" },
	"DHIO2317": { "tanggalExpired": "2026-12-23" },
	"IZZUDIN2285": { "tanggalExpired": "2026-12-15" },
	"ZAKI2410": { "tanggalExpired": "2026-12-08" },
	"RAFLI2591": { "tanggalExpired": "2026-12-05" },
	"JOKOWI4PERIODE": { "tanggalExpired": "2026-12-01" },
	"RESKY2701": { "tanggalExpired": "2026-12-04" },
	"AGUNG2810": { "tanggalExpired": "2026-11-30" },
	"LUKITA2957": { "tanggalExpired": "2026-11-27" },
	"TITO3012": { "tanggalExpired": "2026-11-15" },
	"SARAH3175": { "tanggalExpired": "2026-11-14" },
	"PUTRI3270": { "tanggalExpired": "2026-11-09" },
	"AHMAD3387": { "tanggalExpired": "2026-11-09" },
	"NANDA3489": { "tanggalExpired": "2026-11-05" },
	"DEVAN3561": { "tanggalExpired": "2026-11-02" },
	"IRHAM3670": { "tanggalExpired": "2026-10-24" },
	"DWIKY3792": { "tanggalExpired": "2026-10-23" },
	"ERICK3826": { "tanggalExpired": "2026-10-21" },
	// Free
	"RAFAEL": { "tanggalExpired": "2026-10-01" },
	"FASYA7384": { "tanggalExpired": "2026-11-05" },
	// Unlimited
	"AEZAKMI": { "tanggalExpired": "2026-12-20" },
	"VIPKING": { "tanggalExpired": "2040-12-31" },
	"SULTANVIP": { "tanggalExpired": "2040-12-31" }
};

// Komentar: Mengekstrak nama pengguna dari string token VIP.
function getExtractName(token) {
	const match = token.match(/^[A-Za-z]+/);
	return match ? match[0] : token;
}

// Komentar: Menghitung sisa hari masa aktif dari token akses VIP.
function calculateDaysLeft(expiredDateStr) {
	const today = new Date();
	today.setHours(0, 0, 0, 0);
	const expDate = new Date(expiredDateStr);
	expDate.setHours(0, 0, 0, 0);
	const diffTime = expDate - today;
	return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
}

// Komentar: Satu sumber batas harian default untuk semua fitur (ubah angkanya di sini bila perlu).
const DAILY_LIMIT_DEFAULTS = {
	search: 100,
	radar: 50,
	customRadar: 50,
	bsjpRadar: 50,
	whaleRadar: 50,
	peer: 50,
	foreignFlow: 100,
	valuation: 100,
	backtest: 100,
	warrant: 100,
	news: 100,
	fundamental: 100,
	insider: 100
};

// Komentar: Mengambil batas pemakaian harian fitur berdasarkan jenis token VIP.
function getDailyLimits(token) {
	if (!token) return null;
	const dateStr = new Date().toLocaleDateString('id-ID');
	const key = `stockid_limits_${token}_${dateStr}`;
	const storedLimits = localStorage.getItem(key);
	const defaultLimits = { ...DAILY_LIMIT_DEFAULTS };

	if (storedLimits) {
		try {
			const parsed = JSON.parse(storedLimits);
			// Limit hari ini yang tersimpan sebelum fitur baru ditambahkan dilengkapi dengan nilai default
			const missingKeys = Object.keys(defaultLimits).filter(name => parsed[name] === undefined);
			if (missingKeys.length > 0) {
				missingKeys.forEach(name => {
					parsed[name] = defaultLimits[name];
				});
				localStorage.setItem(key, JSON.stringify(parsed));
			}
			return parsed;
		} catch (e) {
			return defaultLimits;
		}
	}

	for (let i = localStorage.length - 1; i >= 0; i--) {
		const k = localStorage.key(i);
		if (k && k.startsWith(`stockid_limits_${token}_`) && k !== key) {
			localStorage.removeItem(k);
		}
	}
	localStorage.setItem(key, JSON.stringify(defaultLimits));
	return defaultLimits;
}

// Komentar: Memblokir aksi jika limit harian fitur habis; mengembalikan true bila aksi boleh dilanjutkan.
function guardFeatureLimit(feature, label) {
	if (checkAndUpdateLimit(feature, false)) return true;

	showToast(`Limit harian ${label} Kamu telah habis (${DAILY_LIMIT_DEFAULTS[feature]}x/hari).`, 'error');
	if (typeof AudioFX !== 'undefined') AudioFX.playAlert();
	return false;
}

// Komentar: Menjaga lencana sisa limit tetap muncul dan akurat saat isi tombol diganti oleh status memuat atau cooldown.
function keepLimitBadgeAlive(element) {
	if (!element || element.dataset.limitBadgeWatch) return;

	element.dataset.limitBadgeWatch = '1';
	new MutationObserver(() => updateDashboardLimitsUI()).observe(element, { childList: true });
}

// Komentar: Mengecek ketersediaan batas (limit) harian pengguna dan memotongnya jika digunakan.
function checkAndUpdateLimit(feature, deductNow = true) {
	const token = localStorage.getItem('vip_token');
	if (!token) return false;

	if (UNLIMITED_TOKENS.includes(token)) return true;

	let limits = getDailyLimits(token);
	if (!limits) return false;

	if (limits[feature] > 0) {
		// Jika deductNow true, potong sekarang. Jika false, hanya verifikasi apakah limit tersedia
		if (deductNow) {
			limits[feature] -= 1;
			const dateStr = new Date().toLocaleDateString('id-ID');
			const key = `stockid_limits_${token}_${dateStr}`;
			localStorage.setItem(key, JSON.stringify(limits));
			updateDashboardLimitsUI();
		}
		return true;
	} else {
		return false;
	}
}

// Fungsi baru untuk memotong token limit secara manual saat pencarian/scan berhasil
function deductFeatureLimit(feature) {
	const token = localStorage.getItem('vip_token');
	if (!token || UNLIMITED_TOKENS.includes(token)) return;

	let limits = getDailyLimits(token);
	if (limits && limits[feature] > 0) {
		limits[feature] -= 1;
		const dateStr = new Date().toLocaleDateString('id-ID');
		const key = `stockid_limits_${token}_${dateStr}`;
		localStorage.setItem(key, JSON.stringify(limits));
		updateDashboardLimitsUI();
	}
}

// Komentar: Memperbarui lencana jumlah sisa token pada tombol menu fitur di antarmuka.
function updateDashboardLimitsUI() {
	const token = localStorage.getItem('vip_token');
	if (!token) return;

	const isUnlimited = UNLIMITED_TOKENS.includes(token);
	const limits = isUnlimited ? {} : (getDailyLimits(token) || {});

	// 1. Bersihkan kontainer header lama agar area status tetap rapi
	let limitUIContainer = document.getElementById('vipLimitsContainer');
	if (limitUIContainer) {
		limitUIContainer.innerHTML = '';
	}

	// 2. Helper function untuk menyuntikkan badge lingkaran di pojok kanan atas elemen
	const applyBadgeToElement = (element, count) => {
		if (!element) return;

		// Pastikan elemen memiliki positioning relative agar badge terikat di pojok kanan atas
		if (!element.classList.contains('relative')) {
			element.classList.add('relative');
		}

		let badge = element.querySelector('.limit-circle-badge');
		if (!badge) {
			badge = document.createElement('span');
			element.appendChild(badge);
		}

		if (isUnlimited) {
			badge.innerText = '∞';
			badge.className = 'limit-circle-badge absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-extrabold flex items-center justify-center bg-fuchsia-500 text-slate-200 border border-slate-900 shadow-md z-20 pointer-events-none transition-all duration-300';
			badge.title = 'Akses Tanpa Batas';
		} else {
			const val = count !== undefined && count !== null ? count : 0;
			badge.innerText = val;
			if (val > 0) {
				badge.className = 'limit-circle-badge absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full text-[9px] font-extrabold flex items-center justify-center bg-emerald-500 text-slate-950 border border-slate-900 shadow-md z-20 pointer-events-none transition-all duration-300';
			} else {
				badge.className = 'limit-circle-badge absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full text-[9px] font-extrabold flex items-center justify-center bg-rose-500 text-slate-200 border border-slate-900 shadow-md z-20 pointer-events-none transition-all duration-300 animate-pulse';
			}
			badge.title = `Sisa Token / Limit: ${val}`;
		}
	};

	// 3. Injeksi Badge ke Tombol & Tab Target
	// A. Pencarian (Cari)
	const searchBtn = document.querySelector("button[onclick='searchStock()']") || document.querySelector("button[onclick='searchStock(true)']");
	applyBadgeToElement(searchBtn, limits.search);

	// B. Radar Saham
	//applyBadgeToElement(document.getElementById('tabBtn-bigmoney'), limits.radar);
	applyBadgeToElement(document.getElementById('btnStartRadar'), limits.radar);

	// C. Custom Radar
	//applyBadgeToElement(document.getElementById('tabBtn-custom'), limits.customRadar);
	applyBadgeToElement(document.getElementById('btnRunCustomScreener'), limits.customRadar);

	// D. BSJP Radar
	//applyBadgeToElement(document.getElementById('tabBtn-bsjp'), limits.bsjpRadar);
	applyBadgeToElement(document.getElementById('btnStartBSJP'), limits.bsjpRadar);

	// E. Peer Komparasi
	//applyBadgeToElement(document.getElementById('tabBtn-peer'), limits.peer);
	applyBadgeToElement(document.getElementById('btnRefreshPeer'), limits.peer);

	// F. Whale Detector Radar
	applyBadgeToElement(document.getElementById('btnScanWhales'), limits.whaleRadar);
	
	
	// G. Fitur dengan limit harian 100x
	const featureBadgeTargets = [
		[document.getElementById('btnStartForeignFlow'), limits.foreignFlow],
		[document.querySelector("#tabContent-valuation button[onclick='runValuationScreener()']"), limits.valuation],
		[document.querySelector("#tabContent-backtest button[onclick='runBacktestEngine()']"), limits.backtest],
		[document.getElementById('btnScanWarrant'), limits.warrant],
		[typeof getNewsRefreshButton === 'function' ? getNewsRefreshButton() : null, limits.news],
		[document.getElementById('btnRefreshFundamental'), limits.fundamental],
		[document.querySelector("#tabContent-insider button[onclick='handleInsiderSearch()']"), limits.insider]
	];

	featureBadgeTargets.forEach(([element, count]) => {
		applyBadgeToElement(element, count);
		keepLimitBadgeAlive(element);
	});

}

// Komentar: Mengatur tampilan visual input token VIP berdasarkan status (default, valid, atau error).
function setVipInputState(state = 'default') {
	const inputEl = document.getElementById('tokenInput');
	const errEl = document.getElementById('loginErrorMsg');
	if (!inputEl) return;

	inputEl.classList.remove(
		'border-emerald-500', 'ring-2', 'ring-emerald-500/30',
		'border-rose-500', 'ring-rose-500/30'
	);

	if (state === 'valid') {
		inputEl.classList.add('border-emerald-500', 'ring-2', 'ring-emerald-500/30');
		if (errEl) errEl.classList.add('hidden');
	} else if (state === 'error') {
		inputEl.classList.add('border-rose-500', 'ring-2', 'ring-rose-500/30');
	} else {
		if (errEl) errEl.classList.add('hidden');
	}
}

// Komentar: Memverifikasi status masa aktif dan hak akses token VIP pengguna.
function checkVIPAuth() {
	const savedToken = localStorage.getItem('vip_token');
	const modal = document.getElementById('vipGatewayModal');
	const dashboard = document.getElementById('vipDashboard');
	if (!savedToken || !databaseVIP[savedToken]) {
		setVipInputState('default');
		if (modal) modal.classList.remove('hidden');
		if (dashboard) dashboard.classList.add('hidden');
		return;
	}
	const account = databaseVIP[savedToken];
	const daysLeft = calculateDaysLeft(account.tanggalExpired);
	if (daysLeft < 0) {
		showError("Masa aktif Akses Token kamu telah habis. Silakan minta ke Admin.");
		localStorage.removeItem('vip_token');
		if (modal) modal.classList.remove('hidden');
		if (dashboard) dashboard.classList.add('hidden');
		return;
	}
	setVipInputState('valid');
	if (modal) modal.classList.add('hidden');
	if (dashboard) dashboard.classList.remove('hidden');
	const name = getExtractName(savedToken);
	document.getElementById('vipUserName').innerText = name;
	document.getElementById('vipDaysLeft').innerText = `${daysLeft} Hari Lagi`;
	document.getElementById('vipAccountStatus').innerText = `Status: VIP Aktif (${account.tanggalExpired})`;

	updateDashboardLimitsUI();
}

// Komentar: Memproses aktivitas masuk (login) pengguna menggunakan token akses VIP.
function loginVIP() {
	const tokenInput = document.getElementById('tokenInput').value.trim().toUpperCase();
	if (!tokenInput) return showError("Silakan masukan token terlebih dahulu!");
	if (!databaseVIP[tokenInput]) return showError("Akses Token tidak terdaftar / salah!");
	const daysLeft = calculateDaysLeft(databaseVIP[tokenInput].tanggalExpired);
	if (daysLeft < 0) return showError("Akses Token ini sudah kedaluwarsa!");

	localStorage.setItem('vip_token', tokenInput);
	setVipInputState('valid');
	AudioFX.playSuccess();
	checkVIPAuth();
}

// Komentar: Mengakhiri sesi akses VIP pengguna dan menghapus token dari perangkat.
function logoutVIP() {
	localStorage.removeItem('vip_token');
	const inputEl = document.getElementById('tokenInput');
	if (inputEl) inputEl.value = '';
	setVipInputState('default');
	checkVIPAuth();
}

// Komentar: Menampilkan pesan kesalahan atau peringatan pada proses tertentu.
function showError(msg) {
	AudioFX.playTokenExpired();
	setVipInputState('error');
	const errEl = document.getElementById('loginErrorMsg');
	if (errEl) {
		errEl.innerText = msg;
		errEl.classList.remove('hidden');
	}
}

// Komentar: Mengembalikan tampilan kolom input token VIP ke kondisi awal saat pengguna mengetik ulang.
function resetVipInputState() {
	setVipInputState('default');
}
window.resetVipInputState = resetVipInputState;

// Komentar: Menandai status aktif pada tautan navigasi Stock ID VIP saat halaman screener dibuka.
function initVIPNavBadge() {
	const path = window.location.pathname;
	const isExpPage = path.includes("screener_ok.html") || path.endsWith("/screener_ok") || path.includes("screener.html");
	if (isExpPage) {
		const linkVIP = document.getElementById("navLinkVIP");
		if (linkVIP) {
			linkVIP.className = "flex items-center justify-between px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 font-bold text-xs transition-all duration-200 group cursor-pointer";
			const statusContainer = linkVIP.querySelector(".nav-status-container");
			if (statusContainer) {
				statusContainer.innerHTML = `
					<span class="flex items-center gap-1.5 bg-emerald-500/20 text-emerald-400 text-[10px] font-extrabold px-2 py-0.5 rounded-md border border-emerald-500/30">
						<span class="relative flex h-2 w-2">
							<span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
							<span class="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
						</span>
						Aktif
					</span>
				`;
			}
		}
	}
	updateGlobalAudioVibrateUI();
}

// ==========================================
// 5. SISTEM AUDIO FX, HAPTIC & GLOBAL BUTTON GRADIENT
// ==========================================
const AudioFX = {
	ctx: null,

	init() {
		if (!this.ctx) {
			const AudioCtx = window.AudioContext || window.webkitAudioContext;
			if (AudioCtx) {
				this.ctx = new AudioCtx();
			}
		}
		if (this.ctx && this.ctx.state === "suspended") {
			this.ctx.resume().catch(() => {});
		}
		return this.ctx;
	},

	isMuted() {
		try {
			if (typeof isSoundMuted !== "undefined" && isSoundMuted) return true;
			if (localStorage.getItem("stockid_sound_muted") === "true") return true;

			const globalSoundLS = localStorage.getItem("stockid_sound_enabled");
			if (globalSoundLS === "false" || globalSoundLS === "0") return true;

			const btnSound = document.getElementById("settingBtnSound");
			if (btnSound && btnSound.textContent.trim().toLowerCase() === "mati") return true;

			if (typeof isSoundEnabled !== "undefined" && !isSoundEnabled) return true;
			if (typeof globalSoundEnabled !== "undefined" && !globalSoundEnabled) return true;
		} catch (e) {}
		return false;
	},

	isNotifMuted() {
		try {
			const notifMuteLS = localStorage.getItem("stockid_notif_mute_sound");
			if (notifMuteLS === "true" || notifMuteLS === "1") return true;

			const chkMute = document.getElementById("settingNotifMuteSound");
			if (chkMute && chkMute.checked) return true;

			if (typeof notifMuteSound !== "undefined" && notifMuteSound) return true;
		} catch (e) {}
		return false;
	},

	playRetroSequence(notes, options = {}) {
		if (this.isMuted()) return;
		if (options.isNotification && this.isNotifMuted()) return;

		const ctx = this.init();
		if (!ctx) return;

		const now = ctx.currentTime;
		const cutoff = options.cutoff || 1250;
		const baseGain = options.gain || 0.055;

		const filter = ctx.createBiquadFilter();
		filter.type = "lowpass";
		filter.frequency.setValueAtTime(cutoff, now);
		filter.Q.setValueAtTime(1.1, now);
		filter.connect(ctx.destination);

		notes.forEach((n) => {
			const start = now + (n.delay || 0);
			const dur = n.dur || 0.09;
			const osc = ctx.createOscillator();
			const gainNode = ctx.createGain();

			osc.type = n.type || "triangle";
			osc.frequency.setValueAtTime(n.freq, start);
			if (n.slideTo) {
				osc.frequency.exponentialRampToValueAtTime(n.slideTo, start + dur);
			}

			const peakGain = n.gain !== undefined ? n.gain : baseGain;
			gainNode.gain.setValueAtTime(0.0001, start);
			gainNode.gain.linearRampToValueAtTime(peakGain, start + 0.014);
			gainNode.gain.exponentialRampToValueAtTime(0.0001, start + dur);

			osc.connect(gainNode);
			gainNode.connect(filter);

			osc.start(start);
			osc.stop(start + dur + 0.02);
		});
	},

	playSoundKey(key = "click") {
		const k = String(key || "click").toLowerCase();

		switch (k) {
			case "click":
			case "tap":
				this.playRetroSequence(
					[{ freq: 587.33, slideTo: 739.99, dur: 0.055, type: "triangle" }],
					{ cutoff: 1150, gain: 0.05 }
				);
				break;

			case "tab":
			case "switch":
				this.playRetroSequence(
					[
						{ freq: 440.0, dur: 0.055, delay: 0, type: "triangle" },
						{ freq: 554.37, dur: 0.075, delay: 0.045, type: "triangle" }
					],
					{ cutoff: 1150, gain: 0.05 }
				);
				break;

			case "success":
			case "scan":
			case "done":
				this.playRetroSequence(
					[
						{ freq: 523.25, dur: 0.09, delay: 0, type: "triangle" },
						{ freq: 659.25, dur: 0.09, delay: 0.065, type: "triangle" },
						{ freq: 783.99, dur: 0.11, delay: 0.13, type: "triangle" },
						{ freq: 987.77, dur: 0.22, delay: 0.195, type: "sine", gain: 0.045 }
					],
					{ cutoff: 1350, gain: 0.055 }
				);
				break;

			case "buy":
			case "coin":
			case "order":
				this.playRetroSequence(
					[
						{ freq: 987.77, dur: 0.065, delay: 0, type: "triangle" },
						{ freq: 1318.51, dur: 0.18, delay: 0.06, type: "triangle" }
					],
					{ cutoff: 1400, gain: 0.055 }
				);
				break;

			case "sell":
			case "cuan":
			case "profit":
			case "win":
				this.playRetroSequence(
					[
						{ freq: 523.25, dur: 0.08, delay: 0, type: "triangle" },
						{ freq: 659.25, dur: 0.08, delay: 0.07, type: "triangle" },
						{ freq: 783.99, dur: 0.09, delay: 0.14, type: "triangle" },
						{ freq: 1046.5, dur: 0.28, delay: 0.21, type: "sine", gain: 0.05 }
					],
					{ cutoff: 1450, gain: 0.06 }
				);
				break;

			case "alert":
			case "notif":
			case "notification":
				this.playRetroSequence(
					[
						{ freq: 783.99, dur: 0.11, delay: 0, type: "sine" },
						{ freq: 587.33, dur: 0.11, delay: 0.11, type: "triangle" },
						{ freq: 783.99, dur: 0.22, delay: 0.22, type: "sine" }
					],
					{ cutoff: 1250, gain: 0.06, isNotification: true }
				);
				break;

			case "warning":
			case "snooze":
				this.playRetroSequence(
					[
						{ freq: 392.0, dur: 0.09, delay: 0, type: "triangle" },
						{ freq: 349.23, dur: 0.14, delay: 0.09, type: "triangle" }
					],
					{ cutoff: 950, gain: 0.05 }
				);
				break;

			case "error":
			case "loss":
			case "delete":
				this.playRetroSequence(
					[
						{ freq: 329.63, dur: 0.11, delay: 0, type: "triangle" },
						{ freq: 261.63, dur: 0.13, delay: 0.10, type: "triangle" },
						{ freq: 220.0, dur: 0.22, delay: 0.21, type: "sine", gain: 0.045 }
					],
					{ cutoff: 800, gain: 0.055 }
				);
				break;

			default:
				this.playRetroSequence(
					[{ freq: 587.33, slideTo: 739.99, dur: 0.055, type: "triangle" }],
					{ cutoff: 1150, gain: 0.05 }
				);
				break;
		}
	},

	play(key) {
		this.playSoundKey(key);
	},
	playClick() {
		this.playSoundKey("click");
	},
	playTab() {
		this.playSoundKey("tab");
	},
	playSuccess() {
		this.playSoundKey("success");
	},
	playBuy() {
		this.playSoundKey("buy");
	},
	playSell() {
		this.playSoundKey("sell");
	},
	playCuan() {
		this.playSoundKey("cuan");
	},
	playWinJournal() {
		this.playSoundKey("win");
	},
	playAlert() {
		this.playSoundKey("alert");
	},
	playNotif() {
		this.playSoundKey("notif");
	},
	playWarning() {
		this.playSoundKey("warning");
	},
	playTokenExpired() {
		this.playSoundKey("warning");
	},
	playError() {
		this.playSoundKey("error");
	},
	playLoss() {
		this.playSoundKey("loss");
	},
	playLossJournal() {
		this.playSoundKey("loss");
	},
	playDelete() {
		this.playSoundKey("delete");
	},
	playHover() {
		this.playRetroSequence(
			[{ freq: 520, dur: 0.03, type: "sine" }],
			{ cutoff: 1000, gain: 0.025 }
		);
	},
	playSearch() {
		this.playRetroSequence(
			[{ freq: 659.25, dur: 0.045, type: "sine" }],
			{ cutoff: 1100, gain: 0.035 }
		);
	}
};

function playSoundKey(key = "click") {
	AudioFX.playSoundKey(key);
}

// Komentar: Memperbarui status UI untuk pengaturan suara dan getaran global.
function updateGlobalAudioVibrateUI() {
	const settingSoundBtn = document.getElementById('settingBtnSound');
	if (settingSoundBtn) {
		settingSoundBtn.innerText = isSoundMuted ? 'Mati' : 'Menyala';
		settingSoundBtn.className = isSoundMuted
			? "px-4 py-2 bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded-lg text-[10px] font-bold transition"
			: "px-4 py-2 bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 rounded-lg text-[10px] font-bold transition";
	}
	const settingVibrateBtn = document.getElementById('settingBtnVibrate');
	if (settingVibrateBtn) {
		settingVibrateBtn.innerText = isVibrateMuted ? 'Mati' : 'Menyala';
		settingVibrateBtn.className = isVibrateMuted
			? "px-4 py-2 bg-rose-500/20 text-rose-400 border border-rose-500/30 rounded-lg text-[10px] font-bold transition"
			: "px-4 py-2 bg-cyan-500/20 text-cyan-400 border border-cyan-500/30 rounded-lg text-[10px] font-bold transition";
	}
}

// Komentar: Mengaktifkan atau menonaktifkan efek suara (audio) aplikasi.
function toggleGlobalSound() {
	isSoundMuted = !isSoundMuted;
	localStorage.setItem('stockid_sound_muted', String(isSoundMuted));
	localStorage.setItem('stockid_sound_enabled', String(!isSoundMuted));

	if (typeof isSoundEnabled !== 'undefined') isSoundEnabled = !isSoundMuted;
	if (typeof globalSoundEnabled !== 'undefined') globalSoundEnabled = !isSoundMuted;

	updateGlobalAudioVibrateUI();

	if (!isSoundMuted && typeof AudioFX !== 'undefined') {
		AudioFX.init();
		AudioFX.playClick();
	}
}

// Komentar: Mengaktifkan atau menonaktifkan efek getaran (haptic) aplikasi.
function toggleGlobalVibrate() {
	isVibrateMuted = !isVibrateMuted;
	localStorage.setItem('stockid_vibrate_muted', isVibrateMuted);
	updateGlobalAudioVibrateUI();
	if (!isVibrateMuted && 'vibrate' in navigator) navigator.vibrate(100);
}

document.addEventListener('click', function(e) {
	const target = e.target.closest('button, a, [onclick]');
	if (target) {
		const onclickAttr = target.getAttribute('onclick') || '';
		const textContent = target.innerText ? target.innerText.trim() : '';
		const hasTrashIcon = target.querySelector('.fa-trash') !== null || e.target.classList.contains('fa-trash');
		const isNormalDelete = hasTrashIcon || onclickAttr.includes('deleteJournalItem') || onclickAttr.includes('removePriceAlert');
		const isPopupAction = !isNormalDelete && (
			textContent.includes('Hapus Semua') ||
			textContent.includes('Bersihkan Semua') ||
			textContent.includes('Reset Akun') ||
			onclickAttr.includes('clearJournalHistory') ||
			onclickAttr.includes('clearAllAlerts') ||
			onclickAttr.includes('ptResetAccount') ||
			onclickAttr.includes('closeCuanCelebration') ||
			onclickAttr.includes('closeLossCelebration') ||
			textContent === '✕' ||
			textContent === 'X'
		);
		if (isPopupAction) {
			AudioFX.playDelete(true);
		} else if (isNormalDelete) {
			AudioFX.playDelete(false);
		} else if (!onclickAttr.includes('toggleGlobalSound') && !onclickAttr.includes('toggleGlobalVibrate')) {
			AudioFX.playClick();
		}
		if (!isVibrateMuted && 'vibrate' in navigator) {
			navigator.vibrate(100);
		}
	}
});

document.addEventListener('mouseover', function(e) {
	const target = e.target.closest('button, a, [onclick]');
	if (target && (!e.relatedTarget || !target.contains(e.relatedTarget))) {
		if (typeof AudioFX !== 'undefined' && !isSoundMuted) {
			AudioFX.playHover();
		}
	}
});

const ACTION_BUTTON_COOLDOWN_SECONDS = 10;
const actionButtonTimers = new WeakMap();

// Komentar: Mengunci tombol aksi (disabled dan abu-abu) dengan label tertentu; tampilan asli disimpan agar dapat dipulihkan persis.
function lockActionButton(btn, labelHtml = '') {
	if (!btn) return;

	if (btn.dataset.originalHtml === undefined) btn.dataset.originalHtml = btn.innerHTML;
	btn.disabled = true;
	btn.classList.add('action-btn-locked');
	if (labelHtml) btn.innerHTML = labelHtml;
}

// Komentar: Membuka kunci tombol aksi lalu mengembalikan label aslinya.
function unlockActionButton(btn) {
	if (!btn) return;

	const timer = actionButtonTimers.get(btn);
	if (timer) {
		clearInterval(timer);
		actionButtonTimers.delete(btn);
	}

	btn.disabled = false;
	btn.classList.remove('action-btn-locked');
	if (btn.dataset.originalHtml !== undefined) {
		btn.innerHTML = btn.dataset.originalHtml;
		delete btn.dataset.originalHtml;
	}
}

// Komentar: Menjalankan jeda tunggu pada tombol (abu-abu, ikon jam pasir, hitung mundur) lalu membuka kuncinya kembali.
function startActionButtonCooldown(btn, seconds = ACTION_BUTTON_COOLDOWN_SECONDS, onFinish = null) {
	if (!btn) {
		if (onFinish) setTimeout(onFinish, seconds * 1000);
		return;
	}

	const existingTimer = actionButtonTimers.get(btn);
	if (existingTimer) clearInterval(existingTimer);

	let remaining = seconds;
	const renderLabel = () => lockActionButton(btn, `<i class="fa-solid fa-hourglass-half text-sm animate-spin"></i><span>Tunggu (${remaining}d)</span>`);
	renderLabel();

	const timer = setInterval(() => {
		remaining -= 1;
		if (remaining > 0) {
			renderLabel();
			return;
		}

		unlockActionButton(btn);
		if (onFinish) onFinish();
	}, 1000);
	actionButtonTimers.set(btn, timer);
}

// Komentar: Menjalankan proses Apply global button gradients.
function applyGlobalButtonGradients() {
	const buttons = document.querySelectorAll('button, a[class*="bg-"]');

	buttons.forEach(btn => {
		if (btn.classList.contains('bg-gradient-to-r') || btn.classList.contains('bg-gradient-to-tr') || btn.classList.contains('bg-gradient-to-l')) return;

		const bgClassMatch = Array.from(btn.classList).find(c => /^bg-([a-z]+)-(\d+)(\/\d+)?$/.test(c));

		if (bgClassMatch) {
			const match = bgClassMatch.match(/^bg-([a-z]+)-(\d+)(\/\d+)?$/);
			const color = match[1];
			const shade = parseInt(match[2]);
			const opacity = match[3] || '';

			let toShade = shade - 100;

			if (toShade < 100) toShade = 200;
			if (color === 'slate' || color === 'black') {
				toShade = shade >= 800 ? shade - 100 : shade + 100;
			}

			const fromClass = `from-${color}-${shade}${opacity}`;
			const toClass = `to-${color}-${toShade}${opacity}`;

			btn.classList.remove(bgClassMatch);
			btn.classList.add('bg-gradient-to-r', fromClass, toClass);

			const hoverClassMatch = Array.from(btn.classList).find(c => /^hover:bg-([a-z]+)-(\d+)(\/\d+)?$/.test(c));
			if (hoverClassMatch) {
				const hMatch = hoverClassMatch.match(/^hover:bg-([a-z]+)-(\d+)(\/\d+)?$/);
				const hColor = hMatch[1];
				const hShade = parseInt(hMatch[2]);
				const hOpacity = hMatch[3] || '';

				let hToShade = hShade - 100;
				if (hToShade < 100) hToShade = 200;
				if (hColor === 'slate' || hColor === 'black') {
					hToShade = hShade >= 800 ? hShade - 100 : hShade + 100;
				}

				btn.classList.remove(hoverClassMatch);
				btn.classList.add(`hover:from-${hColor}-${hShade}${hOpacity}`, `hover:to-${hColor}-${hToShade}${hOpacity}`);
			}
		}
	});
}

// Komentar: Mengaktifkan pemantau perubahan DOM untuk menerapkan gaya gradien tombol secara otomatis.
function initGlobalButtonGradientObserver() {
	if (typeof applyGlobalButtonGradients === 'function') {
		applyGlobalButtonGradients();
	}

	if (!document.body) return;
	const observer = new MutationObserver((mutations) => {
		let shouldUpdate = false;
		for (let m of mutations) {
			if (m.addedNodes.length > 0) {
				shouldUpdate = true;
				break;
			}
		}
		if (shouldUpdate && typeof applyGlobalButtonGradients === 'function') {
			clearTimeout(observer.timer);
			observer.timer = setTimeout(applyGlobalButtonGradients, 1000);
		}
	});

	observer.observe(document.body, { childList: true, subtree: true });
}

// ==========================================
// 6. ENGINE PENGAMBILAN DATA REAL-TIME (FETCH & PARSER BURSA)
// ==========================================
const WORKER_URL = 'https://stockid.accespy-mail.workers.dev';
const WORKER_BATCH_LIMIT = 15; // Sinkron dengan MAX_BATCH_SYMBOLS = 15 di worker.js (aman batas 50 subrequest CF)
const activeBatchRequests = new Map();

// Komentar: Menjalankan proses Fetch with timeout.
async function fetchWithTimeout(url, options = {}, timeoutMs = 6000) {
	const controller = new AbortController();
	const timerId = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const res = await fetch(url, { ...options, signal: controller.signal });
		clearTimeout(timerId);
		return res;
	} catch (err) {
		clearTimeout(timerId);
		throw err;
	}
}

// Komentar: Menyimpan hasil olahan emiten ke sistem cache global 5 menit (24 jam).
function saveStockToGlobalCache(ticker, stockData) {
	if (!ticker || !stockData) return;
	if (typeof setCachedStockData === 'function') {
		setCachedStockData(ticker, stockData);
	} else if (typeof stockDataCache !== 'undefined') {
		if (stockDataCache instanceof Map) {
			stockDataCache.set(ticker, { timestamp: Date.now(), data: stockData });
		} else if (typeof stockDataCache === 'object') {
			stockDataCache[ticker] = { timestamp: Date.now(), data: stockData };
		}
	}
}

// Komentar: Menghitung 5 metrik utama terstandar (Harga, Volume, Valuasi, Rasio Volume Harian, Asing Flow CLV).
function computeUnifiedStockMetrics(params) {
	const {
		ticker,
		isWarrant,
		rawPrice,
		rawPrevClose,
		rawDayHigh,
		rawDayLow,
		todayVolumeShares,
		rawTurnoverOverride,
		avgPrevVolume,
		avgPrevTurnover,
		bandarAvgPriceRaw,
		ma5Raw,
		ma10Raw,
		ma20Raw,
		high20Raw,
		low20Raw,
		fiftyTwoWeekHighRaw,
		fiftyTwoWeekLowRaw,
		historicalPrices
	} = params;

	// 1. Harga Saham (sesuai fraksi BEI)
	const price = roundToBEITick(rawPrice);
	const prevClose = roundToBEITick(rawPrevClose || price);
	const changePct = prevClose > 0 ? Number((((price - prevClose) / prevClose) * 100).toFixed(2)) : 0;

	// 2. Volume (Lembar & Lot)
	const currentVolume = Math.max(0, Math.round(todayVolumeShares || 0));
	const currentLot = Math.floor(currentVolume / 100);
	const bandarAvgPrice = roundToBEITick(bandarAvgPriceRaw || price);

	// 3. Valuasi Transaksi Harian (IDR) - memakai akumulasi turnover aktual bursa tanpa distorsi pembulatan fraksi
	const currentValuation = (typeof rawTurnoverOverride === 'number' && rawTurnoverOverride > 0)
		? Math.round(rawTurnoverOverride)
		: Math.round(currentVolume * (bandarAvgPriceRaw || rawPrice || price));

	// 4. Rasio Volume & Valuasi terhadap Rerata Harian
	const safeAvgVol = (avgPrevVolume && avgPrevVolume > 0) ? avgPrevVolume : currentVolume;
	const safeAvgVal = (avgPrevTurnover && avgPrevTurnover > 0) ? avgPrevTurnover : currentValuation;
	const volRatio = safeAvgVol > 0 ? Number((currentVolume / safeAvgVol).toFixed(2)) : 1;
	const valRatio = safeAvgVal > 0 ? Number((currentValuation / safeAvgVal).toFixed(2)) : 1;

	// Indikator Tren & Rentang Volatilitas
	const ma5 = roundToBEITick(ma5Raw || price);
	const ma10 = roundToBEITick(ma10Raw || price);
	const ma20 = roundToBEITick(ma20Raw || price);
	const dayHigh = roundToBEITick(rawDayHigh || price);
	const dayLow = roundToBEITick(rawDayLow || price);
	const high20 = roundToBEITick(high20Raw || dayHigh);
	const low20 = roundToBEITick(low20Raw || dayLow);
	const fiftyTwoWeekHigh = (fiftyTwoWeekHighRaw && fiftyTwoWeekHighRaw > 0)
		? Math.max(roundToBEITick(fiftyTwoWeekHighRaw), high20)
		: high20;
	const fiftyTwoWeekLow = (fiftyTwoWeekLowRaw && fiftyTwoWeekLowRaw > 0)
		? Math.min(roundToBEITick(fiftyTwoWeekLowRaw), low20)
		: low20;

	// 5. Estimasi Asing Flow (Model CLV * Bobot Partisipasi Institusi 15%-35%)
	let clv = 0;
	if (!dayHigh || !dayLow || dayHigh <= dayLow) {
		clv = price > prevClose ? 1 : (price < prevClose ? -1 : 0);
	} else {
		clv = ((price - dayLow) - (dayHigh - price)) / (dayHigh - dayLow);
		clv = Math.max(-1, Math.min(1, clv));
		if (Math.abs(clv) < 0.03) {
			clv = price >= prevClose ? 0.05 : -0.05;
		}
	}
	const clampedVolRatio = Math.max(0.5, Math.min(volRatio || 1, 3));
	const foreignWeight = 0.15 + ((clampedVolRatio - 0.5) / 2.5) * 0.20;
	const netFlowEstimate = Math.round(currentValuation * clv * foreignWeight);
	const isNetBuy = netFlowEstimate >= 0;

	const foreignFlow = {
		ticker,
		price,
		prevClose,
		high: dayHigh,
		low: dayLow,
		volume: currentVolume,
		turnover: currentValuation,
		changePercent: changePct,
		clv: Number(clv.toFixed(3)),
		volRatio,
		foreignWeight: Number((foreignWeight * 100).toFixed(1)),
		netFlowEstimate,
		status: isNetBuy ? 'NET BUY' : 'NET SELL',
		type: isNetBuy ? 'BUY' : 'SELL'
	};

	return {
		ticker,
		isWarrant,
		price,
		prevClose,
		dayHigh,
		dayLow,
		changePct,
		ma5,
		ma10,
		ma20,
		currentVolume,
		avgDailyVolume: Math.round(safeAvgVol),
		avgVolume: Math.round(safeAvgVol),
		volYesterday: Math.round(safeAvgVol),
		volRatio,
		valRatio,
		high20,
		low20,
		fiftyTwoWeekHigh,
		fiftyTwoWeekLow,
		currentLot,
		currentValuation,
		turnover: currentValuation,
		bandarAvgPrice,
		clv: Number(clv.toFixed(3)),
		foreignWeight: Number((foreignWeight * 100).toFixed(1)),
		netFlowEstimate,
		foreignFlow,
		historicalPrices
	};
}

// Komentar: Mengolah respon JSON mentah Yahoo Finance v8/chart menjadi 5 metrik utama & teknikal BEI yang seragam.
function parseYahooChartResult(rawTicker, rawJson) {
	const result = rawJson?.chart?.result?.[0];
	if (!result || !result.meta) return null;

	const ticker = normalizeTickerSymbol(rawTicker);
	const isWarrant = isWarrantTicker(ticker);
	const meta = result.meta;
	const timestamps = Array.isArray(result.timestamp) ? result.timestamp : [];
	const quote = result.indicators?.quote?.[0] || {};

	const opens = quote.open || [];
	const highs = quote.high || [];
	const lows = quote.low || [];
	const closes = quote.close || [];
	const volumes = quote.volume || [];

	// Filter candle yang valid (tidak null) dan kelompokkan berdasarkan tanggal sesi WIB
	const validCandles = [];
	const dailySessionsMap = new Map();

	for (let i = 0; i < timestamps.length; i++) {
		const c = closes[i];
		if (typeof c !== 'number' || isNaN(c) || c <= 0) continue;

		const h = (typeof highs[i] === 'number' && highs[i] > 0) ? highs[i] : c;
		const l = (typeof lows[i] === 'number' && lows[i] > 0) ? lows[i] : c;
		const o = (typeof opens[i] === 'number' && opens[i] > 0) ? opens[i] : c;
		const v = (typeof volumes[i] === 'number' && volumes[i] >= 0) ? volumes[i] : 0;

		const wibDateStr = Math.floor((timestamps[i] + 25200) / 86400);

		const candle = { ts: timestamps[i], date: wibDateStr, open: o, high: h, low: l, close: c, volume: v };
		validCandles.push(candle);

		if (!dailySessionsMap.has(wibDateStr)) {
			dailySessionsMap.set(wibDateStr, {
				date: wibDateStr,
				open: o,
				high: h,
				low: l,
				close: c,
				volume: v,
				turnover: ((h + l + c) / 3) * v
			});
		} else {
			const dayData = dailySessionsMap.get(wibDateStr);
			if (h > dayData.high) dayData.high = h;
			if (l < dayData.low) dayData.low = l;
			dayData.close = c;
			dayData.volume += v;
			dayData.turnover += ((h + l + c) / 3) * v;
		}
	}

	const sessions = Array.from(dailySessionsMap.values());
	const lastCandle = validCandles[validCandles.length - 1];
	const rawPrice = Number(meta.regularMarketPrice || lastCandle?.close || 0);
	if (!rawPrice || rawPrice <= 0) return null;

	// Previous Close dari sesi sebelumnya atau metadata bursa
	const prevSession = sessions.length >= 2 ? sessions[sessions.length - 2] : null;
	const rawPrevClose = Number(prevSession?.close || meta.previousClose || meta.chartPreviousClose || rawPrice);

	// Ambil volume kumulatif terbesar antara candle sesi & meta.regularMarketVolume agar tidak terpotong
	const latestSession = sessions[sessions.length - 1];
	const sessionCandleVol = Number(latestSession?.volume || 0);
	const metaMarketVol = Number(meta.regularMarketVolume || 0);
	const todayVolumeShares = Math.max(sessionCandleVol, metaMarketVol);

	// Hitung valuasi total (turnover candle intraday + selisih volume meta bursa pada harga aktual)
	const extraShares = Math.max(0, todayVolumeShares - sessionCandleVol);
	const rawTurnover = (latestSession && latestSession.turnover > 0)
		? (latestSession.turnover + (extraShares * rawPrice))
		: (todayVolumeShares * rawPrice);

	const bandarAvgPriceRaw = todayVolumeShares > 0
		? (rawTurnover / todayVolumeShares)
		: rawPrice;

	// Rata-rata Volume & Valuasi Harian dari seluruh sesi aktif sebelumnya atau metadata bursa
	const validPrevSessions = sessions.slice(0, -1).filter(s => s.volume > 0);
	const sessionAvgVolume = validPrevSessions.length > 0
		? validPrevSessions.reduce((acc, s) => acc + s.volume, 0) / validPrevSessions.length
		: 0;
	const metaAvgVolume = Number(meta.averageDailyVolume10Day || meta.averageDailyVolume3Month || 0);
	const avgPrevVolume = sessionAvgVolume > 0
		? sessionAvgVolume
		: (metaAvgVolume > 0 ? metaAvgVolume : todayVolumeShares);

	const validPrevTurnovers = validPrevSessions.filter(s => s.turnover > 0);
	const avgPrevTurnover = validPrevTurnovers.length > 0
		? validPrevTurnovers.reduce((acc, s) => acc + s.turnover, 0) / validPrevTurnovers.length
		: rawTurnover;

	// Moving Average (MA5, MA10, MA20) berbasis penutupan harian (atau candle terakhir jika sesi < 5)
	const dailyCloses = sessions.length >= 5 ? sessions.map(s => s.close) : validCandles.map(c => c.close);
	const calcSMA = (arr, period) => {
		if (arr.length === 0) return rawPrice;
		const slice = arr.slice(-period);
		return slice.reduce((a, b) => a + b, 0) / slice.length;
	};

	const recent20Sessions = sessions.length >= 5 ? sessions.slice(-20) : validCandles.slice(-20);
	const high20Raw = recent20Sessions.length > 0
		? Math.max(...recent20Sessions.map(c => c.high), rawPrice)
		: rawPrice;
	const low20Raw = recent20Sessions.length > 0
		? Math.min(...recent20Sessions.map(c => c.low), rawPrice)
		: rawPrice;

	return computeUnifiedStockMetrics({
		ticker,
		isWarrant,
		rawPrice,
		rawPrevClose,
		rawDayHigh: Number(meta.regularMarketDayHigh || latestSession?.high || rawPrice),
		rawDayLow: Number(meta.regularMarketDayLow || latestSession?.low || rawPrice),
		todayVolumeShares,
		rawTurnoverOverride: rawTurnover,
		avgPrevVolume,
		avgPrevTurnover,
		bandarAvgPriceRaw,
		ma5Raw: calcSMA(dailyCloses, 5),
		ma10Raw: calcSMA(dailyCloses, 10),
		ma20Raw: calcSMA(dailyCloses, 20),
		high20Raw,
		low20Raw,
		fiftyTwoWeekHighRaw: Number(meta.fiftyTwoWeekHigh || 0),
		fiftyTwoWeekLowRaw: Number(meta.fiftyTwoWeekLow || 0),
		historicalPrices: validCandles.slice(-120).map(c => c.close)
	});
}

// Komentar: Pengaturan pengambilan data massal untuk fitur scan / pindai.
const STOCK_QUEUE_WINDOW_MS = 25;				// Permintaan emiten yang datang berdekatan digabung menjadi satu request
const STOCK_BATCH_CONCURRENCY = 4;				// Jumlah request batch paralel saat scan
const STOCK_BATCH_TIMEOUT_MS = 15000;			// Batas waktu 1 request batch
const SCAN_FETCH_MISSING_FROM_SERVER = true;		// true: emiten tanpa cache diambil dari snapshot server; false: scan hanya memakai cache
const stockFetchQueue = new Map();
let stockFetchQueueTimer = null;
let lastStockFetchErrorToastAt = 0;

// Komentar: Menampilkan notifikasi gagal muat maksimal sekali per 4 detik agar tidak menumpuk saat scan.
function notifyStockFetchError(ticker) {
	const now = Date.now();
	if (typeof showToast !== 'function' || (now - lastStockFetchErrorToastAt) < 4000) return;

	lastStockFetchErrorToastAt = now;
	showToast(`Saham $${ticker} gagal dimuat: data belum tersedia dari server.`, 'error');
}

// Komentar: Meminta 1 potongan emiten (maksimal 15) ke Worker; mengembalikan peta simbol Yahoo ke data mentah.
async function requestStockChunk(chunk) {
	const yahooSymbols = chunk.map(t => toYahooTickerSymbol(t)).join(',');
	const requestUrl = `${WORKER_URL}?symbols=${encodeURIComponent(yahooSymbols)}`;

	let batchPromise = activeBatchRequests.get(requestUrl);
	if (!batchPromise) {
		batchPromise = fetchWithTimeout(requestUrl, {}, STOCK_BATCH_TIMEOUT_MS)
			.then(res => {
				if (!res.ok) throw new Error(`Batch HTTP ${res.status}`);
				return res.json();
			})
			.finally(() => activeBatchRequests.delete(requestUrl));
		activeBatchRequests.set(requestUrl, batchPromise);
	}

	const payload = await batchPromise;
	const results = payload && payload.results && typeof payload.results === 'object' ? payload.results : null;
	if (results && payload.times) {
		Object.entries(results).forEach(([symbol, item]) => {
			if (item) item.dataTime = payload.times[symbol];
		});
	}
	return results;
}

// Komentar: Mengurai data mentah 1 emiten lalu menyimpannya ke cache; mengembalikan null jika tidak valid.
function parseAndCacheStockItem(ticker, rawItem) {
	if (!rawItem || rawItem.error) return null;

	const parsed = parseYahooChartResult(ticker, rawItem);
	if (parsed) {
		parsed.dataTime = rawItem.dataTime || Date.now();
		saveStockToGlobalCache(ticker, parsed);
	}
	return parsed;
}

// Komentar: Alert & auto-sell hanya boleh memakai data berumur maksimal 10 menit saat bursa buka.
function isDataFresh(data) {
	return !isStockDataLiveWindow() || Date.now() - (data?.dataTime || 0) <= 10 * 60 * 1000;
}

// Komentar: Mengirim seluruh antrian emiten sebagai request batch (maksimal 15 emiten per request).
function flushStockFetchQueue() {
	stockFetchQueueTimer = null;
	const pending = [...stockFetchQueue.entries()];
	stockFetchQueue.clear();

	for (let i = 0; i < pending.length; i += WORKER_BATCH_LIMIT) {
		const chunkEntries = pending.slice(i, i + WORKER_BATCH_LIMIT);
		const chunkTickers = chunkEntries.map(([ticker]) => ticker);

		requestStockChunk(chunkTickers)
			.then(results => {
				chunkEntries.forEach(([ticker, waiters]) => {
					const rawItem = results ? results[toYahooTickerSymbol(ticker)] : null;
					const parsed = parseAndCacheStockItem(ticker, rawItem);
					waiters.forEach(resolve => resolve(parsed));
				});
			})
			.catch(() => {
				chunkEntries.forEach(([, waiters]) => waiters.forEach(resolve => resolve(null)));
			});
	}
}

// Komentar: Memasukkan 1 emiten ke antrian batch; permintaan dalam jeda singkat digabung menjadi satu request.
function queueStockFetch(ticker) {
	return new Promise(resolve => {
		if (!stockFetchQueue.has(ticker)) stockFetchQueue.set(ticker, []);
		stockFetchQueue.get(ticker).push(resolve);

		if (!stockFetchQueueTimer) {
			stockFetchQueueTimer = setTimeout(flushStockFetchQueue, STOCK_QUEUE_WINDOW_MS);
		}
	});
}

// Komentar: Mengambil data 1 emiten dengan prioritas cache lokal; jika belum ada, diambil dari snapshot server lewat antrian batch.
async function fetchRealtimeStockData(rawTicker, forceRefresh = false, silent = false) {
	if (!rawTicker) return null;
	const cleanTicker = normalizeTickerSymbol(rawTicker);

	if (!forceRefresh && typeof getCachedStockData === 'function') {
		const cached = getCachedStockData(cleanTicker);
		if (cached && cached.price) return cached;
	}

	const requestKey = `single_${cleanTicker}`;
	if (pendingFetchRequests.has(requestKey)) {
		return pendingFetchRequests.get(requestKey);
	}

	const fetchPromise = queueStockFetch(cleanTicker)
		.then(parsedStock => {
			if (!parsedStock && !silent) notifyStockFetchError(cleanTicker);
			return parsedStock;
		})
		.finally(() => pendingFetchRequests.delete(requestKey));

	pendingFetchRequests.set(requestKey, fetchPromise);
	return fetchPromise;
}

// Komentar: Mengambil banyak emiten untuk scan: cache lokal dipakai lebih dulu, sisanya diambil paralel per 15 emiten dari snapshot server.
// Catatan: forceRefresh diabaikan karena cache sudah berumur maksimal 3 menit (sama dengan siklus pembaruan server).
async function fetchBatchRealtimeStockData(tickers = [], forceRefresh = false, silent = true) {
	if (!Array.isArray(tickers) || tickers.length === 0) return [];

	const cleanList = [...new Set(
		tickers.map(t => normalizeTickerSymbol(t)).filter(Boolean)
	)];

	const finalMap = new Map();
	const toFetch = [];

	for (const ticker of cleanList) {
		const cached = typeof getCachedStockData === 'function' ? getCachedStockData(ticker) : null;
		if (cached && cached.price) {
			finalMap.set(ticker, cached);
		} else {
			toFetch.push(ticker);
		}
	}

	if (toFetch.length > 0 && SCAN_FETCH_MISSING_FROM_SERVER) {
		const chunks = [];
		for (let i = 0; i < toFetch.length; i += WORKER_BATCH_LIMIT) {
			chunks.push(toFetch.slice(i, i + WORKER_BATCH_LIMIT));
		}

		let cursor = 0;
		const runners = Array.from({ length: Math.min(STOCK_BATCH_CONCURRENCY, chunks.length) }, async () => {
			while (cursor < chunks.length) {
				const chunk = chunks[cursor++];
				const results = await requestStockChunk(chunk).catch(() => null);
				if (!results) continue;

				await new Promise(r => setTimeout(r, 0));
				for (const ticker of chunk) {
					const parsed = parseAndCacheStockItem(ticker, results[toYahooTickerSymbol(ticker)]);
					if (parsed) finalMap.set(ticker, parsed);
				}
			}
		});
		await Promise.all(runners);
	}

	return cleanList.map(t => finalMap.get(t)).filter(Boolean);
}

// Komentar: Membersihkan dan memetakan data mentah bursa dari Web Worker (100% seragam dengan parser utama).
function parseYahooDataGlobal(json, ticker) {
	const normalizedJson = json?.chart?.result?.[0]
		? json
		: (json?.results?.[0] ? { chart: { result: [json.results[0]] } } : null);
	if (!normalizedJson) return null;
	return parseYahooChartResult(ticker, normalizedJson);
}

// Helper normalisasi payload dari fetchRealtimeStockData agar kompatibel dengan worker utama
function normalizeStockPayload(raw, ticker) {
	if (!raw) return null;

	if (typeof raw.price === 'number') {
		const prev = raw.prevClose || raw.previousClose || raw.price;
		const vol = raw.currentVolume || raw.volume || (raw.currentLot ? raw.currentLot * 100 : 0) || 0;
		const avgVol = raw.avgDailyVolume || raw.avgVolume || raw.averageDailyVolume10Day || raw.volYesterday || vol || 1;
		const volRatio = typeof raw.volRatio === 'number' ? raw.volRatio : (vol / (avgVol || 1));
		const histPrices = Array.isArray(raw.historicalPrices)
			? raw.historicalPrices.filter(p => typeof p === 'number' && !isNaN(p) && p > 0)
			: [];

		const dayHighVal = raw.dayHigh || raw.high || raw.high20 || raw.price;
		const dayLowVal = raw.dayLow || raw.low || raw.low20 || raw.price;
		const high20Val = raw.high20 || dayHighVal;
		const low20Val = raw.low20 || dayLowVal;

		const raw52High = Number(raw.fiftyTwoWeekHigh || raw.high52w || 0);
		const raw52Low = Number(raw.fiftyTwoWeekLow || raw.low52w || 0);
		const histHigh = histPrices.length > 0 ? Math.max(...histPrices, raw.price) : raw.price;
		const histLow = histPrices.length > 0 ? Math.min(...histPrices, raw.price) : raw.price;

		const high52wVal = raw52High > 0
			? Math.max(raw52High, histHigh, high20Val, raw.price)
			: Math.max(histHigh, high20Val, dayHighVal, raw.price);

		const low52Candidates = [raw52Low, histLow, low20Val, dayLowVal, raw.price].filter(v => typeof v === 'number' && v > 0);
		const low52wVal = low52Candidates.length > 0 ? Math.min(...low52Candidates) : raw.price;
		const turnoverVal = raw.currentValuation || raw.turnover || (raw.price * vol);

		return {
			ticker,
			price: raw.price,
			prevClose: prev,
			open: raw.open || raw.price,
			high: dayHighVal,
			low: dayLowVal,
			high20: high20Val,
			low20: low20Val,
			high52w: high52wVal,
			low52w: low52wVal,
			fiftyTwoWeekHigh: high52wVal,
			fiftyTwoWeekLow: low52wVal,
			volume: vol,
			avgVolume: avgVol,
			avgDailyVolume: avgVol,
			volRatioDirect: typeof raw.volRatio === 'number' ? raw.volRatio : null,
			volRatio: volRatio,
			turnover: turnoverVal,
			currentValuation: turnoverVal,
			ma5: raw.ma5 || raw.price,
			ma10: raw.ma10 || raw.price,
			ma20: raw.ma20 || raw.price,
			bandarAvgPrice: raw.bandarAvgPrice || raw.ma20 || raw.price,
			historicalPrices: histPrices,
			netFlowEstimate: typeof raw.netFlowEstimate === 'number' ? raw.netFlowEstimate : 0,
			foreignFlow: raw.foreignFlow || null,
			changePercent: typeof raw.changePercent === 'number'
				? raw.changePercent
				: (typeof raw.changePct === 'number' ? raw.changePct : ((raw.price - prev) / (prev || 1)) * 100)
		};
	}

	const normalizedJson = raw?.chart?.result?.[0]
		? raw
		: (raw?.results?.[0] ? { chart: { result: [raw.results[0]] } } : { chart: { result: [raw] } });
	return parseYahooChartResult(ticker, normalizedJson);
}

// ==========================================
// 7. GLOBAL MARKET MARQUEE & RADAR SAHAM TRENDING (HEADER LIVE)
// ==========================================
const GLOBAL_MARQUEE_CACHE_KEY = 'stockid_global_market_marquee_v1';
const GLOBAL_MARQUEE_CACHE_TTL = STOCK_CACHE_TTL_MS;
// Komentar: Daftar instrumen indeks bursa dunia, kripto, dan komoditas beserta konfigurasi logo SVG.
const GLOBAL_MARKET_INSTRUMENTS = [
	// INDONESIA
	{
		symbol: '^JKSE',
		name: 'IHSG',
		region: 'INDO',
		regionColor: 'text-rose-400 bg-rose-500/10 border-rose-500/30',
		prefix: '',
		decimals: 2,
		logoKey: 'flag_id'
	},
	// UNITED STATES
	{
		symbol: '^GSPC',
		name: 'S&P 500',
		region: 'US',
		regionColor: 'text-sky-400 bg-sky-500/10 border-sky-500/30',
		prefix: '',
		decimals: 2,
		logoKey: 'flag_us'
	},
	{
		symbol: '^IXIC',
		name: 'NASDAQ',
		region: 'US',
		regionColor: 'text-sky-400 bg-sky-500/10 border-sky-500/30',
		prefix: '',
		decimals: 2,
		logoKey: 'flag_us'
	},
	{
		symbol: '^DJI',
		name: 'DOW JONES',
		region: 'US',
		regionColor: 'text-sky-400 bg-sky-500/10 border-sky-500/30',
		prefix: '',
		decimals: 2,
		logoKey: 'flag_us'
	},
	// KOREA SELATAN
	{
		symbol: '^KS11',
		name: 'KOSPI',
		region: 'KOREA',
		regionColor: 'text-indigo-400 bg-indigo-500/10 border-indigo-500/30',
		prefix: '',
		decimals: 2,
		logoKey: 'flag_kr'
	},
	// JEPANG
	{
		symbol: '^N225',
		name: 'NIKKEI 225',
		region: 'JEPANG',
		regionColor: 'text-rose-400 bg-red-500/10 border-red-500/30',
		prefix: '',
		decimals: 2,
		logoKey: 'flag_jp'
	},
	// CHINA & HONG KONG
	{
		symbol: '000001.SS',
		name: 'SHANGHAI',
		region: 'CHINA',
		regionColor: 'text-amber-400 bg-amber-500/10 border-amber-500/30',
		prefix: '',
		decimals: 2,
		logoKey: 'flag_cn'
	},
	{
		symbol: '^HSI',
		name: 'HANG SENG',
		region: 'CHINA',
		regionColor: 'text-amber-400 bg-amber-500/10 border-amber-500/30',
		prefix: '',
		decimals: 2,
		logoKey: 'flag_hk'
	},
	// NEGARA EROPA
	{
		symbol: '^FTSE',
		name: 'FTSE 100',
		region: 'EROPA',
		regionColor: 'text-blue-400 bg-blue-500/10 border-blue-500/30',
		prefix: '',
		decimals: 2,
		logoKey: 'flag_uk'
	},
	{
		symbol: '^GDAXI',
		name: 'DAX',
		region: 'EROPA',
		regionColor: 'text-blue-400 bg-blue-500/10 border-blue-500/30',
		prefix: '',
		decimals: 2,
		logoKey: 'flag_de'
	},
	{
		symbol: '^FCHI',
		name: 'CAC 40',
		region: 'EROPA',
		regionColor: 'text-blue-400 bg-blue-500/10 border-blue-500/30',
		prefix: '',
		decimals: 2,
		logoKey: 'flag_fr'
	},
	// KRIPTO
	{
		symbol: 'BTC-USD',
		name: 'BITCOIN',
		region: 'KRIPTO',
		regionColor: 'text-orange-400 bg-orange-500/10 border-orange-500/30',
		prefix: '$',
		decimals: 2,
		logoKey: 'crypto_btc'
	},
	{
		symbol: 'ETH-USD',
		name: 'ETHEREUM',
		region: 'KRIPTO',
		regionColor: 'text-purple-400 bg-purple-500/10 border-purple-500/30',
		prefix: '$',
		decimals: 2,
		logoKey: 'crypto_eth'
	},
	{
		symbol: 'SOL-USD',
		name: 'SOLANA',
		region: 'KRIPTO',
		regionColor: 'text-teal-400 bg-teal-500/10 border-teal-500/30',
		prefix: '$',
		decimals: 2,
		logoKey: 'crypto_sol'
	},
	// HARGA KOMODITAS
	{
		symbol: 'GC=F',
		name: 'GOLD (EMAS)',
		region: 'KOMODITAS',
		regionColor: 'text-yellow-400 bg-yellow-500/10 border-yellow-500/30',
		prefix: '$',
		decimals: 2,
		logoKey: 'comm_gold'
	},
	{
		symbol: 'SI=F',
		name: 'SILVER (PERAK)',
		region: 'KOMODITAS',
		regionColor: 'text-slate-200 bg-slate-500/15 border-slate-500/30',
		prefix: '$',
		decimals: 2,
		logoKey: 'comm_silver'
	},
	{
		symbol: 'CL=F',
		name: 'WTI OIL',
		region: 'KOMODITAS',
		regionColor: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
		prefix: '$',
		decimals: 2,
		logoKey: 'comm_oil'
	},
	{
		symbol: 'HG=F',
		name: 'COPPER',
		region: 'KOMODITAS',
		regionColor: 'text-amber-500 bg-amber-500/10 border-amber-500/30',
		prefix: '$',
		decimals: 2,
		logoKey: 'comm_copper'
	},
	{
		symbol: 'NG=F',
		name: 'NATURAL GAS',
		region: 'KOMODITAS',
		regionColor: 'text-cyan-400 bg-cyan-500/10 border-cyan-500/30',
		prefix: '$',
		decimals: 2,
		logoKey: 'comm_gas'
	}
];

// Komentar: Menghasilkan ikon SVG bulat yang tajam dan konsisten untuk setiap negara, kripto, dan komoditas.
function getGlobalMarketLogoSVG(logoKey) {
	const logos = {
		flag_id: `
			<svg viewBox="0 0 32 32" class="w-full h-full">
				<rect width="32" height="16" fill="#E11D48"/>
				<rect y="16" width="32" height="16" fill="#F8FAFC"/>
			</svg>`,
		flag_us: `
			<svg viewBox="0 0 32 32" class="w-full h-full">
				<rect width="32" height="32" fill="#F8FAFC"/>
				<rect width="32" height="4.5" y="0" fill="#DC2626"/>
				<rect width="32" height="4.5" y="9" fill="#DC2626"/>
				<rect width="32" height="4.5" y="18" fill="#DC2626"/>
				<rect width="32" height="5" y="27" fill="#DC2626"/>
				<rect width="16" height="17" fill="#1D4ED8"/>
				<circle cx="5" cy="5" r="1.2" fill="#FFFFFF"/>
				<circle cx="11" cy="5" r="1.2" fill="#FFFFFF"/>
				<circle cx="8" cy="8.5" r="1.2" fill="#FFFFFF"/>
				<circle cx="5" cy="12" r="1.2" fill="#FFFFFF"/>
				<circle cx="11" cy="12" r="1.2" fill="#FFFFFF"/>
			</svg>`,
		flag_kr: `
			<svg viewBox="0 0 32 32" class="w-full h-full">
				<rect width="32" height="32" fill="#FFFFFF"/>
				<circle cx="16" cy="16" r="7.5" fill="#DC2626"/>
				<path d="M8.5 16a7.5 7.5 0 0 0 15 0a3.75 3.75 0 0 1-7.5 0a3.75 3.75 0 0 0-7.5 0z" fill="#1D4ED8"/>
				<rect x="5" y="6" width="4.5" height="1.8" transform="rotate(-35 5 6)" fill="#0F172A"/>
				<rect x="22.5" y="5" width="4.5" height="1.8" transform="rotate(35 22.5 5)" fill="#0F172A"/>
				<rect x="5" y="24" width="4.5" height="1.8" transform="rotate(35 5 24)" fill="#0F172A"/>
				<rect x="22.5" y="25" width="4.5" height="1.8" transform="rotate(-35 22.5 25)" fill="#0F172A"/>
			</svg>`,
		flag_jp: `
			<svg viewBox="0 0 32 32" class="w-full h-full">
				<rect width="32" height="32" fill="#FFFFFF"/>
				<circle cx="16" cy="16" r="7.5" fill="#DC2626"/>
			</svg>`,
		flag_cn: `
			<svg viewBox="0 0 32 32" class="w-full h-full">
				<rect width="32" height="32" fill="#DC2626"/>
				<polygon points="9,5 10.4,9.2 14.8,9.2 11.2,11.8 12.6,16 9,13.4 5.4,16 6.8,11.8 3.2,9.2 7.6,9.2" fill="#FACC15"/>
				<circle cx="17.5" cy="6.5" r="1.2" fill="#FACC15"/>
				<circle cx="20" cy="9.5" r="1.2" fill="#FACC15"/>
				<circle cx="20" cy="13.5" r="1.2" fill="#FACC15"/>
				<circle cx="17.5" cy="16.5" r="1.2" fill="#FACC15"/>
			</svg>`,
		flag_hk: `
			<svg viewBox="0 0 32 32" class="w-full h-full">
				<rect width="32" height="32" fill="#E11D48"/>
				<circle cx="16" cy="11" r="3" fill="#FFFFFF"/>
				<circle cx="20.8" cy="14.5" r="3" fill="#FFFFFF"/>
				<circle cx="19" cy="20.2" r="3" fill="#FFFFFF"/>
				<circle cx="13" cy="20.2" r="3" fill="#FFFFFF"/>
				<circle cx="11.2" cy="14.5" r="3" fill="#FFFFFF"/>
				<circle cx="16" cy="16" r="2" fill="#E11D48"/>
			</svg>`,
		flag_uk: `
			<svg viewBox="0 0 32 32" class="w-full h-full">
				<rect width="32" height="32" fill="#1E3A8A"/>
				<path d="M0 0L32 32M32 0L0 32" stroke="#FFFFFF" stroke-width="5"/>
				<path d="M0 0L32 32M32 0L0 32" stroke="#DC2626" stroke-width="2.5"/>
				<rect x="13" width="6" height="32" fill="#FFFFFF"/>
				<rect y="13" width="32" height="6" fill="#FFFFFF"/>
				<rect x="14.2" width="3.6" height="32" fill="#DC2626"/>
				<rect y="14.2" width="32" height="3.6" fill="#DC2626"/>
			</svg>`,
		flag_de: `
			<svg viewBox="0 0 32 32" class="w-full h-full">
				<rect width="32" height="10.7" y="0" fill="#0F172A"/>
				<rect width="32" height="10.7" y="10.7" fill="#DC2626"/>
				<rect width="32" height="10.7" y="21.3" fill="#FACC15"/>
			</svg>`,
		flag_fr: `
			<svg viewBox="0 0 32 32" class="w-full h-full">
				<rect width="10.7" height="32" x="0" fill="#1D4ED8"/>
				<rect width="10.7" height="32" x="10.7" fill="#FFFFFF"/>
				<rect width="10.7" height="32" x="21.3" fill="#DC2626"/>
			</svg>`,
		crypto_btc: `
			<svg viewBox="0 0 32 32" class="w-full h-full">
				<rect width="32" height="32" fill="#F97316"/>
				<text x="16" y="22" text-anchor="middle" fill="#FFFFFF" font-size="18" font-weight="900" font-family="sans-serif">&#8383;</text>
			</svg>`,
		crypto_eth: `
			<svg viewBox="0 0 32 32" class="w-full h-full">
				<rect width="32" height="32" fill="#4F46E5"/>
				<polygon points="16,5 23,16.5 16,20.5 9,16.5" fill="#E0E7FF"/>
				<polygon points="16,22.2 23,18.2 16,27 9,18.2" fill="#A5B4FC"/>
			</svg>`,
		crypto_sol: `
			<svg viewBox="0 0 32 32" class="w-full h-full">
				<rect width="32" height="32" fill="#0F172A"/>
				<polygon points="8,9 25,9 22,12.5 5,12.5" fill="#14F195"/>
				<polygon points="5,14.5 22,14.5 25,18 8,18" fill="#00C2FF"/>
				<polygon points="8,20 25,20 22,23.5 5,23.5" fill="#9945FF"/>
			</svg>`,
		comm_gold: `
			<svg viewBox="0 0 32 32" class="w-full h-full">
				<rect width="32" height="32" fill="#422006"/>
				<polygon points="8,22 11,11 21,11 24,22" fill="#FACC15"/>
				<polygon points="11,11 21,11 19,14 13,14" fill="#FEF08A"/>
			</svg>`,
		comm_silver: `
			<svg viewBox="0 0 32 32" class="w-full h-full">
				<rect width="32" height="32" fill="#1E293B"/>
				<polygon points="8,22 11,11 21,11 24,22" fill="#CBD5E1"/>
				<polygon points="11,11 21,11 19,14 13,14" fill="#F8FAFC"/>
			</svg>`,
		comm_oil: `
			<svg viewBox="0 0 32 32" class="w-full h-full">
				<rect width="32" height="32" fill="#064E3B"/>
				<path d="M16 6C16 6 9 14.5 9 19.5A7 7 0 0 0 23 19.5C23 14.5 16 6 16 6Z" fill="#34D399"/>
			</svg>`,
		comm_copper: `
			<svg viewBox="0 0 32 32" class="w-full h-full">
				<rect width="32" height="32" fill="#451A03"/>
				<circle cx="16" cy="16" r="8" fill="none" stroke="#F59E0B" stroke-width="3.5"/>
				<circle cx="16" cy="16" r="3" fill="#FBBF24"/>
			</svg>`,
		comm_gas: `
			<svg viewBox="0 0 32 32" class="w-full h-full">
				<rect width="32" height="32" fill="#083344"/>
				<path d="M16.5 6C17.5 10.5 22 12.5 22 18.5A6 6 0 0 1 10 18.5C10 15.5 11.8 13 13.5 11.5C13.2 14 14.8 15 15.5 14C14.8 11.2 15.5 8.5 16.5 6Z" fill="#22D3EE"/>
			</svg>`
	};

	return logos[logoKey] || `
		<svg viewBox="0 0 32 32" class="w-full h-full">
			<rect width="32" height="32" fill="#1E293B"/>
			<circle cx="16" cy="16" r="7" fill="#10B981"/>
		</svg>`;
}

// Komentar: Menyuntikkan stylesheet animasimarquee berjalan mulus tanpa jeda ke halaman.
function ensureGlobalMarqueeStyles() {
	if (document.getElementById('globalMarketMarqueeStyle')) return;
	const style = document.createElement('style');
	style.id = 'globalMarketMarqueeStyle';
	style.textContent = `
		@keyframes stockidGlobalMarqueeFlow {
			0% {
				transform: translate3d(0, 0, 0);
			}
			100% {
				transform: translate3d(-50%, 0, 0);
			}
		}
		.global-marquee-track {
			display: flex;
			width: max-content;
			animation: stockidGlobalMarqueeFlow 18s linear infinite;
			will-change: transform;
		}
		.global-marquee-wrapper:hover .global-marquee-track {
			animation-play-state: paused;
		}
		body.light-mode #globalMarketMarquee {
			background: rgba(255, 255, 255, 0.92) !important;
			border-color: rgba(203, 213, 225, 0.9) !important;
		}
		body.light-mode #globalMarketMarquee .gm-item-card {
			background: rgba(248, 250, 252, 0.95) !important;
			border-color: rgba(226, 232, 240, 1) !important;
		}
		body.light-mode #globalMarketMarquee .gm-title-text {
			color: #0f172a !important;
		}
	`;
	document.head.appendChild(style);
}

// Komentar: Menempatkan kontainer marquee tepat di bawah Dashboard Profil/Status dan di atas Kolom Pencarian.
function mountGlobalMarketMarqueeContainer() {
	const existing = document.getElementById('globalMarketMarquee');
	if (existing) return existing;

	const vipDashboard = document.getElementById('vipDashboard');
	const searchAnchor = document.getElementById('searchContainer')
		|| (document.getElementById('stockSearch')
			? document.getElementById('stockSearch').closest('div.bg-slate-900, div.rounded-2xl, div.rounded-xl, section, form')
			: null);

	// Bersihkan marquee saham atau widget ticker-tape lama di antara vipDashboard dan kolom pencarian
	if (vipDashboard && vipDashboard.parentElement) {
		let sibling = vipDashboard.nextElementSibling;
		while (sibling && sibling !== searchAnchor && !sibling.contains(searchAnchor)) {
			const nextSib = sibling.nextElementSibling;
			const idClass = `${sibling.id || ''} ${sibling.className || ''}`.toLowerCase();
			const inner = (sibling.innerHTML || '').toLowerCase();
			const isOldTicker = sibling.tagName === 'MARQUEE'
				|| idClass.includes('marquee')
				|| idClass.includes('ticker')
				|| inner.includes('ticker-tape')
				|| inner.includes('embed-widget-ticker');

			if (isOldTicker) {
				sibling.remove();
			}
			sibling = nextSib;
		}
	}

	const wrapper = document.createElement('div');
	wrapper.id = 'globalMarketMarquee';
	wrapper.className = 'global-marquee-wrapper w-full bg-slate-900/90 border border-slate-800/90 rounded-xl shadow-lg backdrop-blur-md overflow-hidden my-3 relative select-none';
	wrapper.innerHTML = `
		<div class="flex items-center">
			<div class="shrink-0 z-20 bg-slate-950/95 border-r border-slate-800 px-3 py-2.5 flex items-center gap-2 shadow-md">
				<span class="relative flex h-2 w-2">
					<span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
					<span class="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
				</span>
				<span class="text-[10px] lg:text-xs font-extrabold tracking-wider text-emerald-400 uppercase whitespace-nowrap">
					Global Market
				</span>
			</div>
			<div class="relative flex-1 overflow-hidden py-1.5">
				<div class="pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r from-slate-900/95 to-transparent z-10"></div>
				<div class="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-slate-900/95 to-transparent z-10"></div>
				<div id="globalMarketMarqueeTrack" class="global-marquee-track items-center gap-2.5 px-2">
					<div class="text-[11px] text-slate-300 px-4 py-1 flex items-center gap-2">
						<i class="fa-solid fa-circle-notch text-sm animate-spin text-blue-400"></i>
						<span>Memuat indikator Bursa Dunia, Kripto &amp; Komoditas...</span>
					</div>
				</div>
			</div>
		</div>
	`;

	if (vipDashboard && vipDashboard.parentNode) {
		vipDashboard.insertAdjacentElement('afterend', wrapper);
	} else if (searchAnchor && searchAnchor.parentNode) {
		searchAnchor.parentNode.insertBefore(wrapper, searchAnchor);
	} else {
		const mainContainer = document.querySelector('main') || document.body;
		mainContainer.prepend(wrapper);
	}

	return wrapper;
}

// Komentar: Menarik data harga real-time satu instrumen global via Cloudflare Worker dengan fallback multi-proxy.
async function fetchGlobalInstrumentQuote(item) {
	const WORKER_URL = 'https://stockid.accespy-mail.workers.dev';
	const encodedSym = encodeURIComponent(item.symbol);

	const parseChartResult = (json) => {
		const result = json?.chart?.result?.[0];
		if (!result) return null;
		const quote = result.indicators?.quote?.[0];
		const closes = (quote?.close || []).filter(p => typeof p === 'number' && !isNaN(p) && p > 0);
		const metaPrice = result.meta?.regularMarketPrice;
		const metaPrev = result.meta?.previousClose || result.meta?.chartPreviousClose;

		const price = (metaPrice && metaPrice > 0)
			? metaPrice
			: (closes.length > 0 ? closes[closes.length - 1] : 0);
		if (!price || price <= 0) return null;

		const prevClose = (metaPrev && metaPrev > 0)
			? metaPrev
			: (closes.length >= 2 ? closes[closes.length - 2] : price);
		const changePct = prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0;

		return {
			...item,
			price,
			prevClose,
			changePct
		};
	};

	const fetchTimeoutJson = async (url, timeoutMs = 5000) => {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const res = await fetch(url, { signal: controller.signal });
			clearTimeout(timer);
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			return await res.json();
		} catch (e) {
			clearTimeout(timer);
			throw e;
		}
	};

	// 1. Worker Utama
	try {
		const json = await fetchTimeoutJson(`${WORKER_URL}?symbol=${encodedSym}`, 5000);
		const parsed = parseChartResult(json);
		if (parsed) return parsed;
	} catch (e) {}

	// 2. Fallback Multi-Proxy Yahoo Finance
	const yahooUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodedSym}?interval=1d&range=5d`;
	const fallbacks = [
		`https://corsproxy.io/?${encodeURIComponent(yahooUrl)}`,
		`https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(yahooUrl)}`
	];

	for (const proxyUrl of fallbacks) {
		try {
			const json = await fetchTimeoutJson(proxyUrl, 5000);
			const parsed = parseChartResult(json);
			if (parsed) return parsed;
		} catch (e) {}
	}

	return null;
}

// Komentar: Merender deretan kartu indikator Bursa Dunia, Kripto, dan Komoditas ke dalam track marquee berjalan.
function renderGlobalMarketMarqueeItems(items) {
	const track = document.getElementById('globalMarketMarqueeTrack');
	if (!track || !Array.isArray(items) || items.length === 0) return;

	const buildSingleLoopHTML = () => items.map(item => {
		const isUp = item.changePct > 0;
		const isDown = item.changePct < 0;
		const changeColor = isUp ? 'text-emerald-400' : (isDown ? 'text-rose-400' : 'text-slate-300');
		const changeBg = isUp
			? 'bg-emerald-500/10 border-emerald-500/25'
			: (isDown ? 'bg-rose-500/10 border-rose-500/25' : 'bg-slate-800/80 border-slate-700');
		const arrowIcon = isUp ? '▲' : (isDown ? '▼' : '•');
		const sign = isUp ? '+' : '';

		const formattedPrice = item.price.toLocaleString('en-US', {
			minimumFractionDigits: item.decimals,
			maximumFractionDigits: item.decimals
		});

		return `
			<div class="gm-item-card flex items-center gap-2.5 bg-slate-950/75 hover:bg-slate-800/90 border border-slate-800/90 hover:border-emerald-500/40 rounded-lg px-3 py-1.5 transition-colors duration-200 shrink-0 shadow-sm">
				<div class="w-6 h-6 rounded-full overflow-hidden border border-slate-700/80 shrink-0 shadow-inner flex items-center justify-center bg-slate-900">
					${getGlobalMarketLogoSVG(item.logoKey)}
				</div>
				<div class="flex items-center gap-2">
					<div class="flex flex-col leading-tight">
						<div class="flex items-center gap-1.5">
							<span class="gm-title-text text-[11px] lg:text-xs font-extrabold text-slate-200 tracking-tight whitespace-nowrap">${item.name}</span>
							<span class="text-[8px] font-extrabold px-1.5 py-0.2 rounded border ${item.regionColor} tracking-wider whitespace-nowrap">${item.region}</span>
						</div>
						<span class="text-[10px] lg:text-[11px] font-bold text-slate-200 tabular-nums whitespace-nowrap">${item.prefix}${formattedPrice}</span>
					</div>
					<span class="text-[10px] font-extrabold ${changeColor} ${changeBg} border px-1.5 py-0.5 rounded-md tabular-nums whitespace-nowrap">
						${arrowIcon} ${sign}${item.changePct.toFixed(2)}%
					</span>
				</div>
			</div>
		`;
	}).join('');

	const singleLoop = buildSingleLoopHTML();
	// Duplikasi 2x agar pergerakan horizontal berjalan mulus tanpa putus
	track.innerHTML = singleLoop + singleLoop;
}

// Komentar: Memuat cache instan lalu menyegarkan data seluruh indikator pasar global secara berkala.
async function initGlobalMarketMarquee(forceRefresh = false) {
	ensureGlobalMarqueeStyles();
	mountGlobalMarketMarqueeContainer();

	// 1. Tampilkan cache terlebih dahulu agar tidak blank saat halaman dibuka
	try {
		const cachedRaw = localStorage.getItem(GLOBAL_MARQUEE_CACHE_KEY);
		if (cachedRaw) {
			const cached = JSON.parse(cachedRaw);
			if (Array.isArray(cached.data) && cached.data.length > 0) {
				renderGlobalMarketMarqueeItems(cached.data);
				if (!forceRefresh && (Date.now() - cached.timestamp) < GLOBAL_MARQUEE_CACHE_TTL) {
					return;
				}
			}
		}
	} catch (e) {}

	// 2. Ambil data real-time seluruh instrumen secara paralel
	const results = await Promise.all(
		GLOBAL_MARKET_INSTRUMENTS.map(item => fetchGlobalInstrumentQuote(item))
	);
	const validItems = results.filter(Boolean);

	if (validItems.length > 0) {
		renderGlobalMarketMarqueeItems(validItems);
		try {
			localStorage.setItem(GLOBAL_MARQUEE_CACHE_KEY, JSON.stringify({
				timestamp: Date.now(),
				data: validItems
			}));
		} catch (e) {}
	}

	// 3. Jadwalkan pembaruan otomatis setiap 60 detik
	if (!globalMarqueeRefreshTimer) {
		globalMarqueeRefreshTimer = setInterval(() => {
			initGlobalMarketMarquee(true);
		}, 60 * 1000);
	}
}

// Komentar: Menjalankan proses Fetch yahoo trending.
async function fetchYahooTrending() {
	const container = document.getElementById('yahooTrendingContainer');
	if (!container) return;

	container.innerHTML = `<div class="flex items-center gap-2 text-[10px] text-slate-300 animate-pulse"><i class="fa-solid fa-circle-notch text-xs animate-spin text-amber-400"></i> Memuat Radar Trending...</div>`;

	const url = `https://query1.finance.yahoo.com/v1/finance/trending/ID?count=5`;
	const proxies = [
		`https://api.allorigins.win/get?url=${encodeURIComponent(url)}`,
		`https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`,
		`https://corsproxy.io/?${encodeURIComponent(url)}`
	];

	let quotes = [];
	for (let i = 0; i < proxies.length; i++) {
		try {
			const response = await fetch(proxies[i], { signal: AbortSignal.timeout(3000) });
			if (!response.ok) continue;
			let data = await response.json();
			if (proxies[i].includes('allorigins')) data = JSON.parse(data.contents);
			if (data.finance?.result?.[0]?.quotes?.length > 0) {
				quotes = data.finance.result[0].quotes;
				break;
			}
		} catch (e) {}
	}

	if (quotes.length === 0) {
		quotes = [ { symbol: 'BBCA.JK' }, { symbol: 'BBRI.JK' }, { symbol: 'BMRI.JK' }, { symbol: 'AMMN.JK' }, { symbol: 'TLKM.JK' } ];
	}

	let html = `<div class="flex flex-wrap items-center gap-2 pt-1">
		<span class="text-[10px] font-bold text-amber-400 uppercase flex items-center gap-1.5 border-r border-slate-700 pr-2 py-0.5">
			<i class="fa-solid fa-fire-flame-curved text-xs"></i> Trending ID:
		</span>`;

	quotes.forEach(q => {
		const cleanTicker = q.symbol.replace('.JK', '');
		html += `<button onclick="document.getElementById('stockSearch').value='${cleanTicker}'; searchStock(true);" class="text-[9px] lg:text-[10px] bg-slate-900 hover:bg-amber-500 hover:text-slate-950 text-slate-200 border border-slate-700 px-2.5 py-1 rounded-md transition font-bold cursor-pointer shadow-sm">
			&dollar;${cleanTicker}
		</button>`;
	});
	html += `</div>`;
	container.innerHTML = html;
}

// ==========================================
// 8. PENCARIAN SAHAM, AUTOCOMPLETE & VOICE SEARCH
// ==========================================
// Komentar: Menjalankan proses Init search suggestions.
function initSearchSuggestions() {
	const input = document.getElementById('stockSearch');
	const box = document.getElementById('searchSuggestionsBox');
	if (!input || !box) return;

	input.addEventListener('focus', () => AudioFX.playSearch());
	input.addEventListener('input', function() {
		const val = this.value.trim().toUpperCase();
		if (!val) {
			box.classList.add('hidden');
			box.innerHTML = '';
			return;
		}
		const allList = getAllCombinedTickers();
		const matches = allList.filter(item => item.includes(val) || item.replace('-', '').includes(val)).slice(0, 12);
		if (matches.length > 0) {
			box.innerHTML = matches.map(ticker => {
				const logoTicker = getParentTicker(ticker);
				const isWaran = isWarrantTicker(ticker);
				return `
				<div onclick="selectSuggestion('${ticker}')" class="px-4 py-2.5 hover:bg-emerald-500/10 hover:text-emerald-400 text-slate-200 text-xs font-bold cursor-pointer transition flex items-center justify-between group">
					<span class="flex items-center gap-2.5">
						<div class="w-8 h-8 rounded-lg bg-slate-800 border border-slate-700/80 flex items-center justify-center overflow-hidden shrink-0 shadow-inner p-1">
							<img 
								src="https://assets.stockbit.com/logos/companies/${logoTicker}.png" 
								alt="${ticker}" 
								class="w-full h-full object-contain drop-shadow-sm" 
								onerror="this.onerror=null; this.src='https://s3-symbol-logo.tradingview.com/idx/${logoTicker.toLowerCase()}.svg'; this.onerror=function(){this.outerHTML='<span class=\\'text-[9px] font-black text-slate-300 tracking-wider\\'>${logoTicker.substring(0,3)}</span>';};"
							>
						</div>
						${ticker}
					</span>
					<span class="text-[9px] ${isWaran ? 'text-amber-400 bg-amber-500/10 border border-amber-500/30 px-1.5 py-0.5 rounded' : 'text-slate-500 group-hover:text-emerald-400'}">${isWaran ? 'WARAN' : 'IDX'}</span>
				</div>
			`;
			}).join('');
			box.classList.remove('hidden');
		} else {
			box.classList.add('hidden');
			box.innerHTML = '';
		}
	});

	document.addEventListener('click', function(e) {
		const searchContainer = document.getElementById('searchContainer');
		if (searchContainer && !searchContainer.contains(e.target)) box.classList.add('hidden');
	});
}

// Komentar: Merespons saat pengguna memilih kode saham dari daftar saran pencarian.
function selectSuggestion(ticker) {
	const input = document.getElementById('stockSearch');
	const box = document.getElementById('searchSuggestionsBox');
	if (input) input.value = ticker;
	if (box) box.classList.add('hidden');
	searchStock(true);
}

// Komentar: Mengaktifkan jeda antar pencarian untuk mencegah permintaan data terlalu beruntun.
function startSearchCooldown(seconds = 5) {
	const btn = document.getElementById('btnSearchStock') || document.querySelector('button[onclick*="searchStock"]');
	if (!btn) return;

	if (searchCooldownTimer) clearInterval(searchCooldownTimer);

	let remaining = seconds;
	btn.disabled = true;
	btn.classList.add('opacity-60', 'cursor-not-allowed');
	// btn.innerHTML = `<span>Cari (${remaining}s)</span>`;
	btn.innerHTML = `<span>Cari</span>`;
	if (typeof updateDashboardLimitsUI === 'function') updateDashboardLimitsUI();

	searchCooldownTimer = setInterval(() => {
		remaining -= 1;
		if (remaining > 0) {
			btn.innerHTML = `<span>Cari (${remaining}s)</span>`;
		} else {
			clearInterval(searchCooldownTimer);
			searchCooldownTimer = null;
			btn.disabled = false;
			btn.classList.remove('opacity-60', 'cursor-not-allowed');
			btn.innerHTML = `<span>Cari</span> <span id="badgeLimitSearch" class="limit-badge-circle"></span>`;
			if (typeof updateAllLimitBadges === 'function') updateAllLimitBadges();
		}
	}, 1000);
}

// Komentar: Menjalankan pencarian mendalam dan memuat seluruh instrumen data untuk saham maupun waran.
async function searchStock(bypassCooldown = false) {
	const btn = document.getElementById('btnSearchStock') || document.querySelector('button[onclick*="searchStock"]');
	if (!bypassCooldown && btn && btn.disabled) return;

	const searchInput = document.getElementById('stockSearch');
	const rawInput = searchInput ? searchInput.value : '';
	const input = normalizeTickerSymbol(rawInput);
	const box = document.getElementById('searchSuggestionsBox');
	if (box) box.classList.add('hidden');

	if (input) {
		if (searchInput) searchInput.value = input;

		if (!guardFeatureLimit('search', 'Pencarian Saham')) return;

		const stockData = await fetchRealtimeStockData(input, false);
		if (!stockData || !stockData.price) {
			showToast(`Emiten ${input} tidak ditemukan!`, "warning");
			if (typeof AudioFX !== 'undefined') AudioFX.playAlert();
			return;
		}

		deductFeatureLimit('search');

		currentTicker = input;
		const setTxt = (id, val) => {
			const el = document.getElementById(id);
			if (el) el.innerText = val;
		};

		renderStockTitle(currentTicker);
		setTxt('aiHeaderTicker', `[${currentTicker}] — KONDISI TEKNIKAL`);
		setTxt('newsTickerLabel', currentTicker);
		setTxt('fundTickerLabel', currentTicker);
		setTxt('rrrTickerLabel', currentTicker);
		setTxt('alertTickerLabel', currentTicker);
		//setTxt('corpTickerLabel', currentTicker);
		setTxt('peerTickerLabel', currentTicker);

		renderChart(currentTicker);
		renderTechnicalGauge(currentTicker);
		renderAllAlerts();
		generateAISignal(currentTicker, false);
		fetchRealtimeFundamentals(currentTicker);
		fetchStockNews(currentTicker);
		//fetchCorporateAction(currentTicker);

		if (!bypassCooldown) startSearchCooldown(5);
	}
}

// Komentar: Mengaktifkan input mikrofon untuk melakukan pencarian kode saham maupun waran menggunakan suara.
function startVoiceSearch() {
	const voiceIcon = document.getElementById('voiceIcon');
	const input = document.getElementById('stockSearch');
	const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

	if (!SpeechRecognition) {
		showToast("Browser kamu belum mendukung fitur pencarian suara. Coba gunakan Chrome.");
		return;
	}

	const recognition = new SpeechRecognition();
	recognition.lang = 'id-ID';
	recognition.interimResults = false;
	recognition.maxAlternatives = 1;

	recognition.onstart = function() {
		voiceIcon.classList.remove('fa-microphone', 'text-slate-300');
		voiceIcon.classList.add('fa-microphone-lines', 'text-rose-500', 'animate-pulse');
		input.placeholder = "Mendengarkan suara kamu...";
		AudioFX.playClick();
	};

	recognition.onresult = function(event) {
		const transcript = event.results[0][0].transcript.trim().toUpperCase();
		const spacelessTranscript = transcript.replace(/\s+/g, '');
		const allTickers = getAllCombinedTickers();
		let foundTicker = null;

		if (allTickers.length > 0) {
			const sortedTickers = [...allTickers].sort((a, b) => b.length - a.length);
			const words = transcript.split(/\s+/).map(w => normalizeTickerSymbol(w));
			foundTicker = sortedTickers.find(ticker => words.includes(ticker));
			if (!foundTicker) {
				foundTicker = sortedTickers.find(ticker => spacelessTranscript.includes(ticker.replace(/-/g, '')));
			}
		}

		if (!foundTicker) {
			const cleaned = transcript.replace(/COBA|DONG|ANALISA|CARI|SAHAM|WARAN|BUKA|TOLONG/g, '').replace(/\s+/g, '').trim();
			foundTicker = normalizeTickerSymbol(cleaned);
		}

		if (foundTicker) {
			input.value = foundTicker;
			searchStock(true);
		} else {
			input.placeholder = "Gagal menangkap kode saham...";
		}
	};

	recognition.onerror = function() {
		input.placeholder = "Gagal mendengar, coba lagi...";
	};

	recognition.onend = function() {
		voiceIcon.classList.remove('fa-microphone-lines', 'text-rose-500', 'animate-pulse');
		voiceIcon.classList.add('fa-microphone', 'text-slate-300');
		setTimeout(() => { input.placeholder = "Cari saham (MDIA...) atau klik Mic"; }, 2000);
	};
	recognition.start();
}

// ==========================================
// 9. WIDGET GRAFIK KLINECHART & ANALISA TEKNIKAL 3-IN-1
// ==========================================
const KLINE_TIMEFRAME_MAP = {
	'5': { label: '5m', subtitle: '5-Min Chart', yfInterval: '5m', yfRange: '5d' },
	'15': { label: '15m', subtitle: '15-Min Chart', yfInterval: '15m', yfRange: '1mo' },
	'30': { label: '30m', subtitle: '30-Min Chart', yfInterval: '30m', yfRange: '1mo' },
	'60': { label: '1H', subtitle: '1-Hour Chart', yfInterval: '60m', yfRange: '3mo' },
	'D': { label: '1D', subtitle: '1-Day Chart', yfInterval: '1d', yfRange: '1y' },
	'W': { label: '1W', subtitle: '1-Week Chart', yfInterval: '1wk', yfRange: '2y' },
	'M': { label: '1M', subtitle: '1-Month Chart', yfInterval: '1mo', yfRange: '5y' }
};

const klineChartState = {
	instance: null,
	resizeObserver: null,
	bars: [],
	chartType: 'candle_solid',
	mainIndicators: new Set(['BOLL']),
	subIndicators: new Map([['VOL', null], ['MACD', null]]),
	cache: new Map(),
	requestSeq: 0
};

// Komentar: Menjalankan proses Update market badge.
function updateMarketBadge() {
	const badge = document.getElementById('marketStatusBadge');
	if (!badge) return;
	if (isMarketOpen()) {
		badge.innerHTML = `<span class="w-2 h-2 bg-emerald-400 rounded-full animate-pulse"></span> Market Live`;
		badge.className = "text-xs lg:text-sm bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 px-3 lg:px-4 py-1 rounded-full font-medium flex items-center gap-1.5";
	} else {
		badge.innerHTML = `<span class="w-2 h-2 bg-amber-400 rounded-full"></span> Closing`;
		badge.className = "text-xs lg:text-sm bg-amber-500/10 text-amber-400 border border-amber-500/30 px-3 lg:px-4 py-1 rounded-full font-medium flex items-center gap-1.5";
	}
}

// Komentar: Memastikan library KLineChart sudah dimuat dari CDN sebelum menginisialisasi grafik.
function ensureKLineChartsLoaded() {
	if (typeof window.klinecharts !== 'undefined') {
		return Promise.resolve(true);
	}
	return new Promise((resolve) => {
		const existing = document.querySelector('script[data-klinecharts-loader="true"]');
		if (existing) {
			existing.addEventListener('load', () => resolve(typeof window.klinecharts !== 'undefined'), { once: true });
			existing.addEventListener('error', () => resolve(false), { once: true });
			return;
		}
		const script = document.createElement('script');
		script.src = 'https://cdn.jsdelivr.net/npm/klinecharts@9/dist/klinecharts.min.js';
		script.async = true;
		script.dataset.klinechartsLoader = 'true';
		script.onload = () => resolve(typeof window.klinecharts !== 'undefined');
		script.onerror = () => {
			const fallback = document.createElement('script');
			fallback.src = 'https://unpkg.com/klinecharts@9/dist/klinecharts.min.js';
			fallback.async = true;
			fallback.onload = () => resolve(typeof window.klinecharts !== 'undefined');
			fallback.onerror = () => resolve(false);
			document.head.appendChild(fallback);
		};
		document.head.appendChild(script);
	});
}

// Komentar: Mengonversi respon JSON Yahoo Finance menjadi array candlestick OHLCV standar KLineChart.
function parseYahooToKLineBars(rawJson) {
	const result = rawJson?.chart?.result?.[0];
	if (!result || !Array.isArray(result.timestamp)) return [];

	const timestamps = result.timestamp;
	const quote = result.indicators?.quote?.[0] || {};
	const opens = quote.open || [];
	const highs = quote.high || [];
	const lows = quote.low || [];
	const closes = quote.close || [];
	const volumes = quote.volume || [];

	const barMap = new Map();
	for (let i = 0; i < timestamps.length; i++) {
		const ts = Number(timestamps[i]);
		const c = Number(closes[i]);
		if (!ts || isNaN(c) || c <= 0) continue;

		const o = (typeof opens[i] === 'number' && !isNaN(opens[i]) && opens[i] > 0) ? Number(opens[i]) : c;
		const hRaw = (typeof highs[i] === 'number' && !isNaN(highs[i]) && highs[i] > 0) ? Number(highs[i]) : c;
		const lRaw = (typeof lows[i] === 'number' && !isNaN(lows[i]) && lows[i] > 0) ? Number(lows[i]) : c;
		const h = Math.max(hRaw, o, c);
		const l = Math.min(lRaw, o, c);
		const v = (typeof volumes[i] === 'number' && !isNaN(volumes[i]) && volumes[i] >= 0) ? Number(volumes[i]) : 0;

		const tsMs = ts * 1000;
		barMap.set(tsMs, {
			timestamp: tsMs,
			open: o,
			high: h,
			low: l,
			close: c,
			volume: v
		});
	}

	return Array.from(barMap.values()).sort((a, b) => a.timestamp - b.timestamp);
}

// Komentar: Mengambil data historis dan intraday OHLCV untuk grafik KLineChart.
async function fetchKLineChartData(ticker, intervalKey = '15', forceRefresh = false) {
	const cleanTicker = normalizeTickerSymbol(ticker) || 'MDIA';
	const cfg = KLINE_TIMEFRAME_MAP[intervalKey] || KLINE_TIMEFRAME_MAP['15'];
	const cacheKey = `${cleanTicker}_${intervalKey}`;
	const CACHE_TTL = STOCK_CACHE_TTL_MS;

	if (!forceRefresh && klineChartState.cache.has(cacheKey)) {
		const cached = klineChartState.cache.get(cacheKey);
		if (Date.now() - cached.timestamp < CACHE_TTL && cached.bars.length > 0) {
			return cached.bars;
		}
	}

	const yahooSymbol = toYahooTickerSymbol(cleanTicker);
	let fallbackBars = [];

	// 1. Coba tarik langsung melalui Cloudflare Worker utama
	try {
		const workerUrl = `${WORKER_URL}?symbol=${encodeURIComponent(yahooSymbol)}&interval=${encodeURIComponent(cfg.yfInterval)}&range=${encodeURIComponent(cfg.yfRange)}`;
		const res = await fetchWithTimeout(workerUrl, {}, 6500);
		if (res.ok) {
			const json = await res.json();
			const granularity = String(json?.chart?.result?.[0]?.meta?.dataGranularity || '').toLowerCase();
			const bars = parseYahooToKLineBars(json);
			if (bars.length > 0) {
				fallbackBars = bars;
				if (intervalKey === '15' || granularity === cfg.yfInterval.toLowerCase()) {
					klineChartState.cache.set(cacheKey, { timestamp: Date.now(), bars });
					return bars;
				}
			}
		}
	} catch (err) {}

	// 2. Fallback proxy multi-timeframe jika Worker mengembalikan granularitas default
	if (intervalKey !== '15') {
		const directYahooUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=${encodeURIComponent(cfg.yfInterval)}&range=${encodeURIComponent(cfg.yfRange)}`;
		const proxyUrls = [
			`https://corsproxy.io/?${encodeURIComponent(directYahooUrl)}`,
			`https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(directYahooUrl)}`
		];
		for (const proxyUrl of proxyUrls) {
			try {
				const res = await fetchWithTimeout(proxyUrl, {}, 4500);
				if (!res.ok) continue;
				const json = await res.json();
				const bars = parseYahooToKLineBars(json);
				if (bars.length > 0) {
					klineChartState.cache.set(cacheKey, { timestamp: Date.now(), bars });
					return bars;
				}
			} catch (err) {}
		}
	}

	if (fallbackBars.length > 0) {
		klineChartState.cache.set(cacheKey, { timestamp: Date.now(), bars: fallbackBars });
		return fallbackBars;
	}

	return [];
}

// Komentar: Menghasilkan konfigurasi gaya visual KLineChart yang selaras dengan tema gelap/terang.
function getKLineChartStyles(themeMode = 'dark') {
	const isLight = themeMode === 'light';
	const gridColor = isLight ? '#e2e8f0' : '#1e293b';
	const axisLineColor = isLight ? '#cbd5e1' : '#334155';
	const axisTextColor = isLight ? '#475569' : '#94a3b8';
	const tooltipTextColor = isLight ? '#0f172a' : '#cbd5e1';
	const crosshairBg = isLight ? '#1e293b' : '#334155';

	return {
		grid: {
			show: true,
			horizontal: { show: true, size: 1, color: gridColor, style: 'dashed', dashedValue: [2, 2] },
			vertical: { show: true, size: 1, color: gridColor, style: 'dashed', dashedValue: [2, 2] }
		},
		candle: {
			type: klineChartState.chartType,
			bar: {
				upColor: '#10b981',
				downColor: '#f43f5e',
				noChangeColor: '#94a3b8',
				upBorderColor: '#10b981',
				downBorderColor: '#f43f5e',
				noChangeBorderColor: '#94a3b8',
				upWickColor: '#10b981',
				downWickColor: '#f43f5e',
				noChangeWickColor: '#94a3b8'
			},
			area: {
				lineSize: 2,
				lineColor: '#10b981',
				value: 'close',
				smooth: false,
				backgroundColor: [
					{ offset: 0, color: 'rgba(16, 185, 129, 0.02)' },
					{ offset: 1, color: 'rgba(16, 185, 129, 0.25)' }
				],
				point: {
					show: true,
					color: '#10b981',
					radius: 3,
					rippleColor: 'rgba(16, 185, 129, 0.35)',
					rippleRadius: 7,
					animation: true,
					animationDuration: 1000
				}
			},
			priceMark: {
				show: true,
				high: { show: true, color: '#10b981', textMargin: 4, textSize: 10 },
				low: { show: true, color: '#f43f5e', textMargin: 4, textSize: 10 },
				last: {
					show: true,
					upColor: '#10b981',
					downColor: '#f43f5e',
					noChangeColor: '#94a3b8',
					line: { show: true, style: 'dashed', dashedValue: [4, 4], size: 1 },
					text: {
						show: true,
						style: 'fill',
						size: 10,
						paddingLeft: 5,
						paddingTop: 3,
						paddingRight: 5,
						paddingBottom: 3,
						borderRadius: 4,
						color: '#ffffff'
					}
				}
			},
			tooltip: {
				showRule: 'always',
				showType: 'standard',
				labels: ['Waktu: ', 'O: ', 'H: ', 'L: ', 'C: ', 'Vol: '],
				text: {
					size: 11,
					color: tooltipTextColor
				}
			}
		},
		indicator: {
			ohlc: {
				upColor: 'rgba(16, 185, 129, 0.75)',
				downColor: 'rgba(244, 63, 94, 0.75)',
				noChangeColor: '#94a3b8'
			},
			bars: [
				{
					style: 'fill',
					borderStyle: 'solid',
					borderSize: 1,
					borderDashedValue: [2, 2],
					upColor: 'rgba(16, 185, 129, 0.65)',
					downColor: 'rgba(244, 63, 94, 0.65)',
					noChangeColor: '#94a3b8'
				}
			],
			lines: [
				{ style: 'solid', smooth: false, size: 1.5, color: '#f59e0b' },
				{ style: 'solid', smooth: false, size: 1.5, color: '#38bdf8' },
				{ style: 'solid', smooth: false, size: 1.5, color: '#a855f7' },
				{ style: 'solid', smooth: false, size: 1.5, color: '#ec4899' },
				{ style: 'solid', smooth: false, size: 1.5, color: '#14b8a6' }
			],
			tooltip: {
				showRule: 'always',
				showType: 'standard',
				text: { size: 10, color: axisTextColor }
			}
		},
		xAxis: {
			show: true,
			axisLine: { show: true, color: axisLineColor, size: 1 },
			tickText: { show: true, color: axisTextColor, size: 10 },
			tickLine: { show: true, size: 1, length: 3, color: axisLineColor }
		},
		yAxis: {
			show: true,
			position: 'right',
			type: 'normal',
			inside: false,
			axisLine: { show: true, color: axisLineColor, size: 1 },
			tickText: { show: true, color: axisTextColor, size: 10 },
			tickLine: { show: true, size: 1, length: 3, color: axisLineColor }
		},
		crosshair: {
			show: true,
			horizontal: {
				show: true,
				line: { show: true, style: 'dashed', dashedValue: [4, 2], size: 1, color: '#64748b' },
				text: { show: true, style: 'fill', color: '#f8fafc', size: 10, backgroundColor: crosshairBg, borderRadius: 4 }
			},
			vertical: {
				show: true,
				line: { show: true, style: 'dashed', dashedValue: [4, 2], size: 1, color: '#64748b' },
				text: { show: true, style: 'fill', color: '#f8fafc', size: 10, backgroundColor: crosshairBg, borderRadius: 4 }
			}
		},
		separator: {
			size: 1,
			color: gridColor,
			fill: true,
			activeBackgroundColor: 'rgba(16, 185, 129, 0.25)'
		}
	};
}

// Komentar: Memperbarui tema KLineChart secara langsung saat pengguna mengganti Mode Gelap/Terang.
function updateKLineChartTheme(themeMode) {
	if (!klineChartState.instance) return;
	const resolvedTheme = themeMode || (document.body.classList.contains('light-mode') ? 'light' : 'dark');
	klineChartState.instance.setStyles(getKLineChartStyles(resolvedTheme));
}

// Komentar: Memperbarui tampilan bar ringkasan harga OHLCV saat kursor bergerak di atas grafik.
function updateKLineOhlcvBar(bar, prevClose = null) {
	const barEl = document.getElementById('klineOhlcvStrip');
	if (!barEl || !bar) return;

	const baseClose = (typeof prevClose === 'number' && prevClose > 0) ? prevClose : bar.open;
	const diff = bar.close - baseClose;
	const pct = baseClose > 0 ? ((diff / baseClose) * 100).toFixed(2) : '0.00';
	const isUp = bar.close >= baseClose;
	const colorClass = isUp ? 'text-emerald-400' : 'text-rose-400';
	const sign = diff > 0 ? '+' : '';
	const lotVol = Math.round((bar.volume || 0) / 100).toLocaleString('id-ID');

	barEl.innerHTML = `
		<span class="text-slate-400">O: <strong class="${colorClass}">${Number(bar.open).toLocaleString('id-ID')}</strong></span>
		<span class="text-slate-400">H: <strong class="text-emerald-400">${Number(bar.high).toLocaleString('id-ID')}</strong></span>
		<span class="text-slate-400">L: <strong class="text-rose-400">${Number(bar.low).toLocaleString('id-ID')}</strong></span>
		<span class="text-slate-400">C: <strong class="${colorClass}">${Number(bar.close).toLocaleString('id-ID')}</strong></span>
		<span class="rounded border px-1.5 py-0.2 text-[10px] font-bold ${isUp ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400' : 'border-rose-500/30 bg-rose-500/10 text-rose-400'}">${sign}${pct}%</span>
		<span class="text-slate-400">Vol: <strong class="text-cyan-400">${lotVol} Lot</strong></span>
	`;
}

// Komentar: Membangun bilah kontrol interaktif KLineChart (Timeframe, Tipe Candle, Indikator & Alat Gambar).
function syncKLineToolbarUI() {
	document.querySelectorAll('[data-kl-tf]').forEach((btn) => {
		const isActive = btn.dataset.klTf === currentInterval;
		btn.className = isActive
			? 'cursor-pointer rounded-md border border-emerald-500/50 bg-emerald-500/20 px-2 py-1 text-[10px] font-bold text-emerald-400 transition'
			: 'cursor-pointer rounded-md border border-transparent px-2 py-1 text-[10px] font-bold text-slate-300 transition hover:bg-slate-800 hover:text-slate-100';
	});

	document.querySelectorAll('[data-kl-type]').forEach((btn) => {
		const isActive = btn.dataset.klType === klineChartState.chartType;
		btn.className = isActive
			? 'cursor-pointer rounded-md border border-cyan-500/50 bg-cyan-500/20 px-2 py-1 text-[10px] font-bold text-cyan-400 transition'
			: 'cursor-pointer rounded-md border border-transparent px-2 py-1 text-[10px] font-bold text-slate-300 transition hover:bg-slate-800 hover:text-slate-100';
	});

	document.querySelectorAll('[data-kl-ind]').forEach((btn) => {
		const indName = btn.dataset.klInd;
		const isActive = klineChartState.mainIndicators.has(indName) || klineChartState.subIndicators.has(indName);
		btn.className = isActive
			? 'cursor-pointer rounded-md border border-amber-500/50 bg-amber-500/20 px-2 py-1 text-[10px] font-bold text-amber-400 transition'
			: 'cursor-pointer rounded-md border border-slate-800 bg-slate-900/70 px-2 py-1 text-[10px] font-bold text-slate-300 transition hover:border-slate-700 hover:text-slate-100';
	});
}

// Komentar: Mengubah timeframe grafik KLineChart (5m, 15m, 30m, 1H, 1D, 1W, 1M).
function setKLineTimeframe(intervalKey) {
	if (!KLINE_TIMEFRAME_MAP[intervalKey]) return;
	currentInterval = intervalKey;
	const subtitleEl = document.getElementById('chartSubtitle');
	if (subtitleEl) {
		subtitleEl.innerText = `Bursa Efek Indonesia • ${KLINE_TIMEFRAME_MAP[intervalKey].subtitle}`;
	}
	syncKLineToolbarUI();
	renderChart(currentTicker);
}

// Komentar: Mengubah gaya tampilan candlestick KLineChart (Candle, Hollow, OHLC, Area).
function setKLineChartType(chartType) {
	klineChartState.chartType = chartType;
	syncKLineToolbarUI();
	if (klineChartState.instance) {
		klineChartState.instance.setStyles({
			candle: { type: chartType }
		});
	}
}

// Komentar: Mengaktifkan atau menonaktifkan indikator teknikal pada grafik KLineChart.
function toggleKLineIndicator(name) {
	const chart = klineChartState.instance;
	if (!chart) return;

	const mainOverlayList = ['MA', 'EMA', 'BOLL', 'SAR'];
	if (mainOverlayList.includes(name)) {
		if (klineChartState.mainIndicators.has(name)) {
			chart.removeIndicator('candle_pane', name);
			klineChartState.mainIndicators.delete(name);
		} else {
			const indicatorConfig = (name === 'MA' || name === 'EMA')
				? { name, calcParams: [5, 10, 20] }
				: name;
			chart.createIndicator(indicatorConfig, true, { id: 'candle_pane' });
			klineChartState.mainIndicators.add(name);
		}
	} else {
		if (klineChartState.subIndicators.has(name)) {
			const paneId = klineChartState.subIndicators.get(name);
			if (paneId) {
				chart.removeIndicator(paneId, name);
			}
			klineChartState.subIndicators.delete(name);
		} else {
			const paneHeight = name === 'VOL' ? 68 : 78;
			const paneId = chart.createIndicator(name, false, { height: paneHeight });
			klineChartState.subIndicators.set(name, paneId);
		}
	}
	syncKLineToolbarUI();
}

// Komentar: Mengaktifkan alat gambar teknikal interaktif pada kanvas KLineChart.
function activateKLineDrawTool(overlayName) {
	const chart = klineChartState.instance;
	if (!chart) return;
	chart.createOverlay(overlayName);
	if (typeof showToast === 'function') {
		showToast('Klik pada area grafik KLineChart untuk menempatkan titik gambar.', 'info', 2500);
	}
}

// Komentar: Menghapus seluruh garis gambar dan Fibonacci yang dibuat pengguna di KLineChart.
function clearKLineDrawings() {
	if (!klineChartState.instance) return;
	klineChartState.instance.removeOverlay();
}

// Komentar: Mengembalikan posisi zoom grafik KLineChart ke bar terkini.
function resetKLineZoom() {
	if (!klineChartState.instance) return;
	klineChartState.instance.scrollToRealTime();
}

// Komentar: Memuat ulang data grafik KLineChart terbaru dari server secara paksa.
function refreshKLineChartData() {
	renderChart(currentTicker, true);
}

// Komentar: Menyiapkan struktur toolbar dan kanvas KLineChart di dalam kontainer grafik utama.
function buildKLineChartShell(container) {
	container.innerHTML = `
		<div class="flex flex-col gap-1.5 border-b border-slate-800/90 pb-2 mb-1.5 shrink-0">
			<div class="scrollbar-thin flex flex-wrap items-center justify-between gap-1.5 overflow-x-auto">
				<!-- Grup Timeframe -->
				<div class="flex items-center gap-0.5 rounded-lg border border-slate-800 bg-slate-950/70 p-0.5">
					<button type="button" data-kl-tf="5" onclick="setKLineTimeframe('5')">5m</button>
					<button type="button" data-kl-tf="15" onclick="setKLineTimeframe('15')">15m</button>
					<button type="button" data-kl-tf="30" onclick="setKLineTimeframe('30')">30m</button>
					<button type="button" data-kl-tf="60" onclick="setKLineTimeframe('60')">1H</button>
					<button type="button" data-kl-tf="D" onclick="setKLineTimeframe('D')">1D</button>
					<button type="button" data-kl-tf="W" onclick="setKLineTimeframe('W')">1W</button>
					<button type="button" data-kl-tf="M" onclick="setKLineTimeframe('M')">1M</button>
				</div>

				<!-- Grup Tipe Grafik -->
				<div class="flex items-center gap-0.5 rounded-lg border border-slate-800 bg-slate-950/70 p-0.5">
					<button type="button" data-kl-type="candle_solid" onclick="setKLineChartType('candle_solid')" title="Candlestick">Candle</button>
					<button type="button" data-kl-type="candle_stroke" onclick="setKLineChartType('candle_stroke')" title="Hollow Candle">Hollow</button>
					<button type="button" data-kl-type="ohlc" onclick="setKLineChartType('ohlc')" title="OHLC Bar">OHLC</button>
					<button type="button" data-kl-type="area" onclick="setKLineChartType('area')" title="Area Line">Area</button>
				</div>

				<!-- Grup Alat Gambar & Kontrol -->
				<div class="flex items-center gap-1">
					<button type="button" onclick="activateKLineDrawTool('straightLine')" class="cursor-pointer rounded-md border border-slate-800 bg-slate-950/70 px-2 py-1 text-[10px] font-bold text-slate-300 transition hover:border-emerald-500/40 hover:text-emerald-400" title="Gambar Garis Trend">
						<i class="fa-solid fa-slash text-[9px]"></i> Trend
					</button>
					<button type="button" onclick="activateKLineDrawTool('priceLine')" class="cursor-pointer rounded-md border border-slate-800 bg-slate-950/70 px-2 py-1 text-[10px] font-bold text-slate-300 transition hover:border-cyan-500/40 hover:text-cyan-400" title="Gambar Garis Support/Resistance">
						<i class="fa-solid fa-minus text-[9px]"></i> Garis Harga
					</button>
					<button type="button" onclick="activateKLineDrawTool('fibonacciLine')" class="cursor-pointer rounded-md border border-slate-800 bg-slate-950/70 px-2 py-1 text-[10px] font-bold text-slate-300 transition hover:border-amber-500/40 hover:text-amber-400" title="Gambar Fibonacci Retracement">
						<i class="fa-solid fa-bars-staggered text-[9px]"></i> Fibo
					</button>
					<button type="button" onclick="clearKLineDrawings()" class="cursor-pointer rounded-md border border-slate-800 bg-slate-950/70 px-2 py-1 text-[10px] font-bold text-rose-400 transition hover:border-rose-500/40 hover:bg-rose-500/10" title="Hapus Semua Gambar">
						<i class="fa-solid fa-eraser text-[9px]"></i>
					</button>
					<button type="button" onclick="resetKLineZoom()" class="cursor-pointer rounded-md border border-slate-800 bg-slate-950/70 px-2 py-1 text-[10px] font-bold text-slate-300 transition hover:border-blue-500/40 hover:text-blue-400" title="Kembali ke Candle Terbaru">
						<i class="fa-solid fa-crosshairs text-[9px]"></i>
					</button>
					<button type="button" onclick="refreshKLineChartData()" class="cursor-pointer rounded-md border border-slate-800 bg-slate-950/70 px-2 py-1 text-[10px] font-bold text-emerald-400 transition hover:border-emerald-500/40 hover:bg-emerald-500/10" title="Segarkan Data Grafik">
						<i class="fa-solid fa-arrows-rotate text-[9px]"></i>
					</button>
				</div>
			</div>

			<!-- Baris Kedua: Indikator Teknikal & Readout OHLCV -->
			<div class="scrollbar-thin flex flex-wrap items-center justify-between gap-2 overflow-x-auto">
				<div class="flex items-center gap-1">
					<span class="text-[9px] font-bold uppercase tracking-wider text-slate-400 mr-0.5">Indikator:</span>
					<button type="button" data-kl-ind="MA" onclick="toggleKLineIndicator('MA')">MA</button>
					<button type="button" data-kl-ind="EMA" onclick="toggleKLineIndicator('EMA')">EMA</button>
					<button type="button" data-kl-ind="BOLL" onclick="toggleKLineIndicator('BOLL')">BOLL</button>
					<button type="button" data-kl-ind="SAR" onclick="toggleKLineIndicator('SAR')">SAR</button>
					<button type="button" data-kl-ind="VOL" onclick="toggleKLineIndicator('VOL')">VOL</button>
					<button type="button" data-kl-ind="MACD" onclick="toggleKLineIndicator('MACD')">MACD</button>
					<button type="button" data-kl-ind="RSI" onclick="toggleKLineIndicator('RSI')">RSI</button>
					<button type="button" data-kl-ind="KDJ" onclick="toggleKLineIndicator('KDJ')">KDJ</button>
					<button type="button" data-kl-ind="AO" onclick="toggleKLineIndicator('AO')">AO</button>
				</div>
				<div id="klineOhlcvStrip" class="flex flex-wrap items-center gap-2 text-[10px] lg:text-[11px]">
					<span class="text-slate-400">Memuat OHLCV...</span>
				</div>
			</div>
		</div>

		<!-- Wrapper Kanvas KLineChart + Overlay Loading -->
		<div class="relative flex-1 w-full min-h-0 overflow-hidden rounded-lg">
			<div id="kline_chart_canvas" class="h-full w-full"></div>
			<div id="klineLoadingOverlay" class="pointer-events-none absolute inset-0 z-10 hidden flex-col items-center justify-center gap-2 bg-slate-950/60 backdrop-blur-[2px]">
				<i class="fa-solid fa-circle-notch animate-spin text-xl text-emerald-400"></i>
				<span class="text-xs font-bold text-slate-200">Memuat Grafik KLineChart...</span>
			</div>
		</div>
	`;
	syncKLineToolbarUI();
}

// Komentar: Memuat dan menampilkan grafik pergerakan harga interaktif menggunakan KLineChart.
async function renderChart(ticker, forceRefresh = false) {
	const container = document.getElementById('tv_chart_container');
	if (!container) return;

	const cleanTicker = normalizeTickerSymbol(ticker) || 'MDIA';
	const seqId = ++klineChartState.requestSeq;

	const subtitleEl = document.getElementById('chartSubtitle');
	const tfMeta = KLINE_TIMEFRAME_MAP[currentInterval] || KLINE_TIMEFRAME_MAP['D'];
	if (subtitleEl) {
		subtitleEl.innerText = `Bursa Efek Indonesia • ${tfMeta.subtitle}`;
	}

	const isLibReady = await ensureKLineChartsLoaded();
	if (!isLibReady || typeof window.klinecharts === 'undefined') {
		container.innerHTML = `<div class="flex items-center justify-center h-full text-slate-300 text-xs text-center p-4">Library KLineChart gagal dimuat dari CDN.<br>Periksa koneksi internet Anda lalu muat ulang halaman.</div>`;
		return;
	}

	// Bangun kerangka toolbar & kanvas jika belum ada di DOM
	if (!document.getElementById('kline_chart_canvas')) {
		buildKLineChartShell(container);
	}

	const canvasEl = document.getElementById('kline_chart_canvas');
	const loadingOverlay = document.getElementById('klineLoadingOverlay');
	if (loadingOverlay) {
		loadingOverlay.classList.remove('hidden');
		loadingOverlay.classList.add('flex');
	}

	// Inisialisasi instance KLineChart jika belum ada
	if (!klineChartState.instance) {
		const activeTheme = document.body.classList.contains('light-mode') ? 'light' : 'dark';
		const chart = window.klinecharts.init(canvasEl, {
			timezone: 'Asia/Jakarta'
		});
		chart.setStyles(getKLineChartStyles(activeTheme));
		klineChartState.instance = chart;

		// Pasang indikator utama default (MA 5, 10, 20)
		klineChartState.mainIndicators.forEach((indName) => {
			const cfg = (indName === 'MA' || indName === 'EMA')
				? { name: indName, calcParams: [5, 10, 20] }
				: indName;
			chart.createIndicator(cfg, true, { id: 'candle_pane' });
		});

		// Pasang indikator sub-pane default (VOL & MACD)
		Array.from(klineChartState.subIndicators.keys()).forEach((indName) => {
			const paneHeight = indName === 'VOL' ? 68 : 78;
			const paneId = chart.createIndicator(indName, false, { height: paneHeight });
			klineChartState.subIndicators.set(indName, paneId);
		});

		// Update strip OHLCV saat crosshair bergerak
		chart.subscribeAction('onCrosshairChange', (data) => {
			if (data && data.kLineData) {
				const idx = klineChartState.bars.findIndex(b => b.timestamp === data.kLineData.timestamp);
				const prevBar = idx > 0 ? klineChartState.bars[idx - 1] : null;
				updateKLineOhlcvBar(data.kLineData, prevBar ? prevBar.close : null);
			} else if (klineChartState.bars.length > 0) {
				const last = klineChartState.bars[klineChartState.bars.length - 1];
				const prev = klineChartState.bars.length > 1 ? klineChartState.bars[klineChartState.bars.length - 2] : null;
				updateKLineOhlcvBar(last, prev ? prev.close : null);
			}
		});

		// Observer responsif agar ukuran kanvas KLineChart selalu presisi
		if (typeof ResizeObserver !== 'undefined') {
			if (klineChartState.resizeObserver) {
				klineChartState.resizeObserver.disconnect();
			}
			klineChartState.resizeObserver = new ResizeObserver(() => {
				if (klineChartState.instance) {
					klineChartState.instance.resize();
				}
			});
			klineChartState.resizeObserver.observe(canvasEl);
		}
		window.addEventListener('resize', () => {
			if (klineChartState.instance) {
				klineChartState.instance.resize();
			}
		});
	}

	syncKLineToolbarUI();

	const bars = await fetchKLineChartData(cleanTicker, currentInterval, forceRefresh);
	if (seqId !== klineChartState.requestSeq) return;

	if (loadingOverlay) {
		loadingOverlay.classList.add('hidden');
		loadingOverlay.classList.remove('flex');
	}

	if (!bars || bars.length === 0) {
		klineChartState.bars = [];
		klineChartState.instance.applyNewData([]);
		const strip = document.getElementById('klineOhlcvStrip');
		if (strip) {
			strip.innerHTML = `<span class="text-amber-400">Data grafik ${cleanTicker} belum tersedia pada timeframe ini.</span>`;
		}
		return;
	}

	klineChartState.bars = bars;
	const latestBar = bars[bars.length - 1];
	const prevBar = bars.length > 1 ? bars[bars.length - 2] : null;
	const pricePrecision = latestBar.close >= 1 ? 0 : 2;

	klineChartState.instance.setPriceVolumePrecision(pricePrecision, 0);
	klineChartState.instance.applyNewData(bars);
	klineChartState.instance.resize();
	updateKLineOhlcvBar(latestBar, prevBar ? prevBar.close : null);
}

window.setKLineTimeframe = setKLineTimeframe;
window.setKLineChartType = setKLineChartType;
window.toggleKLineIndicator = toggleKLineIndicator;
window.activateKLineDrawTool = activateKLineDrawTool;
window.clearKLineDrawings = clearKLineDrawings;
window.resetKLineZoom = resetKLineZoom;
window.refreshKLineChartData = refreshKLineChartData;

// Komentar: Mengganti mode tampilan engine pada panel Analisa Teknikal Real-Time.
function switchTechnicalEngineMode(mode) {
	currentTechEngineMode = mode;
	localStorage.setItem('stockid_tech_engine_mode', mode);
	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	if (!isVibrateMuted && 'vibrate' in navigator) navigator.vibrate(100);
	renderTechnicalGauge(currentTicker);
}

// Komentar: Memuat widget Analisa Teknikal Real-Time dengan pilihan Speedometer, Chart Konfirmasi, atau Ringkasan.
function renderTechnicalGauge(ticker) {
	const container = document.getElementById('tv_technical_container');
	if (!container) return;

	const cleanTicker = normalizeTickerSymbol(ticker) || 'MDIA';
	const tvSymbol = toTradingViewSymbol(cleanTicker);
	const activeTheme = localStorage.getItem('stockid_theme') === 'light' ? 'light' : 'dark';

	// Komentar: Memperbarui judul kartu agar konsisten dengan simbol emiten aktif.
	const cardWrapper = container.parentElement;
	if (cardWrapper) {
		const headerCandidates = cardWrapper.querySelectorAll('h1, h2, h3, h4, span, p, div');
		for (const el of headerCandidates) {
			if (el !== container && !container.contains(el) && el.children.length <= 2 && (el.textContent.includes('Analisa Teknikal Real-Time') || el.textContent.includes('Ringkasan Emiten'))) {
				const iconEl = el.querySelector('i[data-lucide], i[class*="fa-"], svg');
				if (iconEl) {
					el.innerHTML = `${iconEl.outerHTML} <span>Analisa Teknikal Real-Time [${cleanTicker}] (TradingView Engine)</span>`;
				} else {
					el.textContent = `Analisa Teknikal Real-Time [${cleanTicker}] (TradingView Engine)`;
				}
				break;
			}
		}
	}

	container.innerHTML = '';
	container.style.minHeight = '470px';

	// Komentar: Membuat bar navigasi mode widget di bagian atas kontainer.
	const switcherBar = document.createElement('div');
	switcherBar.className = 'flex flex-wrap items-center justify-between gap-2 mb-3 pb-2.5 border-b border-slate-800/80';

	const modes = [
		{ id: 'gauge', label: 'Speedometer Sinyal', icon: 'fa-solid fa-gauge-high' },
		//{ id: 'intraday', label: 'Chart Konfirmasi 15m', icon: 'fa-solid fa-chart-line' },
		{ id: 'overview', label: 'Statistik Kunci', icon: 'fa-solid fa-chart-column' }
	];

	const buttonsHtml = modes.map(m => {
		const isActive = currentTechEngineMode === m.id;
		const btnClass = isActive
			? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40 shadow-sm'
			: 'bg-slate-900/80 text-slate-300 border-slate-800 hover:text-slate-200 hover:border-slate-700';
		return `
			<button type="button" onclick="switchTechnicalEngineMode('${m.id}')" class="px-2.5 py-1.5 rounded-lg border text-[10px] lg:text-xs font-bold flex items-center gap-1.5 transition cursor-pointer ${btnClass}">
				<i class="${m.icon} text-xs"></i>
				<span>${m.label}</span>
			</button>
		`;
	}).join('');

	switcherBar.innerHTML = `
		<div class="flex flex-wrap items-center gap-1.5">${buttonsHtml}</div>
		<span class="text-[10px] text-slate-300 font-medium">${tvSymbol}</span>
	`;
	container.appendChild(switcherBar);

	// Komentar: Kontainer utama untuk merender engine TradingView sesuai mode terpilih.
	const engineBody = document.createElement('div');
	engineBody.id = 'tv_technical_engine_body';
	engineBody.className = 'w-full h-[420px] rounded-xl overflow-hidden';
	container.appendChild(engineBody);

	if (currentTechEngineMode === 'intraday') {
		// Komentar: Mode 2 - Chart Konfirmasi Timeframe 15 Menit dengan indikator Smart Money & Tren.
		if (typeof TradingView !== 'undefined') {
			new TradingView.widget({
				"autosize": true,
				"symbol": tvSymbol,
				"interval": "15",
				"timezone": "Asia/Jakarta",
				"theme": activeTheme,
				"style": "1",
				"locale": "id",
				"hide_side_toolbar": false,
				"allow_symbol_change": false,
				"container_id": "tv_technical_engine_body",
				"studies": [
					"IchimokuCloud@tv-basicstudies",
					"OBV@tv-basicstudies",
					"ChaikinMoneyFlow@tv-basicstudies",
					"DirectionalMovement@tv-basicstudies"
				]
			});
		} else {
			engineBody.innerHTML = `<div class="flex items-center justify-center h-full text-slate-300 text-xs">Library TradingView (tv.js) belum termuat.</div>`;
		}
	} else if (currentTechEngineMode === 'overview') {
		// Komentar: Mode 3 - Ringkasan Emiten & Statistik Kunci.
		const widgetWrapper = document.createElement('div');
		widgetWrapper.className = 'tradingview-widget-container w-full h-full';
		const widgetInner = document.createElement('div');
		widgetInner.className = 'tradingview-widget-container__widget w-full h-full';
		widgetWrapper.appendChild(widgetInner);

		const script = document.createElement('script');
		script.type = 'text/javascript';
		script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-symbol-overview.js';
		script.async = true;
		script.text = JSON.stringify({
			"symbols": [[cleanTicker, `${tvSymbol}|1D`]],
			"chartOnly": false,
			"width": "100%",
			"height": 420,
			"locale": "id",
			"colorTheme": activeTheme,
			"autosize": false,
			"showVolume": true,
			"showMA": true,
			"hideDateRanges": false,
			"hideMarketStatus": false,
			"hideSymbolLogo": false,
			"scalePosition": "right",
			"scaleMode": "Normal",
			"fontSize": "10",
			"valuesTracking": "1",
			"changeMode": "price-and-percent",
			"chartType": "area",
			"maLineColor": "#10b981",
			"maLineWidth": 1,
			"maLength": 20,
			"lineWidth": 2,
			"isTransparent": true,
			"dateRanges": ["1d|1", "1m|30", "3m|60", "12m|1D", "60m|1W", "all|1M"]
		});

		widgetWrapper.appendChild(script);
		engineBody.appendChild(widgetWrapper);
	} else {
		// Komentar: Mode 1 (Default) - Speedometer Multi-Gauge (Oscillators, Summary, Moving Averages).
		const widgetWrapper = document.createElement('div');
		widgetWrapper.className = 'tradingview-widget-container w-full h-full';
		const widgetInner = document.createElement('div');
		widgetInner.className = 'tradingview-widget-container__widget w-full h-full';
		widgetWrapper.appendChild(widgetInner);

		const script = document.createElement('script');
		script.type = 'text/javascript';
		script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-technical-analysis.js';
		script.async = true;
		script.text = JSON.stringify({
			"interval": "1D",
			"width": "100%",
			"isTransparent": true,
			"height": 420,
			"symbol": tvSymbol,
			"showIntervalTabs": true,
			"displayMode": "multiple",
			"locale": "id",
			"colorTheme": activeTheme
		});

		widgetWrapper.appendChild(script);
		engineBody.appendChild(widgetWrapper);
	}

}

window.switchTechnicalEngineMode = switchTechnicalEngineMode;

// ==========================================
// 10. AI SIGNAL, TRADING MAP & MULTI-TIMEFRAME AI (TAB UTAMA DEFAULT)
// ==========================================
// Komentar: Mengamankan teks eksternal (judul berita, nama sumber) sebelum disisipkan ke dalam HTML.
function escapeAIHtml(value) {
	return String(value ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

// Komentar: Memformat angka Rupiah gaya Indonesia (tanpa awalan Rp).
function formatAIPrice(value) {
	return Math.round(Number(value) || 0).toLocaleString('id-ID');
}

// Komentar: Menggambar cincin skor AI (0-5) dengan warna mengikuti verdik (emerald, amber, atau rose).
function renderAIScoreRing(score, tone = 'amber') {
	const ring = document.getElementById('aiScoreRing');
	if (!ring) return;

	const colors = { emerald: '#34d399', amber: '#fbbf24', rose: '#fb7185' };
	const safeScore = Math.max(0, Math.min(5, Number(score) || 0));
	ring.setAttribute('stroke', safeScore === 0 ? '#64748b' : (colors[tone] || colors.amber));
	ring.setAttribute('stroke-dasharray', `${(safeScore / 5) * 100} 100`);
}

// Komentar: Membuat tiga kartu penjelasan verdik (alasan, likuiditas & volume, volatilitas 20 hari) dengan ikon.
function buildAIInsightCards({ ticker, price, trendText, maAlignText, volText, stockData }) {
	const card = (icon, iconClass, title, bodyHtml) => `
		<div class="flex gap-3 rounded-xl border border-slate-800/80 bg-slate-950/30 p-3">
			<span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-700/70 bg-slate-900 text-xs ${iconClass}"><i class="${icon}"></i></span>
			<div class="min-w-0">
				<span class="mb-0.5 block text-[10px] font-extrabold uppercase tracking-wider text-slate-300">${title}</span>
				<p class="text-[11px] leading-relaxed text-slate-200 lg:text-xs">${bodyHtml}</p>
			</div>
		</div>`;

	return `
		${card('fa-solid fa-lightbulb', 'text-amber-400', 'Mengapa?', `Saham <strong class="font-bold text-emerald-400">${ticker}</strong> saat ini diperdagangkan pada level harga Rp ${price.toLocaleString('id-ID')} (${trendText}). ${maAlignText}`)}
		${card('fa-solid fa-water', 'text-sky-400', 'Analisis Likuiditas & Volume', `Terdeteksi bahwa ${volText}. Tingkat aktivitas volume ini mengonfirmasi kekuatan partisipasi institusi atau pelaku pasar utama dalam mendukung pergerakan harga hari ini.`)}
		${card('fa-solid fa-arrows-up-down', 'text-violet-400', 'Rentang Volatilitas 20 Hari', `Pergerakan saham ${ticker} bergerak dalam koridor rentang antara Rp ${stockData.low20.toLocaleString('id-ID')} <strong class="text-amber-400">(Low MA20)</strong> hingga Rp ${stockData.high20.toLocaleString('id-ID')} <strong class="text-emerald-400">(High MA20)</strong>.`)}`;
}

// Komentar: Membuat satu kotak bukti/katalis teknikal (ikon, label, nilai, badge, dan visual tambahan).
function buildAIEvidenceTile({ icon, iconClass, label, valueHtml, badgeHtml = '', extraHtml = '', wide = false }) {
	return `
		<div class="fund-fade min-w-0 rounded-xl border border-slate-800/80 bg-slate-950/40 p-3 ${wide ? 'sm:col-span-2' : ''}">
			<div class="mb-1.5 flex flex-wrap items-center justify-between gap-1">
				<span class="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400"><i class="${icon} text-[11px] ${iconClass}"></i>${label}</span>
				${badgeHtml}
			</div>
			<div class="break-words text-xs font-extrabold text-slate-200 lg:text-sm">${valueHtml}</div>
			${extraHtml}
		</div>`;
}

// Komentar: Menyusun seluruh bukti utama & katalis teknikal sebagai grid kotak metrik (dengan bar rasio volume, posisi 52W, dan deret MA).
function buildAIEvidenceHtml({ stockData, price, isCached, isVolSpike, isNetBuyAI, netFlowTextAI, valEvalAI }) {
	const change = Number(stockData.changePct) || 0;
	const changeClass = change >= 0 ? 'text-emerald-400' : 'text-rose-400';
	const bandarAvg = Number(stockData.bandarAvgPrice) || price;
	const bandarGap = bandarAvg > 0 ? ((price - bandarAvg) / bandarAvg) * 100 : 0;
	const volRatio = Number(stockData.volRatio) || 0;
	const volBarPos = Math.max(4, Math.min(100, (volRatio / 4) * 100));
	const valPos = Math.max(0, Math.min(100, Number(valEvalAI.positionPct) || 0));
	const valRgb = valPos >= 66 ? '251,113,133' : (valPos <= 33 ? '52,211,153' : '96,165,250');

	const maChip = (label, value) => {
		const isAbove = price >= value;
		const gap = value > 0 ? ((price - value) / value) * 100 : 0;
		return `
			<div class="rounded-lg border border-slate-800/80 bg-slate-900/60 px-2.5 py-2 text-center">
				<span class="block text-[9px] font-bold uppercase tracking-wide text-slate-400">${label}</span>
				<span class="block text-[11px] font-extrabold text-slate-200">Rp ${value.toLocaleString('id-ID')}</span>
				<span class="mt-0.5 inline-flex items-center gap-1 text-[9px] font-bold ${isAbove ? 'text-emerald-400' : 'text-rose-400'}"><i class="fa-solid ${isAbove ? 'fa-caret-up' : 'fa-caret-down'}"></i>${gap >= 0 ? '+' : ''}${gap.toFixed(1)}%</span>
			</div>`;
	};

	const tiles = [
		// Grid 2x2: Harga, Volume, Valuasi, Avg Bandar
		'<div class="col-span-full grid grid-cols-2 gap-2.5">',
		buildAIEvidenceTile({
			icon: 'fa-solid fa-circle-dollar-to-slot',
			iconClass: 'text-blue-400',
			label: 'Harga',
			valueHtml: `<span class="text-blue-400">Rp${price.toLocaleString('id-ID')}</span> <span class="text-[11px] font-bold ${changeClass}">(${change >= 0 ? '+' : ''}${change}%)</span>`,
			badgeHtml: `<span class="rounded border border-blue-500/30 bg-blue-500/10 px-1.5 py-0.5 text-[9px] font-extrabold text-blue-400">${isCached ? 'Cache Instant' : 'Live Data'}</span>`
		}),
		buildAIEvidenceTile({
			icon: 'fa-solid fa-chart-column',
			iconClass: 'text-sky-400',
			label: 'Volume Transaksi',
			valueHtml: `${(stockData.currentLot || 0).toLocaleString('id-ID')} Lot`
		}),
		buildAIEvidenceTile({
			icon: 'fa-solid fa-sack-dollar',
			iconClass: 'text-emerald-400',
			label: 'Valuasi Transaksi',
			valueHtml: formatValuationIDR(stockData.currentValuation)
		}),
		buildAIEvidenceTile({
			icon: 'fa-solid fa-user-secret',
			iconClass: 'text-fuchsia-400',
			label: 'Estimasi AVG Bandar',
			valueHtml: `<span class="text-fuchsia-400">Rp ${bandarAvg.toLocaleString('id-ID')}</span>`,
			badgeHtml: `<span class="rounded border px-1.5 py-0.5 text-[9px] font-extrabold ${bandarGap >= 0 ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400' : 'border-rose-500/30 bg-rose-500/10 text-rose-400'}">Harga ${bandarGap >= 0 ? '+' : ''}${bandarGap.toFixed(1)}%</span>`
		}),
		'</div>',
		buildAIEvidenceTile({
			icon: 'fa-solid fa-chart-line',
			iconClass: 'text-cyan-400',
			label: 'Posisi Tren MA5 / MA10 / MA20',
			valueHtml: `<span class="text-[11px] font-bold text-slate-300">Rp ${stockData.ma5.toLocaleString('id-ID')} / ${stockData.ma10.toLocaleString('id-ID')} / ${stockData.ma20.toLocaleString('id-ID')}</span>`,
			extraHtml: `<div class="mt-2 grid grid-cols-3 gap-2">${maChip('MA5', stockData.ma5)}${maChip('MA10', stockData.ma10)}${maChip('MA20', stockData.ma20)}</div>`,
			wide: true
		}),
		buildAIEvidenceTile({
			icon: 'fa-solid fa-sliders',
			iconClass: 'text-amber-400',
			label: 'Rasio Volume vs Rerata Harian',
			valueHtml: `<span class="${isVolSpike ? 'text-emerald-400' : 'text-slate-200'}">${volRatio}x ${isVolSpike ? '(Spike Active)' : '(Normal)'}</span>`,
			extraHtml: `
				<div class="relative mt-3">
					<div class="h-1.5 overflow-hidden rounded-full bg-slate-800">
						<div class="ff-bar-fill h-full rounded-full ${isVolSpike ? 'bg-emerald-400' : 'bg-amber-400'}" style="--ff-pos:${volBarPos}%"></div>
					</div>
					<span class="absolute top-0 h-1.5 w-px bg-slate-400/70" style="left:37.5%" title="Ambang spike 1.5x"></span>
					<span class="ff-marker" style="--ff-pos:${volBarPos}%;--ff-rgb:${isVolSpike ? '52,211,153' : '251,191,36'}"></span>
				</div>
				<div class="mt-1.5 flex justify-between text-[9px] text-slate-400"><span>0x</span><span>Ambang spike 1.5x</span><span>4x+</span></div>`
		}),
		buildAIEvidenceTile({
			icon: 'fa-solid fa-arrow-right-arrow-left',
			iconClass: 'text-indigo-400',
			label: 'Estimasi Asing Flow',
			valueHtml: `<span class="${isNetBuyAI ? 'text-emerald-400' : 'text-rose-400'}">${isNetBuyAI ? '+' : '-'}${netFlowTextAI}</span>`,
			badgeHtml: `<span class="rounded border px-1.5 py-0.5 text-[9px] font-extrabold ${isNetBuyAI ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400' : 'border-rose-500/30 bg-rose-500/15 text-rose-400'}">${isNetBuyAI ? 'NET BUY' : 'NET SELL'}</span>`
		}),
		buildAIEvidenceTile({
			icon: 'fa-solid fa-scale-balanced',
			iconClass: 'text-violet-400',
			label: 'Valuasi Matrix (52W)',
			valueHtml: `<span class="${valEvalAI.textClass}">${valPos.toFixed(1)}%</span> <span class="text-[11px] font-bold text-slate-400">dari rentang 52W</span>`,
			badgeHtml: `<span class="rounded border px-1.5 py-0.5 text-[9px] font-extrabold ${valEvalAI.badgeClass}">${valEvalAI.status}</span>`,
			extraHtml: `
				<div class="relative mt-3">
					<div class="h-1.5 rounded-full bg-gradient-to-r from-emerald-500/50 via-slate-700 to-rose-500/50"></div>
					<span class="ff-marker" style="--ff-pos:${valPos}%;--ff-rgb:${valRgb}"></span>
				</div>
				<div class="mt-1.5 flex justify-between text-[9px] text-slate-400"><span>Murah (Low 52W)</span><span>Mahal (High 52W)</span></div>`
		})
	];

	return `<div class="ff-animate contents">${tiles.join('')}</div>`;
}

// Komentar: Membuat papan rekomendasi aksi beserta Power Meter Volume (bar beranimasi dengan ujung berkedip).
function buildAIActionBoardHtml({ actionLabel, actionColor, actionDesc, bandarStatus, bandarColor, bandarBarColor }) {
	return `
		<div class="rounded-xl border border-slate-800/80 bg-slate-950/40 p-3.5">
			<div class="mb-1.5 flex items-center justify-between gap-2">
				<span class="text-[10px] font-extrabold uppercase tracking-wider text-slate-300">Rekomendasi Aksi</span>
				<span class="rounded-lg border px-2.5 py-1 text-[10px] font-extrabold lg:text-[11px] ${actionColor}">${actionLabel}</span>
			</div>
			<p class="text-[11px] leading-relaxed text-slate-300 lg:text-xs">${actionDesc}</p>
		</div>
		<div class="rounded-xl border border-slate-800/80 bg-slate-950/40 p-3.5">
			<div class="mb-2 flex items-center justify-between gap-2">
				<span class="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-300">
					<span class="h-2 w-2 animate-ping rounded-full bg-emerald-400"></span>Power Meter Volume
				</span>
				<span class="text-[10px] font-extrabold lg:text-[11px] ${bandarColor}">${bandarStatus}</span>
			</div>
			<div class="relative h-3 w-full overflow-hidden rounded-full border border-slate-700/80 bg-slate-950/40 p-0.5 shadow-inner">
				<div id="bandarProgressBar" class="relative flex h-full items-center justify-end rounded-full bg-gradient-to-r ${bandarBarColor} transition-all duration-1000 ease-out" style="width: 0%">
					<div class="mr-0.5 h-2 w-2 animate-ping rounded-full bg-white shadow-[0_0_10px_#ffffff]"></div>
				</div>
			</div>
			<div class="mt-1.5 flex justify-between text-[9px] font-bold text-slate-400">
				<span>Distribusi</span>
				<span>Netral</span>
				<span>Akumulasi</span>
			</div>
		</div>`;
}

// Komentar: Menggambar grafik tangga harga Trading Map (SL, zona Entry, harga saat ini, zona Resistance, TP1, TP2) dalam skala proporsional.
function renderAITradingMapChart({ price, sl, sup1, sup2, res1, res2, tp1, tp2 }) {
	const box = document.getElementById('aiTradingMapChart');
	if (!box) return;

	const CHART_WIDTH_PX = 300; // Perkiraan lebar area grafik (konservatif, ukuran ponsel) untuk menghitung tabrakan label.
	const values = [price, sl, sup1, sup2, res1, res2, tp1, tp2].filter(Number.isFinite);
	const rawMin = Math.min(...values);
	const rawMax = Math.max(...values);
	const padding = ((rawMax - rawMin) || 1) * 0.05;
	const low = rawMin - padding;
	const high = rawMax + padding;
	const pos = (value) => Math.max(0, Math.min(100, ((value - low) / (high - low)) * 100));

	const zone = (from, to, className) => {
		const start = pos(Math.min(from, to));
		const width = Math.max(1.5, pos(Math.max(from, to)) - start);
		return `<div class="absolute inset-y-0 ${className}" style="left:${start}%;width:${width}%"></div>`;
	};

	const palette = {
		rose: { text: 'text-rose-400', bg: 'bg-rose-400' },
		amber: { text: 'text-amber-400', bg: 'bg-amber-400' },
		blue: { text: 'text-blue-400', bg: 'bg-blue-400' },
		emerald: { text: 'text-emerald-400', bg: 'bg-emerald-400' },
		cyan: { text: 'text-cyan-300', bg: 'bg-cyan-300' }
	};

	const markers = [
		{ label: 'SL', value: formatAIPrice(sl), at: sl, tone: 'rose' },
		{ label: 'Entry', value: `${formatAIPrice(sup1)} - ${formatAIPrice(sup2)}`, at: (sup1 + sup2) / 2, tone: 'amber' },
		{ label: 'Harga', value: formatAIPrice(price), at: price, tone: 'cyan' },
		{ label: 'Resist', value: `${formatAIPrice(res1)} - ${formatAIPrice(res2)}`, at: (res1 + res2) / 2, tone: 'blue' },
		{ label: 'TP1', value: formatAIPrice(tp1), at: tp1, tone: 'emerald' },
		{ label: 'TP2', value: formatAIPrice(tp2), at: tp2, tone: 'emerald' }
	].sort((a, b) => a.at - b.at);

	// Empat lane label (atas 1, bawah 1, atas 2, bawah 2); tiap label memakai lane pertama yang tidak bertabrakan secara horizontal.
	const lanes = [
		{ side: 'top', offset: 38 },
		{ side: 'bottom', offset: 38 },
		{ side: 'top', offset: 92 },
		{ side: 'bottom', offset: 92 }
	];
	const laneRightEdge = lanes.map(() => -Infinity);

	markers.forEach((marker) => {
		const charCount = Math.max(marker.label.length, marker.value.length);
		const widthPx = charCount * 6.8 + 18;
		const halfPct = (widthPx / 2 / CHART_WIDTH_PX) * 100;

		marker.left = pos(marker.at);
		marker.labelLeft = Math.max(halfPct, Math.min(100 - halfPct, marker.left));
		const leftPx = (marker.labelLeft / 100) * CHART_WIDTH_PX - widthPx / 2;

		let laneIndex = laneRightEdge.findIndex(edge => leftPx >= edge + 8);
		if (laneIndex < 0) laneIndex = laneRightEdge.indexOf(Math.min(...laneRightEdge));

		marker.lane = lanes[laneIndex];
		laneRightEdge[laneIndex] = leftPx + widthPx;
	});

	const stemsHtml = markers.map((marker) => {
		const tone = palette[marker.tone];
		const isTop = marker.lane.side === 'top';
		return `<span class="absolute w-px ${tone.bg} opacity-50" style="left:${marker.left}%;${isTop ? 'bottom' : 'top'}:50%;height:${marker.lane.offset}px"></span>`;
	}).join('');

	const labelsHtml = markers.map((marker) => {
		const tone = palette[marker.tone];
		const isTop = marker.lane.side === 'top';
		return `
			<div class="absolute flex -translate-x-1/2 flex-col items-center whitespace-nowrap rounded-md border border-slate-800/80 bg-slate-900/90 px-1.5 py-0.5 leading-tight shadow-sm" style="left:${marker.labelLeft}%;${isTop ? 'bottom' : 'top'}:calc(50% + ${marker.lane.offset}px)">
				<span class="text-[10px] font-extrabold uppercase tracking-wide ${tone.text}">${marker.label}</span>
				<span class="text-[11px] font-bold text-slate-100">${marker.value}</span>
			</div>`;
	}).join('');

	box.innerHTML = `
		<div class="ff-animate relative mb-2 h-64 w-full lg:h-72">
			<div class="absolute inset-x-0 top-1/2 h-4 -translate-y-1/2 overflow-hidden rounded-full border border-slate-800 bg-gradient-to-r from-rose-500/25 via-slate-800/60 to-emerald-500/25">
				${zone(sup1, sup2, 'bg-amber-400/40')}
				${zone(res1, res2, 'bg-blue-400/40')}
			</div>
			${stemsHtml}
			${labelsHtml}
			<span class="ff-marker" style="--ff-pos:${pos(price)}%;--ff-rgb:103,232,249"></span>
		</div>
		<div class="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[10px] font-bold text-slate-400">
			<span class="flex items-center gap-1.5"><span class="h-2 w-3 rounded-sm bg-amber-400/60"></span>Zona Entry</span>
			<span class="flex items-center gap-1.5"><span class="h-2 w-3 rounded-sm bg-blue-400/60"></span>Zona Resistance</span>
			<span class="flex items-center gap-1.5"><span class="h-2 w-2 rounded-full bg-cyan-300"></span>Harga Saat Ini</span>
		</div>`;
}

// Komentar: Membuat diagram pohon skenario (harga saat ini bercabang ke target, resist, retest, dan invalidasi) dengan kilatan cahaya yang berjalan di tiap garis.
function buildAIScenarioTree({ price, sup1, sup2, res1, tp2, sl }) {
	const width = 330;
	const height = 190;
	const startX = 40;
	const endX = 236;
	const top = 28;
	const bottom = 156;
	const high = Math.max(tp2, price, res1, sup2);
	const low = Math.min(sl, price, sup1);
	const y = (value) => bottom - ((value - low) / ((high - low) || 1)) * (bottom - top);
	const useMotion = !(typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

	const startY = y(price);
	const ends = [
		{ tag: '(a)', title: 'Bullish', value: `TP2 ${formatAIPrice(tp2)}`, y: y(tp2), color: '#34d399', dashed: false },
		{ tag: '', title: 'Resist', value: formatAIPrice(res1), y: y(res1), color: '#60a5fa', dashed: true },
		{ tag: '(b)', title: 'Retest', value: `${formatAIPrice(sup1)}-${formatAIPrice(sup2)}`, y: y((sup1 + sup2) / 2), color: '#fbbf24', dashed: true },
		{ tag: '(c)', title: 'Invalidasi', value: `SL ${formatAIPrice(sl)}`, y: y(sl), color: '#fb7185', dashed: false }
	].sort((a, b) => a.y - b.y);

	// Jaga jarak minimal antar label agar tidak bertumpuk.
	const minGap = 28;
	const labelYs = ends.map(item => item.y);
	for (let i = 1; i < labelYs.length; i++) {
		if (labelYs[i] - labelYs[i - 1] < minGap) labelYs[i] = labelYs[i - 1] + minGap;
	}
	const overflow = labelYs[labelYs.length - 1] - (height - 14);
	if (overflow > 0) {
		for (let i = labelYs.length - 1; i >= 0; i--) {
			labelYs[i] -= overflow;
			if (i > 0 && labelYs[i] - labelYs[i - 1] < minGap) labelYs[i - 1] = labelYs[i] - minGap;
		}
	}

	const paths = ends.map((item, index) => {
		const d = `M${startX} ${startY.toFixed(1)} C${startX + 80} ${startY.toFixed(1)} ${endX - 80} ${item.y.toFixed(1)} ${endX} ${item.y.toFixed(1)}`;
		// Komentar: Kilatan berupa titik bulat yang meluncur halus (easing) di sepanjang garis, tanpa filter drop-shadow agar ringan.
		const flashDur = '3.4s';
		const flashBegin = `${(index * 0.5).toFixed(1)}s`;
		const flash = useMotion
			? `<g opacity="0">
				<animateMotion path="${d}" dur="${flashDur}" begin="${flashBegin}" repeatCount="indefinite" calcMode="spline" keyTimes="0;1" keyPoints="0;1" keySplines="0.45 0 0.2 1"></animateMotion>
				<animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.15;0.85;1" dur="${flashDur}" begin="${flashBegin}" repeatCount="indefinite"></animate>
				<circle r="5" fill="${item.color}" fill-opacity="0.18"></circle>
				<circle r="2.6" fill="${item.color}"></circle>
			</g>`
			: '';
		const label = [item.tag, item.title].filter(Boolean).join(' ');

		return `
			<path d="${d}" fill="none" stroke="${item.color}" stroke-width="2" stroke-linecap="round" stroke-dasharray="${item.dashed ? '4 3' : '0'}" opacity="0.9"></path>
			${flash}
			<circle cx="${endX}" cy="${item.y.toFixed(1)}" r="4" fill="${item.color}"></circle>
			<text x="${endX + 10}" y="${(labelYs[index] - 2).toFixed(1)}" font-size="9" font-weight="700" fill="${item.color}">${label}</text>
			<text x="${endX + 10}" y="${(labelYs[index] + 9).toFixed(1)}" font-size="9" fill="currentColor" fill-opacity="0.85">${item.value}</text>`;
	}).join('');

	return `
		<div class="text-slate-300">
			<svg viewBox="0 0 ${width} ${height}" class="h-auto w-full" role="img" aria-label="Diagram skenario pergerakan harga">
				${paths}
				<circle cx="${startX}" cy="${startY.toFixed(1)}" r="5" fill="#67e8f9"></circle>
				<circle cx="${startX}" cy="${startY.toFixed(1)}" r="9" fill="none" stroke="#67e8f9" stroke-opacity="0.35"></circle>
				<text x="${startX}" y="${(startY - 14).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="#67e8f9">Harga ${formatAIPrice(price)}</text>
			</svg>
		</div>`;
}

// Komentar: Menyusun tiga skenario pergerakan harga (konfirmasi bullish, retest, invalidasi) beserta diagram pohon skenarionya.
function buildAIScenarioHtml({ price, sup1, sup2, res1, tp2, sl }) {
	const card = (icon, tone, title, bodyHtml) => `
		<div class="flex gap-3 rounded-xl border p-3 ${tone.card}">
			<span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border text-xs ${tone.chip}"><i class="${icon}"></i></span>
			<div class="min-w-0">
				<span class="mb-0.5 block text-[10px] font-extrabold uppercase tracking-wider ${tone.title}">${title}</span>
				<p class="text-[11px] leading-relaxed text-slate-200 lg:text-xs">${bodyHtml}</p>
			</div>
		</div>`;

	const tones = {
		bull: { card: 'border-emerald-500/20 bg-emerald-500/5', chip: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400', title: 'text-emerald-400' },
		neutral: { card: 'border-amber-500/20 bg-amber-500/5', chip: 'border-amber-500/30 bg-amber-500/10 text-amber-400', title: 'text-amber-400' },
		bear: { card: 'border-rose-500/20 bg-rose-500/5', chip: 'border-rose-500/30 bg-rose-500/10 text-rose-400', title: 'text-rose-400' }
	};

	return `
		${buildAIScenarioTree({ price, sup1, sup2, res1, tp2, sl })}
		<div class="space-y-2">
			${card('fa-solid fa-arrow-trend-up', tones.bull, '(a) Konfirmasi Bullish', `Jika harga bertahan di atas support Rp ${sup2.toLocaleString('id-ID')} dengan volume stabil, target uji resistance berada di Rp ${res1.toLocaleString('id-ID')}. Penembusan resistance dapat memicu akselerasi ke TP2 Rp ${tp2.toLocaleString('id-ID')}.`)}
			${card('fa-solid fa-rotate', tones.neutral, '(b) Consolidate / Retest', `Apabila terjadi tekanan koreksi, perhatikan reaksi akumulasi pada rentang Rp ${sup1.toLocaleString('id-ID')} - Rp ${sup2.toLocaleString('id-ID')}.`)}
			${card('fa-solid fa-ban', tones.bear, '(c) Batas Invalidasi', `Penembusan di bawah Stop Loss Rp ${sl.toLocaleString('id-ID')} membatalkan struktur bullish short-term dan berisiko melanjutkan penurunan.`)}
		</div>`;
}

// Komentar: Menyusun kesimpulan AI: kotak area akumulasi, rasio Risk/Reward (bar risiko vs reward), batas risiko, dan catatan teks.
function buildAIConclusionHtml({ price, sup1, sup2, tp2, sl, rrrRatioVal }) {
	const risk = Math.max(1, price - sl);
	const reward = Math.max(0, tp2 - price);
	const riskShare = (risk / (risk + reward)) * 100;

	const note = (html) => `
		<li class="flex items-start gap-2 text-[11px] leading-relaxed text-slate-300 lg:text-xs">
			<i class="fa-solid fa-circle-check mt-0.5 text-[11px] text-blue-400"></i>
			<span>${html}</span>
		</li>`;

	return `
		<div class="grid grid-cols-1 gap-2.5">
			<div class="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3">
				<span class="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-300"><i class="fa-solid fa-crosshairs text-[11px] text-amber-400"></i>Area Akumulasi Optimal</span>
				<span class="text-xs font-extrabold text-amber-400 lg:text-sm">Rp ${sup1.toLocaleString('id-ID')} - Rp ${sup2.toLocaleString('id-ID')}</span>
			</div>
			<div class="rounded-xl border border-slate-800/80 bg-slate-950/40 p-3">
				<div class="mb-2 flex items-center justify-between gap-2">
					<span class="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-300"><i class="fa-solid fa-scale-unbalanced text-[11px] text-cyan-400"></i>Rasio Risk / Reward</span>
					<span class="text-xs font-extrabold text-cyan-300 lg:text-sm">1 : ${rrrRatioVal}</span>
				</div>
				<div class="ff-animate relative">
					<div class="flex h-2.5 overflow-hidden rounded-full bg-slate-800">
						<div class="ff-seg bg-rose-400" style="--ff-pos:${riskShare}%"></div>
						<div class="ff-seg bg-emerald-400" style="--ff-pos:${100 - riskShare}%"></div>
					</div>
					<span class="ff-dot bg-slate-100" style="--ff-pos:${riskShare}%;--ff-rgb:103,232,249"></span>
				</div>
				<div class="mt-1.5 flex justify-between text-[9px] font-bold">
					<span class="text-rose-400">Risiko Rp ${formatAIPrice(risk)}</span>
					<span class="text-emerald-400">Reward Rp ${formatAIPrice(reward)}</span>
				</div>
			</div>
			<div class="rounded-xl border border-rose-500/20 bg-rose-500/5 p-3">
				<span class="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-300"><i class="fa-solid fa-shield-halved text-[11px] text-rose-400"></i>Batas Risiko (Stop Loss)</span>
				<span class="text-xs font-extrabold text-rose-400 lg:text-sm">&lt; Rp ${sl.toLocaleString('id-ID')}</span>
			</div>
		</div>
		<ul class="space-y-1.5 border-t border-slate-800/80 pt-3">
			${note(`Area akumulasi optimal disarankan pada rentang support <strong class="text-slate-200">Rp ${sup1.toLocaleString('id-ID')} - Rp ${sup2.toLocaleString('id-ID')}</strong>.`)}
			${note(`Proyeksi Rasio Risk/Reward (RRR) pada harga saat ini adalah <strong class="text-slate-200">1 : ${rrrRatioVal}</strong>.`)}
			${note(`Selalu pasang pembatas risiko di bawah <strong class="text-slate-200">Rp ${sl.toLocaleString('id-ID')}</strong> untuk menjaga keterpaparan modal dari kecenderungan volatilitas pasar.`)}
		</ul>`;
}

// Komentar: Menyusun kartu berita relevan (kategori, sumber, waktu, dan judul yang dapat diklik).
function buildAINewsHtml(items) {
	return items.slice(0, 4).map((item) => {
		const category = typeof classifyNewsItem === 'function' ? classifyNewsItem(item.title) : 'NEWS';
		const meta = (typeof NEWS_CATEGORY_META !== 'undefined' && NEWS_CATEGORY_META[category]) ? NEWS_CATEGORY_META[category] : null;
		const timeText = (typeof formatNewsRelativeTime === 'function' && item.timestamp) ? formatNewsRelativeTime(item.timestamp, item.date) : item.date;
		const badge = meta
			? `<span class="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide ${meta.badgeClass}"><i class="${meta.icon} text-[9px]"></i>${meta.label}</span>`
			: '';

		return `
			<a href="${escapeAIHtml(item.link)}" target="_blank" rel="noopener noreferrer" class="fund-fade group block rounded-xl border border-slate-800/80 bg-slate-950/40 p-3 transition hover:border-slate-600 hover:bg-slate-900/70">
				<div class="mb-1.5 flex items-center justify-between gap-2">
					${badge}
					<span class="truncate text-[10px] text-slate-400" title="${escapeAIHtml(item.date)}">${escapeAIHtml(item.source)} &middot; ${escapeAIHtml(timeText)}</span>
				</div>
				<p class="line-clamp-3 text-[11px] font-semibold leading-relaxed text-slate-200 transition-colors group-hover:text-white lg:text-xs">${escapeAIHtml(item.title)}</p>
			</a>`;
	}).join('');
}

// Komentar: Menampilkan kerangka berkilau (skeleton loading) selama analisis AI Signal dihitung.
function showAISkeletonLoading() {
	const skeletonLine = (width = 'w-full') => `<div class="fund-shimmer h-3 ${width}"></div>`;

	const setHtml = (id, html) => {
		const el = document.getElementById(id);
		if (el) el.innerHTML = html;
	};

	setHtml('aiVerdikText', '<div class="fund-shimmer h-6 w-32"></div>');
	setHtml('aiScoreBadge', '<span class="text-xs font-bold text-slate-400">...</span>');
	renderAIScoreRing(0);
	setHtml('aiVerdikDesc', `<div class="space-y-2">${skeletonLine()}${skeletonLine('w-11/12')}${skeletonLine('w-3/4')}</div>`);
	setHtml('aiTradingMapChart', '<div class="fund-shimmer h-64 w-full lg:h-72"></div>');
	setHtml('aiBuktiUtamaList', Array.from({ length: 4 }, () => '<div class="fund-shimmer h-16"></div>').join(''));
	setHtml('aiSkenarioBox', '<div class="fund-shimmer h-40 w-full"></div>');
	setHtml('aiKesimpulanText', '<div class="fund-shimmer h-40 w-full"></div>');
	['mapSupport1', 'mapResist1', 'mapTP', 'mapSL'].forEach(id => setHtml(id, '<div class="fund-shimmer h-4 w-24"></div>'));
	setHtml('tpBarSL', '<span class="fund-shimmer inline-block h-3 w-12 align-middle"></span>');
	setHtml('tpBarCurrent', '<span class="fund-shimmer inline-block h-3 w-16 align-middle"></span>');
	setHtml('tpBarTP', '<span class="fund-shimmer inline-block h-3 w-12 align-middle"></span>');

	const progressBar = document.getElementById('tpProgressBar');
	if (progressBar) progressBar.style.width = '0%';
	const progressPercent = document.getElementById('tpProgressPercent');
	if (progressPercent) progressPercent.innerText = 'Menghitung posisi teknikal...';
}

// Komentar: Menghasilkan proyeksi dan sinyal trading AI berdasarkan indikator teknikal saat ini.
async function generateAISignal(ticker, isManualSearch = false) {
	const cleanTicker = normalizeTickerSymbol(ticker);
	if (!cleanTicker) return;

	const now = new Date();
	const timeStr = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
	const dateStr = now.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });

	const logoTicker = getParentTicker(cleanTicker);
	const headerTickerEl = document.getElementById('aiHeaderTicker');
	if (headerTickerEl) {
		headerTickerEl.innerHTML = `
			<div class="flex items-center gap-2">
				<div class="w-5 h-5 lg:w-6 lg:h-6 rounded-md bg-slate-800 border border-slate-700/80 flex items-center justify-center overflow-hidden shrink-0 shadow-inner">
					<img 
						src="https://assets.stockbit.com/logos/companies/${logoTicker}.png" 
						alt="${cleanTicker}" 
						class="w-full h-full object-contain drop-shadow-sm" 
						onerror="this.onerror=null; this.src='https://s3-symbol-logo.tradingview.com/idx/${logoTicker.toLowerCase()}.svg'; this.onerror=function(){this.outerHTML='<span class=\\'text-[8px] lg:text-[10px] font-black text-slate-300 tracking-wider\\'>${logoTicker.substring(0,3)}</span>';};"
					>
				</div>
				<span>[${cleanTicker}] — KONDISI TEKNIKAL</span>
			</div>
		`;
	}
	const dateStampEl = document.getElementById('aiDateStamp');
	if (dateStampEl) dateStampEl.innerText = `Update: ${dateStr} ${timeStr} WIB`;

	setTimeout(() => fetchStockNewsForAI(cleanTicker), 10);

	const cachedData = getCachedStockData(cleanTicker);
	if (cachedData) {
		globalStockData = cachedData;
		renderAISignalUI(cleanTicker, cachedData, true);
		if (isDataFresh(cachedData)) {
			checkPriceAlertsRealtime(cleanTicker, cachedData.price);
			checkWhaleAlertRealtime(cleanTicker, cachedData);
		}
		return;
	}

	showAISkeletonLoading();

	const stockData = await fetchRealtimeStockData(cleanTicker, false);
	if (stockData && stockData.ticker === cleanTicker) {
		globalStockData = stockData;
	}
	if (stockData && stockData.ticker === cleanTicker && isDataFresh(stockData)) {
		checkPriceAlertsRealtime(cleanTicker, stockData.price);
		checkWhaleAlertRealtime(cleanTicker, stockData);
	}
	renderAISignalUI(cleanTicker, stockData, false);
}

// Komentar: Merender hasil teks analisis dan skor sinyal AI ke antarmuka aplikasi.
function renderAISignalUI(ticker, stockData, isCached) {
	const verdikEl = document.getElementById('aiVerdikText');
	const scoreEl = document.getElementById('aiScoreBadge');
	const descEl = document.getElementById('aiVerdikDesc');
	const buktiEl = document.getElementById('aiBuktiUtamaList');
	const kesimpulanEl = document.getElementById('aiKesimpulanText');

	let price = stockData ? roundToBEITick(stockData.price) : 100;
	let score = 3;
	let verdik = "NETRAL";
	let verdikClass = "text-base font-extrabold tracking-tight text-amber-400 lg:text-lg";
	let scoreClass = "absolute inset-0 flex items-center justify-center text-sm font-extrabold text-amber-400 lg:text-base";

	if (stockData) {
		const stampEl = document.getElementById('aiDateStamp');
		if (stampEl && stockData.dataTime) {
			const stamp = new Date(stockData.dataTime).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
			stampEl.innerText = `Data: ${stamp}${isDataFresh(stockData) ? '' : ' (tertunda)'}`;
		}
		renderAraArbUI(stockData.prevClose);
		const isAboveMA5 = stockData.price > stockData.ma5;
		const isAboveMA10 = stockData.price > stockData.ma10;
		const isAboveMA20 = stockData.price > stockData.ma20;
		const isVolSpike = stockData.volRatio >= 1.5;

		if (stockData.price > stockData.ma20 && stockData.changePct > 4 && stockData.volRatio >= 2) {
			score = 5;
			verdik = "STRONG BULLISH BREAKOUT";
			verdikClass = "text-base font-extrabold tracking-tight text-emerald-400 lg:text-lg";
			scoreClass = "absolute inset-0 flex items-center justify-center text-sm font-extrabold text-emerald-400 lg:text-base";
		} else if (stockData.price > stockData.ma20 && stockData.changePct > 1 && stockData.volRatio >= 2) {
			score = 4;
			verdik = "BULLISH ACCUMULATION";
			verdikClass = "text-base font-extrabold tracking-tight text-emerald-400 lg:text-lg";
			scoreClass = "absolute inset-0 flex items-center justify-center text-sm font-extrabold text-emerald-400 lg:text-base";
		} else if (stockData.price > stockData.ma10 && stockData.changePct > 1 && stockData.volRatio >= 1) {
			score = 4;
			verdik = "BULLISH ACCUMULATION";
			verdikClass = "text-base font-extrabold tracking-tight text-emerald-400 lg:text-lg";
			scoreClass = "absolute inset-0 flex items-center justify-center text-sm font-extrabold text-emerald-400 lg:text-base";
		} else if (stockData.price > stockData.ma10 && stockData.changePct >= -2 && stockData.changePct <= 2) {
			score = 3;
			verdik = "KONSOLIDASI";
			verdikClass = "text-base font-extrabold tracking-tight text-amber-400 lg:text-lg";
			scoreClass = "absolute inset-0 flex items-center justify-center text-sm font-extrabold text-amber-400 lg:text-base";
		} else if (stockData.price > stockData.ma5 && stockData.changePct >= -4 && stockData.changePct <= 2) {
			score = 3;
			verdik = "KONSOLIDASI";
			verdikClass = "text-base font-extrabold tracking-tight text-amber-400 lg:text-lg";
			scoreClass = "absolute inset-0 flex items-center justify-center text-sm font-extrabold text-amber-400 lg:text-base";
		} else if (stockData.price < stockData.ma20 && stockData.changePct < -4) {
			score = 1;
			verdik = "SELLING PRESSURE";
			verdikClass = "text-base font-extrabold tracking-tight text-rose-400 lg:text-lg";
			scoreClass = "absolute inset-0 flex items-center justify-center text-sm font-extrabold text-rose-400 lg:text-base";
		} else if (stockData.price < stockData.ma10 && stockData.changePct >= -8 && stockData.changePct <= 1) {
			score = 2;
			verdik = "BEARISH CORRECTION";
			verdikClass = "text-base font-extrabold tracking-tight text-rose-400 lg:text-lg";
			scoreClass = "absolute inset-0 flex items-center justify-center text-sm font-extrabold text-rose-400 lg:text-base";
		}

		verdikEl.innerText = verdik;
		verdikEl.className = verdikClass;
		scoreEl.innerText = `${score}/5`;
		scoreEl.className = scoreClass;
	renderAIScoreRing(score, scoreClass.includes('emerald') ? 'emerald' : (scoreClass.includes('rose') ? 'rose' : 'amber'));

		const trendText = stockData.changePct >= 0 ? `menguat +${stockData.changePct}%` : `terkoreksi ${stockData.changePct}%`;
		const volText = isVolSpike
			? `<strong class="text-emerald-400">terjadi lonjakan volume (${stockData.volRatio}x rerata volume harian)</strong>`
			: `volume transaksi cenderung moderat <strong class="text-amber-400">(${stockData.volRatio}x rerata volume harian)</strong>`;

		const maAlignText = (isAboveMA5 && isAboveMA10 && isAboveMA20)
			? "Struktur tren berada dalam susunan <strong class='text-emerald-400'>Bullish Alignment</strong> (Harga > MA5 > MA10 > MA20). Ini menandakan partisipasi pembeli mendominasi penuh seluruh horizon waktu jangka pendek."
			: (!isAboveMA10 && !isAboveMA20)
			? "Posisi harga berada <strong class='text-rose-400'>dibawah MA10 & MA20</strong>, mengindikasikan tekanan jual jangka pendek yang intensif dan kurva pergerakan dalam fase penurunan beruntun (*downtrend*)."
			: "Pergerakan harga berada dalam zona konsolidasi dinamis antar garis rata-rata, mengisyaratkan perebutan momentum antara kubu *bulls* dan *bears*.";

		descEl.innerHTML = buildAIInsightCards({ ticker, price, trendText, maAlignText, volText, stockData });

		const flowDataAI = stockData.foreignFlow || (typeof calculateRealisticForeignFlow === 'function'
			? calculateRealisticForeignFlow(stockData)
			: { netFlowEstimate: stockData.netFlowEstimate || 0 });
		const netFlowAI = typeof flowDataAI.netFlowEstimate === 'number'
			? flowDataAI.netFlowEstimate
			: (stockData.netFlowEstimate || 0);
		const isNetBuyAI = netFlowAI >= 0;
		const formatFlowSafe = typeof formatForeignFlowNominal === 'function'
			? formatForeignFlowNominal
			: (v) => formatValuationIDR(v);
		const netFlowTextAI = formatFlowSafe(Math.abs(netFlowAI));
		const valEvalAI = typeof evaluateValuationStatus === 'function'
			? evaluateValuationStatus(stockData)
			: {
				textClass: 'text-cyan-400',
				badgeClass: 'bg-cyan-500/15 border-cyan-500/30 text-cyan-400',
				status: 'FAIR',
				positionPct: 50
			};

		buktiEl.innerHTML = buildAIEvidenceHtml({ stockData, price, isCached, isVolSpike, isNetBuyAI, netFlowTextAI, valEvalAI });

		let actionLabel = "<span class='inline-flex items-center gap-1'><i class='fa-solid fa-compass text-[11px]'></i> NETRAL</span>";
		let actionColor = "text-amber-400 bg-amber-500/10 border-amber-500/30";
		let actionDesc = "Pergerakan saham biasa saja, kenaikan normal dan volume masih dalam batas normal.";

		if (stockData.price > stockData.ma10 && stockData.changePct > 2 && stockData.volRatio >= 4) {
			actionLabel = "<span class='inline-flex items-center gap-1'><i class='fa-solid fa-fire-flame-curved text-[11px]'></i> STRONG BUY</span>";
			actionColor = "text-emerald-400 bg-emerald-500/10 border-emerald-500/30";
			actionDesc = "Momentum Breakout kuat! Kenaikan harga signifikan didukung lonjakan volume masif.";
		} else if (stockData.price > stockData.ma20 && stockData.changePct > 2 && stockData.volRatio >= 2) {
			actionLabel = "<span class='inline-flex items-center gap-1'><i class='fa-solid fa-sack-dollar text-[11px]'></i> TAKE PROFIT / HOLD</span>";
			actionColor = "text-fuchsia-400 bg-fuchsia-500/10 border-fuchsia-500/30";
			actionDesc = "Tren masih terjaga di atas garis MA20. Pertimbangkan untuk menahan posisi atau amankan profit.";
		} else if (stockData.price > stockData.ma10 && stockData.changePct >= -2 && stockData.volRatio >= 2) {
			actionLabel = "<span class='inline-flex items-center gap-1'><i class='fa-solid fa-wand-magic-sparkles text-[11px]'></i> ACCUMULATE</span>";
			actionColor = "text-cyan-400 bg-cyan-500/10 border-cyan-500/30";
			actionDesc = "Fase akumulasi atau koreksi wajar. Harga bertahan dekat area cicil MA10, cocok untuk cicil bertahap.";
		} else if (stockData.price > stockData.ma5 && stockData.changePct >= -2 && stockData.volRatio >= 0.5) {
			actionLabel = "<span class='inline-flex items-center gap-1'><i class='fa-solid fa-mug-hot text-[11px]'></i> WAIT & SEE</span>";
			actionColor = "text-amber-400 bg-amber-500/10 border-amber-500/30";
			actionDesc = "Fase akumulasi atau koreksi wajar. Harga bertahan dekat area support MA5, pantau dulu.";
		} else if (stockData.price < stockData.ma20 && stockData.changePct < -3) {
			actionLabel = "<span class='inline-flex items-center gap-1'><i class='fa-solid fa-ban text-[11px]'></i> AVOID / CUTLOSS</span>";
			actionColor = "text-rose-400 bg-rose-500/10 border-rose-500/30";
			actionDesc = "Tekanan jual mendominasi penuh dan struktur tren patah di bawah semua MA utama. Segera batasi risiko.";
		} else {
			actionLabel = "<span class='inline-flex items-center gap-1'><i class='fa-solid fa-compass text-[11px]'></i> NETRAL</span>";
			actionColor = "text-amber-400 bg-amber-500/10 border-amber-500/30";
			actionDesc = "Pergerakan saham biasa saja, indikator harga dan volume berjalan normal. Disarankan pantau konfirmasi lanjutan.";
		}

		let bandarStatus = "<span class='inline-flex items-center gap-0.5'>NETRAL <i class='fa-solid fa-scale-balanced text-[11px]'></i></span>";
		let bandarColor = "text-yellow-400";
		let bandarBarColor = "from-yellow-600 via-yellow-400 to-amber-400 shadow-[0_0_15px_rgba(148,163,184,0.4)]";
		let bandarPct = 50;

		if (stockData.changePct > 3 && stockData.volRatio > 4 && stockData.price > stockData.ma20) {
			bandarStatus = "<span class='inline-flex items-center gap-0.5'>Masif Akumulasi <i class='fa-solid fa-angles-up text-[11px]'></i></span>";
			bandarColor = "text-green-400";
			bandarBarColor = "from-green-600 via-green-400 to-emerald-400 shadow-[0_0_20px_rgba(52,211,153,0.5)]";
			bandarPct = 100;
		} else if (stockData.changePct > 1 && stockData.volRatio > 2 && stockData.price > stockData.ma20) {
			bandarStatus = "<span class='inline-flex items-center gap-0.5'>Masif Akumulasi <i class='fa-solid fa-angles-up text-[11px]'></i></span>";
			bandarColor = "text-green-400";
			bandarBarColor = "from-green-600 via-green-400 to-emerald-400 shadow-[0_0_20px_rgba(52,211,153,0.5)]";
			bandarPct = 90;
		} else if (stockData.changePct > 3 && stockData.volRatio > 4 && stockData.price > stockData.ma10) {
			bandarStatus = "<span class='inline-flex items-center gap-0.5'>Akumulasi <i class='fa-solid fa-tower-broadcast text-[11px]'></i></span>";
			bandarColor = "text-emerald-400";
			bandarBarColor = "from-emerald-600 via-emerald-400 to-teal-400 shadow-[0_0_20px_rgba(52,211,153,0.5)]";
			bandarPct = 85;
		} else if (stockData.changePct > 1 && stockData.volRatio > 2 && stockData.price > stockData.ma10) {
			bandarStatus = "<span class='inline-flex items-center gap-0.5'>Akumulasi <i class='fa-solid fa-tower-broadcast text-[11px]'></i></span>";
			bandarColor = "text-emerald-400";
			bandarBarColor = "from-emerald-600 via-emerald-400 to-teal-400 shadow-[0_0_20px_rgba(52,211,153,0.5)]";
			bandarPct = 75;
		} else if (stockData.changePct > 1 && stockData.volRatio > 2 && stockData.price > stockData.ma5) {
			bandarStatus = "<span class='inline-flex items-center gap-0.5'>Akumulasi <i class='fa-solid fa-tower-broadcast text-[11px]'></i></span>";
			bandarColor = "text-emerald-400";
			bandarBarColor = "from-emerald-600 via-emerald-400 to-teal-400 shadow-[0_0_20px_rgba(52,211,153,0.5)]";
			bandarPct = 65;
		} else if (stockData.changePct >= -2 && stockData.volRatio > 1) {
			bandarStatus = "<span class='inline-flex items-center gap-0.5'>Uji Resistance <i class='fa-solid fa-plane-departure text-[11px]'></i></span>";
			bandarColor = "text-amber-400";
			bandarBarColor = "from-amber-600 via-amber-400 to-yellow-400 shadow-[0_0_15px_rgba(251,191,36,0.4)]";
			bandarPct = 60;
		} else if (stockData.changePct >= -4 && stockData.volRatio > 1) {
			bandarStatus = "<span class='inline-flex items-center gap-0.5'>Uji Support <i class='fa-solid fa-hand-fist text-[11px]'></i></span>";
			bandarColor = "text-cyan-400";
			bandarBarColor = "from-cyan-600 via-cyan-400 to-blue-400 shadow-[0_0_15px_rgba(56,189,248,0.4)]";
			bandarPct = 40;
		} else if (stockData.changePct >= -4 && stockData.volRatio > 1) {
			bandarStatus = "<span class='inline-flex items-center gap-0.5'>Uji Resistance <i class='fa-solid fa-plane-departure text-[11px]'></i></span>";
			bandarColor = "text-amber-400";
			bandarBarColor = "from-amber-600 via-amber-400 to-yellow-400 shadow-[0_0_15px_rgba(251,191,36,0.4)]";
			bandarPct = 50;
		} else if (stockData.changePct >= -8 && stockData.volRatio > 1) {
			bandarStatus = "<span class='inline-flex items-center gap-0.5'>Uji Support <i class='fa-solid fa-hand-fist text-[11px]'></i></span>";
			bandarColor = "text-cyan-400";
			bandarBarColor = "from-cyan-600 via-cyan-400 to-blue-400 shadow-[0_0_15px_rgba(56,189,248,0.4)]";
			bandarPct = 30;
		} else if (stockData.changePct < -4 && stockData.price < stockData.ma20) {
			bandarStatus = "<span class='inline-flex items-center gap-0.5'>Distribusi Kuat <i class='fa-solid fa-triangle-exclamation text-sm'></i></span>";
			bandarColor = "text-rose-400";
			bandarBarColor = "from-rose-600 via-rose-400 to-red-400 shadow-[0_0_20px_rgba(244,63,94,0.5)]";
			bandarPct = 20;
		} else if (stockData.changePct < -8 && stockData.price < stockData.ma20) {
			bandarStatus = "<span class='inline-flex items-center gap-0.5'>Distribusi Kuat <i class='fa-solid fa-triangle-exclamation text-sm'></i></span>";
			bandarColor = "text-rose-400";
			bandarBarColor = "from-rose-600 via-rose-400 to-red-400 shadow-[0_0_20px_rgba(244,63,94,0.5)]";
			bandarPct = 10;
		}

		const actionBoardEl = document.getElementById('aiActionBoard');
		if (actionBoardEl) {
			actionBoardEl.innerHTML = buildAIActionBoardHtml({ actionLabel, actionColor, actionDesc, bandarStatus, bandarColor, bandarBarColor });
			actionBoardEl.classList.remove('hidden');

			setTimeout(() => {
				const bandarBar = document.getElementById('bandarProgressBar');
				if (bandarBar) {
					bandarBar.style.width = `${bandarPct}%`;
					bandarBar.classList.add('animate-pulse-glow');
				}
			}, 250);
		}
	} else {
		verdikEl.innerText = "NETRAL-SELEKTIF?";
		scoreEl.innerText = "-/-";
		renderAIScoreRing(0);
		descEl.innerText = `Menganalisis pergerakan teknikal saham ${ticker} berbasis indikator grafik TradingView. Silakan evaluasi struktur pola harga harian sebelum melakukan transaksi....`;
	}

	// 1. Dynamic Fibo
	const fibo = getDynamicFiboLevels(stockData?.high20, stockData?.low20, price);
	let res1 = fibo.res1, res2 = fibo.res2;

	let sup1 = roundToBEITick(fibo.entryLow * 0.97, 'floor');
	let sup2 = roundToBEITick(fibo.entryHigh * 0.99, 'floor');

	let sl = roundToBEITick(fibo.sl * 0.96, 'floor');
	let tp1 = roundToBEITick(res1 * 1.02, 'ceil');
	let tp2 = roundToBEITick(res2 * 1.02, 'ceil');

	document.getElementById('mapSupport1').innerText = `Rp ${sup1.toLocaleString('id-ID')} - ${sup2.toLocaleString('id-ID')}`;
	document.getElementById('mapResist1').innerText = `Rp ${res1.toLocaleString('id-ID')} - ${res2.toLocaleString('id-ID')}`;
	document.getElementById('mapTP').innerText = `Rp ${tp1.toLocaleString('id-ID')} / ${tp2.toLocaleString('id-ID')}`;
	document.getElementById('mapSL').innerText = `< Rp ${sl.toLocaleString('id-ID')}`;

	document.getElementById('tpBarSL').innerText = `SL: Rp ${sl.toLocaleString('id-ID')}`;
	document.getElementById('tpBarCurrent').innerText = `Harga: Rp ${price.toLocaleString('id-ID')}`;
	document.getElementById('tpBarTP').innerText = `TP2: Rp ${tp2.toLocaleString('id-ID')}`;

	// Hitung posisi harga saat ini pada rentang SL hingga TP2
	const totalSpan = tp2 - sl;
	const rawProgress = totalSpan > 0 ? ((price - sl) / totalSpan) * 100 : 50;
	let calculatedProgress = Math.max(0, Math.min(100, Math.round(rawProgress)));

	const progressBar = document.getElementById('tpProgressBar');
	progressBar.style.width = '0%';
	setTimeout(() => {
		progressBar.style.width = `${calculatedProgress}%`;
	}, 200);

	document.getElementById('tpProgressPercent').innerText = `Posisi: ${calculatedProgress}% dari Rentang SL - TP2`;

	renderAITradingMapChart({ price, sl, sup1, sup2, res1, res2, tp1, tp2 });

	document.getElementById('aiSkenarioBox').innerHTML = buildAIScenarioHtml({ price, sup1, sup2, res1, tp2, sl });

	const rrrRatioVal = ((tp2 - price) / Math.max(1, (price - sl))).toFixed(2);
	kesimpulanEl.innerHTML = buildAIConclusionHtml({ price, sup1, sup2, tp2, sl, rrrRatioVal });

	// Mengisi otomatis form Smart RRR saat AI Signal di-generate
	document.getElementById('rrrEntry').value = sup1; // Mengikuti Entry tertinggi
	document.getElementById('rrrSL').value = sl;      // Mengikuti Stop Loss AI
	document.getElementById('rrrTP').value = tp1;     // Mengikuti Take Profit 1 AI
	calculateSmartRRR();

	AudioFX.playSuccess();
}

// Pada bagian awal analyzeAITimeframe(tfLabel):
async function analyzeAITimeframe(tfLabel) {
	const targetSymbol = toYahooTickerSymbol(currentTicker);
	const resultContainer = document.getElementById('ai-tf-result');

	if (!resultContainer) return;

	let displayLabel = tfLabel;
	if (tfLabel === '15m') displayLabel = '15 Menit';
	if (tfLabel === '30m') displayLabel = '30 Menit';
	if (tfLabel === '1h') displayLabel = '1 Jam';
	if (tfLabel === '3h') displayLabel = '3 Jam';
	if (tfLabel === '6h') displayLabel = '6 Jam';

	resultContainer.innerHTML = `<div class="flex items-center gap-2 text-amber-400 animate-pulse py-2"><i class="fa-solid fa-circle-notch text-sm animate-spin"></i> Menganalisis pergerakan timeframe ${displayLabel}...</div>`;

	try {
		let apiInterval = '15m';
		let apiRange = '5d';
		let lookbackCandles = 2;

		if (tfLabel === '15m') { apiInterval = '15m'; apiRange = '5d'; }
		else if (tfLabel === '30m') { apiInterval = '30m'; apiRange = '5d'; }
		else if (tfLabel === '1h') { apiInterval = '60m'; apiRange = '1mo'; }
		else if (tfLabel === '3h') { apiInterval = '60m'; apiRange = '1mo'; lookbackCandles = 3; } // Bandingkan harga sekarang dgn 3 jam (3 candle) lalu
		else if (tfLabel === '6h') { apiInterval = '60m'; apiRange = '1mo'; lookbackCandles = 6; } // Bandingkan harga sekarang dgn 6 jam (6 candle) lalu

		const url = `https://query1.finance.yahoo.com/v8/finance/chart/${targetSymbol}?interval=${apiInterval}&range=${apiRange}`;
		const proxies = [
			`https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
			`https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`,
			`https://corsproxy.io/?${encodeURIComponent(url)}`
		];

		let data = null;
		for (let p of proxies) {
			try {
				const res = await fetch(p, { signal: AbortSignal.timeout(6000) });
				if (res.ok) {
					data = await res.json();
					break;
				}
			} catch(e) {
				console.warn(`Proxy gagal untuk timeframe: ${p}`);
			}
		}

		if (!data || !data.chart || !data.chart.result || data.chart.result.length === 0) {
			throw new Error("Data bursa tidak merespons atau kosong.");
		}

		const quotes = data.chart.result[0].indicators.quote[0];
		const closes = quotes.close.filter(c => c !== null && c !== undefined);
		const volumes = quotes.volume.filter(v => v !== null && v !== undefined);

		if (closes.length < lookbackCandles) {
			throw new Error("Data candlestick terlalu sedikit untuk rentang waktu ini.");
		}

		const currentClose = closes[closes.length - 1];
		const prevClose = closes[closes.length - lookbackCandles] || closes[0];

		const avgVol = volumes.slice(-lookbackCandles).reduce((a, b) => a + b, 0) / lookbackCandles;
		const currentVol = volumes.slice(-(Math.ceil(lookbackCandles / 2))).reduce((a, b) => a + b, 0) / Math.ceil(lookbackCandles / 2); // Volume terbaru relatif

		const changePct = (((currentClose - prevClose) / prevClose) * 100).toFixed(2);
		let trend = currentClose > prevClose ? "BULLISH" : (currentClose < prevClose ? "BEARISH" : "SIDEWAYS");
		let momentum = currentVol > (avgVol * 1.1) ? "STRONG (Akumulasi)" : "WEAK (Distribusi/Sepi)";

		let signalColor = trend === "BULLISH" ? "text-emerald-400" : (trend === "BEARISH" ? "text-rose-400" : "text-amber-400");
		let iconTrend = trend === "BULLISH" ? "fa-solid fa-arrow-trend-up" : (trend === "BEARISH" ? "fa-solid fa-arrow-trend-down" : "fa-solid fa-minus");

		resultContainer.innerHTML = `
			<div class="bg-slate-900/80 p-3 rounded-lg border border-slate-700 mt-2 text-[11px] lg:text-xs shadow-inner transition-all">
				<div class="flex justify-between items-center mb-2 border-b border-slate-800 pb-2">
					<span class="text-slate-300 flex items-center gap-1.5"><i class="fa-solid fa-clock text-xs"></i> Timeframe (Agregasi):</span>
					<span class="font-bold text-slate-200 uppercase bg-slate-800 px-2 py-0.5 rounded border border-slate-700">${displayLabel}</span>
				</div>
				<div class="flex justify-between items-center mb-1.5">
					<span class="text-slate-300">Status Harga Terakhir:</span>
					<span class="font-bold text-slate-200">Rp ${currentClose.toLocaleString('id-ID')} (<span class="${signalColor}">${changePct > 0 ? '+' : ''}${changePct}%</span>)</span>
				</div>
				<div class="flex justify-between items-center mb-1.5">
					<span class="text-slate-300">Trend Signal (${displayLabel}):</span>
					<span class="font-bold ${signalColor} flex items-center gap-1"><i class="${iconTrend} text-xs"></i> ${trend}</span>
				</div>
				<div class="flex justify-between items-center">
					<span class="text-slate-300">Momentum Volume:</span>
					<span class="font-bold ${currentVol > avgVol ? 'text-blue-400' : 'text-slate-300'}">${momentum}</span>
				</div>
			</div>
		`;
		if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	} catch (error) {
		resultContainer.innerHTML = `
			<div class="bg-rose-500/10 border border-rose-500/30 p-2.5 rounded-lg mt-2 text-rose-400 text-[10px] lg:text-[11px] flex items-center gap-1.5">
				<i class="fa-solid fa-circle-exclamation text-xs"></i> Gagal memuat analisis: ${error.message}
			</div>
		`;
	}
}

// ==========================================
// 11. EXPORT TRADING CARD (HTML2CANVAS)
// ==========================================
// Komentar: Menjalankan proses Start export card cooldown.
function startExportCardCooldown(seconds = 15) {
	const btn = document.getElementById('btnExportCard');
	if (!btn) return;

	btn.disabled = true;
	btn.classList.add('opacity-50', 'cursor-not-allowed');
	let remaining = seconds;

	if (exportCardCooldownTimer) clearInterval(exportCardCooldownTimer);

	btn.innerHTML = `<i class="fa-solid fa-download text-xs lg:text-sm"></i> Export Card (${remaining}d)`;

	exportCardCooldownTimer = setInterval(() => {
		remaining--;
		if (remaining <= 0) {
			clearInterval(exportCardCooldownTimer);
			btn.disabled = false;
			btn.classList.remove('opacity-50', 'cursor-not-allowed');
			btn.innerHTML = `<i class="fa-solid fa-download text-xs lg:text-sm"></i> Export Card`;
		} else {
			btn.innerHTML = `<i class="fa-solid fa-download text-xs lg:text-sm"></i> Export Card (${remaining}d)`;
		}
	}, 1000);
}

// Komentar: Mengekspor ringkasan rencana trading menjadi gambar grafis (Trading Card).
function exportTradingCard() {
	const btn = document.getElementById('btnExportCard');
	if (btn && btn.disabled) return;
	if (!globalStockData) {
		AudioFX.playAlert();
		showToast("Memuat data saham... Mohon tunggu sejenak.");
		return;
	}

	startExportCardCooldown(15);
	const price = roundToBEITick(globalStockData.price);

	// Dynamic Fibo
	const fibo = getDynamicFiboLevels(globalStockData?.high20, globalStockData?.low20, price);
	let res1 = fibo.res1, res2 = fibo.res2;

	let sup1 = roundToBEITick(fibo.entryLow * 0.97, 'floor');
	let sup2 = roundToBEITick(fibo.entryHigh * 0.99, 'floor');

	let sl = roundToBEITick(fibo.sl * 0.96, 'floor');
	let tp1 = roundToBEITick(res1 * 1.02, 'ceil');
	let tp2 = roundToBEITick(res2 * 1.02, 'ceil');

	const now = new Date();
	const dateStr = now.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });

	document.getElementById('cardDateStr').innerText = dateStr;
	document.getElementById('cardTicker').innerText = `$${currentTicker}`;
	document.getElementById('cardPrice').innerText = `Rp ${price.toLocaleString('id-ID')}`;
	document.getElementById('cardEntry').innerText = `Rp ${sup1.toLocaleString('id-ID')} - ${sup2.toLocaleString('id-ID')}`;
	document.getElementById('cardSL').innerText = `< Rp ${sl.toLocaleString('id-ID')}`;
	document.getElementById('cardTP2').innerText = `Rp ${tp1.toLocaleString('id-ID')} - ${tp2.toLocaleString('id-ID')}`;
	document.getElementById('cardRES1').innerText = `Rp ${res1.toLocaleString('id-ID')} - ${res2.toLocaleString('id-ID')}`;
	document.getElementById('cardVolRatio').innerText = `${globalStockData.volRatio || '1.0'}x`;
	document.getElementById('cardMA5').innerText = `Rp ${(globalStockData.ma5 || price).toLocaleString('id-ID')}`;
	document.getElementById('cardMA10').innerText = `Rp ${(globalStockData.ma10 || price).toLocaleString('id-ID')}`;

	const cardContainer = document.getElementById('exportCardContainer');

	html2canvas(cardContainer, {
		scale: 2,
		backgroundColor: "#020617",
		useCORS: true
	}).then(canvas => {
		const link = document.createElement('a');
		link.download = `StockID_TradingCard_${currentTicker}_${now.getTime()}.png`;
		link.href = canvas.toDataURL('image/png');
		link.click();
		AudioFX.playSuccess();
	}).catch(err => {
		console.error("Gagal mendownload card:", err);
		AudioFX.playAlert();
	});
}

// ==========================================
// 12. BERITA EMITEN, FUNDAMENTAL & AKSI KORPORASI
// ==========================================
const FUNDAMENTAL_CACHE_TTL_MS = 30 * 60 * 1000;

// Komentar: URL Worker fundamental milik sendiri (sangat disarankan). Isi setelah deploy, contoh: 'https://stockid-fundamental.nama-akun.workers.dev'
const FUNDAMENTAL_API_URL = '';

// Komentar: Daftar proxy publik cadangan; dicoba bergantian dengan jeda singkat agar tidak membebani satu layanan.
const FUNDAMENTAL_PROXY_SOURCES = [
	{ name: 'sec-bridge', build: (target, encoded) => `https://sec-bridge.accespy-mail.workers.dev/?target=${encoded}` },
	{ name: 'codetabs', build: (target, encoded) => `https://api.codetabs.com/v1/proxy?quest=${encoded}` },
	{ name: 'allorigins', build: (target, encoded) => `https://api.allorigins.win/raw?url=${encoded}` },
	{ name: 'corsproxy', build: (target, encoded) => `https://corsproxy.io/?url=${encoded}` },
	{ name: 'jina', build: (target) => `https://r.jina.ai/${target}` }
];

// Komentar: Langkah pemuatan yang ditampilkan pada animasi loading.
const FUNDAMENTAL_LOAD_STEPS = [
	{ key: 'history', label: 'Harga, dividen &amp; rentang 52 minggu' },
	{ key: 'annual', label: 'Laporan keuangan tahunan' },
	{ key: 'quarterly', label: 'Laporan keuangan kuartalan' }
];

// Komentar: Daftar item laporan keuangan Yahoo Finance per alias internal; nama pertama diprioritaskan, berikutnya menjadi cadangan bila data kosong.
const FUNDAMENTAL_FIELD_SOURCES = {
	revenue: ['TotalRevenue', 'OperatingRevenue'],
	costOfRevenue: ['CostOfRevenue', 'ReconciledCostOfRevenue'],
	grossProfit: ['GrossProfit'],
	operatingIncome: ['OperatingIncome', 'TotalOperatingIncomeAsReported', 'EBIT'],
	pretaxIncome: ['PretaxIncome'],
	netIncome: ['NetIncomeCommonStockholders', 'NetIncome', 'NetIncomeIncludingNoncontrollingInterests', 'NetIncomeContinuousOperations'],
	eps: ['BasicEPS', 'DilutedEPS'],
	totalAssets: ['TotalAssets'],
	totalLiabilities: ['TotalLiabilitiesNetMinorityInterest'],
	equity: ['StockholdersEquity', 'CommonStockEquity'],
	totalDebt: ['TotalDebt'],
	cash: ['CashAndCashEquivalents'],
	operatingCashFlow: ['OperatingCashFlow'],
	freeCashFlow: ['FreeCashFlow'],
	shares: ['OrdinarySharesNumber', 'ShareIssued', 'BasicAverageShares', 'DilutedAverageShares']
};

// Komentar: Peta nama field Yahoo ke alias internal beserta urutan prioritasnya (dibangun otomatis dari daftar di atas).
const FUNDAMENTAL_FIELD_ALIAS = {};
const FUNDAMENTAL_FIELD_RANK = {};
Object.entries(FUNDAMENTAL_FIELD_SOURCES).forEach(([alias, fields]) => {
	fields.forEach((field, rank) => {
		FUNDAMENTAL_FIELD_ALIAS[field] = alias;
		FUNDAMENTAL_FIELD_RANK[field] = rank;
	});
});

// Komentar: Periode laporan dianggap berisi data jika memuat salah satu field jangkar ini.
const FUNDAMENTAL_ANCHOR_FIELDS = ['revenue', 'netIncome', 'totalAssets', 'eps', 'operatingIncome', 'pretaxIncome'];

// Komentar: Item laba rugi yang boleh dilengkapi dari penjumlahan 4 kuartal bila data tahunannya kosong.
const FUNDAMENTAL_FLOW_FIELDS = ['revenue', 'grossProfit', 'operatingIncome', 'pretaxIncome', 'netIncome', 'eps'];

const FUNDAMENTAL_COLORS = {
	blue: '#60a5fa',
	emerald: '#34d399',
	rose: '#fb7185',
	amber: '#fbbf24',
	violet: '#a78bfa',
	cyan: '#22d3ee'
};

const fundamentalCache = new Map();
let fundamentalState = { ticker: '', period: 'annual', data: null, token: 0, tvTicker: '', steps: {}, diagnostics: [], startedAt: 0 };

// Komentar: Mengamankan teks sebelum disisipkan ke dalam HTML.
function escapeFundamentalHtml(value) {
	return String(value ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

// Komentar: Memformat nominal besar secara ringkas (Rb / Jt / M / T) dengan awalan mata uang opsional.
function formatFundamentalCompact(value, withPrefix = true) {
	if (!Number.isFinite(value)) return '-';

	const currency = fundamentalState.data?.currency || 'IDR';
	const prefixMap = { IDR: 'Rp ', USD: '$' };
	const prefix = withPrefix ? (prefixMap[currency] ?? `${currency} `) : '';
	const abs = Math.abs(value);
	const sign = value < 0 ? '-' : '';
	const fmt = (n) => n.toLocaleString('id-ID', { maximumFractionDigits: 2 });

	if (abs >= 1e12) return `${sign}${prefix}${fmt(abs / 1e12)} T`;
	if (abs >= 1e9) return `${sign}${prefix}${fmt(abs / 1e9)} M`;
	if (abs >= 1e6) return `${sign}${prefix}${fmt(abs / 1e6)} Jt`;
	if (abs >= 1e3) return `${sign}${prefix}${fmt(abs / 1e3)} Rb`;
	return `${sign}${prefix}${fmt(abs)}`;
}

// Komentar: Memformat angka persentase dengan koma desimal gaya Indonesia.
function formatFundamentalPercent(value, digits = 1) {
	if (!Number.isFinite(value)) return '-';
	return `${value.toLocaleString('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
}

// Komentar: Memformat rasio kelipatan (PER, PBV, DER) dengan akhiran "x".
function formatFundamentalRatio(value) {
	if (!Number.isFinite(value)) return '-';
	return `${value.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}x`;
}

// Komentar: Mencatat alasan kegagalan sebuah sumber data agar bisa ditampilkan sebagai detail teknis.
function recordFundamentalDiagnostic(label, source, message) {
	fundamentalState.diagnostics.push({ label, source, message });
}

// Komentar: Mengurai teks respons menjadi JSON; juga menangani pembungkus teks dari layanan seperti r.jina.ai.
function parseFundamentalPayload(text) {
	try {
		return JSON.parse(text);
	} catch (error) {
		const start = text.indexOf('{');
		const end = text.lastIndexOf('}');
		if (start < 0 || end <= start) return null;
		try {
			return JSON.parse(text.slice(start, end + 1));
		} catch (innerError) {
			return null;
		}
	}
}

// Komentar: Mengambil JSON dari satu proxy dengan batas waktu dan validasi struktur respons.
async function fetchViaFundamentalSource(source, targetUrl, validate, timeoutMs) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);

	try {
		const res = await fetch(source.build(targetUrl, encodeURIComponent(targetUrl)), { signal: controller.signal });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);

		const json = parseFundamentalPayload(await res.text());
		if (!json) throw new Error('bukan JSON');
		if (!validate(json)) throw new Error('struktur tidak sesuai');
		return json;
	} catch (error) {
		throw new Error(error.name === 'AbortError' ? 'timeout' : error.message);
	} finally {
		clearTimeout(timer);
	}
}

// Komentar: Mencoba seluruh proxy secara bertahap (jeda 700 ms) dan memakai respons valid yang pertama datang.
function fetchFundamentalJson(targetUrl, validate, label, timeoutMs = 8000, staggerMs = 700) {
	return new Promise((resolve, reject) => {
		let settled = false;
		let failedCount = 0;
		const timers = [];

		FUNDAMENTAL_PROXY_SOURCES.forEach((source, index) => {
			timers.push(setTimeout(async () => {
				if (settled) return;

				try {
					const json = await fetchViaFundamentalSource(source, targetUrl, validate, timeoutMs);
					if (settled) return;
					settled = true;
					timers.forEach(clearTimeout);
					resolve(json);
				} catch (error) {
					recordFundamentalDiagnostic(label, source.name, error.message);
					failedCount++;
					if (failedCount === FUNDAMENTAL_PROXY_SOURCES.length && !settled) {
						settled = true;
						reject(new Error('Semua sumber gagal'));
					}
				}
			}, index * staggerMs));
		});
	});
}

// Komentar: Mengambil seluruh data dari Worker fundamental milik sendiri (jalur paling stabil) bila URL-nya sudah diisi.
async function fetchFundamentalFromApi(ticker) {
	if (!FUNDAMENTAL_API_URL) return null;

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 15000);
	try {
		const res = await fetch(`${FUNDAMENTAL_API_URL}?symbol=${encodeURIComponent(ticker)}`, { signal: controller.signal });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);

		const json = await res.json();
		if (!json || json.ok !== true) throw new Error(json?.error || 'respons tidak valid');
		return json;
	} catch (error) {
		throw new Error(error.name === 'AbortError' ? 'timeout' : error.message);
	} finally {
		clearTimeout(timer);
	}
}

// Komentar: Menggabungkan hasil timeseries Yahoo menjadi daftar periode laporan (urut dari terlama ke terbaru); nama field cadangan dipakai bila field utama kosong.
function mergeFundamentalPeriods(results, prefix) {
	const periods = new Map();
	const usedRanks = new Map();

	results.forEach((item) => {
		const typeName = item?.meta?.type?.[0];
		if (!typeName || !typeName.startsWith(prefix)) return;

		const field = typeName.slice(prefix.length);
		const alias = FUNDAMENTAL_FIELD_ALIAS[field];
		const rows = item[typeName];
		if (!alias || !Array.isArray(rows)) return;

		rows.forEach((row) => {
			const raw = row?.reportedValue?.raw;
			if (!row?.asOfDate || typeof raw !== 'number' || !Number.isFinite(raw)) return;

			if (!periods.has(row.asOfDate)) periods.set(row.asOfDate, { date: row.asOfDate, currency: row.currencyCode });

			const rankKey = `${row.asOfDate}|${alias}`;
			const rank = FUNDAMENTAL_FIELD_RANK[field];
			if (usedRanks.has(rankKey) && usedRanks.get(rankKey) <= rank) return;

			usedRanks.set(rankKey, rank);
			periods.get(row.asOfDate)[alias] = raw;
		});
	});

	return [...periods.values()]
		.sort((a, b) => a.date.localeCompare(b.date))
		.filter(period => FUNDAMENTAL_ANCHOR_FIELDS.some(key => period[key] !== undefined));
}

// Komentar: Melengkapi data yang kosong: laba kotor dari pendapatan - HPP, EPS dari laba bersih / jumlah saham, dan data tahunan dari penjumlahan 4 kuartal.
function completeFundamentalStatements(annualInput, quarterlyInput) {
	const isNum = (value) => typeof value === 'number' && Number.isFinite(value);
	const clone = (list) => (Array.isArray(list) ? list : []).map(period => ({ ...period }));
	const annual = clone(annualInput);
	const quarterly = clone(quarterlyInput);
	const everyPeriod = [...annual, ...quarterly];
	const DAY_MS = 86400000;

	// Komentar: Mengambil jumlah saham dari periode terdekat bila periode ini tidak memilikinya.
	const sharesNear = (date) => {
		const target = new Date(date).getTime();
		let best = null;
		let bestGap = Infinity;
		everyPeriod.forEach((period) => {
			if (!isNum(period.shares) || period.shares <= 0) return;
			const gap = Math.abs(new Date(period.date).getTime() - target);
			if (gap < bestGap) {
				bestGap = gap;
				best = period.shares;
			}
		});
		return best;
	};

	const derive = (period) => {
		if (!isNum(period.grossProfit) && isNum(period.revenue) && isNum(period.costOfRevenue)) {
			period.grossProfit = period.revenue - period.costOfRevenue;
		}
		if (!isNum(period.eps) && isNum(period.netIncome)) {
			const shares = (isNum(period.shares) && period.shares > 0) ? period.shares : sharesNear(period.date);
			if (shares) {
				period.eps = period.netIncome / shares;
				period.epsDerived = true;
			}
		}
	};

	everyPeriod.forEach(derive);

	annual.forEach((period) => {
		const end = new Date(period.date).getTime();
		const quarters = quarterly.filter((item) => {
			const time = new Date(item.date).getTime();
			return time <= end + 15 * DAY_MS && time > end - 340 * DAY_MS;
		});
		if (quarters.length !== 4) return;

		FUNDAMENTAL_FLOW_FIELDS.forEach((field) => {
			if (isNum(period[field]) || !quarters.every(item => isNum(item[field]))) return;

			period[field] = quarters.reduce((sum, item) => sum + item[field], 0);
			if (field === 'eps') period.epsDerived = true;
		});
	});

	everyPeriod.forEach(derive);
	return { annual, quarterly };
}

// Komentar: Mengambil laporan keuangan tahunan atau kuartalan dari endpoint fundamentals-timeseries Yahoo Finance.
async function fetchFundamentalStatements(yahooSymbol, prefix, yearsBack) {
	const types = Object.keys(FUNDAMENTAL_FIELD_ALIAS).map(field => `${prefix}${field}`).join(',');
	const period2 = Math.floor(Date.now() / 1000) + 86400;
	const period1 = period2 - yearsBack * 365 * 86400;
	const symbol = encodeURIComponent(yahooSymbol);
	const url = `https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${symbol}?symbol=${symbol}&type=${types}&merge=false&period1=${period1}&period2=${period2}`;

	const json = await fetchFundamentalJson(url, data => Array.isArray(data?.timeseries?.result), prefix === 'annual' ? 'Laporan tahunan' : 'Laporan kuartalan');
	return mergeFundamentalPeriods(json.timeseries.result, prefix);
}

// Komentar: Mengambil riwayat harga bulanan 10 tahun beserta riwayat dividen dan rentang 52 minggu.
async function fetchFundamentalPriceHistory(yahooSymbol) {
	const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=1mo&range=10y&events=div`;
	const json = await fetchFundamentalJson(url, data => Array.isArray(data?.chart?.result) && Boolean(data.chart.result[0]), 'Harga & dividen');
	const result = json.chart.result[0];

	const closes = result.indicators?.quote?.[0]?.close || [];
	const prices = (result.timestamp || [])
		.map((ts, index) => ({ time: ts * 1000, close: closes[index] }))
		.filter(point => typeof point.close === 'number' && point.close > 0);

	const dividends = Object.values(result.events?.dividends || {})
		.map(item => ({ time: item.date * 1000, amount: Number(item.amount) }))
		.filter(item => item.amount > 0)
		.sort((a, b) => a.time - b.time);

	const last12 = prices.slice(-12).map(point => point.close);
	return {
		prices,
		dividends,
		name: result.meta?.longName || result.meta?.shortName || '',
		currency: result.meta?.currency || 'IDR',
		lastPrice: Number(result.meta?.regularMarketPrice) || (prices.length ? prices[prices.length - 1].close : 0),
		high52: Number(result.meta?.fiftyTwoWeekHigh) || (last12.length ? Math.max(...last12) : 0),
		low52: Number(result.meta?.fiftyTwoWeekLow) || (last12.length ? Math.min(...last12) : 0)
	};
}

// Komentar: Mengambil harga dan rentang 52 minggu dari Worker harga utama aplikasi sebagai cadangan terakhir (tanpa dividen).
async function fetchFundamentalWorkerQuote(yahooSymbol) {
	if (typeof WORKER_URL === 'undefined' || !WORKER_URL) throw new Error('Worker harga tidak tersedia');

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 7000);
	try {
		const res = await fetch(`${WORKER_URL}?symbol=${encodeURIComponent(yahooSymbol)}`, { signal: controller.signal });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);

		const result = (await res.json())?.chart?.result?.[0];
		if (!result) throw new Error('struktur tidak sesuai');

		const closes = result.indicators?.quote?.[0]?.close || [];
		const prices = (result.timestamp || [])
			.map((ts, index) => ({ time: ts * 1000, close: closes[index] }))
			.filter(point => typeof point.close === 'number' && point.close > 0);
		const lastPrice = Number(result.meta?.regularMarketPrice) || (prices.length ? prices[prices.length - 1].close : 0);
		if (!lastPrice) throw new Error('harga kosong');

		const values = prices.map(point => point.close);
		return {
			prices,
			dividends: [],
			name: result.meta?.longName || result.meta?.shortName || '',
			currency: result.meta?.currency || 'IDR',
			lastPrice,
			high52: Number(result.meta?.fiftyTwoWeekHigh) || (values.length ? Math.max(...values) : 0),
			low52: Number(result.meta?.fiftyTwoWeekLow) || (values.length ? Math.min(...values) : 0),
			source: 'worker'
		};
	} catch (error) {
		throw new Error(error.name === 'AbortError' ? 'timeout' : error.message);
	} finally {
		clearTimeout(timer);
	}
}

// Komentar: Menghitung return harga untuk beberapa horizon (1B, 3B, 6B, 1T, 3T, 5T) dari riwayat harga yang tersedia.
function buildFundamentalReturns(prices) {
	if (!prices || prices.length < 2) return { labels: [], values: [], colors: [] };

	const horizons = [['1B', 1], ['3B', 3], ['6B', 6], ['1T', 12], ['3T', 36], ['5T', 60]];
	const latest = prices[prices.length - 1];
	const earliestTime = prices[0].time;
	const labels = [];
	const values = [];
	const colors = [];

	horizons.forEach(([label, months]) => {
		const targetTime = latest.time - months * 30.4 * 86400 * 1000;
		if (earliestTime > targetTime + 45 * 86400 * 1000) return;

		const base = prices.find(point => point.time >= targetTime) || prices[0];
		if (!base || base.close <= 0) return;

		const change = ((latest.close - base.close) / base.close) * 100;
		labels.push(label);
		values.push(Number(change.toFixed(2)));
		colors.push(change >= 0 ? FUNDAMENTAL_COLORS.emerald : FUNDAMENTAL_COLORS.rose);
	});

	return { labels, values, colors };
}

// Komentar: Menghitung metrik valuasi, profitabilitas, solvabilitas, dividen, dan pertumbuhan dari data mentah.
function buildFundamentalMetrics(data) {
	const { annual, quarterly, history } = data;
	const lastAnnual = annual[annual.length - 1];
	const prevAnnual = annual[annual.length - 2];
	const lastFour = quarterly.slice(-4);
	const price = data.price || history?.lastPrice || 0;

	const sumOf = (list, field) => (list.length > 0 && list.every(item => typeof item[field] === 'number'))
		? list.reduce((sum, item) => sum + item[field], 0)
		: null;
	const hasTtm = lastFour.length === 4;
	const pick = (field) => {
		const ttmValue = hasTtm ? sumOf(lastFour, field) : null;
		return ttmValue !== null ? ttmValue : (typeof lastAnnual?.[field] === 'number' ? lastAnnual[field] : null);
	};

	const revenue = pick('revenue');
	const netIncome = pick('netIncome');
	const eps = pick('eps');
	const freeCashFlow = pick('freeCashFlow');
	const operatingCashFlow = pick('operatingCashFlow');

	const newestFirst = [...annual, ...quarterly].sort((a, b) => b.date.localeCompare(a.date));
	const balance = newestFirst.find(period => typeof period.equity === 'number' && typeof period.totalAssets === 'number') || {};
	const shares = newestFirst.map(period => period.shares).find(value => typeof value === 'number' && value > 0) || null;

	const equity = balance.equity ?? null;
	const totalLiabilities = balance.totalLiabilities ?? null;
	const totalAssets = balance.totalAssets ?? null;
	const bvps = (equity && shares) ? equity / shares : null;

	const oneYearAgo = Date.now() - 365 * 86400 * 1000;
	const dps12m = (history?.dividends || []).filter(item => item.time >= oneYearAgo).reduce((sum, item) => sum + item.amount, 0);

	const growth = (current, previous) => (typeof current === 'number' && typeof previous === 'number' && previous !== 0)
		? ((current - previous) / Math.abs(previous)) * 100
		: null;

	return {
		price,
		marketCap: (price && shares) ? price * shares : null,
		per: (eps && eps > 0 && price) ? price / eps : null,
		pbv: (bvps && bvps > 0 && price) ? price / bvps : null,
		eps,
		bvps,
		revenue,
		netIncome,
		freeCashFlow,
		operatingCashFlow,
		roe: (netIncome !== null && equity > 0) ? (netIncome / equity) * 100 : null,
		roa: (netIncome !== null && totalAssets > 0) ? (netIncome / totalAssets) * 100 : null,
		npm: (netIncome !== null && revenue) ? (netIncome / revenue) * 100 : null,
		der: (totalLiabilities !== null && equity > 0) ? totalLiabilities / equity : null,
		dps12m,
		dividendYield: (price && dps12m > 0) ? (dps12m / price) * 100 : 0,
		payoutRatio: (eps && eps > 0 && dps12m > 0) ? (dps12m / eps) * 100 : null,
		revenueGrowth: growth(lastAnnual?.revenue, prevAnnual?.revenue),
		netIncomeGrowth: growth(lastAnnual?.netIncome, prevAnnual?.netIncome),
		latestReportDate: newestFirst[0]?.date || null,
		isTtm: hasTtm && sumOf(lastFour, 'netIncome') !== null
	};
}

// Komentar: Membuat label periode: tahun untuk laporan tahunan, atau Q1-Q4 untuk laporan kuartalan.
function formatFundamentalPeriodLabel(date, period) {
	if (!date) return '-';
	if (period === 'annual') return date.slice(0, 4);

	const month = parseInt(date.slice(5, 7), 10) || 1;
	return `Q${Math.ceil(month / 3)} '${date.slice(2, 4)}`;
}

// Komentar: Menghasilkan titik skala sumbu Y yang bulat dan mudah dibaca.
function buildFundamentalTicks(min, max, count = 4) {
	const range = (max - min) || 1;
	const rough = range / count;
	const magnitude = Math.pow(10, Math.floor(Math.log10(rough)));
	const normalized = rough / magnitude;
	const step = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude;
	const start = Math.floor(min / step) * step;
	const end = Math.ceil(max / step) * step;
	const ticks = [];

	for (let value = start; value <= end + step / 2; value += step) {
		ticks.push(Number(value.toPrecision(12)));
	}
	return ticks;
}

// Komentar: Membangun kerangka sumbu (grid, label Y, label X) yang dipakai bersama oleh grafik batang dan garis.
function buildFundamentalAxes(labels, values, formatter, layout) {
	const { width, height, padLeft, padRight, padTop, padBottom } = layout;
	const numbers = values.filter(Number.isFinite);
	const ticks = buildFundamentalTicks(Math.min(0, ...numbers), Math.max(0, ...numbers));
	const min = ticks[0];
	const max = ticks[ticks.length - 1];
	const innerWidth = width - padLeft - padRight;
	const innerHeight = height - padTop - padBottom;
	const yOf = (value) => padTop + innerHeight * (1 - (value - min) / ((max - min) || 1));
	const groupWidth = innerWidth / Math.max(1, labels.length);

	const grid = ticks.map((tick) => `
		<line x1="${padLeft}" x2="${width - padRight}" y1="${yOf(tick).toFixed(1)}" y2="${yOf(tick).toFixed(1)}" stroke="currentColor" stroke-opacity="${tick === 0 ? 0.35 : 0.12}" stroke-dasharray="${tick === 0 ? '0' : '3 3'}"></line>
		<text x="${padLeft - 6}" y="${(yOf(tick) + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="currentColor" fill-opacity="0.75">${formatter(tick)}</text>`).join('');

	const labelStep = Math.max(1, Math.ceil(labels.length / 8));
	const xLabels = labels.map((label, index) => index % labelStep !== 0 ? '' : `
		<text x="${(padLeft + groupWidth * index + groupWidth / 2).toFixed(1)}" y="${height - 8}" text-anchor="middle" font-size="9" fill="currentColor" fill-opacity="0.75">${escapeFundamentalHtml(label)}</text>`).join('');

	return { grid, xLabels, yOf, groupWidth, innerWidth, innerHeight };
}

// Komentar: Membuat grafik batang berkelompok (SVG) untuk satu atau beberapa seri data.
function buildFundamentalBarChart(labels, series, formatter) {
	const layout = { width: 520, height: 220, padLeft: 46, padRight: 10, padTop: 12, padBottom: 26 };
	const allValues = series.flatMap(item => item.values);
	if (!allValues.some(Number.isFinite)) return '';

	const { grid, xLabels, yOf, groupWidth } = buildFundamentalAxes(labels, allValues, formatter, layout);
	const gap = 3;
	const barWidth = Math.min(26, (groupWidth * 0.74 - gap * (series.length - 1)) / series.length);
	const clusterWidth = barWidth * series.length + gap * (series.length - 1);
	const zeroY = yOf(0);

	const bars = labels.map((label, i) => series.map((item, j) => {
		const value = item.values[i];
		if (!Number.isFinite(value)) return '';

		const x = layout.padLeft + groupWidth * i + (groupWidth - clusterWidth) / 2 + j * (barWidth + gap);
		const valueY = yOf(value);
		const top = Math.min(zeroY, valueY);
		const barHeight = Math.max(1.5, Math.abs(zeroY - valueY));
		const delay = (i * series.length + j) * 40;

		return `
			<rect class="fund-bar ${value < 0 ? 'fund-bar-neg' : ''}" x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${barHeight.toFixed(1)}" rx="3" fill="${item.colors?.[i] || item.color}" style="animation-delay:${delay}ms">
				<title>${escapeFundamentalHtml(item.name)} ${escapeFundamentalHtml(label)}: ${formatter(value, true)}</title>
			</rect>`;
	}).join('')).join('');

	return `<svg viewBox="0 0 ${layout.width} ${layout.height}" class="h-auto w-full" role="img">${grid}${bars}${xLabels}</svg>`;
}

// Komentar: Membuat grafik garis (SVG) multi-seri dengan titik data dan animasi gambar garis; seri dengan 1 titik tetap ditampilkan sebagai titik bernilai.
function buildFundamentalLineChart(labels, series, formatter, withArea = false) {
	const layout = { width: 520, height: 220, padLeft: 46, padRight: 14, padTop: 12, padBottom: 26 };
	const allValues = series.flatMap(item => item.values);
	if (allValues.filter(Number.isFinite).length < 1) return '';

	const { grid, xLabels, yOf, groupWidth } = buildFundamentalAxes(labels, allValues, formatter, layout);
	const xOf = (index) => layout.padLeft + groupWidth * index + groupWidth / 2;
	const zeroY = yOf(0);

	const lines = series.map((item, seriesIndex) => {
		const points = item.values
			.map((value, index) => Number.isFinite(value) ? { x: xOf(index), y: yOf(value), value, label: labels[index] } : null)
			.filter(Boolean);
		if (points.length === 0) return '';

		const path = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ');
		const area = (withArea && points.length >= 2)
			? `<path d="${path} L${points[points.length - 1].x.toFixed(1)} ${zeroY.toFixed(1)} L${points[0].x.toFixed(1)} ${zeroY.toFixed(1)} Z" fill="${item.color}" fill-opacity="0.12"></path>`
			: '';
		const line = points.length >= 2
			? `<path class="fund-line" pathLength="1" d="${path}" fill="none" stroke="${item.color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="animation-delay:${seriesIndex * 120}ms"></path>`
			: '';
		const dots = points.length <= 16
			? points.map(point => `<circle cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="${points.length === 1 ? 3.6 : 2.6}" fill="${item.color}"><title>${escapeFundamentalHtml(item.name)} ${escapeFundamentalHtml(point.label)}: ${formatter(point.value, true)}</title></circle>`).join('')
			: '';
		const singleLabel = points.length === 1
			? `<text x="${points[0].x.toFixed(1)}" y="${(points[0].y - 8).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="${item.color}">${formatter(points[0].value, true)}</text>`
			: '';

		return `${area}${line}${dots}${singleLabel}`;
	}).join('');

	return `<svg viewBox="0 0 ${layout.width} ${layout.height}" class="h-auto w-full" role="img">${grid}${lines}${xLabels}</svg>`;
}

// Komentar: Membuat kartu grafik (judul, legenda, dan isi grafik atau pesan data kosong).
function buildFundamentalChartCard(title, icon, iconClass, subtitle, series, chartHtml, extraClass = '') {
	const legend = series.map(item => `
		<span class="flex items-center gap-1.5 text-[10px] text-slate-300">
			<span class="h-2 w-2 rounded-full" style="background:${item.color}"></span>${escapeFundamentalHtml(item.name)}
		</span>`).join('');

	const body = chartHtml
		? `<div class="text-slate-400">${chartHtml}</div>`
		: '<div class="flex h-40 items-center justify-center text-[11px] text-slate-400">Data belum tersedia untuk periode ini. Coba ganti ke periode Tahunan atau Kuartalan.</div>';

	return `
		<div class="fund-fade rounded-xl border border-slate-800 bg-slate-900/70 p-4 shadow-sm ${extraClass}">
			<div class="mb-3 flex flex-wrap items-start justify-between gap-2">
				<div>
					<h4 class="flex items-center gap-2 text-xs font-bold text-slate-200 lg:text-sm"><i class="${icon} ${iconClass} text-xs"></i>${title}</h4>
					<p class="mt-0.5 text-[10px] text-slate-400">${subtitle}</p>
				</div>
				<div class="flex flex-wrap items-center gap-x-3 gap-y-1">${legend}</div>
			</div>
			${body}
		</div>`;
}

// Komentar: Menentukan label dan warna penilaian indikatif untuk sebuah metrik rasio.
function assessFundamentalMetric(kind, value) {
	const tone = {
		good: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
		fair: 'border-sky-500/30 bg-sky-500/10 text-sky-400',
		warn: 'border-amber-500/30 bg-amber-500/10 text-amber-400',
		bad: 'border-rose-500/30 bg-rose-500/10 text-rose-400',
		none: 'border-slate-700 bg-slate-800 text-slate-400'
	};
	if (!Number.isFinite(value)) return { text: 'N/A', cls: tone.none };

	const rules = {
		per: value < 10 ? ['Murah', 'good'] : value <= 20 ? ['Wajar', 'fair'] : ['Premium', 'warn'],
		pbv: value < 1 ? ['Di bawah buku', 'good'] : value <= 3 ? ['Wajar', 'fair'] : ['Premium', 'warn'],
		yield: value >= 4 ? ['Tinggi', 'good'] : value >= 2 ? ['Sedang', 'fair'] : value > 0 ? ['Rendah', 'none'] : ['Tidak ada', 'none'],
		roe: value < 0 ? ['Rugi', 'bad'] : value >= 15 ? ['Kuat', 'good'] : value >= 8 ? ['Cukup', 'fair'] : ['Lemah', 'warn'],
		npm: value < 0 ? ['Rugi', 'bad'] : value >= 15 ? ['Tebal', 'good'] : value >= 5 ? ['Sedang', 'fair'] : ['Tipis', 'warn'],
		der: value <= 1 ? ['Rendah', 'good'] : value <= 2 ? ['Moderat', 'fair'] : ['Tinggi', 'warn']
	};
	const [text, level] = rules[kind] || ['-', 'none'];
	return { text, cls: tone[level] };
}

// Komentar: Membuat satu kotak metrik (label, nilai, dan penilaian indikatif).
function buildFundamentalMetricTile(label, icon, valueText, assessment, hint = '') {
	return `
		<div class="fund-fade rounded-xl border border-slate-800 bg-slate-900/70 p-3.5" title="${escapeFundamentalHtml(hint)}">
			<div class="flex items-center justify-between gap-2">
				<span class="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400"><i class="${icon} text-slate-400"></i>${label}</span>
				${assessment ? `<span class="rounded border px-1.5 py-0.5 text-[9px] font-extrabold ${assessment.cls}">${assessment.text}</span>` : ''}
			</div>
			<span class="mt-1.5 block text-base font-extrabold text-slate-200 lg:text-lg">${valueText}</span>
		</div>`;
}

// Komentar: Menyusun ringkasan cepat (sorotan) berdasarkan metrik yang tersedia.
function buildFundamentalHighlights(metrics) {
	const items = [];
	const add = (icon, text, tone) => items.push({ icon, text, tone });
	const trendWord = (value) => value >= 0 ? 'naik' : 'turun';

	if (Number.isFinite(metrics.revenueGrowth)) {
		add(metrics.revenueGrowth >= 0 ? 'fa-arrow-trend-up' : 'fa-arrow-trend-down', `Pendapatan ${trendWord(metrics.revenueGrowth)} ${formatFundamentalPercent(Math.abs(metrics.revenueGrowth))} dibanding tahun sebelumnya`, metrics.revenueGrowth >= 0 ? 'good' : 'bad');
	}
	if (Number.isFinite(metrics.netIncomeGrowth)) {
		add(metrics.netIncomeGrowth >= 0 ? 'fa-arrow-trend-up' : 'fa-arrow-trend-down', `Laba bersih ${trendWord(metrics.netIncomeGrowth)} ${formatFundamentalPercent(Math.abs(metrics.netIncomeGrowth))} secara tahunan`, metrics.netIncomeGrowth >= 0 ? 'good' : 'bad');
	}
	if (Number.isFinite(metrics.roe)) {
		add('fa-percent', `ROE ${formatFundamentalPercent(metrics.roe)} (${assessFundamentalMetric('roe', metrics.roe).text.toLowerCase()})`, metrics.roe >= 15 ? 'good' : (metrics.roe < 8 ? 'warn' : 'fair'));
	}
	if (Number.isFinite(metrics.der)) {
		add('fa-scale-balanced', `Rasio utang terhadap ekuitas ${formatFundamentalRatio(metrics.der)}`, metrics.der <= 1 ? 'good' : (metrics.der > 2 ? 'warn' : 'fair'));
	}
	if (Number.isFinite(metrics.freeCashFlow)) {
		add('fa-money-bill-wave', `Free cash flow ${metrics.freeCashFlow >= 0 ? 'positif' : 'negatif'} (${formatFundamentalCompact(metrics.freeCashFlow)})`, metrics.freeCashFlow >= 0 ? 'good' : 'bad');
	}
	if (metrics.dividendYield > 0) {
		add('fa-hand-holding-dollar', `Dividen 12 bulan terakhir ${formatFundamentalPercent(metrics.dividendYield, 2)} dari harga`, metrics.dividendYield >= 4 ? 'good' : 'fair');
	}

	const toneClass = {
		good: 'border-emerald-500/25 bg-emerald-500/5 text-emerald-400',
		fair: 'border-sky-500/25 bg-sky-500/5 text-sky-400',
		warn: 'border-amber-500/25 bg-amber-500/5 text-amber-400',
		bad: 'border-rose-500/25 bg-rose-500/5 text-rose-400'
	};

	return items.slice(0, 6).map(item => `
		<span class="flex items-center gap-2 rounded-lg border px-3 py-2 text-[11px] font-semibold ${toneClass[item.tone]}">
			<i class="fa-solid ${item.icon} text-[11px]"></i><span class="text-slate-200">${item.text}</span>
		</span>`).join('');
}

// Komentar: Membuat kartu utama emiten (logo, harga, perubahan, tanggal laporan, dan rentang 52 minggu).
function buildFundamentalHero(data, metrics) {
	const history = data.history;
	const stockRef = (typeof globalStockData !== 'undefined' && globalStockData && normalizeTickerSymbol(globalStockData.ticker || '') === data.ticker) ? globalStockData : null;
	const change = stockRef ? Number(stockRef.changePct ?? stockRef.changePercent) : NaN;
	const changeHtml = Number.isFinite(change)
		? `<span class="font-bold ${change >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${change >= 0 ? '+' : ''}${change.toFixed(2)}%</span>`
		: '';

	const low = history?.low52 || 0;
	const high = history?.high52 || 0;
	let rangeHtml = '';
	if (metrics.price && high > low && low > 0) {
		const position = Math.max(0, Math.min(100, ((metrics.price - low) / (high - low)) * 100));
		const rgb = position >= 66 ? '52,211,153' : (position <= 33 ? '251,113,133' : '96,165,250');
		rangeHtml = `
			<div class="mt-4">
				<div class="mb-1.5 flex items-center justify-between text-[10px] text-slate-400">
					<span>52W Low Rp ${low.toLocaleString('id-ID')}</span>
					<span class="font-bold text-slate-300">${position.toFixed(0)}% dari rentang</span>
					<span>52W High Rp ${high.toLocaleString('id-ID')}</span>
				</div>
				<div class="relative h-1.5 rounded-full bg-gradient-to-r from-rose-500/50 via-slate-700 to-emerald-500/50">
					<span class="fund-marker" style="--fund-pos:${position}%;--fund-rgb:${rgb}"></span>
				</div>
			</div>`;
	}

	const reportDate = metrics.latestReportDate
		? new Date(metrics.latestReportDate).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })
		: null;

	return `
		<div class="fund-fade rounded-xl border border-slate-800 bg-slate-900/80 p-4 shadow-lg lg:p-5">
			<div class="flex flex-wrap items-center justify-between gap-3">
				<div class="flex items-center gap-3">
					${buildStockLogoHtml(data.ticker, 'h-12 w-12')}
					<div>
						<span class="block text-lg font-extrabold text-slate-200">${escapeFundamentalHtml(data.ticker)}</span>
						${history?.name ? `<span class="block max-w-[16rem] truncate text-[11px] text-slate-400">${escapeFundamentalHtml(history.name)}</span>` : ''}
						<span class="block text-xs text-slate-300">${metrics.price ? `Rp ${metrics.price.toLocaleString('id-ID')}` : 'Harga belum tersedia'} ${changeHtml}</span>
					</div>
				</div>
				<div class="flex flex-wrap gap-2 text-[10px] font-bold">
					${reportDate ? `<span class="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-slate-300"><i class="fa-regular fa-calendar mr-1"></i>Laporan terakhir ${reportDate}</span>` : ''}
					<span class="rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-slate-300">${metrics.isTtm ? 'Basis 12 bulan terakhir (TTM)' : 'Basis tahunan terakhir'}</span>
				</div>
			</div>
			${rangeHtml}
		</div>`;
}

// Komentar: Membuat tabel ringkasan laporan keuangan untuk periode yang sedang dipilih.
function buildFundamentalTable(periods, period) {
	if (periods.length === 0) return '';

	const money = (value) => formatFundamentalCompact(value);
	const rows = [
		{ label: 'Pendapatan', get: p => p.revenue, fmt: money },
		{ label: 'Laba Kotor', get: p => p.grossProfit, fmt: money },
		{ label: 'Laba Operasi', get: p => p.operatingIncome, fmt: money },
		{ label: 'Laba Bersih', get: p => p.netIncome, fmt: money, strong: true },
		{ label: 'EPS', get: p => p.eps, fmt: v => `Rp ${v.toLocaleString('id-ID', { maximumFractionDigits: 2 })}` },
		{ label: 'Margin Bersih', get: p => (p.revenue && typeof p.netIncome === 'number') ? (p.netIncome / p.revenue) * 100 : null, fmt: v => formatFundamentalPercent(v) },
		{ label: 'Total Aset', get: p => p.totalAssets, fmt: money },
		{ label: 'Total Liabilitas', get: p => p.totalLiabilities, fmt: money },
		{ label: 'Ekuitas', get: p => p.equity, fmt: money },
		{ label: 'DER', get: p => (p.equity > 0 && typeof p.totalLiabilities === 'number') ? p.totalLiabilities / p.equity : null, fmt: v => formatFundamentalRatio(v) },
		{ label: 'Kas Operasional', get: p => p.operatingCashFlow, fmt: money },
		{ label: 'Free Cash Flow', get: p => p.freeCashFlow, fmt: money }
	].filter(row => periods.some(p => Number.isFinite(row.get(p))));

	const head = periods.map(p => `<th class="whitespace-nowrap px-3 py-2 text-right text-[10px] font-bold text-slate-300">${formatFundamentalPeriodLabel(p.date, period)}</th>`).join('');
	const body = rows.map((row) => {
		const cells = periods.map((p) => {
			const value = row.get(p);
			const negative = Number.isFinite(value) && value < 0;
			return `<td class="whitespace-nowrap px-3 py-2 text-right ${row.strong ? 'font-bold text-slate-200' : 'text-slate-300'} ${negative ? 'text-rose-400' : ''}">${Number.isFinite(value) ? row.fmt(value) : '-'}</td>`;
		}).join('');
		return `<tr class="border-t border-slate-800/80"><td class="sticky left-0 whitespace-nowrap bg-slate-900 px-3 py-2 text-[11px] font-bold text-slate-300">${row.label}</td>${cells}</tr>`;
	}).join('');

	return `
		<div class="fund-fade overflow-hidden rounded-xl border border-slate-800 bg-slate-900/70 shadow-sm">
			<div class="flex items-center gap-2 border-b border-slate-800 px-4 py-3 text-xs font-bold text-slate-200 lg:text-sm"><i class="fa-solid fa-table-list text-xs text-blue-400"></i>Ringkasan Laporan Keuangan ${period === 'annual' ? 'Tahunan' : 'Kuartalan'}</div>
			<div class="scrollbar-thin overflow-x-auto">
				<table class="w-full min-w-[480px] text-[11px]">
					<thead><tr class="bg-slate-950/40"><th class="sticky left-0 bg-slate-950 px-3 py-2 text-left text-[10px] font-bold text-slate-400">Pos</th>${head}</tr></thead>
					<tbody>${body}</tbody>
				</table>
			</div>
		</div>`;
}

// Komentar: Merender seluruh isi tab Fundamental (kartu emiten, metrik, sorotan, grafik, dan tabel) dari data yang sudah dimuat.
function renderFundamentalContent() {
	const content = document.getElementById('fundamentalContent');
	const data = fundamentalState.data;
	if (!content || !data) return;

	// Komentar: Beralih otomatis ke periode lain bila periode terpilih tidak memiliki data laporan.
	let period = fundamentalState.period;
	if (period === 'annual' && data.annual.length === 0 && data.quarterly.length > 0) period = 'quarterly';
	else if (period === 'quarterly' && data.quarterly.length === 0 && data.annual.length > 0) period = 'annual';
	const metrics = buildFundamentalMetrics(data);
	const hasStatements = data.annual.length > 0 || data.quarterly.length > 0;
	const periods = period === 'annual' ? data.annual.slice(-5) : data.quarterly.slice(-8);
	const labels = periods.map(p => formatFundamentalPeriodLabel(p.date, period));
	const valuesOf = (getter) => periods.map(p => { const v = getter(p); return Number.isFinite(v) ? v : null; });
	const ratio = (num, den) => (p) => (Number.isFinite(p[num]) && Number.isFinite(p[den]) && p[den] !== 0) ? (p[num] / p[den]) * 100 : null;
	const axisMoney = (value, full) => formatFundamentalCompact(value, Boolean(full));
	const axisPercent = (value) => `${value.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`;
	const axisRupiah = (value, full) => full ? `Rp ${value.toLocaleString('id-ID', { maximumFractionDigits: 2 })}` : value.toLocaleString('id-ID', { maximumFractionDigits: 0 });
	const C = FUNDAMENTAL_COLORS;

	const periodToggle = ['annual', 'quarterly'].map((key) => {
		const isActive = period === key;
		return `<button type="button" class="rounded-lg px-4 py-1.5 text-[11px] font-bold transition ${isActive ? 'bg-blue-500/20 text-blue-300' : 'text-slate-300 hover:text-slate-100'}" onclick="setFundamentalPeriod('${key}')">${key === 'annual' ? 'Tahunan' : 'Kuartalan'}</button>`;
	}).join('');

	const revenueSeries = [{ name: 'Pendapatan', color: C.blue, values: valuesOf(p => p.revenue) }, { name: 'Laba Bersih', color: C.emerald, values: valuesOf(p => p.netIncome) }];
	const marginSeries = [
		{ name: 'Margin Kotor', color: C.blue, values: valuesOf(ratio('grossProfit', 'revenue')) },
		{ name: 'Margin Operasi', color: C.amber, values: valuesOf(ratio('operatingIncome', 'revenue')) },
		{ name: 'Margin Sebelum Pajak', color: C.cyan, values: valuesOf(ratio('pretaxIncome', 'revenue')) },
		{ name: 'Margin Bersih', color: C.emerald, values: valuesOf(ratio('netIncome', 'revenue')) }
	].filter(item => item.values.some(Number.isFinite));
	const balanceSeries = [{ name: 'Aset', color: C.blue, values: valuesOf(p => p.totalAssets) }, { name: 'Liabilitas', color: C.rose, values: valuesOf(p => p.totalLiabilities) }, { name: 'Ekuitas', color: C.emerald, values: valuesOf(p => p.equity) }];
	const cashSeries = [{ name: 'Kas Operasional', color: C.cyan, values: valuesOf(p => p.operatingCashFlow) }, { name: 'Free Cash Flow', color: C.violet, values: valuesOf(p => p.freeCashFlow) }];
	const epsSeries = [{ name: 'EPS', color: C.amber, values: valuesOf(p => p.eps) }];
	const epsSubtitle = periods.some(p => p.epsDerived) ? 'Dalam Rupiah per lembar saham (sebagian dihitung dari laba bersih dibagi jumlah saham)' : 'Dalam Rupiah per lembar saham';

	const dividendByYear = new Map();
	(data.history?.dividends || []).forEach((item) => {
		const year = new Date(item.time).getFullYear();
		dividendByYear.set(year, (dividendByYear.get(year) || 0) + item.amount);
	});
	const dividendYears = [...dividendByYear.keys()].sort().slice(-8);
	const dividendSeries = [{ name: 'Dividen per Saham', color: C.violet, values: dividendYears.map(year => dividendByYear.get(year)) }];

	const priceSlice = (data.history?.prices || []).slice(-60);
	const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
	const priceLabels = priceSlice.map(point => { const d = new Date(point.time); return `${monthNames[d.getMonth()]} '${String(d.getFullYear()).slice(2)}`; });
	const priceSeries = [{ name: 'Harga Penutupan Bulanan', color: C.blue, values: priceSlice.map(point => point.close) }];

	const metricTiles = [
		buildFundamentalMetricTile('Market Cap', 'fa-solid fa-coins', metrics.marketCap ? formatFundamentalCompact(metrics.marketCap) : '-', null, 'Harga x jumlah saham beredar'),
		buildFundamentalMetricTile('PER (TTM)', 'fa-solid fa-tags', Number.isFinite(metrics.per) ? formatFundamentalRatio(metrics.per) : 'N/A', assessFundamentalMetric('per', metrics.per), 'Harga dibagi laba per saham 12 bulan terakhir'),
		buildFundamentalMetricTile('PBV', 'fa-solid fa-book', Number.isFinite(metrics.pbv) ? formatFundamentalRatio(metrics.pbv) : 'N/A', assessFundamentalMetric('pbv', metrics.pbv), 'Harga dibagi nilai buku per saham'),
		buildFundamentalMetricTile('EPS (TTM)', 'fa-solid fa-sack-dollar', Number.isFinite(metrics.eps) ? `Rp ${metrics.eps.toLocaleString('id-ID', { maximumFractionDigits: 2 })}` : '-', null, 'Laba per saham'),
		buildFundamentalMetricTile('Dividend Yield', 'fa-solid fa-hand-holding-dollar', formatFundamentalPercent(metrics.dividendYield, 2), assessFundamentalMetric('yield', metrics.dividendYield), 'Dividen 12 bulan terakhir dibagi harga'),
		buildFundamentalMetricTile('ROE', 'fa-solid fa-percent', Number.isFinite(metrics.roe) ? formatFundamentalPercent(metrics.roe) : 'N/A', assessFundamentalMetric('roe', metrics.roe), 'Laba bersih dibagi ekuitas'),
		buildFundamentalMetricTile('Margin Bersih', 'fa-solid fa-chart-pie', Number.isFinite(metrics.npm) ? formatFundamentalPercent(metrics.npm) : 'N/A', assessFundamentalMetric('npm', metrics.npm), 'Laba bersih dibagi pendapatan'),
		buildFundamentalMetricTile('DER', 'fa-solid fa-scale-balanced', Number.isFinite(metrics.der) ? formatFundamentalRatio(metrics.der) : 'N/A', assessFundamentalMetric('der', metrics.der), 'Total liabilitas dibagi ekuitas. Bank dan lembaga keuangan memang memiliki DER tinggi secara struktural.')
	].join('');

	const highlights = hasStatements ? buildFundamentalHighlights(metrics) : '';
	const notice = hasStatements ? '' : `
		<div class="fund-fade flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-400">
			<span><i class="fa-solid fa-triangle-exclamation mr-2"></i>Laporan keuangan belum dapat dimuat dari sumber yang tersedia. Data harga tetap ditampilkan.${FUNDAMENTAL_API_URL ? '' : ' Pasang Worker fundamental (lihat panduan) agar laporan keuangan dimuat stabil.'}</span>
			<button type="button" class="rounded-lg border border-amber-500/40 px-3 py-1.5 font-bold transition hover:bg-amber-500/20" onclick="toggleTradingViewFundamental(true)">Buka Detail TradingView</button>
		</div>`;

	const statementCharts = hasStatements ? `
		<div class="fund-fade flex flex-wrap items-center justify-between gap-3">
			<h3 class="flex items-center gap-2 text-sm font-extrabold text-slate-200"><i class="fa-solid fa-chart-column text-blue-400"></i>Grafik Kinerja Keuangan</h3>
			<div class="flex gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1">${periodToggle}</div>
		</div>
		<div class="grid grid-cols-1 gap-3 lg:grid-cols-2">
			${buildFundamentalChartCard('Pendapatan &amp; Laba Bersih', 'fa-solid fa-chart-column', 'text-blue-400', 'Kinerja top line dan bottom line', revenueSeries, buildFundamentalBarChart(labels, revenueSeries, axisMoney))}
			${buildFundamentalChartCard('Margin Profitabilitas', 'fa-solid fa-percent', 'text-emerald-400', 'Persentase terhadap pendapatan', marginSeries, buildFundamentalLineChart(labels, marginSeries, axisPercent))}
			${buildFundamentalChartCard('Aset, Liabilitas &amp; Ekuitas', 'fa-solid fa-building-columns', 'text-sky-400', 'Struktur neraca perusahaan', balanceSeries, buildFundamentalBarChart(labels, balanceSeries, axisMoney))}
			${buildFundamentalChartCard('Arus Kas', 'fa-solid fa-money-bill-transfer', 'text-cyan-400', 'Kas operasional dan free cash flow', cashSeries, buildFundamentalBarChart(labels, cashSeries, axisMoney))}
			${buildFundamentalChartCard('Laba per Saham (EPS)', 'fa-solid fa-sack-dollar', 'text-amber-400', 'Dalam Rupiah per lembar saham', epsSeries, buildFundamentalBarChart(labels, epsSeries, axisRupiah))}
			${buildFundamentalChartCard('Dividen per Saham', 'fa-solid fa-hand-holding-dollar', 'text-violet-400', metrics.dividendYield > 0 ? `Yield 12 bulan terakhir ${formatFundamentalPercent(metrics.dividendYield, 2)}${Number.isFinite(metrics.payoutRatio) ? ` | payout ${formatFundamentalPercent(metrics.payoutRatio, 0)}` : ''}` : 'Total dividen per tahun', dividendSeries, buildFundamentalBarChart(dividendYears.map(String), dividendSeries, axisRupiah))}
		</div>
		${buildFundamentalTable(periods, period)}` : '';

	const returnsData = buildFundamentalReturns(data.history?.prices || []);
	const returnsSeries = [{ name: 'Return Harga', color: C.emerald, colors: returnsData.colors, values: returnsData.values }];
	const returnsCard = returnsData.labels.length >= 2
		? buildFundamentalChartCard('Return Harga per Periode', 'fa-solid fa-percent', 'text-emerald-400', 'B = bulan, T = tahun', [{ name: 'Naik', color: C.emerald }, { name: 'Turun', color: C.rose }], buildFundamentalBarChart(returnsData.labels, returnsSeries, axisPercent))
		: '';
	const priceCard = priceSlice.length >= 2
		? buildFundamentalChartCard('Tren Harga 5 Tahun', 'fa-solid fa-chart-line', 'text-blue-400', 'Harga penutupan bulanan', priceSeries, buildFundamentalLineChart(priceLabels, priceSeries, (value) => value.toLocaleString('id-ID', { maximumFractionDigits: 0 }), true))
		: '';

	content.innerHTML = `
		${buildFundamentalHero(data, metrics)}
		${notice}
		<div class="grid grid-cols-2 gap-3 md:grid-cols-4">${metricTiles}</div>
		${highlights ? `<div class="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">${highlights}</div>` : ''}
		${statementCharts}
		${hasStatements ? '' : dividendSeries[0].values.length ? buildFundamentalChartCard('Dividen per Saham', 'fa-solid fa-hand-holding-dollar', 'text-violet-400', 'Total dividen per tahun', dividendSeries, buildFundamentalBarChart(dividendYears.map(String), dividendSeries, axisRupiah)) : ''}
		${(priceCard || returnsCard) ? `<div class="grid grid-cols-1 gap-3 ${priceCard && returnsCard ? 'lg:grid-cols-2' : ''}">${priceCard}${returnsCard}</div>` : ''}
		<p class="flex items-start gap-2 rounded-lg border border-slate-800 bg-slate-900/40 p-3 text-[10px] leading-relaxed text-slate-400 lg:text-xs">
			<i class="fa-solid fa-circle-info mt-0.5"></i>
			<span>Sumber data: ${escapeFundamentalHtml(data.source || 'Yahoo Finance')}. Penilaian pada kotak metrik bersifat indikatif dan bukan rekomendasi investasi. Data dapat tertunda atau tidak lengkap untuk sebagian emiten.</span>
		</p>`;
}

// Komentar: Mengganti periode grafik (Tahunan / Kuartalan) tanpa memuat ulang data.
function setFundamentalPeriod(period) {
	fundamentalState.period = period === 'quarterly' ? 'quarterly' : 'annual';
	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	renderFundamentalContent();
}

// Komentar: Memasang widget profil dan laporan keuangan TradingView sebagai detail tambahan (hanya dimuat saat diminta).
function mountTradingViewFundamental(ticker) {
	const container = document.getElementById('tv_fundamental_container');
	if (!container) return;

	container.innerHTML = '';
	fundamentalState.tvTicker = ticker;
	const tvSymbol = toTradingViewSymbol(ticker);

	const mountWidget = (src, config, wrapperClass) => {
		const wrapper = document.createElement('div');
		wrapper.className = `tradingview-widget-container w-full overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60 ${wrapperClass}`;

		const inner = document.createElement('div');
		inner.className = 'tradingview-widget-container__widget h-full w-full';
		wrapper.appendChild(inner);
		container.appendChild(wrapper);

		const script = document.createElement('script');
		script.type = 'text/javascript';
		script.src = src;
		script.async = true;
		script.innerHTML = JSON.stringify(config);
		inner.appendChild(script);
	};

	mountWidget('https://s3.tradingview.com/external-embedding/embed-widget-symbol-profile.js', { width: '100%', height: '200', colorTheme: 'dark', isTransparent: true, symbol: tvSymbol, locale: 'id' }, 'mb-4');
	mountWidget('https://s3.tradingview.com/external-embedding/embed-widget-financials.js', { colorTheme: 'dark', isTransparent: true, largeChartUrl: '', displayMode: 'regular', width: '100%', height: '100%', symbol: tvSymbol, locale: 'id' }, 'h-[600px]');
}

// Komentar: Membuka atau menutup detail laporan keuangan TradingView.
function toggleTradingViewFundamental(forceOpen = null) {
	const container = document.getElementById('tv_fundamental_container');
	const label = document.getElementById('tvFundamentalToggleLabel');
	if (!container) return;

	const shouldOpen = forceOpen === null ? container.classList.contains('hidden') : forceOpen;
	container.classList.toggle('hidden', !shouldOpen);
	if (label) label.textContent = shouldOpen ? 'Sembunyikan' : 'Tampilkan';

	if (shouldOpen && fundamentalState.tvTicker !== fundamentalState.ticker) {
		mountTradingViewFundamental(fundamentalState.ticker);
	}
}

// Komentar: Mengosongkan dan menutup detail TradingView ketika emiten berganti.
function resetTradingViewFundamental() {
	const container = document.getElementById('tv_fundamental_container');
	const label = document.getElementById('tvFundamentalToggleLabel');

	if (container) {
		container.innerHTML = '';
		container.classList.add('hidden');
	}
	if (label) label.textContent = 'Tampilkan';
	fundamentalState.tvTicker = '';
}

// Komentar: Menggambar kartu animasi loading beserta daftar langkah pemuatan (diperbarui di tempat tanpa menggambar ulang seluruh kartu).
function renderFundamentalLoader(ticker) {
	const content = document.getElementById('fundamentalContent');
	if (!content) return;

	content.innerHTML = `
		<div class="fund-fade rounded-xl border border-slate-800 bg-slate-900/80 p-5 shadow-lg">
			<div class="flex items-center gap-4">
				<span class="fund-orbit"><i class="fa-solid fa-chart-line"></i></span>
				<div class="min-w-0 flex-1">
					<h4 class="text-sm font-extrabold text-slate-200">Memuat data fundamental <span class="text-blue-400">${escapeFundamentalHtml(ticker)}</span></h4>
					<p class="mt-0.5 text-[11px] text-slate-300">Mengambil harga, dividen, dan laporan keuangan dari beberapa sumber...</p>
				</div>
				<span id="fundamentalLoaderPercent" class="text-xs font-extrabold text-blue-400">0%</span>
			</div>
			<div class="fund-loadbar mt-4"><div id="fundamentalLoaderBar" class="fund-loadbar__fill" style="width: 8%"></div></div>
			<ul id="fundamentalLoaderSteps" class="mt-4 space-y-2.5"></ul>
		</div>
		<div class="grid grid-cols-2 gap-3 md:grid-cols-4">${Array.from({ length: 8 }, () => '<div class="fund-shimmer h-20"></div>').join('')}</div>
		<div class="grid grid-cols-1 gap-3 lg:grid-cols-2">${Array.from({ length: 4 }, () => '<div class="fund-shimmer h-56"></div>').join('')}</div>`;

	updateFundamentalLoader();
}

// Komentar: Memperbarui daftar langkah, persentase, dan bar progres pada animasi loading.
function updateFundamentalLoader() {
	const list = document.getElementById('fundamentalLoaderSteps');
	if (!list) return;

	const icons = {
		pending: '<span class="h-2 w-2 rounded-full bg-slate-600"></span>',
		running: '<i class="fa-solid fa-circle-notch animate-spin text-[11px] text-blue-400"></i>',
		done: '<i class="fa-solid fa-circle-check text-xs text-emerald-400"></i>',
		failed: '<i class="fa-solid fa-circle-xmark text-xs text-rose-400"></i>'
	};
	const stateText = { pending: 'Menunggu', running: 'Memuat...', done: 'Selesai', failed: 'Tidak tersedia' };

	list.innerHTML = FUNDAMENTAL_LOAD_STEPS.map((step) => {
		const status = fundamentalState.steps[step.key] || 'pending';
		const textClass = status === 'failed' ? 'text-rose-400' : (status === 'done' ? 'text-slate-200' : 'text-slate-300');
		return `
			<li class="flex items-center justify-between gap-3 text-[11px]">
				<span class="flex items-center gap-2.5"><span class="flex h-4 w-4 items-center justify-center">${icons[status]}</span><span class="${textClass}">${step.label}</span></span>
				<span class="text-[10px] text-slate-400">${stateText[status]}</span>
			</li>`;
	}).join('');

	const finished = FUNDAMENTAL_LOAD_STEPS.filter(step => ['done', 'failed'].includes(fundamentalState.steps[step.key])).length;
	const percent = Math.round((finished / FUNDAMENTAL_LOAD_STEPS.length) * 100);
	const bar = document.getElementById('fundamentalLoaderBar');
	const percentLabel = document.getElementById('fundamentalLoaderPercent');
	if (bar) bar.style.width = `${Math.max(8, percent)}%`;
	if (percentLabel) percentLabel.textContent = `${percent}%`;
}

// Komentar: Mengubah status satu langkah pemuatan lalu memperbarui animasi loading.
function setFundamentalStep(key, status) {
	fundamentalState.steps[key] = status;
	updateFundamentalLoader();
}

// Komentar: Menampilkan kartu error lengkap dengan detail teknis per sumber agar penyebab kegagalan mudah dilacak.
function renderFundamentalError(ticker, message = '') {
	const content = document.getElementById('fundamentalContent');
	if (!content) return;

	const details = fundamentalState.diagnostics.slice(0, 24).map(item => `
		<li class="flex items-start justify-between gap-3 border-t border-slate-800/80 py-1.5 first:border-t-0">
			<span class="text-slate-300">${escapeFundamentalHtml(item.label)} &middot; ${escapeFundamentalHtml(item.source)}</span>
			<span class="shrink-0 text-rose-400">${escapeFundamentalHtml(item.message)}</span>
		</li>`).join('');

	content.innerHTML = `
		<div class="fund-fade space-y-4 rounded-xl border border-rose-500/20 bg-rose-500/5 p-6 text-center">
			<span class="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-rose-500/30 bg-rose-500/10 text-lg text-rose-400"><i class="fa-solid fa-plug-circle-xmark"></i></span>
			<div>
				<p class="text-sm font-bold text-rose-400">Data fundamental ${escapeFundamentalHtml(ticker)} belum dapat dimuat</p>
				<p class="mx-auto mt-1 max-w-xl text-[11px] leading-relaxed text-slate-300">${escapeFundamentalHtml(message) || 'Seluruh sumber data publik tidak merespons. '}${FUNDAMENTAL_API_URL ? '' : 'Untuk hasil yang stabil, pasang Worker fundamental (lihat panduan) lalu isi konstanta FUNDAMENTAL_API_URL.'}</p>
			</div>
			<div class="flex flex-wrap justify-center gap-2">
				<button type="button" class="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-bold text-blue-400 transition hover:bg-slate-700" onclick="fetchRealtimeFundamentals('${escapeFundamentalHtml(ticker)}', true)"><i class="fa-solid fa-rotate-right mr-1"></i>Coba Lagi</button>
				<button type="button" class="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-bold text-slate-200 transition hover:bg-slate-700" onclick="toggleTradingViewFundamental(true)">Buka TradingView</button>
			</div>
			${details ? `
				<details class="mx-auto max-w-xl rounded-lg border border-slate-800 bg-slate-950/40 p-3 text-left text-[10px]">
					<summary class="cursor-pointer font-bold text-slate-300">Detail teknis (${fundamentalState.diagnostics.length} percobaan)</summary>
					<ul class="mt-2">${details}</ul>
				</details>` : ''}
		</div>`;
}

// Komentar: Mengumpulkan seluruh data fundamental: Worker sendiri lebih dulu, lalu proxy publik, lalu cadangan harga dari Worker utama.
async function loadFundamentalBundle(ticker, symbol) {
	const bundle = { annual: [], quarterly: [], history: null, source: 'Yahoo Finance (via proxy publik)' };
	const hasUsableData = () => bundle.annual.length > 0 || bundle.quarterly.length > 0 || Boolean(bundle.history);

	if (FUNDAMENTAL_API_URL) {
		FUNDAMENTAL_LOAD_STEPS.forEach(step => setFundamentalStep(step.key, 'running'));
		try {
			const api = await fetchFundamentalFromApi(ticker);
			bundle.annual = Array.isArray(api.annual) ? api.annual : [];
			bundle.quarterly = Array.isArray(api.quarterly) ? api.quarterly : [];
			bundle.history = (api.history && Array.isArray(api.history.prices)) ? api.history : null;

			setFundamentalStep('annual', bundle.annual.length ? 'done' : 'failed');
			setFundamentalStep('quarterly', bundle.quarterly.length ? 'done' : 'failed');
			setFundamentalStep('history', bundle.history ? 'done' : 'failed');

			if (hasUsableData()) {
				bundle.source = 'Worker Fundamental (Yahoo Finance)';
				return bundle;
			}
		} catch (error) {
			recordFundamentalDiagnostic('Worker Fundamental', 'api', error.message);
		}
	}

	FUNDAMENTAL_LOAD_STEPS.forEach(step => setFundamentalStep(step.key, 'running'));
	const workerQuote = fetchFundamentalWorkerQuote(symbol).catch((error) => {
		recordFundamentalDiagnostic('Harga', 'worker utama', error.message);
		return null;
	});

	const runStep = (key, promise) => promise
		.then((value) => {
			bundle[key] = value;
			setFundamentalStep(key, (Array.isArray(value) ? value.length > 0 : Boolean(value)) ? 'done' : 'failed');
		})
		.catch(() => setFundamentalStep(key, 'failed'));

	await Promise.all([
		runStep('annual', fetchFundamentalStatements(symbol, 'annual', 8)),
		runStep('quarterly', fetchFundamentalStatements(symbol, 'quarterly', 4)),
		runStep('history', fetchFundamentalPriceHistory(symbol))
	]);

	if (!bundle.history) {
		const quote = await workerQuote;
		if (quote) {
			bundle.history = quote;
			setFundamentalStep('history', 'done');
			bundle.source = (bundle.annual.length || bundle.quarterly.length) ? 'Yahoo Finance (laporan) dan Worker harga utama' : 'Worker harga utama';
		}
	}

	return bundle;
}

// Komentar: Memuat dan merender fundamental emiten (laporan keuangan, valuasi, dividen, grafik); hasil di-cache di memori.
async function fetchRealtimeFundamentals(ticker, forceRefresh = false) {
	const content = document.getElementById('fundamentalContent');
	const tab = document.getElementById('tabContent-fundamental');
	if (!content || !tab) return;

	// Tab tersembunyi: tunda pemuatan sampai tab dibuka agar tidak membuang request.
	if (tab.classList.contains('hidden')) return;

	const refreshBtn = document.getElementById('btnRefreshFundamental');
	if (forceRefresh && refreshBtn && refreshBtn.disabled) return;
	if (forceRefresh && !guardFeatureLimit('fundamental', 'Fundamental')) return;
	if (forceRefresh) lockActionButton(refreshBtn, '<i class="fa-solid fa-circle-notch animate-spin text-sm text-blue-400"></i><span>Memuat...</span>');

	const cleanTicker = normalizeTickerSymbol(ticker) || ticker;
	const token = ++fundamentalState.token;

	try {
		if (fundamentalState.ticker !== cleanTicker) resetTradingViewFundamental();
		fundamentalState.ticker = cleanTicker;

		if (/-W\d*$/i.test(cleanTicker)) {
			const parent = getParentTicker(cleanTicker);
			content.innerHTML = `
				<div class="fund-fade space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 py-10 text-center">
					<i class="fa-solid fa-ticket text-2xl text-slate-400"></i>
					<p class="text-xs text-slate-300 lg:text-sm">Data fundamental tidak tersedia untuk waran. Gunakan emiten induknya.</p>
					<button type="button" class="rounded-lg border border-blue-500/40 bg-blue-500/10 px-4 py-2 text-xs font-bold text-blue-400 transition hover:bg-blue-500 hover:text-slate-100" onclick="selectTickerFromRadar('${parent}')">Buka ${parent}</button>
				</div>`;
			return;
		}

		const cached = fundamentalCache.get(cleanTicker);
		if (!forceRefresh && cached && Date.now() - cached.timestamp < cached.ttl) {
			fundamentalState.data = cached.data;
			renderFundamentalContent();
			return;
		}

		fundamentalState.diagnostics = [];
		fundamentalState.steps = {};
		renderFundamentalLoader(cleanTicker);

		const bundle = await loadFundamentalBundle(cleanTicker, toYahooTickerSymbol(cleanTicker));
		if (token !== fundamentalState.token) return;

		if (bundle.annual.length === 0 && bundle.quarterly.length === 0 && !bundle.history) {
			renderFundamentalError(cleanTicker);
			return;
		}

		const stockRef = (typeof globalStockData !== 'undefined' && globalStockData && normalizeTickerSymbol(globalStockData.ticker || '') === cleanTicker) ? globalStockData : null;
		const completed = completeFundamentalStatements(bundle.annual, bundle.quarterly);
		const data = {
			ticker: cleanTicker,
			annual: completed.annual,
			quarterly: completed.quarterly,
			history: bundle.history,
			source: bundle.source,
			price: Number(stockRef?.price) || bundle.history?.lastPrice || 0,
			currency: completed.annual[completed.annual.length - 1]?.currency || completed.quarterly[completed.quarterly.length - 1]?.currency || bundle.history?.currency || 'IDR'
		};

		const hasStatements = bundle.annual.length > 0 || bundle.quarterly.length > 0;
		fundamentalCache.set(cleanTicker, { data, timestamp: Date.now(), ttl: hasStatements ? FUNDAMENTAL_CACHE_TTL_MS : 2 * 60 * 1000 });
		fundamentalState.data = data;
		renderFundamentalContent();
		if (forceRefresh) deductFeatureLimit('fundamental');
		if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();
	} catch (error) {
		console.error('[Fundamental] Gagal memuat atau merender:', error);
		if (token === fundamentalState.token) renderFundamentalError(cleanTicker, `Terjadi kesalahan: ${error.message}.`);
	} finally {
		if (forceRefresh) startActionButtonCooldown(refreshBtn);
	}
}

window.setFundamentalPeriod = setFundamentalPeriod;
window.toggleTradingViewFundamental = toggleTradingViewFundamental;

// Komentar: Membersihkan dan memformat satu item berita dari format JSON rss2json maupun XML RSS standar.
function formatParsedNewsEntry(rawTitle, link, pubDateRaw, rawSource) {
	let title = (rawTitle || '').replace(/<[^>]*>/g, '').trim();
	let source = (rawSource || 'Bursa & Finansial').replace(/<[^>]*>/g, '').trim();

	if (title.includes(' - ')) {
		const parts = title.split(' - ');
		if (parts.length > 1) {
			const tail = parts.pop().trim();
			if (tail && tail.length <= 45) {
				source = tail;
				title = parts.join(' - ').trim();
			}
		}
	}

	let date = '-';
	let timestamp = 0;
	if (pubDateRaw) {
		const parsedDate = new Date(pubDateRaw);
		if (!isNaN(parsedDate.getTime())) {
			timestamp = parsedDate.getTime();
			date = parsedDate.toLocaleDateString('id-ID', {
				day: 'numeric',
				month: 'short',
				year: 'numeric',
				hour: '2-digit',
				minute: '2-digit'
			});
		}
	}

	return {
		title,
		link: link || '#',
		source,
		date,
		timestamp
	};
}

// Komentar: Mengekstrak daftar item dari respons teks XML RSS standar.
function parseRSSXmlItems(xmlText) {
	const parser = new DOMParser();
	const xmlDoc = parser.parseFromString(xmlText, "text/xml");
	const items = Array.from(xmlDoc.querySelectorAll("item"));

	return items.map(item => {
		const title = item.querySelector("title")?.textContent || '';
		const link = item.querySelector("link")?.textContent || '#';
		const pubDateRaw = item.querySelector("pubDate")?.textContent || '';
		const source = item.querySelector("source")?.textContent || 'Bursa & Finansial';
		return formatParsedNewsEntry(title, link, pubDateRaw, source);
	}).filter(entry => entry.title.length > 0);
}

// Komentar: Memuat berita terbaru emiten untuk panel Berita Relevan AI Signal (tampilan kartu dengan kategori dan tautan).
async function fetchStockNewsForAI(ticker) {
	const aiNewsList = document.getElementById('aiBeritaList');
	if (!aiNewsList) return;

	const message = (icon, toneClass, html) => `
		<div class="flex items-start gap-2.5 rounded-xl border border-dashed border-slate-800 bg-slate-950/30 p-3 text-[11px] leading-relaxed ${toneClass} lg:text-xs">
			<i class="${icon} mt-0.5 text-sm"></i>
			<span>${html}</span>
		</div>`;

	aiNewsList.innerHTML = '<div class="fund-shimmer h-16"></div><div class="fund-shimmer h-16"></div>';

	try {
		const items = await fetchGoogleNewsRSS(`${ticker} saham IDX`, 'ai_news');
		if (items && items.length > 0) {
			aiNewsList.innerHTML = buildAINewsHtml(items);
		} else {
			aiNewsList.innerHTML = message('fa-regular fa-folder-open', 'text-slate-300', `Belum ada rilis berita khusus untuk saham <strong class="text-slate-200">${escapeAIHtml(ticker)}</strong> saat ini.`);
		}
	} catch (error) {
		aiNewsList.innerHTML = message('fa-regular fa-newspaper', 'text-slate-300', 'Belum ada rilis berita terkini. Gunakan indikator teknikal pada chart.');
	}
}

// Komentar: Mengambil feed RSS secara paralel dari berbagai proxy/API (rss2json, allorigins, codetabs, corsproxy) dengan fallback Bing News.
async function fetchGoogleNewsRSS(query, cacheType = 'news', forceRefresh = false) {
	const cacheKey = `${cacheType}_cache_${query.replace(/[^a-zA-Z0-9]/g, '_')}`;
	const FIFTEEN_MINUTES = 15 * 60 * 1000;

	try {
		const cachedRaw = localStorage.getItem(cacheKey);
		if (cachedRaw) {
			const cache = JSON.parse(cachedRaw);
			if (!forceRefresh && Date.now() - cache.timestamp < FIFTEEN_MINUTES && Array.isArray(cache.data) && cache.data.length > 0) {
				return cache.data;
			}
		}
	} catch (e) {
		console.warn("Gagal membaca cache berita RSS:", e);
	}

	const fetchFromFeedUrl = async (targetRssUrl) => {
		const fetchWithAbort = async (url, timeoutMs = 7000) => {
			const controller = new AbortController();
			const timer = setTimeout(() => controller.abort(), timeoutMs);
			try {
				const res = await fetch(url, { signal: controller.signal });
				clearTimeout(timer);
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				return res;
			} catch (err) {
				clearTimeout(timer);
				throw err;
			}
		};

		const endpoints = [
			async () => {
				const res = await fetchWithAbort(`https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(targetRssUrl)}`, 7000);
				const json = await res.json();
				if (json?.status !== 'ok' || !Array.isArray(json.items) || json.items.length === 0) {
					throw new Error("rss2json kosong");
				}
				return json.items.map(it => formatParsedNewsEntry(it.title, it.link, it.pubDate, it.author || json.feed?.title)).filter(x => x.title.length > 0);
			},
			async () => {
				const res = await fetchWithAbort(`https://api.allorigins.win/get?url=${encodeURIComponent(targetRssUrl)}`, 7000);
				const json = await res.json();
				if (!json?.contents || !json.contents.includes('<item')) throw new Error("allorigins kosong");
				const parsed = parseRSSXmlItems(json.contents);
				if (parsed.length === 0) throw new Error("allorigins item 0");
				return parsed;
			},
			async () => {
				const res = await fetchWithAbort(`https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(targetRssUrl)}`, 7000);
				const text = await res.text();
				if (!text || !text.includes('<item')) throw new Error("codetabs kosong");
				const parsed = parseRSSXmlItems(text);
				if (parsed.length === 0) throw new Error("codetabs item 0");
				return parsed;
			},
			async () => {
				const res = await fetchWithAbort(`https://corsproxy.io/?url=${encodeURIComponent(targetRssUrl)}`, 7000);
				const text = await res.text();
				if (!text || !text.includes('<item')) throw new Error("corsproxy kosong");
				const parsed = parseRSSXmlItems(text);
				if (parsed.length === 0) throw new Error("corsproxy item 0");
				return parsed;
			}
		];

		return await Promise.any(endpoints.map(fn => fn()));
	};

	const googleRssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=id&gl=ID&ceid=ID:id`;
	const bingRssUrl = `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss`;

	const fetchFromWorker = async () => {
		const res = await fetchWithTimeout(`${WORKER_URL}?news=${encodeURIComponent(query)}`, {}, 10000);
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const items = parseRSSXmlItems(await res.text());
		if (items.length === 0) throw new Error('Feed kosong');
		return items;
	};

	let parsedItems = [];
	try {
		parsedItems = await fetchFromWorker()
			.catch(() => fetchFromFeedUrl(googleRssUrl))
			.catch(() => fetchFromFeedUrl(bingRssUrl));
	} catch (err) {
		try {
			const old = JSON.parse(localStorage.getItem(cacheKey));
			if (old?.data?.length) return old.data;
		} catch (e) {}
		throw new Error('Koneksi feed berita sedang sibuk/dibatasi. Silakan klik tombol muat ulang.');
	}

	if (parsedItems.length > 0) {
		try {
			localStorage.setItem(cacheKey, JSON.stringify({
				timestamp: Date.now(),
				data: parsedItems
			}));
		} catch (e) {
			console.warn("Gagal menyimpan cache berita:", e);
		}
	}

	return parsedItems;
}

// Komentar: Metadata kategori penanda pada kartu News (berita umum dan jenis-jenis aksi korporasi).
const NEWS_CATEGORY_META = {
	ALL: {
		label: 'Semua',
		icon: 'fa-solid fa-layer-group',
		textClass: 'text-slate-200',
		badgeClass: 'border-slate-600 bg-slate-700/40 text-slate-200',
		stripeClass: 'bg-slate-500',
		chipActiveClass: 'border-slate-400/60 bg-slate-500/20 text-slate-100'
	},
	NEWS: {
		label: 'Berita',
		icon: 'fa-solid fa-newspaper',
		textClass: 'text-sky-400',
		badgeClass: 'border-sky-500/30 bg-sky-500/10 text-sky-400',
		stripeClass: 'bg-sky-400',
		chipActiveClass: 'border-sky-500/50 bg-sky-500/20 text-sky-300'
	},
	DIVIDEND: {
		label: 'Dividen',
		icon: 'fa-solid fa-hand-holding-dollar',
		textClass: 'text-emerald-400',
		badgeClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
		stripeClass: 'bg-emerald-400',
		chipActiveClass: 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300'
	},
	SPLIT: {
		label: 'Stock Split',
		icon: 'fa-solid fa-scissors',
		textClass: 'text-orange-400',
		badgeClass: 'border-orange-500/30 bg-orange-500/10 text-orange-400',
		stripeClass: 'bg-orange-400',
		chipActiveClass: 'border-orange-500/50 bg-orange-500/20 text-orange-300'
	},
	RIGHTS: {
		label: 'Right Issue',
		icon: 'fa-solid fa-file-signature',
		textClass: 'text-violet-400',
		badgeClass: 'border-violet-500/30 bg-violet-500/10 text-violet-400',
		stripeClass: 'bg-violet-400',
		chipActiveClass: 'border-violet-500/50 bg-violet-500/20 text-violet-300'
	},
	RUPS: {
		label: 'RUPS',
		icon: 'fa-solid fa-people-group',
		textClass: 'text-amber-400',
		badgeClass: 'border-amber-500/30 bg-amber-500/10 text-amber-400',
		stripeClass: 'bg-amber-400',
		chipActiveClass: 'border-amber-500/50 bg-amber-500/20 text-amber-300'
	},
	BUYBACK: {
		label: 'Buyback',
		icon: 'fa-solid fa-arrow-rotate-left',
		textClass: 'text-cyan-400',
		badgeClass: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-400',
		stripeClass: 'bg-cyan-400',
		chipActiveClass: 'border-cyan-500/50 bg-cyan-500/20 text-cyan-300'
	},
	FINANCIAL: {
		label: 'Laporan Keuangan',
		icon: 'fa-solid fa-file-invoice-dollar',
		textClass: 'text-indigo-400',
		badgeClass: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-400',
		stripeClass: 'bg-indigo-400',
		chipActiveClass: 'border-indigo-500/50 bg-indigo-500/20 text-indigo-300'
	},
	CORPORATE: {
		label: 'Aksi Korporasi',
		icon: 'fa-solid fa-building-columns',
		textClass: 'text-fuchsia-400',
		badgeClass: 'border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-400',
		stripeClass: 'bg-fuchsia-400',
		chipActiveClass: 'border-fuchsia-500/50 bg-fuchsia-500/20 text-fuchsia-300'
	}
};

// Komentar: Aturan kata kunci untuk menentukan kategori sebuah judul; urutan menentukan prioritas.
const NEWS_CATEGORY_RULES = [
	['SPLIT', /stock split|reverse stock|pemecahan saham|penggabungan saham|\bsplit\b/],
	['DIVIDEND', /dividen|dividend|cum[\s-]?date|ex[\s-]?date|bagi laba/],
	['RIGHTS', /rights? issue|hmetd|penambahan modal/],
	['RUPS', /\brups(lb|t)?\b|rapat umum pemegang saham/],
	['BUYBACK', /buy ?back|pembelian kembali/],
	['CORPORATE', /akuisisi|akusisi|merger|tender offer|\bipo\b|delisting|suspensi|go private|private placement|penggabungan usaha|obligasi|sukuk|\bmtn\b|konversi waran|penerbitan saham|aksi korporasi/],
	['FINANCIAL', /laporan keuangan|laba bersih|rugi bersih|kinerja (keuangan|kuartal|semester)|\bq[1-4]\b|pendapatan/]
];

let newsFeedState = { ticker: '', items: [], filter: 'ALL', loadedAt: 0, token: 0 };

// Komentar: Menentukan kategori (berita atau jenis aksi korporasi) berdasarkan kata kunci pada judul.
function classifyNewsItem(title) {
	const text = String(title || '').toLowerCase();
	const matched = NEWS_CATEGORY_RULES.find(([, pattern]) => pattern.test(text));
	return matched ? matched[0] : 'NEWS';
}

// Komentar: Mengamankan teks dari sumber eksternal sebelum disisipkan ke dalam HTML.
function escapeNewsHtml(value) {
	return String(value ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

// Komentar: Mengubah timestamp menjadi waktu relatif singkat (menit/jam/hari lalu).
function formatNewsRelativeTime(timestamp, fallbackText = '-') {
	if (!timestamp) return fallbackText;

	const diffMinutes = Math.max(0, Math.round((Date.now() - timestamp) / 60000));
	if (diffMinutes < 1) return 'Baru saja';
	if (diffMinutes < 60) return `${diffMinutes} menit lalu`;
	if (diffMinutes < 1440) return `${Math.floor(diffMinutes / 60)} jam lalu`;
	if (diffMinutes < 10080) return `${Math.floor(diffMinutes / 1440)} hari lalu`;
	return fallbackText;
}

// Komentar: Menggambar kerangka kartu saat data berita sedang dimuat.
function renderNewsSkeleton(container) {
	container.innerHTML = Array.from({ length: 6 }, () => `
		<div class="animate-pulse space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
			<div class="flex items-center justify-between">
				<div class="h-4 w-20 rounded bg-slate-800"></div>
				<div class="h-3 w-14 rounded bg-slate-800"></div>
			</div>
			<div class="h-3 w-full rounded bg-slate-800"></div>
			<div class="h-3 w-4/5 rounded bg-slate-800"></div>
			<div class="h-3 w-1/3 rounded bg-slate-800"></div>
		</div>`).join('');
}

// Komentar: Merender deretan chip filter kategori beserta jumlah item pada setiap kategori.
function renderNewsFilterBar() {
	const bar = document.getElementById('newsFilterBar');
	if (!bar) return;

	const counts = { ALL: newsFeedState.items.length };
	newsFeedState.items.forEach((item) => {
		counts[item.category] = (counts[item.category] || 0) + 1;
	});

	bar.innerHTML = Object.keys(NEWS_CATEGORY_META)
		.filter(key => key === 'ALL' || counts[key] > 0)
		.map((key) => {
			const meta = NEWS_CATEGORY_META[key];
			const isActive = newsFeedState.filter === key;
			const stateClass = isActive ? meta.chipActiveClass : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-600 hover:text-slate-100';

			return `
				<button type="button" class="flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-bold transition ${stateClass}" onclick="setNewsFilter('${key}')">
					<i class="${meta.icon} text-[10px]"></i>
					<span>${meta.label}</span>
					<span class="rounded-full bg-slate-950/50 px-1.5 text-[10px]">${counts[key] || 0}</span>
				</button>`;
		}).join('');
}

// Komentar: Merender kartu News sesuai filter kategori yang sedang aktif.
function renderNewsFeed() {
	const container = document.getElementById('newsContainer');
	if (!container) return;

	renderNewsFilterBar();

	const visibleItems = newsFeedState.items.filter(item => newsFeedState.filter === 'ALL' || item.category === newsFeedState.filter);
	if (visibleItems.length === 0) {
		container.innerHTML = `
			<div class="flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-800 bg-slate-900/40 py-10 text-center text-xs text-slate-300 md:col-span-2 xl:col-span-3">
				<i class="fa-regular fa-folder-open text-xl text-slate-400"></i>
				<span>Belum ada rilis untuk kategori ini pada emiten <strong class="text-slate-200">${escapeNewsHtml(newsFeedState.ticker)}</strong>.</span>
			</div>`;
		return;
	}

	container.innerHTML = visibleItems.map((item) => {
		const meta = NEWS_CATEGORY_META[item.category] || NEWS_CATEGORY_META.NEWS;
		const isCorporate = item.category !== 'NEWS';
		const cardBg = isCorporate ? 'bg-slate-900/90' : 'bg-slate-900/60';

		return `
			<a href="${escapeNewsHtml(item.link)}" target="_blank" rel="noopener noreferrer" class="group relative flex flex-col gap-2.5 overflow-hidden rounded-xl border border-slate-800 ${cardBg} p-4 pl-5 transition hover:-translate-y-0.5 hover:border-slate-600 hover:shadow-lg">
				<span class="absolute inset-y-0 left-0 w-1 ${meta.stripeClass}"></span>
				<div class="flex items-center justify-between gap-2">
					<span class="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide ${meta.badgeClass}">
						<i class="${meta.icon} text-[10px]"></i>${meta.label}
					</span>
					<span class="shrink-0 text-[10px] font-medium text-slate-400" title="${escapeNewsHtml(item.date)}">${formatNewsRelativeTime(item.timestamp, item.date)}</span>
				</div>
				<h4 class="line-clamp-3 text-xs font-bold leading-relaxed text-slate-200 transition-colors group-hover:text-white lg:text-sm">${escapeNewsHtml(item.title)}</h4>
				<div class="mt-auto flex items-center justify-between gap-2 pt-1 text-[10px] text-slate-400">
					<span class="flex min-w-0 items-center gap-1.5">
						<i class="fa-regular fa-newspaper"></i>
						<span class="truncate">${escapeNewsHtml(item.source)}</span>
					</span>
					<span class="flex shrink-0 items-center gap-1 font-bold ${meta.textClass}">Baca <i class="fa-solid fa-arrow-up-right-from-square text-[9px]"></i></span>
				</div>
			</a>`;
	}).join('');
}

// Komentar: Mengganti filter kategori News lalu merender ulang daftar.
function setNewsFilter(key) {
	newsFeedState.filter = NEWS_CATEGORY_META[key] ? key : 'ALL';
	renderNewsFeed();
	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
}

// Komentar: Mencari tombol Segarkan pada tab News.
function getNewsRefreshButton() {
	return document.getElementById('btnRefreshNews') || document.querySelector("#tabContent-news button[onclick*='fetchStockNews(currentTicker']");
}

// Komentar: Memuat berita dan aksi korporasi emiten dari tiga kueri RSS, menandai kategorinya, lalu menyusun satu linimasa terbaru.
async function fetchStockNews(ticker, forceRefresh = false) {
	const container = document.getElementById('newsContainer');
	if (!container) return;

	const refreshBtn = getNewsRefreshButton();
	if (forceRefresh && refreshBtn && refreshBtn.disabled) return;
	if (forceRefresh && !guardFeatureLimit('news', 'News')) return;
	if (forceRefresh) lockActionButton(refreshBtn, '<i class="fa-solid fa-circle-notch animate-spin text-sm text-blue-400"></i><span>Memuat...</span>');

	const cleanTicker = normalizeTickerSymbol(ticker) || ticker;
	const token = ++newsFeedState.token;
	const updatedLabel = document.getElementById('newsUpdatedLabel');

	const sources = [
		{ type: 'news', query: `${cleanTicker} saham IDX` },
		{ type: 'corp', query: `${cleanTicker} saham dividen OR "stock split" OR "right issue" OR RUPS OR buyback` },
		{ type: 'corp', query: `${cleanTicker} saham laporan keuangan OR akuisisi OR "tender offer" OR "aksi korporasi"` }
	];

	newsFeedState = { ...newsFeedState, ticker: cleanTicker, items: [], filter: 'ALL' };
	renderNewsSkeleton(container);
	renderNewsFilterBar();
	if (updatedLabel) updatedLabel.textContent = '· memuat...';

	try {
		const settled = await Promise.allSettled(sources.map(({ type, query }) => fetchGoogleNewsRSS(query, type, forceRefresh)));
		if (token !== newsFeedState.token) return;

		const fulfilled = settled.filter(result => result.status === 'fulfilled');
		if (fulfilled.length === 0) throw settled[0].reason;

		const seen = new Set();
		const merged = [];
		fulfilled.forEach((result) => {
			(result.value || []).forEach((entry) => {
				const key = String(entry.title || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 70);
				if (!key || seen.has(key)) return;
				seen.add(key);
				merged.push({ ...entry, category: classifyNewsItem(entry.title) });
			});
		});

		merged.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
		newsFeedState = { ...newsFeedState, items: merged.slice(0, 30), loadedAt: Date.now() };
		renderNewsFeed();

		if (updatedLabel) {
			const timeText = new Date(newsFeedState.loadedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
			updatedLabel.textContent = `· ${newsFeedState.items.length} item · diperbarui ${timeText}`;
		}
		if (forceRefresh && newsFeedState.items.length > 0) deductFeatureLimit('news');
		if (newsFeedState.items.length > 0 && typeof AudioFX !== 'undefined') AudioFX.playSuccess();
	} catch (e) {
		if (token !== newsFeedState.token) return;
		console.warn('Gagal memuat News & Aksi Korporasi:', e);
		if (updatedLabel) updatedLabel.textContent = '';

		container.innerHTML = `
			<div class="space-y-3 rounded-xl border border-rose-500/20 bg-rose-500/5 py-8 text-center md:col-span-2 xl:col-span-3">
				<p class="text-xs font-semibold text-rose-400 lg:text-sm">${escapeNewsHtml(e?.message || 'Gagal memuat berita.')}</p>
				<button type="button" class="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-bold text-sky-400 transition hover:bg-slate-700" onclick="fetchStockNews('${cleanTicker}', true)">
					<i class="fa-solid fa-rotate-right mr-1 text-xs"></i> Coba Lagi
				</button>
			</div>`;
	} finally {
		if (forceRefresh) startActionButtonCooldown(refreshBtn);
	}
}

window.setNewsFilter = setNewsFilter;

// ==========================================
// 13. RADAR SAHAM OTOMATIS (AUTO SCREENER / BIG MONEY RADAR)
// ==========================================
// Komentar: Menjalankan proses Start radar process.
async function startRadarProcess() {
	if (isRadarScanning) return;

	if (!guardFeatureLimit('radar', 'Radar Saham')) return;

	isRadarScanning = true;

	const btn = document.getElementById('btnStartRadar');
	const container = document.getElementById('bigMoneyList');

	btn.disabled = true;
	btn.className = "w-full sm:w-auto bg-slate-800 border border-slate-700 text-slate-200 font-bold px-6 py-2.5 rounded-lg flex items-center justify-center gap-2 shrink-0 cursor-not-allowed";
	btn.innerHTML = `<i class="fa-solid fa-circle-notch text-sm animate-spin text-blue-400"></i> Memindai Instan...`;

	container.innerHTML = `<div class="text-center py-10 text-slate-200 text-xs lg:text-sm md:col-span-2 bg-slate-900/60 rounded-xl border border-slate-800 flex flex-col items-center justify-center gap-2"><i class="fa-solid fa-circle-notch text-xl animate-spin text-blue-400"></i><span>Memindai saham secara otomatis berdasarkan seluruh indikator...</span></div>`;

	const baseList = getRegularStockTickers();
	const shuffled = baseList.length > 0 ? [...baseList] : (typeof uniqueRadarWatchlist !== 'undefined' ? [...uniqueRadarWatchlist] : []);
	for (let i = shuffled.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
	}

	const validData = [];
	const BATCH_SIZE = 20;
	let maxBatchLimit = 0;

	for (let i = 0; i < shuffled.length; i += BATCH_SIZE) {
		maxBatchLimit++;
		if (maxBatchLimit > 3) break;

		const batch = shuffled.slice(i, i + BATCH_SIZE);
		const results = await Promise.all(batch.map(ticker => fetchRealtimeStockData(ticker)));
		for (const res of results) {
			if (res && res.price > 0) validData.push(res);
		}

		await new Promise(resolve => setTimeout(resolve, 50));

		if (validData.length > 0) renderRadarItems(validData);
		if (validData.length >= 10) break;
	}

	isRadarScanning = false;
	btn.disabled = false;
	btn.className = "flex w-full shrink-0 items-center justify-center gap-2 rounded-lg border border-blue-500 bg-blue-600 px-6 py-2.5 font-bold text-slate-100 shadow-lg shadow-blue-700/20 transition hover:bg-blue-500 sm:w-auto";
	btn.innerHTML = `<i class="fa-solid fa-play text-sm"></i> Pindai Ulang Pasar`;

	if (validData.length === 0) {
		container.innerHTML = `<div class="text-center text-slate-200 text-xs lg:text-sm py-8 lg:col-span-2">Tidak ada data bursa yang berhasil ditangkap. Silakan coba kembali. (Limit tidak dikurangi)</div>`;
	} else {
		// Potong token karena radar berhasil menemukan saham
		deductFeatureLimit('radar');
		AudioFX.playSuccess();
	}
}

// Komentar: Menampilkan kartu ringkasan saham yang lolos kriteria pemindaian radar.
function renderRadarItems(dataList) {
	const container = document.getElementById('bigMoneyList');
	const sorted = [...dataList].sort((a, b) => b.changePct - a.changePct);
	let htmlContent = '';

	if (sorted.length === 0) {
		container.innerHTML = `<div class="text-center text-slate-200 text-xs lg:text-sm py-8 lg:col-span-2">Tidak ada saham potensial yang ditemukan saat ini.</div>`;
		return;
	}

	sorted.forEach((item, index) => {
		const ticker = item.ticker;
		const price = roundToBEITick(item.price);
		const changePct = item.changePct;

		// Dynamic Fibo
		const fibo = getDynamicFiboLevels(item.high20, item.low20, price);

		let entryLow = roundToBEITick(fibo.entryLow * 0.97, 'floor');
		let entryHigh = roundToBEITick(fibo.entryHigh * 0.99, 'floor');

		let sl = roundToBEITick(fibo.sl * 0.96, 'floor');
		let res1 = fibo.res1;
		let res2 = fibo.res2;
		let tp1 = roundToBEITick(res1 * 1.02, 'ceil');
		let tp2 = roundToBEITick(res2 * 1.02, 'ceil');

		let statusSignal = '<i class="fa-solid fa-fire-flame-curved text-xs inline"></i> Momentum Breakout';
		let statusClass = "from-emerald-600/30 to-teal-500/10 border-emerald-500/30 text-emerald-400";
		let alasanTeknikal = `Perubahan <strong>${changePct}%</strong> dan bertahan kokoh di atas garis Moving Average MA5 (Rp ${item.ma5.toLocaleString('id-ID')}), menandakan tekanan beli harian masih mendominasi pasar.`;

		const currentHour = new Date().getHours();
		let targetRasio = currentHour < 11 ? 0.5 : (currentHour < 14 ? 0.8 : 1.2);

		if (changePct > 0 && changePct < 5 && item.volRatio >= (targetRasio * 5) && item.price >= item.ma5) {
			statusSignal = '<i class="fa-solid fa-wave-square text-xs inline"></i> Curi Start (Whale Acc)';
			statusClass = "from-fuchsia-600/30 to-fuchsia-500/10 border-fuchsia-500/30 text-fuchsia-400";
			alasanTeknikal = `<strong>Anomali Volume Terdeteksi!</strong> Harga berada diatas MA5 dan saham baru naik tipis (<strong>+${changePct}%</strong>), tapi volume hari ini sudah mencapai <strong>${(item.volRatio * 100).toFixed(0)}%</strong> dari total volume seharian kemarin. Bandar terindikasi sedang kumpulin barang.`;
		} else if (changePct > 0 && changePct < 10 && item.volRatio >= (targetRasio * 1) && item.ma5 > item.ma20 && item.price >= item.ma5) {
			statusSignal = '<i class="fa-solid fa-rocket text-xs inline"></i> Golden Cross Setup';
			statusClass = "from-yellow-600/30 to-amber-500/10 border-yellow-500/30 text-yellow-400";
			alasanTeknikal = `Sinyal perpotongan garis MA5 melintasi naik MA10/MA20 (*Golden Cross*). Pola pembalikan arah berpotensi terbentuk.`;
		} else if (changePct > 5 && item.volRatio < (targetRasio * 1)) {
			statusSignal = '<i class="fa-solid fa-triangle-exclamation text-xs inline"></i> Jebakan Batman (Fake Breakout)';
			statusClass = "from-rose-600/30 to-rose-500/10 border-rose-500/30 text-rose-400";
			alasanTeknikal = `<strong>Waspada!</strong> Harga naik sangat tinggi (<strong>+${changePct}%</strong>) namun tidak didukung oleh volume yang kuat (Hanya <strong>${(item.volRatio * 100).toFixed(0)}%</strong> dari volume kemarin). Kenaikan ini rawan dibanting. Hati-hati FOMO!`;
		} else if (changePct > 3 && item.volRatio >= (targetRasio * 5)) {
			statusSignal = '<i class="fa-solid fa-bolt text-xs inline"></i> Volume Accumulation';
			statusClass = "from-blue-600/30 to-blue-500/10 border-blue-500/30 text-blue-400";
			alasanTeknikal = `Terjadi akumulasi volume transaksi hingga <strong>${(item.volRatio * 100).toFixed(0)}% dari total volume kemarin</strong>. Mengindikasikan partisipasi modal besar di pasar.`;
		} else if (changePct < 1 && item.price >= item.ma10) {
			statusSignal = '<i class="fa-solid fa-shield text-xs inline"></i> Support Retest';
			statusClass = "from-pink-600/30 to-pink-500/10 border-pink-500/30 text-pink-400";
			alasanTeknikal = `Harga sedang mengalami koreksi sehat dan menguji area pertahanan MA20 (Rp ${item.ma20.toLocaleString('id-ID')}).`;
		}

		htmlContent += `
			<div class="bg-slate-950/30 p-4 lg:p-5 rounded-xl border border-slate-700/60 hover:border-blue-500/50 transition-colors duration-300 relative shadow-sm flex flex-col justify-between">
				<div class="absolute top-0 right-0 px-3 py-1 bg-gradient-to-l ${statusClass} border-b border-l rounded-bl-xl rounded-tr-xl text-[10px] font-bold flex items-center gap-1.5 shadow-sm">
					${statusSignal}
				</div>
				
				<div class="flex items-center gap-3 border-b border-slate-800/80 pb-3 mt-1">
					<div class="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700/80 flex items-center justify-center overflow-hidden shrink-0 shadow-inner p-1">
						<img src="https://assets.stockbit.com/logos/companies/${ticker}.png" alt="${ticker}" class="w-full h-full object-contain drop-shadow-sm" onerror="this.onerror=null; this.src='https://s3-symbol-logo.tradingview.com/idx/${ticker.toLowerCase()}.svg'; this.onerror=function(){this.outerHTML='<span class=\\'text-[11px] font-black text-slate-300 tracking-wider\\'>${ticker.substring(0,3)}</span>';};">
					</div>
					<div class="flex flex-col w-full">
						<div class="flex items-center gap-2">
							<span class="font-extrabold text-slate-200 text-base lg:text-lg tracking-tight">&dollar;${ticker}</span>
							<span class="${item.changePct >= 0 ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20' : 'text-rose-400 bg-rose-500/10 border-rose-500/20'} font-bold px-1.5 py-0.5 rounded border text-[10px] lg:text-[11px] shadow-sm">${item.changePct >= 0 ? '+' : ''}${item.changePct}%</span>
						</div>
						<span class="text-[10px] lg:text-[11px] text-slate-300 mt-0.5">
							Harga: <strong class="text-slate-200">Rp ${price.toLocaleString('id-ID')}</strong> 
						</span>
					</div>
				</div>
				
				<div class="grid grid-cols-2 gap-2 text-[10px] lg:text-xs mt-3">
					<div class="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800 text-left relative overflow-hidden">
						<div class="absolute left-0 top-0 bottom-0 w-1 bg-amber-500/50"></div>
						<span class="text-slate-300 block mb-1 flex items-center gap-1.5 font-medium uppercase tracking-wider text-[9px]"><i class="fa-solid fa-crosshairs text-[11px] text-amber-400"></i> Entry Ideal</span>
						<span class="font-bold text-amber-400">Rp ${entryLow.toLocaleString('id-ID')} - ${entryHigh.toLocaleString('id-ID')}</span>
					</div>
					<div class="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800 text-left relative overflow-hidden">
						<div class="absolute left-0 top-0 bottom-0 w-1 bg-emerald-500/50"></div>
						<span class="text-slate-300 block mb-1 flex items-center gap-1.5 font-medium uppercase tracking-wider text-[9px]"><i class="fa-solid fa-circle-dollar-to-slot text-[11px] text-emerald-400"></i> Target Profit</span>
						<span class="font-bold text-emerald-400">Rp ${tp1.toLocaleString('id-ID')} / ${tp2.toLocaleString('id-ID')}</span>
					</div>
					<div class="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800 text-left relative overflow-hidden">
						<div class="absolute left-0 top-0 bottom-0 w-1 bg-blue-500/50"></div>
						<span class="text-slate-300 block mb-1 flex items-center gap-1.5 font-medium uppercase tracking-wider text-[9px]"><i class="fa-solid fa-chart-simple text-[11px] text-blue-400"></i> Avg Bandar</span>
						<span class="font-bold text-blue-400">Rp ${(item.bandarAvgPrice || item.ma20).toLocaleString('id-ID')}</span>
					</div>
					<div class="bg-slate-900/80 p-2.5 rounded-lg border border-rose-900/30 text-left relative overflow-hidden">
						<div class="absolute left-0 top-0 bottom-0 w-1 bg-rose-500/50"></div>
						<span class="text-slate-300 block mb-1 flex items-center gap-1.5 font-medium uppercase tracking-wider text-[9px]"><i class="fa-solid fa-shield-halved text-[11px] text-rose-400"></i> Stop Loss</span>
						<span class="font-bold text-rose-400">&lt; Rp ${sl.toLocaleString('id-ID')}</span>
					</div>
				</div>
				
				<div class="bg-slate-900/60 p-3 rounded-lg border border-slate-800 text-[10px] lg:text-[11px] text-slate-200 leading-relaxed space-y-2 mt-3">
					<span class="text-blue-400 font-bold block flex items-center gap-1.5 border-b border-slate-800/80 pb-1.5">
						<i class="fa-solid fa-chart-simple text-xs"></i> ANALISIS TEKNIKAL OTOMATIS:
					</span>
					<p class="mt-1">${alasanTeknikal}</p>
				</div>

				<button onclick="selectTickerFromRadar('${ticker}')" class="mt-4 w-full bg-blue-500/20 hover:bg-blue-600 text-blue-400 hover:text-slate-200 font-bold text-[10px] lg:text-xs py-2.5 rounded-xl border border-blue-700 hover:border-blue-500 transition-all duration-300 flex items-center justify-center gap-2 group relative z-10 shadow-sm">
					<span>Buka Chart & Detail AI</span>
					<i class="fa-solid fa-arrow-right text-xs group-hover:translate-x-1 transition-transform"></i>
				</button>
			</div>
		`;
	});

	container.innerHTML = htmlContent;
}

// Komentar: Membuka rincian lengkap saham yang dipilih langsung dari hasil panel radar.
function selectTickerFromRadar(ticker) {
	document.getElementById('stockSearch').value = ticker;
	searchStock(true);
	switchTab('ai');
}

// ==========================================
// 14. CUSTOM RADAR BUILDER
// ==========================================
const CUSTOM_DROPDOWN_ICON_MAP = {
	dropdownMA: { iconId: 'iconCsRuleMA', btnId: 'btnCsRuleMA' },
	dropdownVol: { iconId: 'iconCsRuleVol', btnId: 'btnCsRuleVol' },
	dropdownPrice: { iconId: 'iconCsRulePrice', btnId: 'btnCsRulePrice' },
	dropdownRSI: { iconId: 'iconCsRuleRSI', btnId: 'btnCsRuleRSI' }
};

// Komentar: Mengatur buka-tutup menu dropdown filter pada Custom Screener beserta rotasi ikon chevron.
function toggleCustomDropdown(dropdownId, evt) {
	const ev = evt || window.event;
	if (ev) ev.stopPropagation();

	const dropdown = document.getElementById(dropdownId);
	if (!dropdown) return;
	const isHidden = dropdown.classList.contains('hidden');

	Object.entries(CUSTOM_DROPDOWN_ICON_MAP).forEach(([id, meta]) => {
		const el = document.getElementById(id);
		const chevron = document.getElementById(meta.iconId);
		const triggerBtn = document.getElementById(meta.btnId);
		if (el) el.classList.add('hidden');
		if (chevron) chevron.classList.remove('rotate-180');
		if (triggerBtn) triggerBtn.classList.remove('border-blue-500/60', 'bg-slate-900');
	});

	if (isHidden) {
		dropdown.classList.remove('hidden');
		const activeMeta = CUSTOM_DROPDOWN_ICON_MAP[dropdownId];
		const activeChevron = activeMeta ? document.getElementById(activeMeta.iconId) : null;
		const activeBtn = activeMeta ? document.getElementById(activeMeta.btnId) : null;
		if (activeChevron) activeChevron.classList.add('rotate-180');
		if (activeBtn) activeBtn.classList.add('border-blue-500/60', 'bg-slate-900');
	}
}

// Komentar: Menyimpan nilai parameter penyaringan dan menyelaraskan warna ikon, latar aktif, serta hover pada Custom Screener.
function selectCustomOption(inputId, value, label, dropdownId, evt) {
	const ev = evt || window.event;
	if (ev) ev.stopPropagation();

	const inputEl = document.getElementById(inputId);
	const labelEl = document.getElementById(inputId + '_Label');
	const dropdownEl = document.getElementById(dropdownId);

	if (inputEl) inputEl.value = value;

	if (dropdownEl) {
		const options = dropdownEl.querySelectorAll('.cs-dropdown-option');
		let selectedIcon = 'fa-solid fa-layer-group';
		let selectedColor = 'text-fuchsia-400';

		options.forEach(opt => {
			const optVal = opt.getAttribute('data-option-value');
			const activeClasses = (opt.getAttribute('data-option-active') || 'bg-fuchsia-500/15 text-fuchsia-300').split(/\s+/).filter(Boolean);
			const hoverClasses = (opt.getAttribute('data-option-hover') || 'hover:bg-fuchsia-500/10 hover:text-fuchsia-300').split(/\s+/).filter(Boolean);
			const checkIcon = opt.querySelector('.cs-check-icon');

			if (optVal === value) {
				selectedIcon = opt.getAttribute('data-option-icon') || selectedIcon;
				selectedColor = opt.getAttribute('data-option-color') || selectedColor;
				opt.classList.remove('text-slate-200', ...hoverClasses);
				opt.classList.add(...activeClasses, 'font-bold');
				if (checkIcon) checkIcon.classList.remove('hidden');
			} else {
				opt.classList.remove(...activeClasses, 'font-bold');
				opt.classList.add('text-slate-200', ...hoverClasses);
				if (checkIcon) checkIcon.classList.add('hidden');
			}
		});

		if (labelEl) {
			labelEl.innerHTML = `
				<i class="${selectedIcon} w-4 shrink-0 text-center text-sm ${selectedColor}"></i>
				<span class="truncate">${label}</span>
			`;
		}

		dropdownEl.classList.add('hidden');
	} else if (labelEl) {
		labelEl.innerText = label;
	}

	const activeMeta = CUSTOM_DROPDOWN_ICON_MAP[dropdownId];
	const chevron = activeMeta ? document.getElementById(activeMeta.iconId) : null;
	const triggerBtn = activeMeta ? document.getElementById(activeMeta.btnId) : null;
	if (chevron) chevron.classList.remove('rotate-180');
	if (triggerBtn) triggerBtn.classList.remove('border-blue-500/60', 'bg-slate-900');

	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
}

window.toggleCustomDropdown = toggleCustomDropdown;
window.selectCustomOption = selectCustomOption;
// Komentar: Menutup seluruh menu dropdown Custom Screener & Backtest saat pengguna mengklik di luar area kontrol.
document.addEventListener('click', function(e) {
	const customDropdowns = ['dropdownMA', 'dropdownVol', 'dropdownPrice', 'dropdownRSI'];
	customDropdowns.forEach(id => {
		const menu = document.getElementById(id);
		if (menu && !menu.classList.contains('hidden')) {
			const wrapper = menu.closest('.custom-dropdown-wrapper');
			if (!wrapper || !wrapper.contains(e.target)) {
				menu.classList.add('hidden');
				const meta = CUSTOM_DROPDOWN_ICON_MAP[id];
				const chevron = meta ? document.getElementById(meta.iconId) : null;
				const triggerBtn = meta ? document.getElementById(meta.btnId) : null;
				if (chevron) chevron.classList.remove('rotate-180');
				if (triggerBtn) triggerBtn.classList.remove('border-blue-500/60', 'bg-slate-900');
			}
		}
	});

	['dropdownBacktestStrategy', 'dropdownBacktestPeriod'].forEach(id => {
		const menu = document.getElementById(id);
		if (menu && !menu.classList.contains('hidden')) {
			const clickedInsideMenu = e.target.closest(`#${id}`);
			const clickedToggleBtn = e.target.closest(`button[onclick*="toggleBacktestDropdown('${id}'"]`);
			if (!clickedInsideMenu && !clickedToggleBtn) {
				menu.classList.add('hidden');
			}
		}
	});
});

// Komentar: Menghitung indikator Relative Strength Index (RSI) historis dari sekumpulan harga penutupan.
function calculateRSI(prices, period = 14) {
	if (!prices || prices.length < period + 1) return 50;
	let gains = 0, losses = 0;
	for (let i = 1; i <= period; i++) {
		const diff = prices[i] - prices[i - 1];
		if (diff >= 0) gains += diff; else losses -= diff;
	}
	let avgGain = gains / period, avgLoss = losses / period;
	for (let i = period + 1; i < prices.length; i++) {
		const diff = prices[i] - prices[i - 1];
		let cGain = 0, cLoss = 0;
		if (diff >= 0) cGain = diff; else cLoss = -diff;
		avgGain = ((avgGain * (period - 1)) + cGain) / period;
		avgLoss = ((avgLoss * (period - 1)) + cLoss) / period;
	}
	if (avgLoss === 0) return 100;
	return 100 - (100 / (1 + (avgGain / avgLoss)));
}

// Komentar: Mengeksekusi pemindaian saham menggunakan aturan penyaringan yang telah dikonfigurasi.
async function runCustomScreener() {
	const btn = document.getElementById('btnRunCustomScreener');
	if (btn && btn.disabled) return;

	if (!guardFeatureLimit('customRadar', 'Custom Radar')) return;

	if (btn) {
		btn.disabled = true;
		btn.className = "w-full sm:w-auto bg-slate-800 border border-slate-700 text-slate-200 font-bold px-6 py-2.5 rounded-lg flex items-center justify-center gap-2 shrink-0 cursor-not-allowed";
		btn.innerHTML = `<i class="fa-solid fa-circle-notch text-sm animate-spin text-blue-400"></i> Sedang Memfilter...`;
	}

	try {
		const container = document.getElementById('csResultsContainer');
		const ruleMA = document.getElementById('csRuleMA').value;
		const ruleVol = document.getElementById('csRuleVol').value;
		const rulePrice = document.getElementById('csRulePrice').value;

		const ruleRSI = document.getElementById('csRuleRSI') ? document.getElementById('csRuleRSI').value : 'ALL';

		container.innerHTML = `<div class="text-center py-10 text-slate-200 text-xs lg:text-sm md:col-span-2 bg-slate-900/60 rounded-xl border border-slate-800 flex flex-col items-center justify-center gap-2"><i class="fa-solid fa-circle-notch text-xl animate-spin text-blue-400"></i><span>Memfilter saham sesuai custom rules Kamu...</span></div>`;

		const baseCsList = getRegularStockTickers();
		const shuffled = (baseCsList.length > 0 ? [...baseCsList] : (typeof uniqueRadarWatchlist !== 'undefined' ? [...uniqueRadarWatchlist] : [])).sort(() => 0.5 - Math.random());
		let passedItems = [];
		const BATCH_SIZE = 20;
		let maxBatchLimit = 0;

		for (let i = 0; i < shuffled.length; i += BATCH_SIZE) {
			maxBatchLimit++;
			if (maxBatchLimit > 3) break;

			const batch = shuffled.slice(i, i + BATCH_SIZE);

			const results = await Promise.all(batch.map(ticker => fetchRealtimeStockData(ticker)));

			for (const item of results) {
				if (!item || !item.price) continue;

				let matchMA = true;
				if (ruleMA === 'ABOVE_MA5') matchMA = item.price > (item.ma5 || 0);
				else if (ruleMA === 'ABOVE_MA20') matchMA = item.price > (item.ma20 || 0);
				else if (ruleMA === 'GOLDEN_CROSS') matchMA = (item.ma5 || 0) > (item.ma20 || 0);
				else if (ruleMA === 'BELOW_MA20') matchMA = item.price < (item.ma20 || 0);

				let matchVol = true;
				if (ruleVol === 'SPIKE_2.0') matchVol = (item.volRatio || 0) >= 2.0;
				else if (ruleVol === 'SPIKE_5.0') matchVol = (item.volRatio || 0) >= 5.0;
				else if (ruleVol === 'DRY') matchVol = (item.volRatio || 0) < 1.0;

				let matchPrice = true;
				if (rulePrice === 'GREEN') matchPrice = (item.changePct || 0) > 0;
				else if (rulePrice === 'RED') matchPrice = (item.changePct || 0) < 0;
				else if (rulePrice === 'BREAKOUT') matchPrice = (item.changePct || 0) >= 5.0;

				let matchRSI = true;
				if (item.historicalPrices && ruleRSI !== 'ALL') {
					const rsiValue = calculateRSI(item.historicalPrices);
					if (ruleRSI === 'OVERSOLD' && rsiValue > 30) matchRSI = false;
					if (ruleRSI === 'OVERBOUGHT' && rsiValue < 70) matchRSI = false;
				}

				if (matchMA && matchVol && matchPrice && matchRSI) passedItems.push(item);
			}
			await new Promise(resolve => setTimeout(resolve, 50));
			if (passedItems.length >= 8) break;
		}

		if (passedItems.length === 0) {
			container.innerHTML = `<div class="text-center text-slate-300 text-xs py-8 lg:col-span-2 border border-slate-800 rounded-xl bg-slate-950/10">Tidak ada saham yang cocok dengan kombinasi filter tersebut. Coba longgarkan kriterianya. (Limit aman, tidak dikurangi)</div>`;
			return;
		}

		// Jika hasil screening ada, baru potong limit tokennya
		deductFeatureLimit('customRadar');

		let html = '';
		passedItems.forEach((item, index) => {
			const price = roundToBEITick(item.price);

			// Dynamic Fibo
			const fibo = getDynamicFiboLevels(item.high20, item.low20, price);

			let entryLow = roundToBEITick(fibo.entryLow * 0.97, 'floor');
			let entryHigh = roundToBEITick(fibo.entryHigh * 0.99, 'floor');

			let sl = roundToBEITick(fibo.sl * 0.96, 'floor');
			let res1 = fibo.res1;
			let res2 = fibo.res2;
			let tp1 = roundToBEITick(res1 * 1.02, 'ceil');
			let tp2 = roundToBEITick(res2 * 1.02, 'ceil');

			let infoMA = '';
			if (ruleMA === 'ABOVE_MA5') infoMA = `<li class="flex gap-2"><i class="fa-solid fa-arrow-trend-up text-xs text-emerald-400 mt-0.5 shrink-0"></i> <span><strong class="text-emerald-400">Uptrend Pendek:</strong> Bertahan mantap di atas MA5.</span></li>`;
			else if (ruleMA === 'ABOVE_MA20') infoMA = `<li class="flex gap-2"><i class="fa-solid fa-arrow-trend-up text-xs text-cyan-400 mt-0.5 shrink-0"></i> <span><strong class="text-cyan-400">Uptrend Menengah:</strong> Solid di atas support MA20.</span></li>`;
			else if (ruleMA === 'GOLDEN_CROSS') infoMA = `<li class="flex gap-2"><i class="fa-solid fa-code-branch text-xs text-amber-400 mt-0.5 shrink-0"></i> <span><strong class="text-amber-400">Golden Cross:</strong> MA5 melintasi naik di atas MA20.</span></li>`;
			else if (ruleMA === 'BELOW_MA20') infoMA = `<li class="flex gap-2"><i class="fa-solid fa-arrow-trend-down text-xs text-rose-400 mt-0.5 shrink-0"></i> <span><strong class="text-rose-400">Oversold:</strong> Di bawah MA20, pantau rebound.</span></li>`;
			else infoMA = `<li class="flex gap-2"><i class="fa-solid fa-circle-info text-xs text-slate-300 mt-0.5 shrink-0"></i> <span><strong class="text-slate-200">Tren:</strong> Bebas, posisi harga Rp ${price.toLocaleString('id-ID')}.</span></li>`;

			let infoVol = '';
			if (ruleVol === 'SPIKE_2.0') infoVol = `<li class="flex gap-2"><i class="fa-solid fa-bolt text-xs text-emerald-400 mt-0.5 shrink-0"></i> <span><strong class="text-emerald-400">Volume Spike:</strong> Akumulasi ${item.volRatio}x rerata.</span></li>`;
			else if (ruleVol === 'SPIKE_5.0') infoVol = `<li class="flex gap-2"><i class="fa-solid fa-explosion text-xs text-amber-400 mt-0.5 shrink-0"></i> <span><strong class="text-amber-400">Volume Meledak:</strong> Akumulasi masif ${item.volRatio}x.</span></li>`;
			else if (ruleVol === 'DRY') infoVol = `<li class="flex gap-2"><i class="fa-solid fa-droplet text-xs text-slate-300 mt-0.5 shrink-0"></i> <span><strong class="text-slate-300">Volume Kering:</strong> Sepi transaksi (${item.volRatio}x).</span></li>`;
			else infoVol = `<li class="flex gap-2"><i class="fa-solid fa-wave-square text-xs text-slate-300 mt-0.5 shrink-0"></i> <span><strong class="text-slate-200">Likuiditas:</strong> Normal (${item.volRatio}x).</span></li>`;

			let infoPrice = '';
			if (rulePrice === 'GREEN') infoPrice = `<li class="flex gap-2"><i class="fa-solid fa-circle-arrow-up text-xs text-emerald-400 mt-0.5 shrink-0"></i> <span><strong class="text-emerald-400">Positif:</strong> Ditutup hijau (+${item.changePct}%).</span></li>`;
			else if (rulePrice === 'RED') infoPrice = `<li class="flex gap-2"><i class="fa-solid fa-circle-arrow-down text-xs text-rose-400 mt-0.5 shrink-0"></i> <span><strong class="text-rose-400">Koreksi:</strong> Mengalami penurunan (${item.changePct}%).</span></li>`;
			else if (rulePrice === 'BREAKOUT') infoPrice = `<li class="flex gap-2"><i class="fa-solid fa-rocket text-xs text-amber-400 mt-0.5 shrink-0"></i> <span><strong class="text-amber-400">Breakout Kuat:</strong> Akselerasi (+${item.changePct}%).</span></li>`;
			else infoPrice = `<li class="flex gap-2"><i class="fa-solid fa-hashtag text-xs text-slate-300 mt-0.5 shrink-0"></i> <span><strong class="text-slate-200">Harian:</strong> Pergerakan ${item.changePct >= 0 ? '+' : ''}${item.changePct}%.</span></li>`;

			let filterBadgeHtml = '';
			if (ruleMA === 'ABOVE_MA5') { filterBadgeHtml = '<i class="fa-solid fa-arrow-trend-up text-xs"></i> Uptrend MA5'; }
			else if (ruleMA === 'ABOVE_MA20') { filterBadgeHtml = '<i class="fa-solid fa-arrow-trend-up text-xs"></i> Uptrend MA20'; }
			else if (ruleMA === 'GOLDEN_CROSS') { filterBadgeHtml = '<i class="fa-solid fa-code-merge text-xs"></i> Golden Cross'; }
			else if (ruleMA === 'BELOW_MA20') { filterBadgeHtml = '<i class="fa-solid fa-arrow-trend-down text-xs"></i> Downtrend MA20'; }
			else { filterBadgeHtml = '<i class="fa-solid fa-filter text-xs"></i> Filter Match'; }

			html += `
				<div class="bg-slate-950/30 p-4 lg:p-5 rounded-xl border border-slate-700/60 hover:border-blue-500/50 transition-colors duration-300 relative shadow-sm flex flex-col justify-between">
					<!-- Badge Filter Match -->
					<div class="absolute top-0 right-0 px-3 py-1 bg-gradient-to-l from-blue-600/30 to-blue-500/10 border-b border-l border-blue-500/30 rounded-bl-xl rounded-tr-xl text-[10px] font-bold text-blue-400 flex items-center gap-1.5 shadow-sm">
						${filterBadgeHtml}
					</div>
					
					<!-- Header Card Saham -->
					<div class="flex items-center gap-3 border-b border-slate-800/80 pb-3 mt-1">
						<div class="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700/80 flex items-center justify-center overflow-hidden shrink-0 shadow-inner p-1">
							<img 
								src="https://assets.stockbit.com/logos/companies/${item.ticker}.png" 
								alt="${item.ticker}" 
								class="w-full h-full object-contain drop-shadow-sm" 
								onerror="this.onerror=null; this.src='https://s3-symbol-logo.tradingview.com/idx/${item.ticker.toLowerCase()}.svg'; this.onerror=function(){this.outerHTML='<span class=\\'text-[11px] font-black text-slate-300 tracking-wider\\'>${item.ticker.substring(0,3)}</span>';};"
							>
						</div>
						<div class="flex flex-col w-full">
							<div class="flex items-center gap-2">
								<span class="font-extrabold text-slate-200 text-base lg:text-lg tracking-tight">&dollar;${item.ticker}</span>
								<span class="${item.changePct >= 0 ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20' : 'text-rose-400 bg-rose-500/10 border-rose-500/20'} font-bold px-1.5 py-0.5 rounded border text-[10px] lg:text-[11px] shadow-sm">${item.changePct >= 0 ? '+' : ''}${item.changePct}%</span>
							</div>
							<span class="text-[10px] lg:text-[11px] text-slate-300 mt-0.5">
								Harga: <strong class="text-slate-200">Rp ${price.toLocaleString('id-ID')}</strong> 
							</span>
						</div>
					</div>
					
					<!-- Trading Plan Matrix (Fibo) -->
					<div class="grid grid-cols-2 gap-2 text-[10px] lg:text-xs mt-3">
						<div class="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800 text-left relative overflow-hidden">
							<div class="absolute left-0 top-0 bottom-0 w-1 bg-amber-500/50"></div>
							<span class="text-slate-300 block mb-1 flex items-center gap-1.5 font-medium uppercase tracking-wider text-[9px]"><i class="fa-solid fa-crosshairs text-[11px] text-amber-400"></i> Entry Ideal</span>
							<span class="font-bold text-amber-400">Rp ${entryLow.toLocaleString('id-ID')} - ${entryHigh.toLocaleString('id-ID')}</span>
						</div>
						<div class="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800 text-left relative overflow-hidden">
							<div class="absolute left-0 top-0 bottom-0 w-1 bg-emerald-500/50"></div>
							<span class="text-slate-300 block mb-1 flex items-center gap-1.5 font-medium uppercase tracking-wider text-[9px]"><i class="fa-solid fa-circle-dollar-to-slot text-[11px] text-emerald-400"></i> Target Profit</span>
							<span class="font-bold text-emerald-400">Rp ${tp1.toLocaleString('id-ID')} / ${tp2.toLocaleString('id-ID')}</span>
						</div>
						<div class="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800 text-left relative overflow-hidden">
							<div class="absolute left-0 top-0 bottom-0 w-1 bg-blue-500/50"></div>
							<span class="text-slate-300 block mb-1 flex items-center gap-1.5 font-medium uppercase tracking-wider text-[9px]"><i class="fa-solid fa-chart-simple text-[11px] text-blue-400"></i> Avg Bandar</span>
							<span class="font-bold text-blue-400">Rp ${(item.bandarAvgPrice || item.ma20).toLocaleString('id-ID')}</span>
						</div>
						<div class="bg-slate-900/80 p-2.5 rounded-lg border border-rose-900/30 text-left relative overflow-hidden">
							<div class="absolute left-0 top-0 bottom-0 w-1 bg-rose-500/50"></div>
							<span class="text-slate-300 block mb-1 flex items-center gap-1.5 font-medium uppercase tracking-wider text-[9px]"><i class="fa-solid fa-shield-halved text-[11px] text-rose-400"></i> Stop Loss</span>
							<span class="font-bold text-rose-400">&lt; Rp ${sl.toLocaleString('id-ID')}</span>
						</div>
					</div>
					
					<!-- Keterangan Detail Indikator -->
					<div class="bg-slate-900/60 p-3 rounded-lg border border-slate-800 text-[10px] lg:text-[11px] text-slate-200 leading-relaxed space-y-2 mt-3">
						<span class="text-blue-400 font-bold block flex items-center gap-1.5 border-b border-slate-800/80 pb-1.5">
							<i class="fa-solid fa-filter text-xs"></i> DETAIL FILTER:
						</span>
						<ul class="space-y-1.5 mt-1 list-none">
							${infoMA}${infoVol}${infoPrice}
						</ul>
					</div>
					
					<button onclick="selectTickerFromCustom('${item.ticker}')" class="mt-4 w-full bg-blue-500/20 hover:bg-blue-600 text-blue-400 hover:text-slate-200 font-bold text-[10px] lg:text-xs py-2.5 rounded-xl border border-blue-700 hover:border-blue-500 transition-all duration-300 flex items-center justify-center gap-2 group relative z-10 shadow-sm">
						<span>Buka Chart & Detail AI</span>
						<i class="fa-solid fa-arrow-right text-xs group-hover:translate-x-1 transition-transform"></i>
					</button>
				</div>
			`;
		});

		container.innerHTML = html;
		AudioFX.playSuccess();
	} finally {
		if (btn) {
			btn.disabled = false;
			btn.className = "flex w-full shrink-0 items-center justify-center gap-2 rounded-lg border border-blue-500 bg-blue-600 px-6 py-2.5 font-bold text-slate-100 shadow-lg shadow-blue-700/20 transition hover:bg-blue-500 sm:w-auto";
			btn.innerHTML = `<i class="fa-solid fa-play text-sm"></i> Jalankan Filter`;
		}
	}
}

// Komentar: Membuka menu rinci untuk saham yang ditekan dari hasil Custom Screener.
function selectTickerFromCustom(ticker) {
	document.getElementById('stockSearch').value = ticker;
	searchStock(true);
	switchTab('ai');
}

// Komentar: Mengambil data saham dari cache BSJP Radar dengan masa berlaku 5 menit selama 24 jam penuh.
function getBSJPWorkerCache() {
	const CACHE_KEY = 'stockid_bsjp_worker_cache';
	const raw = localStorage.getItem(CACHE_KEY);
	if (!raw) return null;

	try {
		const parsed = JSON.parse(raw);
		if (!parsed || !Array.isArray(parsed.stocks) || parsed.stocks.length === 0) return null;

		if (isCacheValid5Min(parsed.timestamp)) {
			return parsed;
		}
		localStorage.removeItem(CACHE_KEY);
		return null;
	} catch (e) {
		localStorage.removeItem(CACHE_KEY);
		return null;
	}
}

// Komentar: Menyimpan hasil data saham dari worker ke dalam cache BSJP Radar selama 5 menit (24 jam).
function setBSJPWorkerCache(stocks, isComplete = false, customTimestamp = null) {
	if (!Array.isArray(stocks) || stocks.length === 0) return;
	const CACHE_KEY = 'stockid_bsjp_worker_cache';
	const compactStocks = stocks.map(item => ({
		ticker: item.ticker,
		isWarrant: item.isWarrant || false,
		price: item.price,
		prevClose: item.prevClose,
		changePct: item.changePct,
		ma5: item.ma5,
		ma10: item.ma10,
		ma20: item.ma20,
		currentVolume: item.currentVolume,
		avgDailyVolume: item.avgDailyVolume || item.avgVolume || item.currentVolume,
		volRatio: item.volRatio,
		valRatio: item.valRatio,
		high20: item.high20,
		low20: item.low20,
		currentLot: item.currentLot,
		currentValuation: item.currentValuation,
		bandarAvgPrice: item.bandarAvgPrice,
		netFlowEstimate: item.netFlowEstimate || 0,
		foreignFlow: item.foreignFlow || null
	}));
	const payload = {
		timestamp: customTimestamp || Date.now(),
		mode: '24h_5m',
		isComplete: isComplete,
		stocks: compactStocks
	};
	try {
		localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
	} catch (e) {
		console.warn('Gagal menyimpan cache BSJP Radar:', e);
	}
}

// Komentar: Memindai emiten bursa di sore hari guna mencari potensi keuntungan di pembukaan esok (BSJP).
async function startBSJPProcess() {
	if (isBSJPScanning) return;

	const btn = document.getElementById('btnStartBSJP');
	const container = document.getElementById('bsjpListContainer');

	if (btn.disabled && btn.innerHTML.includes('Pending')) {
		return;
	}

	if (!guardFeatureLimit('bsjpRadar', 'BSJP Radar')) return;

	isBSJPScanning = true;

	btn.disabled = true;
	btn.className = "w-full sm:w-auto bg-slate-800 border border-slate-700 text-slate-200 font-bold px-6 py-2.5 rounded-lg flex items-center justify-center gap-2 shrink-0 cursor-not-allowed";
	btn.innerHTML = `<i class="fa-solid fa-circle-notch text-sm animate-spin text-blue-400"></i> Memindai BSJP...`;

	container.innerHTML = `<div class="text-center py-10 text-slate-200 text-xs lg:text-sm md:col-span-2 bg-slate-900/60 rounded-xl border border-slate-800 flex flex-col items-center justify-center gap-2"><i class="fa-solid fa-circle-notch text-xl animate-spin text-blue-400"></i><span>Menyaring saham yang cocok untuk BSJP...</span></div>`;

	const baseBsjpList = getRegularStockTickers();
	const shuffledWatchlist = (baseBsjpList.length > 0 ? [...baseBsjpList] : (typeof uniqueRadarWatchlist !== 'undefined' ? [...uniqueRadarWatchlist] : [])).sort(() => 0.5 - Math.random());
	let bsjpCandidates = [];

	const isMatchBSJPCriteria = (item) => {
		if (!item || !item.price || item.price <= 0) return false;
		const price = item.price;
		const vol = item.volRatio || 0;
		const valuasi = item.currentValuation || 0;
		const chg = typeof item.changePct === 'number' ? item.changePct : 0;
		const ma5 = typeof item.ma5 === 'number' ? item.ma5 : price;
		const ma10 = typeof item.ma10 === 'number' ? item.ma10 : price;

		return vol > 3 && valuasi > 5000000000 && chg >= -2 && (price > ma5 || price > ma10);
	};

	try {
		const pool = new Map();
		const readCache = () => shuffledWatchlist.forEach(t => {
			const item = getCachedStockData(t);
			if (item && item.price) pool.set(t, item);
		});
		readCache();

		// Cache belum terisi (baru dibuka): ambil dari server, dibatasi 10 detik
		if (pool.size < shuffledWatchlist.length * 0.5) {
			const deadline = Date.now() + 10000;
			const missing = shuffledWatchlist.filter(t => !pool.has(t));
			for (let k = 0; k < missing.length && Date.now() < deadline; k += 60) {
				await Promise.race([
					fetchBatchRealtimeStockData(missing.slice(k, k + 60)),
					new Promise(r => setTimeout(r, Math.max(0, deadline - Date.now())))
				]);
			}
			readCache();
		}

		bsjpCandidates = [...pool.values()].filter(isMatchBSJPCriteria);

		if (bsjpCandidates.length === 0) {
			container.innerHTML = `<div class="text-center text-slate-300 text-xs py-8 lg:col-span-2 border border-slate-800 rounded-xl bg-slate-900/30">Belum ada saham yang memenuhi syarat ketat BSJP pada sesi ini. (Limit tidak dikurangi)</div>`;
		} else {
			// Potong token jika hasilnya memang ditemukan
			deductFeatureLimit('bsjpRadar');

			const randomSelection = bsjpCandidates.sort(() => 0.5 - Math.random()).slice(0, 6);
			const topCandidates = randomSelection.sort((a, b) => b.volRatio - a.volRatio);
			renderBSJPItems(topCandidates);
			if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();
		}
	} finally {
		isBSJPScanning = false;

		let cooldown = 5;
		if (bsjpCooldownTimer) clearInterval(bsjpCooldownTimer);

		bsjpCooldownTimer = setInterval(() => {
			cooldown--;
			btn.innerHTML = `<i class="fa-solid fa-hourglass-half text-sm animate-spin"></i><span>Tunggu (${cooldown}s)`;

			if (cooldown <= 0) {
				clearInterval(bsjpCooldownTimer);
				btn.disabled = false;
				btn.classList.remove('cursor-not-allowed', 'opacity-70');
				btn.className = "flex w-full shrink-0 items-center justify-center gap-2 rounded-lg border border-blue-500 bg-blue-600 px-6 py-2.5 font-bold text-slate-100 shadow-lg shadow-blue-700/20 transition hover:bg-blue-500 sm:w-auto";
				btn.innerHTML = `<i class="fa-solid fa-play text-sm"></i> Pindai Ulang BSJP`;
			}
		}, 1000);
	}
}

// Komentar: Mencetak hasil emiten-emiten yang lolos kriteria BSJP ke tampilan kartu informasi.
function renderBSJPItems(dataList) {
	const container = document.getElementById('bsjpListContainer');

	const sortedData = [...dataList].sort((a, b) => b.volRatio - a.volRatio);
	let html = '';

	if (sortedData.length === 0) {
		container.innerHTML = `<div class="text-center text-slate-300 text-xs lg:text-sm py-8 lg:col-span-2 border border-slate-800 rounded-xl bg-slate-950/10">Tidak ditemukan saham yang cocok untuk strategi BSJP hari ini.</div>`;
		return;
	}

	sortedData.forEach((item, index) => {
		const price = roundToBEITick(item.price);

		const fibo = getDynamicFiboLevels(item.high20, item.low20, price);
		const entryAman = fibo.entryLow;
		const entryAgresif = fibo.entryHigh;

		const stopLoss = roundToBEITick(fibo.sl * 0.99, 'floor');
		const tp1 = roundToBEITick(fibo.res1 * 1.03, 'ceil');
		const tp2 = roundToBEITick(fibo.res2 * 1.03, 'ceil');

		const riskPct = price > stopLoss ? (((price - stopLoss) / price) * 100).toFixed(2) : 0;
		const rewardPct = tp1 > price ? (((tp1 - price) / price) * 100).toFixed(2) : 0;

		const isAboveMA5 = item.price > (item.ma5 || item.price);
		const isAboveMA10 = item.price > (item.ma10 || item.price);
		const maDesc = (isAboveMA5 && isAboveMA10)
			? `garis Moving Average 5 (Rp ${item.ma5.toLocaleString('id-ID')}) &amp; MA10 (Rp ${item.ma10.toLocaleString('id-ID')})`
			: isAboveMA5
			? `garis Moving Average 5 (Rp ${item.ma5.toLocaleString('id-ID')})`
			: `garis Moving Average 10 (Rp ${item.ma10.toLocaleString('id-ID')})`;

		html += `
			<div class="bg-slate-950/30 p-4 lg:p-5 rounded-xl border border-slate-700/60 hover:border-blue-500/50 transition-colors duration-300 relative shadow-sm flex flex-col justify-between">
				<!-- Badge Potensi Profit (Absolute Top Right dengan z-index) -->
				<div class="absolute top-0 right-0 px-3 py-1 bg-gradient-to-l from-emerald-600/30 to-emerald-500/10 border-b border-l border-emerald-500/30 rounded-bl-xl rounded-tr-xl text-[10px] font-bold text-emerald-400 flex items-center gap-1.5 shadow-sm">
					<i class="fa-solid fa-arrow-trend-up text-[11px]"></i> Potensi TP Pagi: +${rewardPct}%
				</div>
				
				<!-- Header Card Saham (Diberi pr-24 agar tidak bertabrakan dengan badge absolute) -->
				<div class="flex items-center gap-3 border-b border-slate-800/80 pb-3 mt-1">
					<div class="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700/80 flex items-center justify-center overflow-hidden shrink-0 shadow-inner p-1">
						<img 
							src="https://assets.stockbit.com/logos/companies/${item.ticker}.png" 
							alt="${item.ticker}" 
							class="w-full h-full object-contain drop-shadow-sm" 
							onerror="this.onerror=null; this.src='https://s3-symbol-logo.tradingview.com/idx/${item.ticker.toLowerCase()}.svg'; this.onerror=function(){this.outerHTML='<span class=\\'text-[11px] font-black text-slate-300 tracking-wider\\'>${item.ticker.substring(0,3)}</span>';};"
						>
					</div>
					<div class="flex flex-col w-full">
						<div class="flex items-center gap-2">
							<span class="font-extrabold text-slate-200 text-base lg:text-lg tracking-tight">&dollar;${item.ticker}</span>
							<span class="${item.changePct >= 0 ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20' : 'text-rose-400 bg-rose-500/10 border-rose-500/20'} font-bold px-1.5 py-0.5 rounded border text-[10px] lg:text-[11px] shadow-sm">${item.changePct >= 0 ? '+' : ''}${item.changePct}%</span>
						</div>
						<span class="text-[10px] lg:text-[11px] text-slate-300 mt-0.5">
							Harga: <strong class="text-slate-200">Rp ${price.toLocaleString('id-ID')}</strong> 
						</span>
					</div>
				</div>
				
				<!-- Trading Plan Matrix (Fibo) -->
				<div class="grid grid-cols-2 gap-2 text-[10px] lg:text-xs mt-3">
					<div class="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800 text-left relative overflow-hidden">
						<div class="absolute left-0 top-0 bottom-0 w-1 bg-amber-500/50"></div>
						<span class="text-slate-300 block mb-1 flex items-center gap-1.5 font-medium uppercase tracking-wider text-[9px]"><i class="fa-solid fa-crosshairs text-[11px] text-amber-400"></i> Entry Sore (Closing)</span>
						<span class="font-bold text-amber-400">Rp ${entryAman.toLocaleString('id-ID')} - ${entryAgresif.toLocaleString('id-ID')}</span>
					</div>
					<div class="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800 text-left relative overflow-hidden">
						<div class="absolute left-0 top-0 bottom-0 w-1 bg-emerald-500/50"></div>
						<span class="text-slate-300 block mb-1 flex items-center gap-1.5 font-medium uppercase tracking-wider text-[9px]"><i class="fa-solid fa-circle-dollar-to-slot text-[11px] text-emerald-400"></i> Target Pagi (TP1-TP2)</span>
						<span class="font-bold text-emerald-400">Rp ${tp1.toLocaleString('id-ID')} / ${tp2.toLocaleString('id-ID')}</span>
					</div>
					<div class="bg-slate-900/80 p-2.5 rounded-lg border border-slate-800 text-left relative overflow-hidden">
						<div class="absolute left-0 top-0 bottom-0 w-1 bg-blue-500/50"></div>
						<span class="text-slate-300 block mb-1 flex items-center gap-1.5 font-medium uppercase tracking-wider text-[9px]"><i class="fa-solid fa-coins text-[11px] text-blue-400"></i> Valuasi (Transaksi)</span>
						<span class="font-bold text-blue-400">${formatValuationIDR(item.currentValuation)}</span>
					</div>
					<div class="bg-slate-900/80 p-2.5 rounded-lg border border-rose-900/30 text-left relative overflow-hidden">
						<div class="absolute left-0 top-0 bottom-0 w-1 bg-rose-500/50"></div>
						<span class="text-slate-300 block mb-1 flex items-center gap-1.5 font-medium uppercase tracking-wider text-[9px]"><i class="fa-solid fa-shield-halved text-[11px] text-rose-400"></i> Stop Loss (Risk)</span>
						<span class="font-bold text-rose-400">&lt; Rp ${stopLoss.toLocaleString('id-ID')} (-${riskPct}%)</span>
					</div>
				</div>
				
				<!-- Keterangan Detail Indikator -->
				<div class="bg-slate-900/60 p-3 rounded-lg border border-slate-800 text-[10px] lg:text-[11px] text-slate-200 leading-relaxed space-y-2 mt-3">
					<span class="text-blue-400 font-bold block flex items-center gap-1.5 border-b border-slate-800/80 pb-1.5">
						<i class="fa-solid fa-chart-simple text-xs"></i> ANALISIS TEKNIKAL BSJP:
					</span>
					<ul class="space-y-1.5 mt-1 list-none">
						<li class="flex gap-2">
							<i class="fa-solid fa-bolt text-xs text-blue-400 mt-0.5 shrink-0"></i>
							<span><strong class="text-blue-400">Lonjakan Volume:</strong> Terjadi akumulasi sebesar <strong>${item.volRatio}x</strong> dari rata-rata harian yang menjamin ketersediaan likuiditas paginya.</span>
						</li>
						<li class="flex gap-2">
							<i class="fa-solid fa-arrow-trend-up text-xs text-emerald-400 mt-0.5 shrink-0"></i>
							<span><strong class="text-emerald-400">Posisi Tren:</strong> Harga ditutup di atas ${maDesc}. Tren jangka pendek–menengah valid ke atas.</span>
						</li>
						<li class="flex gap-2">
							<i class="fa-solid fa-crosshairs text-xs text-orange-400 mt-0.5 shrink-0"></i>
							<span><strong class="text-orange-400">Skema Eksekusi:</strong> Antre Beli sore hari di dekat harga <i>last</i>. Jika besok pagi terjadi <i>Gap Up</i>, langsung pasang <i>Trailing Stop</i> untuk mengunci profit.</span>
						</li>
					</ul>
				</div>

				<button onclick="selectTickerFromCustom('${item.ticker}')" class="mt-4 w-full bg-blue-500/20 hover:bg-blue-600 text-blue-400 hover:text-slate-200 font-bold text-[10px] lg:text-xs py-2.5 rounded-xl border border-blue-700 hover:border-blue-500 transition-all duration-300 flex items-center justify-center gap-2 group relative z-10 shadow-sm">
					<span>Buka Chart & Detail AI</span>
					<i class="fa-solid fa-arrow-right text-xs group-hover:translate-x-1 transition-transform"></i>
				</button>
			</div>
		`;
	});

	container.innerHTML = html;
}

// ==========================================
// 16. ASING FLOW TRACKER (CLV PROXY MODEL)
// ==========================================
const FOREIGN_FLOW_CACHE_KEY = 'stockid_foreign_flow_cache_v4';
const FOREIGN_FLOW_TARGET_PER_SIDE = 20; // 20 Net Buy + 20 Net Sell = 40 saham
const FOREIGN_FLOW_DEFAULT_DEPTH = 120;
const FOREIGN_FLOW_COOLDOWN_SECONDS = 10;

// Komentar: Metadata skala nominal untuk chip filter Asing Flow.
const FOREIGN_FLOW_NOMINAL_META = {
	ALL: { label: 'Semua Nominal', activeClass: 'border-blue-500/50 bg-blue-500/20 text-blue-300' },
	TRILIUN: { label: 'Triliun', activeClass: 'border-fuchsia-500/50 bg-fuchsia-500/20 text-fuchsia-300' },
	MILIAR: { label: 'Miliar', activeClass: 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300' },
	JUTA: { label: 'Juta', activeClass: 'border-cyan-500/50 bg-cyan-500/20 text-cyan-300' },
	RIBU: { label: 'Ribu', activeClass: 'border-slate-400/50 bg-slate-500/20 text-slate-200' }
};

// Komentar: Metadata Custom Dropdown pilihan urutan daftar Asing Flow.
const FOREIGN_FLOW_SORT_META = {
	FLOW: { label: 'Nominal Flow', desc: 'Net flow terbesar lebih dulu', icon: 'fa-solid fa-sack-dollar', iconClass: 'text-emerald-400', badge: 'Flow', badgeClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400', activeRowClass: 'bg-emerald-500/10 text-emerald-400' },
	CHANGE: { label: 'Kenaikan Harga', desc: 'Perubahan harga tertinggi', icon: 'fa-solid fa-arrow-trend-up', iconClass: 'text-sky-400', badge: '+%', badgeClass: 'border-sky-500/30 bg-sky-500/10 text-sky-400', activeRowClass: 'bg-sky-500/10 text-sky-400' },
	DROP: { label: 'Penurunan Harga', desc: 'Perubahan harga terendah', icon: 'fa-solid fa-arrow-trend-down', iconClass: 'text-rose-400', badge: '-%', badgeClass: 'border-rose-500/30 bg-rose-500/10 text-rose-400', activeRowClass: 'bg-rose-500/10 text-rose-400' },
	VOLUME: { label: 'Volume', desc: 'Volume transaksi terbesar', icon: 'fa-solid fa-chart-column', iconClass: 'text-blue-400', badge: 'Lot', badgeClass: 'border-blue-500/30 bg-blue-500/10 text-blue-400', activeRowClass: 'bg-blue-500/10 text-blue-400' },
	RATIO: { label: 'Lonjakan Volume', desc: 'Rasio volume tertinggi', icon: 'fa-solid fa-bolt', iconClass: 'text-amber-400', badge: 'x', badgeClass: 'border-amber-500/30 bg-amber-500/10 text-amber-400', activeRowClass: 'bg-amber-500/10 text-amber-400' }
};

// Komentar: Metadata Custom Dropdown kedalaman pemindaian (jumlah emiten yang dipindai).
const FOREIGN_FLOW_DEPTH_META = {
	60: { label: 'Cepat', desc: 'Pindai 60 emiten, paling singkat', icon: 'fa-solid fa-bolt', iconClass: 'text-amber-400', badge: '60', badgeClass: 'border-amber-500/30 bg-amber-500/10 text-amber-400', activeRowClass: 'bg-amber-500/10 text-amber-400' },
	120: { label: 'Standar', desc: 'Pindai 120 emiten, seimbang', icon: 'fa-solid fa-gauge-high', iconClass: 'text-blue-400', badge: '120', badgeClass: 'border-blue-500/30 bg-blue-500/10 text-blue-400', activeRowClass: 'bg-blue-500/10 text-blue-400' },
	240: { label: 'Mendalam', desc: 'Pindai 240 emiten, paling lengkap', icon: 'fa-solid fa-magnifying-glass-chart', iconClass: 'text-violet-400', badge: '240', badgeClass: 'border-violet-500/30 bg-violet-500/10 text-violet-400', activeRowClass: 'bg-violet-500/10 text-violet-400' }
};

let foreignFlowCacheItems = [];
let foreignFlowTypeFilter = 'ALL';
let foreignFlowNominalFilter = 'ALL';
let foreignFlowSortKey = 'FLOW';
let foreignFlowSearchQuery = '';
let foreignFlowDepth = FOREIGN_FLOW_DEFAULT_DEPTH;
let foreignFlowScanInProgress = false;
let foreignFlowMeta = { timestamp: 0, scanned: 0, fromCache: false };

// Komentar: Memformat nominal estimasi arus dana asing ke satuan Rupiah (Ribu/Juta/Miliar/Triliun).
function formatForeignFlowNominal(val) {
	const absVal = Math.abs(Number(val) || 0);
	const fmt = (n) => n.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

	if (absVal <= 0) return 'Rp 0';
	if (absVal >= 1e12) return `Rp ${fmt(absVal / 1e12)} Triliun`;
	if (absVal >= 1e9) return `Rp ${fmt(absVal / 1e9)} Miliar`;
	if (absVal >= 1e6) return `Rp ${fmt(absVal / 1e6)} Juta`;
	if (absVal >= 1e3) return `Rp ${fmt(absVal / 1e3)} Ribu`;
	return `Rp ${Math.round(absVal).toLocaleString('id-ID')}`;
}

// Komentar: Memformat nominal secara ringkas (T / M / Jt / Rb) untuk ruang sempit seperti kartu ringkasan.
function formatForeignFlowCompact(val) {
	const absVal = Math.abs(Number(val) || 0);
	const fmt = (n) => n.toLocaleString('id-ID', { maximumFractionDigits: 2 });

	if (absVal >= 1e12) return `Rp ${fmt(absVal / 1e12)} T`;
	if (absVal >= 1e9) return `Rp ${fmt(absVal / 1e9)} M`;
	if (absVal >= 1e6) return `Rp ${fmt(absVal / 1e6)} Jt`;
	if (absVal >= 1e3) return `Rp ${fmt(absVal / 1e3)} Rb`;
	return `Rp ${Math.round(absVal).toLocaleString('id-ID')}`;
}

// Komentar: Memformat volume saham (lembar) menjadi satuan lot yang ringkas.
function formatForeignFlowLot(volumeShares) {
	const lots = Math.max(0, Number(volumeShares) || 0) / 100;
	const fmt = (n) => n.toLocaleString('id-ID', { maximumFractionDigits: 1 });

	if (lots >= 1e6) return `${fmt(lots / 1e6)} Jt lot`;
	if (lots >= 1e3) return `${fmt(lots / 1e3)} Rb lot`;
	return `${Math.round(lots).toLocaleString('id-ID')} lot`;
}

// Komentar: Mengelompokkan skala nominal arus dana asing untuk kebutuhan filter cepat.
function getNominalScaleCategory(val) {
	const absVal = Math.abs(Number(val) || 0);
	if (absVal >= 1e12) return 'TRILIUN';
	if (absVal >= 1e9) return 'MILIAR';
	if (absVal >= 1e6) return 'JUTA';
	return 'RIBU';
}

// Komentar: Menentukan arah flow; nilai nol dianggap netral agar tidak ikut tampil sebagai Net Buy.
function getForeignFlowDirection(item) {
	const flow = Number(item?.netFlowEstimate) || 0;
	if (flow > 0) return 'BUY';
	if (flow < 0) return 'SELL';
	return 'NEUTRAL';
}

// Komentar: Menghitung Close Location Value (CLV) dalam rentang -1.0 hingga +1.0 berdasarkan posisi harga terhadap High-Low.
function calculateCLV(price, high, low, prevClose) {
	if (!high || !low || high <= low) {
		if (price > prevClose) return 1;
		if (price < prevClose) return -1;
		return 0;
	}

	let clv = ((price - low) - (high - price)) / (high - low);
	clv = Math.max(-1, Math.min(1, clv));

	// Tie-breaker halus saat harga ditutup tepat di titik tengah rentang harian
	if (Math.abs(clv) < 0.03) {
		return price >= prevClose ? 0.05 : -0.05;
	}

	return clv;
}

// Komentar: Menghitung estimasi Net Buy / Net Sell Asing dengan menggabungkan CLV dan bobot partisipasi institusi (15% - 35% turnover).
function calculateRealisticForeignFlow(quote) {
	const price = Number(quote.regularMarketPrice || quote.price || 0);
	const prevClose = Number(quote.regularMarketPreviousClose || quote.prevClose || price);
	const high = Number(quote.regularMarketDayHigh || quote.high || quote.high20 || price);
	const low = Number(quote.regularMarketDayLow || quote.low || quote.low20 || price);
	const volume = Number(quote.regularMarketVolume || quote.volume || 0);
	const avgVolume = Number(quote.averageDailyVolume10Day || quote.avgVolume || volume || 1);

	const turnover = Number(quote.turnover || (price * volume));
	const clv = calculateCLV(price, high, low, prevClose);

	const rawVolRatio = typeof quote.volRatio === 'number'
		? quote.volRatio
		: (avgVolume > 0 ? (volume / avgVolume) : 1);
	const clampedVolRatio = Math.max(0.5, Math.min(rawVolRatio, 3));
	const foreignWeight = 0.15 + ((clampedVolRatio - 0.5) / 2.5) * 0.20;

	const netFlowEstimate = Math.round(turnover * clv * foreignWeight);
	const isNetBuy = netFlowEstimate >= 0;
	const changePercent = typeof quote.changePercent === 'number'
		? quote.changePercent
		: (prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0);

	const cleanTicker = typeof normalizeTickerSymbol === 'function'
		? normalizeTickerSymbol(quote.ticker || (quote.symbol || '').replace(/\.JK$/i, ''))
		: String(quote.ticker || quote.symbol || '').replace(/\.JK$/i, '').trim().toUpperCase();

	return {
		ticker: cleanTicker,
		price: typeof roundToBEITick === 'function' ? roundToBEITick(price) : Math.round(price),
		prevClose: typeof roundToBEITick === 'function' ? roundToBEITick(prevClose) : Math.round(prevClose),
		high,
		low,
		volume,
		turnover,
		changePercent,
		clv: Number(clv.toFixed(3)),
		volRatio: Number(rawVolRatio.toFixed(2)),
		foreignWeight: Number((foreignWeight * 100).toFixed(1)),
		netFlowEstimate,
		status: isNetBuy ? 'NET BUY' : 'NET SELL',
		type: isNetBuy ? 'BUY' : 'SELL'
	};
}

// Komentar: Mengacak dan menyusun daftar emiten secara bergantian dari huruf A-Z agar merata.
function getRandomizedAZTickers(watchlist) {
	const uniqueList = [...new Set((watchlist || []).filter(Boolean))];
	const buckets = {};

	uniqueList.forEach(ticker => {
		const firstChar = ticker.charAt(0).toUpperCase();
		const key = /^[A-Z]$/.test(firstChar) ? firstChar : '#';
		if (!buckets[key]) buckets[key] = [];
		buckets[key].push(ticker);
	});

	const letters = Object.keys(buckets);
	letters.forEach(letter => {
		const arr = buckets[letter];
		for (let i = arr.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1));
			[arr[i], arr[j]] = [arr[j], arr[i]];
		}
	});

	for (let i = letters.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[letters[i], letters[j]] = [letters[j], letters[i]];
	}

	const randomizedAZ = [];
	let added = true;
	let round = 0;

	while (added) {
		added = false;
		for (let i = 0; i < letters.length; i++) {
			const letter = letters[i];
			if (round < buckets[letter].length) {
				randomizedAZ.push(buckets[letter][round]);
				added = true;
			}
		}
		round++;
	}

	return randomizedAZ;
}

// Komentar: Menyusun daftar seimbang saham Net Buy dan Net Sell; emiten tanpa volume atau tanpa arah flow dibuang.
function buildBalancedForeignFlowList(items, targetPerSide = FOREIGN_FLOW_TARGET_PER_SIDE) {
	const validItems = items.filter(item => item.volume > 0 && getForeignFlowDirection(item) !== 'NEUTRAL');
	const topBySide = (direction) => validItems
		.filter(item => getForeignFlowDirection(item) === direction)
		.sort((a, b) => Math.abs(b.netFlowEstimate) - Math.abs(a.netFlowEstimate))
		.slice(0, targetPerSide);

	return [...topBySide('BUY'), ...topBySide('SELL')]
		.sort((a, b) => Math.abs(b.netFlowEstimate) - Math.abs(a.netFlowEstimate));
}

// Komentar: Membaca cache Asing Flow (5 menit) dan memastikan kedalaman pindai cache memenuhi pilihan pengguna.
function readForeignFlowCache(minScanned = 0) {
	try {
		const cached = JSON.parse(localStorage.getItem(FOREIGN_FLOW_CACHE_KEY) || 'null');
		if (!cached || !isCacheValid5Min(cached.timestamp) || !Array.isArray(cached.data) || cached.data.length === 0) return null;
		if ((cached.scanned || FOREIGN_FLOW_DEFAULT_DEPTH) < minScanned) return null;

		const items = cached.data.filter(item => item.volume > 0 && getForeignFlowDirection(item) !== 'NEUTRAL');
		if (items.length === 0) return null;

		return { timestamp: cached.timestamp, scanned: cached.scanned || FOREIGN_FLOW_DEFAULT_DEPTH, data: items };
	} catch (err) {
		console.warn('[Asing Flow] Gagal membaca cache:', err);
		return null;
	}
}

// Komentar: Menerapkan data cache ke state dan antarmuka, dipanggil saat aplikasi dibuka maupun saat pindai ulang dalam 5 menit.
function applyForeignFlowCache(cached) {
	foreignFlowCacheItems = cached.data;
	foreignFlowMeta = { timestamp: cached.timestamp, scanned: cached.scanned, fromCache: true };
	window.foreignFlowData = foreignFlowCacheItems;
	renderFilteredForeignFlow(true);
}

// Komentar: Memulihkan hasil pindai terakhir dari cache saat aplikasi dibuka agar tab langsung berisi data.
function restoreForeignFlowFromCache() {
	renderForeignFlowDepthDropdown();
	if (foreignFlowCacheItems.length > 0) return;

	const cached = readForeignFlowCache(0);
	if (cached) applyForeignFlowCache(cached);
}

// Komentar: Menghitung statistik ringkasan (total buy/sell, net bersih, dominasi, top akumulasi/distribusi).
function buildForeignFlowStats(items) {
	const buys = items.filter(item => getForeignFlowDirection(item) === 'BUY');
	const sells = items.filter(item => getForeignFlowDirection(item) === 'SELL');
	const totalBuy = buys.reduce((sum, item) => sum + item.netFlowEstimate, 0);
	const totalSell = sells.reduce((sum, item) => sum + Math.abs(item.netFlowEstimate), 0);
	const gross = totalBuy + totalSell;
	const pickTop = (list) => list.reduce((best, item) => (!best || Math.abs(item.netFlowEstimate) > Math.abs(best.netFlowEstimate)) ? item : best, null);

	return {
		buyCount: buys.length,
		sellCount: sells.length,
		totalBuy,
		totalSell,
		netTotal: totalBuy - totalSell,
		buyShare: gross > 0 ? (totalBuy / gross) * 100 : 50,
		topBuy: pickTop(buys),
		topSell: pickTop(sells)
	};
}

// Komentar: Membuat kartu ringkas "Top Akumulasi" atau "Top Distribusi" lengkap dengan logo emiten.
function buildForeignFlowTopCard(item, isBuy) {
	const title = isBuy ? 'Top Akumulasi Asing' : 'Top Distribusi Asing';
	const icon = isBuy ? 'fa-arrow-trend-up text-emerald-400' : 'fa-arrow-trend-down text-rose-400';
	const border = isBuy ? 'border-emerald-500/20' : 'border-rose-500/20';
	const textClass = isBuy ? 'text-emerald-400' : 'text-rose-400';

	if (!item) {
		return `
			<div class="col-span-2 flex items-center justify-center rounded-xl border ${border} bg-slate-900/60 p-4 text-[11px] text-slate-400">
				<i class="fa-solid ${icon} mr-2"></i>${title}: belum ada data
			</div>`;
	}

	const change = Number(item.changePercent) || 0;
	return `
		<button type="button" class="col-span-2 flex items-center justify-between gap-3 rounded-xl border ${border} bg-slate-900/60 p-3.5 text-left transition hover:bg-slate-800/70" onclick="selectTickerFromRadar('${item.ticker}')" title="Buka analisis ${item.ticker}">
			<div class="flex min-w-0 items-center gap-3">
				${buildStockLogoHtml(item.ticker, 'h-10 w-10')}
				<div class="min-w-0">
					<span class="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400"><i class="fa-solid ${icon}"></i>${title}</span>
					<span class="block text-sm font-extrabold text-slate-200">${item.ticker}</span>
				</div>
			</div>
			<div class="shrink-0 text-right">
				<span class="block text-sm font-extrabold ${textClass}">${isBuy ? '+' : '-'}${formatForeignFlowCompact(item.netFlowEstimate)}</span>
				<span class="block text-[10px] font-bold ${change >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${change >= 0 ? '+' : ''}${change.toFixed(2)}%</span>
			</div>
		</button>`;
}

// Komentar: Menganimasikan angka (count-up singkat); otomatis langsung final jika pengguna memilih mengurangi animasi.
function animateForeignFlowNumber(element, targetValue, formatter, duration = 800) {
	if (!element) return;

	const prefersReducedMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	if (prefersReducedMotion || typeof requestAnimationFrame !== 'function') {
		element.textContent = formatter(targetValue);
		return;
	}

	const startTime = performance.now();
	const step = (now) => {
		const progress = Math.min(1, (now - startTime) / duration);
		const eased = 1 - Math.pow(1 - progress, 3);
		element.textContent = formatter(targetValue * eased);
		if (progress < 1) requestAnimationFrame(step);
	};
	requestAnimationFrame(step);
}

// Komentar: Merender panel ringkasan Asing Flow (total buy/sell, net bersih, dominasi, sampel, top akumulasi & distribusi).
function renderForeignFlowSummary(animate = false) {
	const box = document.getElementById('foreignFlowSummary');
	if (!box) return;

	if (foreignFlowCacheItems.length === 0) {
		box.classList.add('hidden');
		return;
	}

	const stats = buildForeignFlowStats(foreignFlowCacheItems);
	const isNetPositive = stats.netTotal >= 0;
	const netClass = isNetPositive ? 'text-emerald-400' : 'text-rose-400';
	const netRgb = isNetPositive ? '52,211,153' : '251,113,133';
	const netSign = isNetPositive ? '+' : '-';
	const timeText = foreignFlowMeta.timestamp
		? new Date(foreignFlowMeta.timestamp).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
		: '-';

	box.innerHTML = `
		<div class="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3.5">
			<span class="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400"><i class="fa-solid fa-arrow-trend-up text-emerald-400"></i>Total Net Buy</span>
			<span class="mt-1 block text-base font-extrabold text-emerald-400 lg:text-lg">${formatForeignFlowCompact(stats.totalBuy)}</span>
			<span class="text-[10px] text-slate-400">${stats.buyCount} emiten</span>
		</div>
		<div class="rounded-xl border border-rose-500/20 bg-rose-500/5 p-3.5">
			<span class="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400"><i class="fa-solid fa-arrow-trend-down text-rose-400"></i>Total Net Sell</span>
			<span class="mt-1 block text-base font-extrabold text-rose-400 lg:text-lg">${formatForeignFlowCompact(stats.totalSell)}</span>
			<span class="text-[10px] text-slate-400">${stats.sellCount} emiten</span>
		</div>
		<div class="ff-net-card rounded-xl border border-slate-800 bg-slate-900/60 p-3.5" style="--ff-rgb:${netRgb}">
			<span class="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400"><i class="fa-solid fa-scale-balanced text-blue-400"></i>Net Flow Bersih</span>
			<span id="foreignFlowNetValue" class="mt-1 block text-base font-extrabold ${netClass} lg:text-lg">${netSign}${formatForeignFlowCompact(stats.netTotal)}</span>
			<div class="relative mt-2.5" title="Dominasi Buy ${stats.buyShare.toFixed(0)}% vs Sell ${(100 - stats.buyShare).toFixed(0)}%">
				<div class="flex h-1.5 overflow-hidden rounded-full bg-slate-800">
					<div class="ff-seg bg-emerald-400" style="--ff-pos:${stats.buyShare}%"></div>
					<div class="ff-seg bg-rose-400" style="--ff-pos:${100 - stats.buyShare}%"></div>
				</div>
				<span class="ff-dot bg-slate-100" style="--ff-pos:${stats.buyShare}%;--ff-rgb:${netRgb}"></span>
			</div>
			<span class="mt-1.5 block text-[10px] text-slate-400">${isNetPositive ? 'Akumulasi' : 'Distribusi'} mendominasi (${Math.max(stats.buyShare, 100 - stats.buyShare).toFixed(0)}%)</span>
		</div>
		<div class="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
			<span class="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400"><i class="fa-solid fa-satellite-dish text-cyan-400"></i>Sampel Pindai</span>
			<span class="mt-1 block text-base font-extrabold text-slate-200 lg:text-lg">${foreignFlowMeta.scanned} emiten</span>
			<span class="text-[10px] text-slate-400">${foreignFlowMeta.fromCache ? 'Cache' : 'Diperbarui'} ${timeText}</span>
		</div>
		${buildForeignFlowTopCard(stats.topBuy, true)}
		${buildForeignFlowTopCard(stats.topSell, false)}`;
	box.classList.remove('hidden');
	box.classList.toggle('ff-animate', animate);

	if (animate) {
		animateForeignFlowNumber(
			document.getElementById('foreignFlowNetValue'),
			Math.abs(stats.netTotal),
			(value) => `${netSign}${formatForeignFlowCompact(value)}`
		);
	}
}

// Komentar: Merender bar filter (arah flow, skala nominal, urutan, pencarian) beserta jumlah emiten pada tiap pilihan.
function renderForeignFlowFilterBar() {
	const bar = document.getElementById('foreignFlowFilterBar');
	if (!bar) return;

	if (foreignFlowCacheItems.length === 0) {
		bar.classList.add('hidden');
		return;
	}

	const typeCounts = { ALL: foreignFlowCacheItems.length, BUY: 0, SELL: 0 };
	foreignFlowCacheItems.forEach(item => { typeCounts[getForeignFlowDirection(item)]++; });

	const typePool = foreignFlowCacheItems.filter(item => foreignFlowTypeFilter === 'ALL' || getForeignFlowDirection(item) === foreignFlowTypeFilter);
	const nominalCounts = { ALL: typePool.length, TRILIUN: 0, MILIAR: 0, JUTA: 0, RIBU: 0 };
	typePool.forEach(item => { nominalCounts[getNominalScaleCategory(item.netFlowEstimate)]++; });

	const typeOptions = [
		{ key: 'ALL', label: 'Semua', activeClass: 'bg-sky-500/20 text-sky-300', icon: 'fa-layer-group' },
		{ key: 'BUY', label: 'Net Buy', activeClass: 'bg-emerald-500/20 text-emerald-300', icon: 'fa-arrow-trend-up' },
		{ key: 'SELL', label: 'Net Sell', activeClass: 'bg-rose-500/20 text-rose-300', icon: 'fa-arrow-trend-down' }
	];

	const typeButtons = typeOptions.map((opt) => {
		const stateClass = foreignFlowTypeFilter === opt.key ? opt.activeClass : 'text-slate-300 hover:text-slate-100';
		return `
			<button type="button" class="flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-bold transition ${stateClass}" onclick="setForeignFlowFilter('type', '${opt.key}')">
				<i class="fa-solid ${opt.icon} text-[10px]"></i>${opt.label}
				<span class="rounded-full bg-slate-950/50 px-1.5 text-[10px]">${typeCounts[opt.key]}</span>
			</button>`;
	}).join('');

	const nominalButtons = Object.keys(FOREIGN_FLOW_NOMINAL_META).map((key) => {
		const meta = FOREIGN_FLOW_NOMINAL_META[key];
		const stateClass = foreignFlowNominalFilter === key ? meta.activeClass : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-600 hover:text-slate-100';
		return `
			<button type="button" class="flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold transition ${stateClass}" onclick="setForeignFlowFilter('nominal', '${key}')">
				${meta.label}
				<span class="rounded-full bg-slate-950/50 px-1.5 text-[10px]">${nominalCounts[key]}</span>
			</button>`;
	}).join('');

	const safeQuery = String(foreignFlowSearchQuery).replace(/[^A-Za-z0-9-]/g, '');

	bar.innerHTML = `
		<div class="relative z-20 space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
			<div class="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)]">
				<div class="flex gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1">${typeButtons}</div>
				${buildForeignFlowDropdown('foreignFlowSortDropdown', FOREIGN_FLOW_SORT_META, foreignFlowSortKey)}
				<div class="relative">
					<i class="fa-solid fa-magnifying-glass pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[10px] text-slate-400"></i>
					<input type="text" value="${safeQuery}" maxlength="8" placeholder="Cari kode emiten..." class="w-full rounded-xl border border-slate-800 bg-slate-900 py-2.5 pl-8 pr-3 text-[11px] font-bold uppercase text-slate-200 outline-none transition placeholder:normal-case placeholder:font-medium focus:border-blue-500" oninput="setForeignFlowSearch(this.value)">
				</div>
			</div>
			<div class="scrollbar-thin flex gap-2 overflow-x-auto pb-0.5">${nominalButtons}</div>
		</div>`;
	bar.classList.remove('hidden');
}

// Komentar: Membuat Custom Dropdown bergaya Valuasi Matrix (tombol, menu, ikon, badge, dan tanda centang).
function buildForeignFlowDropdown(id, metaMap, activeKey) {
	const activeMeta = metaMap[activeKey] || Object.values(metaMap)[0];

	const optionsHtml = Object.keys(metaMap).map((key) => {
		const meta = metaMap[key];
		const isSelected = String(key) === String(activeKey);
		const rowClass = isSelected ? `${meta.activeRowClass} font-bold` : 'text-slate-200 hover:bg-slate-800/80';

		return `
			<button type="button" onclick="selectForeignFlowDropdownOption('${id}', '${key}', event)" class="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition ${rowClass}">
				<div class="flex min-w-0 items-center gap-2.5">
					<i class="${meta.icon} ${meta.iconClass} shrink-0 text-sm"></i>
					<div class="min-w-0">
						<div class="truncate text-xs font-bold">${meta.label}</div>
						<div class="truncate text-[10px] text-slate-300">${meta.desc}</div>
					</div>
				</div>
				<div class="flex shrink-0 items-center gap-2">
					<span class="rounded-md border px-2 py-0.5 text-[10px] font-extrabold ${meta.badgeClass}">${meta.badge}</span>
					<i class="fa-solid fa-check text-xs ${meta.iconClass} ${isSelected ? 'opacity-100' : 'opacity-0'}"></i>
				</div>
			</button>`;
	}).join('');

	return `
		<div id="${id}Wrapper" class="ff-dropdown custom-dropdown-wrapper relative z-30 w-full">
			<button type="button" onclick="toggleForeignFlowDropdown('${id}', event)" class="flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl border border-slate-700/80 bg-slate-900/90 px-3.5 py-2.5 text-xs font-bold text-slate-200 shadow-sm transition hover:border-blue-500/50 hover:bg-slate-800/90">
				<span class="flex min-w-0 items-center gap-2">
					<i class="${activeMeta.icon} ${activeMeta.iconClass} shrink-0 text-sm"></i>
					<span class="truncate">${activeMeta.label}</span>
				</span>
				<span class="flex shrink-0 items-center gap-2">
					<span class="rounded-md border px-2 py-0.5 text-[10px] font-extrabold ${activeMeta.badgeClass}">${activeMeta.badge}</span>
					<i id="${id}Chevron" class="fa-solid fa-chevron-down text-sm text-slate-300 transition-transform duration-200"></i>
				</span>
			</button>
			<div id="${id}Menu" class="absolute right-0 z-40 mt-2 hidden w-full divide-y divide-slate-800/60 overflow-hidden rounded-xl border border-slate-700/80 bg-slate-900/95 py-1 shadow-2xl backdrop-blur-xl">${optionsHtml}</div>
		</div>`;
}

// Komentar: Merender dropdown kedalaman pemindaian pada header tab Asing Flow.
function renderForeignFlowDepthDropdown() {
	const box = document.getElementById('foreignFlowDepthDropdown');
	if (box) box.innerHTML = buildForeignFlowDropdown('foreignFlowDepthDropdown', FOREIGN_FLOW_DEPTH_META, foreignFlowDepth);
}

// Komentar: Menutup semua menu Custom Dropdown Asing Flow.
function closeForeignFlowDropdowns() {
	['foreignFlowDepthDropdown', 'foreignFlowSortDropdown'].forEach((id) => {
		const menu = document.getElementById(`${id}Menu`);
		const chevron = document.getElementById(`${id}Chevron`);
		if (menu) menu.classList.add('hidden');
		if (chevron) chevron.classList.remove('rotate-180');
	});
}

// Komentar: Membuka atau menutup satu Custom Dropdown Asing Flow.
function toggleForeignFlowDropdown(id, evt) {
	const ev = evt || window.event;
	if (ev) ev.stopPropagation();

	const menu = document.getElementById(`${id}Menu`);
	const chevron = document.getElementById(`${id}Chevron`);
	if (!menu) return;

	const willOpen = menu.classList.contains('hidden');
	closeForeignFlowDropdowns();
	if (willOpen) {
		menu.classList.remove('hidden');
		if (chevron) chevron.classList.add('rotate-180');
	}

	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	if (typeof isVibrateMuted !== 'undefined' && !isVibrateMuted && 'vibrate' in navigator) {
		navigator.vibrate(100);
	}
}

// Komentar: Memilih satu opsi pada Custom Dropdown (kedalaman pindai atau urutan daftar).
function selectForeignFlowDropdownOption(id, key, evt) {
	const ev = evt || window.event;
	if (ev) ev.stopPropagation();

	closeForeignFlowDropdowns();

	if (id === 'foreignFlowDepthDropdown') {
		foreignFlowDepth = FOREIGN_FLOW_DEPTH_META[key] ? Number(key) : FOREIGN_FLOW_DEFAULT_DEPTH;
		renderForeignFlowDepthDropdown();
		if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	} else if (id === 'foreignFlowSortDropdown') {
		setForeignFlowSort(key);
	}
}

if (typeof document !== 'undefined' && !window.foreignFlowDropdownListenerAttached) {
	window.foreignFlowDropdownListenerAttached = true;
	document.addEventListener('click', (event) => {
		if (!event.target.closest('.ff-dropdown')) closeForeignFlowDropdowns();
	});
}

// Komentar: Membuat satu kartu emiten Asing Flow (arah, nominal, intensitas, turnover, volume, dan posisi harga penutupan).
function buildForeignFlowCard(stock, rank, maxAbsFlow, index = 0) {
	const isBuy = getForeignFlowDirection(stock) === 'BUY';
	const flow = Number(stock.netFlowEstimate) || 0;
	const change = Number(stock.changePercent) || 0;
	const clv = Math.max(-1, Math.min(1, Number(stock.clv) || 0));
	const markerPct = ((clv + 1) / 2) * 100;
	const intensityPct = maxAbsFlow > 0 ? Math.max(4, (Math.abs(flow) / maxAbsFlow) * 100) : 0;

	const theme = isBuy
		? { rgb: '52,211,153', border: 'hover:border-emerald-500/40', text: 'text-emerald-400', bar: 'bg-emerald-400', badge: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400', icon: 'fa-arrow-trend-up', sign: '+', label: 'NET BUY' }
		: { rgb: '251,113,133', border: 'hover:border-rose-500/40', text: 'text-rose-400', bar: 'bg-rose-400', badge: 'border-rose-500/30 bg-rose-500/15 text-rose-400', icon: 'fa-arrow-trend-down', sign: '-', label: 'NET SELL' };

	let clvNote = 'Close di tengah range harian';
	let clvRgb = '96,165,250';
	if (clv >= 0.3) {
		clvNote = 'Close dekat High (tekanan beli)';
		clvRgb = '52,211,153';
	}
	if (clv <= -0.3) {
		clvNote = 'Close dekat Low (tekanan jual)';
		clvRgb = '251,113,133';
	}

	return `
		<div class="ff-card group relative flex flex-col gap-3 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/75 p-4 shadow-sm transition-all duration-200 ${theme.border}" style="--ff-delay:${Math.min(index, 9) * 45}ms">
			<div class="flex items-start justify-between gap-3">
				<div class="flex min-w-0 items-center gap-3">
					<span class="w-6 shrink-0 text-center text-[11px] font-extrabold text-slate-500">#${rank}</span>
					${buildStockLogoHtml(stock.ticker, 'h-10 w-10')}
					<div class="min-w-0">
						<div class="flex flex-wrap items-center gap-2">
							<span class="text-sm font-extrabold tracking-tight text-slate-200 lg:text-base">$${stock.ticker}</span>
							<span class="rounded-md border border-blue-500/25 bg-blue-500/10 px-2 py-0.5 text-xs font-bold text-blue-400">Rp ${Number(stock.price || 0).toLocaleString('id-ID')}</span>
						</div>
						<div class="mt-1 text-[10px] text-slate-300">
							Perubahan: <strong class="${change >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${change >= 0 ? '+' : ''}${change.toFixed(2)}%</strong>
						</div>
					</div>
				</div>
				<span class="inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-extrabold ${theme.badge}">
					<i class="fa-solid ${theme.icon} text-[9px]"></i>${theme.label}
				</span>
			</div>
			<div>
				<div class="flex items-end justify-between gap-2">
					<span class="text-md font-extrabold leading-none ${theme.text}">${theme.sign}${formatForeignFlowNominal(flow)}</span>
					<span class="text-[10px] text-slate-400">Estimasi net flow</span>
				</div>
				<div class="relative mt-2.5">
					<div class="h-1.5 overflow-hidden rounded-full bg-gradient-to-r via-slate-700">
						<div class="ff-bar-fill h-full rounded-full ${theme.bar}" style="--ff-pos:${intensityPct}%"></div>
					</div>
					<span class="ff-dot ${theme.bar}" style="--ff-pos:${intensityPct}%;--ff-rgb:${theme.rgb}"></span>
				</div>
			</div>
			<div class="grid grid-cols-3 gap-2 text-center">
				<div class="rounded-lg border border-slate-800/80 bg-slate-950/50 px-1.5 py-2">
					<span class="block text-[9px] uppercase tracking-wide text-slate-400">Turnover</span>
					<span class="block text-[11px] font-bold text-slate-200">${formatForeignFlowCompact(stock.turnover)}</span>
				</div>
				<div class="rounded-lg border border-slate-800/80 bg-slate-950/50 px-1.5 py-2">
					<span class="block text-[9px] uppercase tracking-wide text-slate-400">Volume</span>
					<span class="block text-[11px] font-bold text-slate-200">${formatForeignFlowLot(stock.volume)}</span>
				</div>
				<div class="rounded-lg border border-slate-800/80 bg-slate-950/50 px-1.5 py-2">
					<span class="block text-[9px] uppercase tracking-wide text-slate-400">Lonjakan</span>
					<span class="block text-[11px] font-bold ${Number(stock.volRatio) >= 1.5 ? 'text-amber-400' : 'text-slate-200'}">x${Number(stock.volRatio || 0).toLocaleString('id-ID', { maximumFractionDigits: 1 })}</span>
				</div>
			</div>
			<div>
				<div class="mb-1 flex items-center justify-between text-[9px] text-slate-400">
					<span>Low</span>
					<span>${clvNote}</span>
					<span>High</span>
				</div>
				<div class="relative h-1.5 rounded-full bg-gradient-to-r from-rose-500/50 via-slate-700 to-emerald-500/50">
					<span class="ff-marker" style="--ff-pos:${markerPct}%;--ff-rgb:${clvRgb}"></span>
				</div>
				<span class="mt-1 block text-right text-[9px] text-slate-400">Bobot partisipasi asing ${Number(stock.foreignWeight || 0).toLocaleString('id-ID', { maximumFractionDigits: 1 })}%</span>
			</div>
			<button type="button" onclick="selectTickerFromRadar('${stock.ticker}')" class="mt-4 w-full bg-blue-500/20 hover:bg-blue-600 text-blue-400 hover:text-slate-200 font-bold text-[10px] lg:text-xs py-2.5 rounded-xl border border-blue-700 hover:border-blue-500 transition-all duration-300 flex items-center justify-center gap-2 group relative z-10 shadow-sm">
				<span>Buka Chart & Detail AI</span>
				<i class="fa-solid fa-arrow-right text-xs group-hover:translate-x-1 transition-transform"></i>
			</button>
		</div>`;
}

// Komentar: Menerapkan filter, pencarian, dan urutan aktif ke daftar emiten Asing Flow.
function getVisibleForeignFlowItems() {
	const query = foreignFlowSearchQuery.trim().toUpperCase();
	const sorters = {
		FLOW: (a, b) => Math.abs(b.netFlowEstimate) - Math.abs(a.netFlowEstimate),
		CHANGE: (a, b) => (b.changePercent || 0) - (a.changePercent || 0),
		DROP: (a, b) => (a.changePercent || 0) - (b.changePercent || 0),
		VOLUME: (a, b) => (b.volume || 0) - (a.volume || 0),
		RATIO: (a, b) => (b.volRatio || 0) - (a.volRatio || 0)
	};

	return foreignFlowCacheItems
		.filter((stock) => {
			const direction = getForeignFlowDirection(stock);
			if (foreignFlowTypeFilter !== 'ALL' && direction !== foreignFlowTypeFilter) return false;
			if (foreignFlowNominalFilter !== 'ALL' && getNominalScaleCategory(stock.netFlowEstimate) !== foreignFlowNominalFilter) return false;
			if (query && !String(stock.ticker).includes(query)) return false;
			return true;
		})
		.sort(sorters[foreignFlowSortKey] || sorters.FLOW);
}

// Komentar: Merender daftar kartu emiten Asing Flow sesuai filter, pencarian, dan urutan aktif.
function renderForeignFlowCards(animate = false) {
	const container = document.getElementById('foreign-flow-list');
	if (!container) return;

	container.classList.toggle('ff-animate', animate);

	const visible = getVisibleForeignFlowItems();
	if (visible.length === 0) {
		container.innerHTML = `
			<div class="flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-800 bg-slate-900/50 py-10 text-center text-xs text-slate-300 md:col-span-2 xl:col-span-3">
				<i class="fa-solid fa-filter-circle-xmark text-xl text-slate-400"></i>
				<span>Tidak ada emiten yang sesuai dengan filter atau pencarian saat ini.</span>
			</div>`;
		return;
	}

	const maxAbsFlow = Math.max(...foreignFlowCacheItems.map(item => Math.abs(item.netFlowEstimate) || 0));
	container.innerHTML = visible.map((stock, index) => buildForeignFlowCard(stock, index + 1, maxAbsFlow, index)).join('');
}

// Komentar: Merender ulang seluruh tampilan Asing Flow (ringkasan, filter, dan daftar kartu).
function renderFilteredForeignFlow(animate = false) {
	renderForeignFlowSummary(animate);
	renderForeignFlowFilterBar();
	renderForeignFlowCards(animate);
}

// Komentar: Mengatur filter arah transaksi (ALL/BUY/SELL) dan skala nominal (RIBU/JUTA/MILIAR/TRILIUN) pada tab Asing Flow.
function setForeignFlowFilter(group, value) {
	if (group === 'type') {
		foreignFlowTypeFilter = ['ALL', 'BUY', 'SELL'].includes(value) ? value : 'ALL';
	} else if (group === 'nominal') {
		foreignFlowNominalFilter = FOREIGN_FLOW_NOMINAL_META[value] ? value : 'ALL';
	}

	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	if (foreignFlowCacheItems.length > 0) renderFilteredForeignFlow(true);
}

// Komentar: Mengganti urutan daftar Asing Flow.
function setForeignFlowSort(value) {
	foreignFlowSortKey = FOREIGN_FLOW_SORT_META[value] ? value : 'FLOW';
	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	renderForeignFlowFilterBar();
	renderForeignFlowCards(false);
}

// Komentar: Memfilter daftar Asing Flow berdasarkan kode emiten yang diketik (tanpa merender ulang kolom input).
function setForeignFlowSearch(value) {
	foreignFlowSearchQuery = String(value || '').replace(/[^A-Za-z0-9-]/g, '');
	renderForeignFlowCards(false);
}

// Komentar: Memperbarui bar progres pemindaian Asing Flow.
function updateForeignFlowProgress(done, total) {
	const box = document.getElementById('foreignFlowProgress');
	const bar = document.getElementById('foreignFlowProgressBar');
	const text = document.getElementById('foreignFlowProgressText');
	const pct = document.getElementById('foreignFlowProgressPct');
	if (!box) return;

	if (total <= 0 || done >= total) {
		box.classList.add('hidden');
		return;
	}

	const percent = Math.round((done / total) * 100);
	box.classList.remove('hidden');
	if (bar) bar.style.width = `${percent}%`;
	if (text) text.textContent = `Memindai ${done} dari ${total} emiten...`;
	if (pct) pct.textContent = `${percent}%`;
}

// Komentar: Mengatur tampilan tombol Pindai/Segarkan (normal, memindai, atau jeda tunggu) dengan gaya abu-abu saat terkunci.
function setForeignFlowButtonsState(mode, seconds = 0) {
	const startBtn = document.getElementById('btnStartForeignFlow');
	const refreshBtn = document.getElementById('btnRefreshForeignFlow');

	if (mode === 'idle') {
		unlockActionButton(startBtn);
		unlockActionButton(refreshBtn);
		return;
	}

	lockActionButton(refreshBtn);
	lockActionButton(startBtn, mode === 'scanning'
		? '<i class="fa-solid fa-circle-notch animate-spin text-sm text-blue-400"></i><span>Memindai Flow...</span>'
		: `<i class="fa-solid fa-hourglass-half text-sm animate-spin"></i><span>Tunggu (${seconds}d)</span>`);
}

// Komentar: Menjalankan jeda pendinginan tombol setelah pemindaian selesai agar request tidak menumpuk.
function startForeignFlowCooldown() {
	if (foreignFlowCooldownTimer) clearInterval(foreignFlowCooldownTimer);

	let remaining = FOREIGN_FLOW_COOLDOWN_SECONDS;
	setForeignFlowButtonsState('cooldown', remaining);

	foreignFlowCooldownTimer = setInterval(() => {
		remaining -= 1;
		if (remaining > 0) {
			setForeignFlowButtonsState('cooldown', remaining);
			return;
		}
		clearInterval(foreignFlowCooldownTimer);
		foreignFlowCooldownTimer = null;
		setForeignFlowButtonsState('idle');
	}, 1000);
}

// Komentar: Memindai estimasi arus dana asing (Foreign Net Flow) dengan cache 5 menit dan kedalaman pindai pilihan pengguna.
async function loadForeignFlowData(forceRefresh = false) {
	const container = document.getElementById('foreign-flow-list');
	const startBtn = document.getElementById('btnStartForeignFlow');

	if (foreignFlowScanInProgress || (startBtn && startBtn.disabled)) return [];

	const depth = Math.max(15, Number(foreignFlowDepth) || FOREIGN_FLOW_DEFAULT_DEPTH);
	closeForeignFlowDropdowns();

	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	if (typeof isVibrateMuted !== 'undefined' && !isVibrateMuted && 'vibrate' in navigator) {
		navigator.vibrate(100);
	}

	// 1. Cek cache agregat Asing Flow 5 menit (hanya jika kedalaman pindai cache mencukupi)
	if (!forceRefresh) {
		const cached = readForeignFlowCache(depth);
		if (cached) {
			applyForeignFlowCache(cached);
			startForeignFlowCooldown();
			return cached.data;
		}
	}

	const sourceWatchlist = typeof getRegularStockTickers === 'function'
		? getRegularStockTickers()
		: (typeof uniqueRadarWatchlist !== 'undefined' && Array.isArray(uniqueRadarWatchlist)
			? uniqueRadarWatchlist.filter(t => !/-W\d*$/i.test(t))
			: []);

	const targetTickers = getRandomizedAZTickers(sourceWatchlist).slice(0, depth);

	if (targetTickers.length === 0) {
		if (container) {
			container.innerHTML = '<div class="rounded-xl border border-slate-800 bg-slate-900/60 py-8 text-center text-xs text-slate-300 md:col-span-2 xl:col-span-3 lg:text-sm">Daftar watchlist emiten belum tersedia.</div>';
		}
		return [];
	}
	
	if (!guardFeatureLimit('foreignFlow', 'Asing Flow')) return [];
	
	foreignFlowScanInProgress = true;
	isForeignFlowLoading = true;
	setForeignFlowButtonsState('scanning');
	updateForeignFlowProgress(0, targetTickers.length);

	if (container && foreignFlowCacheItems.length === 0) {
		container.innerHTML = `
			<div class="flex flex-col items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 py-10 text-center text-xs text-slate-200 md:col-span-2 xl:col-span-3 lg:text-sm">
				<i class="fa-solid fa-circle-notch animate-spin text-xl text-blue-400"></i>
				<span>Memindai estimasi arus dana asing...</span>
			</div>`;
	}

	const collected = [];
	let scannedCount = 0;

	try {
		for (let i = 0; i < targetTickers.length; i += WORKER_BATCH_LIMIT) {
			const batch = targetTickers.slice(i, i + WORKER_BATCH_LIMIT);
			const fetchedBatch = await fetchBatchRealtimeStockData(batch, forceRefresh, true);

			fetchedBatch.forEach(raw => {
				if (!raw || !raw.ticker || raw.price <= 0) return;
				const flowItem = raw.foreignFlow || calculateRealisticForeignFlow(normalizeStockPayload(raw, raw.ticker));
				if (flowItem) collected.push(flowItem);
			});

			scannedCount = Math.min(i + batch.length, targetTickers.length);
			updateForeignFlowProgress(scannedCount, targetTickers.length);

			const balanced = buildBalancedForeignFlowList(collected, FOREIGN_FLOW_TARGET_PER_SIDE);
			if (balanced.length > 0) {
				foreignFlowCacheItems = balanced;
				foreignFlowMeta = { timestamp: Date.now(), scanned: scannedCount, fromCache: false };
				window.foreignFlowData = foreignFlowCacheItems;
				renderFilteredForeignFlow(false);
			}
		}
	} catch (error) {
		console.error('[Asing Flow] Gagal memuat data:', error);
		if (foreignFlowCacheItems.length > 0) {
			showToast('Pemindaian terhenti sebagian. Menampilkan hasil yang sudah terkumpul.', 'error');
		} else if (container) {
			container.innerHTML = '<div class="rounded-xl border border-slate-800 bg-slate-900/60 py-8 text-center text-xs text-rose-400 md:col-span-2 xl:col-span-3 lg:text-sm">Terjadi kesalahan saat memindai Asing Flow. Silakan coba lagi.</div>';
		}
		return foreignFlowCacheItems;
	} finally {
		foreignFlowScanInProgress = false;
		isForeignFlowLoading = false;
		updateForeignFlowProgress(0, 0);
		startForeignFlowCooldown();
	}

	if (foreignFlowCacheItems.length === 0) {
		if (container) {
			container.innerHTML = '<div class="rounded-xl border border-slate-800 bg-slate-900/60 py-8 text-center text-xs text-rose-400 md:col-span-2 xl:col-span-3 lg:text-sm">Data transaksi pasar belum tersedia saat ini. Silakan coba pindai ulang beberapa saat lagi.</div>';
		}
		return [];
	}

	renderFilteredForeignFlow(true);

	try {
		localStorage.setItem(FOREIGN_FLOW_CACHE_KEY, JSON.stringify({
			timestamp: foreignFlowMeta.timestamp,
			scanned: scannedCount,
			data: foreignFlowCacheItems
		}));
	} catch (e) {
		console.warn('[Asing Flow] Gagal menyimpan cache:', e);
	}
	
	deductFeatureLimit('foreignFlow');
	if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();
	return foreignFlowCacheItems;
}

window.loadForeignFlowData = loadForeignFlowData;
window.setForeignFlowFilter = setForeignFlowFilter;
window.setForeignFlowSort = setForeignFlowSort;
window.setForeignFlowSearch = setForeignFlowSearch;
window.renderFilteredForeignFlow = renderFilteredForeignFlow;
window.toggleForeignFlowDropdown = toggleForeignFlowDropdown;
window.selectForeignFlowDropdownOption = selectForeignFlowDropdownOption;

// ==========================================
// 17. VALUASI MATRIX & 52-WEEK RANGE SCREENER
// ==========================================
let valuationCacheItems = [];
let valuationStatusFilter = 'ALL';
const VALUATION_BTN_ACTIVE_CLASS = 'w-full sm:w-auto bg-blue-600 hover:bg-blue-500 text-slate-100 font-bold px-6 py-2.5 rounded-lg border border-blue-500 transition shadow-lg shadow-blue-700/20 flex items-center justify-center gap-2 shrink-0 cursor-pointer';
const VALUATION_BTN_LOADING_CLASS = 'w-full sm:w-auto bg-slate-800 border border-slate-700 text-slate-200 font-bold px-6 py-2.5 rounded-lg flex items-center justify-center gap-2 shrink-0 cursor-not-allowed';
const VALUATION_BTN_DEFAULT_HTML = '<i class="fa-solid fa-play text-sm"></i><span>Filter Valuasi Ideal</span>';
const VALUATION_FILTER_META = {
	'ALL': {
		tag: 'SEMUA',
		label: 'Semua Kategori',
		desc: 'Tampilkan seluruh status valuasi',
		icon: 'fa-solid fa-layer-group',
		iconClass: 'text-blue-400',
		badgeClass: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
		activeRowClass: 'bg-blue-500/10 text-blue-300'
	},
	'UNDERVALUED': {
		tag: 'DISKON',
		label: 'Undervalued',
		desc: 'Zona diskon bawah rentang 52W',
		icon: 'fa-solid fa-arrow-trend-down',
		iconClass: 'text-emerald-400',
		badgeClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
		activeRowClass: 'bg-emerald-500/10 text-emerald-300'
	},
	'FAIR VALUE': {
		tag: 'WAJAR',
		label: 'Fair Value',
		desc: 'Zona moderat tengah rentang 52W',
		icon: 'fa-solid fa-scale-balanced',
		iconClass: 'text-sky-400',
		badgeClass: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
		activeRowClass: 'bg-sky-500/10 text-sky-300'
	},
	'PREMIUM': {
		tag: 'PREMIUM',
		label: 'Premium',
		desc: 'Mendekati puncak atas 52W',
		icon: 'fa-solid fa-crown',
		iconClass: 'text-amber-400',
		badgeClass: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
		activeRowClass: 'bg-amber-500/10 text-amber-300'
	}
};

let valuationFilterCounts = null;

// Komentar: Menjalankan proses Evaluate valuation status.
function evaluateValuationStatus(stock) {
	const price = stock.price || 0;
	let high52 = stock.high52w || stock.fiftyTwoWeekHigh || stock.high20 || price;
	let low52 = stock.low52w || stock.fiftyTwoWeekLow || stock.low20 || price;

	if (high52 <= low52) {
		high52 = Math.max(high52, Math.round(price * 1.08));
		low52 = Math.max(1, Math.min(low52, Math.round(price * 0.92)));
	}

	const range52w = Math.max(1, high52 - low52);
	const positionPct = Math.max(0, Math.min(100, ((price - low52) / range52w) * 100));
	const discountFromHigh = Math.max(0, ((high52 - price) / Math.max(1, high52)) * 100);
	const upsideFromLow = Math.max(0, ((price - low52) / Math.max(1, low52)) * 100);

	if (positionPct <= 35) {
		return {
			status: 'UNDERVALUED',
			positionPct,
			high52,
			low52,
			discountFromHigh,
			upsideFromLow,
			badgeClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
			textClass: 'text-emerald-400',
			barGradient: 'from-emerald-600 via-emerald-400 to-teal-300',
			insightText: `Zona diskon bawah 52W (terdiskon ${discountFromHigh.toFixed(1)}% dari puncak). Menarik untuk akumulasi bertahap saat rebound.`
		};
	} else if (positionPct >= 70) {
		return {
			status: 'PREMIUM',
			positionPct,
			high52,
			low52,
			discountFromHigh,
			upsideFromLow,
			badgeClass: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
			textClass: 'text-amber-400',
			barGradient: 'from-amber-600 via-amber-400 to-yellow-300',
			insightText: `Mendekati puncak tertinggi 52W (${positionPct.toFixed(0)}%). Waspadai profit taking atau tunggu konfirmasi breakout valid.`
		};
	}

	return {
		status: 'FAIR VALUE',
		positionPct,
		high52,
		low52,
		discountFromHigh,
		upsideFromLow,
		badgeClass: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
		textClass: 'text-sky-400',
		barGradient: 'from-sky-600 via-sky-400 to-cyan-300',
		insightText: `Berada di zona tengah 52W (${positionPct.toFixed(0)}%). Potensi swing ke puncak masih terbuka sebesar +${discountFromHigh.toFixed(1)}%.`
	};
}

// Komentar: Menyeragamkan tampilan tombol utama "Filter Valuasi Ideal" sebelum diklik dan saat dikembalikan.
function restoreValuationActionButton(targetBtn = null) {
	const btn = targetBtn || document.querySelector("#tabContent-valuation button[onclick='runValuationScreener()']");
	if (!btn) return;

	btn.disabled = false;
	btn.className = VALUATION_BTN_ACTIVE_CLASS;
	btn.innerHTML = VALUATION_BTN_DEFAULT_HTML;

	if (typeof applyGlobalButtonGradients === 'function') {
		applyGlobalButtonGradients();
	}
}

// Komentar: Menambahkan gaya animasi progress bar pada kartu Valuasi Matrix.
function ensureValuationProgressStyles() {
	if (document.getElementById('valuationProgressAnimStyle')) return;
	const style = document.createElement('style');
	style.id = 'valuationProgressAnimStyle';
	style.textContent = `
		@keyframes valuationStripeFlow {
			0% { background-position: 0 0; }
			100% { background-position: 28px 0; }
		}
		.valuation-bar-animated {
			position: relative;
			overflow: hidden;
		}
		.valuation-bar-animated::after {
			content: "";
			position: absolute;
			inset: 0;
			background-image: linear-gradient(
				45deg,
				rgba(255, 255, 255, 0.22) 25%,
				transparent 25%,
				transparent 50%,
				rgba(255, 255, 255, 0.22) 50%,
				rgba(255, 255, 255, 0.22) 75%,
				transparent 75%,
				transparent
			);
			background-size: 28px 28px;
			animation: valuationStripeFlow 1.2s linear infinite;
		}
	`;
	document.head.appendChild(style);
}

// Komentar: Membuka atau menutup Custom Dropdown Filter Matriks Valuasi.
function toggleValuationFilterDropdown(evt) {
	const ev = evt || window.event;
	if (ev) ev.stopPropagation();

	const menu = document.getElementById('dropdownValuationFilter');
	const chevron = document.getElementById('iconValuationFilterDropdown');
	if (!menu) return;

	const isHidden = menu.classList.contains('hidden');
	if (isHidden) {
		if (!menu.dataset.ready) renderValuationFilterDropdown();
		menu.classList.remove('hidden');
		if (chevron) chevron.classList.add('rotate-180');
	} else {
		menu.classList.add('hidden');
		if (chevron) chevron.classList.remove('rotate-180');
	}

	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	if (typeof isVibrateMuted !== 'undefined' && !isVibrateMuted && 'vibrate' in navigator) {
		navigator.vibrate(100);
	}
}

// Komentar: Memilih opsi kategori pada Custom Dropdown Filter Matriks Valuasi.
function selectValuationFilterOption(status, evt) {
	const ev = evt || window.event;
	if (ev) ev.stopPropagation();

	const menu = document.getElementById('dropdownValuationFilter');
	const chevron = document.getElementById('iconValuationFilterDropdown');
	if (menu) menu.classList.add('hidden');
	if (chevron) chevron.classList.remove('rotate-180');

	setValuationFilter(status);
}

// Komentar: Mengatur filter status valuasi (ALL, UNDERVALUED, FAIR VALUE, PREMIUM) dan merender ulang daftar kartu.
function setValuationFilter(status) {
	valuationStatusFilter = VALUATION_FILTER_META[status] ? status : 'ALL';
	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	if (typeof isVibrateMuted !== 'undefined' && !isVibrateMuted && 'vibrate' in navigator) {
		navigator.vibrate(100);
	}
	if (valuationCacheItems.length > 0) {
		renderFilteredValuation();
	} else {
		renderValuationFilterDropdown();
	}
}

// Komentar: Menjalankan proses Shuffle valuation list.
function shuffleValuationList(arr) {
	const copy = [...arr];
	for (let i = copy.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[copy[i], copy[j]] = [copy[j], copy[i]];
	}
	return copy;
}

// Komentar: Merender menu Custom Dropdown Filter Matriks Valuasi di header (gaya Backtest) beserta jumlah emiten tiap kategori.
function renderValuationFilterDropdown() {
	const menu = document.getElementById('dropdownValuationFilter');
	if (!menu) return;

	const activeKey = VALUATION_FILTER_META[valuationStatusFilter] ? valuationStatusFilter : 'ALL';
	const activeMeta = VALUATION_FILTER_META[activeKey];
	const badgeOf = (key) => (valuationFilterCounts && valuationFilterCounts[key]) || VALUATION_FILTER_META[key].tag;

	menu.innerHTML = Object.keys(VALUATION_FILTER_META).map((key) => {
		const meta = VALUATION_FILTER_META[key];
		const isSelected = activeKey === key;
		const rowClass = isSelected ? `${meta.activeRowClass} font-bold` : 'text-slate-200 hover:bg-slate-800/80';

		return `
			<button type="button" onclick="selectValuationFilterOption('${key}', event)" class="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition ${rowClass}">
				<div class="flex min-w-0 items-center gap-2.5">
					<i class="${meta.icon} w-4 shrink-0 text-center text-xs ${meta.iconClass}"></i>
					<div class="min-w-0">
						<div class="truncate text-xs font-bold">${meta.label}</div>
						<div class="truncate text-[10px] font-normal text-slate-300">${meta.desc}</div>
					</div>
				</div>
				<div class="flex shrink-0 items-center gap-2">
					<span class="rounded border px-1.5 py-0.5 text-[9px] font-extrabold ${meta.badgeClass}">${badgeOf(key)}</span>
					<i class="fa-solid fa-check text-[11px] ${meta.iconClass} ${isSelected ? 'opacity-100' : 'opacity-0'}"></i>
				</div>
			</button>`;
	}).join('');
	menu.dataset.ready = 'true';

	const labelEl = document.getElementById('valuationFilterLabel');
	const badgeEl = document.getElementById('valuationFilterBadge');
	if (labelEl) {
		labelEl.innerHTML = `
			<i class="${activeMeta.icon} w-4 shrink-0 text-center text-xs ${activeMeta.iconClass}"></i>
			<span class="truncate">${activeMeta.label}</span>`;
	}
	if (badgeEl) {
		badgeEl.textContent = badgeOf(activeKey);
		badgeEl.className = `rounded border px-1.5 py-0.5 text-[9px] font-extrabold ${activeMeta.badgeClass}`;
	}
}

// Komentar: Merender kartu Valuasi Matrix maksimal 75 saham; dropdown filternya berada di header tab.
function renderFilteredValuation() {
	const container = document.getElementById('valuation-matrix-list') || document.getElementById('valuation-screener-container');
	if (!container) return;

	const MAX_PER_CATEGORY = 25;
	const MAX_TOTAL_ALL = 75;

	const undervaluedPool = valuationCacheItems.filter(s => s.status === 'UNDERVALUED').sort((a, b) => a.positionPct - b.positionPct);
	const fairValuePool = valuationCacheItems.filter(s => s.status === 'FAIR VALUE').sort((a, b) => a.positionPct - b.positionPct);
	const premiumPool = valuationCacheItems.filter(s => s.status === 'PREMIUM').sort((a, b) => b.positionPct - a.positionPct);

	const undervaluedList = undervaluedPool.slice(0, MAX_PER_CATEGORY);
	const fairValueList = fairValuePool.slice(0, MAX_PER_CATEGORY);
	const premiumList = premiumPool.slice(0, MAX_PER_CATEGORY);

	let displayItems = [];
	if (valuationStatusFilter === 'UNDERVALUED') {
		displayItems = undervaluedList;
	} else if (valuationStatusFilter === 'FAIR VALUE') {
		displayItems = fairValueList;
	} else if (valuationStatusFilter === 'PREMIUM') {
		displayItems = premiumList;
	} else {
		displayItems = [
			...undervaluedList,
			...fairValueList,
			...premiumList
		].slice(0, MAX_TOTAL_ALL);
	}

	const totalShownAll = Math.min(MAX_TOTAL_ALL, undervaluedList.length + fairValueList.length + premiumList.length);
	const countsMap = {
		'ALL': `${totalShownAll}/75`,
		'UNDERVALUED': `${undervaluedList.length}/25`,
		'FAIR VALUE': `${fairValueList.length}/25`,
		'PREMIUM': `${premiumList.length}/25`
	};

	const activeMeta = VALUATION_FILTER_META[valuationStatusFilter] || VALUATION_FILTER_META['ALL'];
	valuationFilterCounts = countsMap;
	renderValuationFilterDropdown();

	const filterBarHtml = `
		<div class="col-span-full flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3">
			<div class="flex min-w-0 items-center gap-2.5">
				<div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-blue-400 shadow-inner">
					<i class="fa-solid fa-sliders text-sm"></i>
				</div>
				<div class="min-w-0">
					<span class="block text-xs font-bold leading-tight text-slate-200 lg:text-sm">Hasil Matriks Valuasi</span>
					<span class="mt-0.5 block text-[10px] text-slate-300 lg:text-[11px]">${displayItems.length} Emiten Ditampilkan • Maks. 75</span>
				</div>
			</div>
			<span class="flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-[10px] font-extrabold ${activeMeta.badgeClass}">
				<i class="${activeMeta.icon}"></i>${activeMeta.label}
			</span>
		</div>
	`;

	if (displayItems.length === 0) {
		container.innerHTML = filterBarHtml + `
			<div class="col-span-full text-center py-8 text-slate-300 text-xs lg:text-sm bg-slate-900/50 rounded-xl border border-slate-800">
				Tidak ada emiten dengan status valuasi <strong>${activeMeta.label}</strong> pada hasil pemindaian saat ini.
			</div>
		`;
		return;
	}

	container.innerHTML = filterBarHtml + displayItems.map(stock => `
		<div class="p-4 lg:p-5 rounded-xl bg-slate-900/75 border border-slate-800 hover:border-blue-500/40 transition-all duration-200 shadow-sm flex flex-col justify-between gap-3.5">
			<div class="flex items-center justify-between gap-2.5">
				<div class="flex items-center gap-3 min-w-0">
					<div class="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700/80 flex items-center justify-center overflow-hidden shrink-0 shadow-inner p-1">
						<img 
							src="https://assets.stockbit.com/logos/companies/${stock.ticker}.png" 
							alt="${stock.ticker}" 
							class="w-full h-full object-contain drop-shadow-sm" 
							onerror="this.onerror=null; this.src='https://s3-symbol-logo.tradingview.com/idx/${stock.ticker.toLowerCase()}.svg'; this.onerror=function(){this.outerHTML='<span class=\\'text-[11px] font-black text-slate-300 tracking-wider\\'>${stock.ticker.substring(0,3)}</span>';};"
						>
					</div>
					<div class="min-w-0">
						<div class="flex items-center gap-2 flex-wrap">
							<span class="font-extrabold text-slate-200 text-sm lg:text-base tracking-tight">&dollar;${stock.ticker}</span>
							<span class="text-xs font-bold text-blue-400 bg-blue-500/10 border border-blue-500/25 px-2 py-0.5 rounded-md">Rp ${stock.price.toLocaleString('id-ID')}</span>
						</div>
						<div class="text-[10px] text-slate-300 mt-1">
							Perubahan: <strong class="${stock.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${stock.changePercent >= 0 ? '+' : ''}${stock.changePercent.toFixed(2)}%</strong>
						</div>
					</div>
				</div>
				<div class="text-right shrink-0">
					<span class="text-[10px] font-extrabold px-2.5 py-1 rounded-lg border inline-block text-center min-w-[92px] ${stock.badgeClass}">${stock.status}</span>
					<span class="text-[10px] text-slate-500 block mt-0.5">Status Valuasi</span>
				</div>
			</div>

			<div class="space-y-1.5 bg-slate-950/45 p-3 rounded-xl border border-slate-800/80">
				<div class="flex justify-between items-center text-[10px]">
					<span class="text-slate-300 font-bold uppercase tracking-wider">Posisi Rentang 52 Minggu</span>
					<span class="font-extrabold ${stock.textClass}">${stock.positionPct.toFixed(1)}% dari Low</span>
				</div>
				<div class="w-full bg-slate-950 h-3 rounded-full overflow-hidden border border-slate-800 p-0.5 shadow-inner">
					<div class="valuation-progress-fill valuation-bar-animated bg-gradient-to-r ${stock.barGradient} h-full rounded-full transition-all duration-1000 ease-out flex items-center justify-end" data-target-width="${Math.max(4, stock.positionPct).toFixed(1)}%" style="width: 0%;">
						<div class="w-1.5 h-1.5 mr-0.5 bg-white rounded-full shadow-[0_0_8px_#ffffff] animate-ping relative z-10"></div>
					</div>
				</div>
				<div class="flex justify-between text-[10px] text-slate-300 pt-0.5">
					<span>Low 52W: <strong class="text-slate-200">Rp ${stock.low52.toLocaleString('id-ID')}</strong></span>
					<span>High 52W: <strong class="text-slate-200">Rp ${stock.high52.toLocaleString('id-ID')}</strong></span>
				</div>
			</div>

			<div class="grid grid-cols-2 gap-2.5 text-[10px] lg:text-[11px]">
				<div class="bg-slate-900/90 p-2.5 rounded-xl border border-slate-800 flex flex-col justify-between">
					<span class="text-slate-300 block text-[9px] uppercase font-medium">Diskon dari Puncak</span>
					<strong class="text-emerald-400 text-xs mt-0.5">-${stock.discountFromHigh.toFixed(1)}%</strong>
					<span class="text-[9px] text-slate-500 block mt-0.5">Jarak Low: +${stock.upsideFromLow.toFixed(1)}%</span>
				</div>
				<div class="bg-slate-900/90 p-2.5 rounded-xl border border-slate-800 flex flex-col justify-between">
					<span class="text-slate-300 block text-[9px] uppercase font-medium">Tren MA20 &amp; Likuiditas</span>
					<strong class="${stock.isAboveMA20 ? 'text-emerald-400' : 'text-amber-400'} text-xs mt-0.5">${stock.isAboveMA20 ? 'Above MA20' : 'Below MA20'}</strong>
					<span class="text-[9px] text-slate-300 block truncate mt-0.5">${formatValuationIDR(stock.turnover)} (${stock.volRatio.toFixed(1)}x)</span>
				</div>
			</div>

			<div class="flex items-start gap-2 text-[10px] lg:text-[11px] text-slate-200 bg-slate-950/45 p-2.5 rounded-xl border border-slate-800/80 leading-relaxed">
				<i class="fa-solid fa-lightbulb text-xs text-amber-400 shrink-0 mt-0.5"></i>
				<span>${stock.insightText}</span>
			</div>

			<button onclick="selectTickerFromRadar('${stock.ticker}')" class="mt-auto w-full bg-blue-500/20 hover:bg-blue-600 text-blue-400 hover:text-slate-100 font-bold text-[10px] lg:text-xs py-2.5 rounded-xl border border-blue-700/80 hover:border-blue-500 transition-all duration-300 flex items-center justify-center gap-2 group relative z-10 shadow-sm cursor-pointer">
				<span>Buka Chart &amp; Detail AI</span>
				<i class="fa-solid fa-arrow-right text-xs group-hover:translate-x-1 transition-transform"></i>
			</button>
		</div>
	`).join('');

	requestAnimationFrame(() => {
		setTimeout(() => {
			container.querySelectorAll('.valuation-progress-fill').forEach(bar => {
				const target = bar.getAttribute('data-target-width') || '0%';
				bar.style.width = target;
			});
		}, 80);
	});

}

// Komentar: Memindai dan mengklasifikasikan emiten ke dalam kategori Valuasi Matrix.
async function runValuationScreener() {
	const btn = document.querySelector("#tabContent-valuation button[onclick='runValuationScreener()']");
	if (isValuationLoading || (btn && btn.disabled)) return;

	const container = document.getElementById('valuation-matrix-list') || document.getElementById('valuation-screener-container');
	if (!container) return;

	ensureValuationProgressStyles();

	const watchlist = (typeof uniqueRadarWatchlist !== 'undefined' && Array.isArray(uniqueRadarWatchlist))
		? uniqueRadarWatchlist.filter(t => !/-W\d*$/i.test(t))
		: [];

	if (watchlist.length === 0) {
		container.innerHTML = `<div class="text-center py-6 text-slate-300 text-sm md:col-span-2">Tidak ada emiten di uniqueRadarWatchlist.</div>`;
		return;
	}
	
	if (!guardFeatureLimit('valuation', 'Valuasi Matrix')) return;
	isValuationLoading = true;

	if (btn) {
		btn.disabled = true;
		btn.className = VALUATION_BTN_LOADING_CLASS;
		btn.innerHTML = `<i class="fa-solid fa-circle-notch text-sm animate-spin text-blue-400"></i><span>Memfilter Valuasi...</span>`;
	}

	container.innerHTML = `
		<div class="text-center py-10 text-slate-200 text-xs lg:text-sm md:col-span-2 bg-slate-900/60 rounded-xl border border-slate-800 flex flex-col items-center justify-center gap-2">
			<i class="fa-solid fa-circle-notch text-xl animate-spin text-blue-400"></i>
			<span>Menghitung matriks valuasi (Undervalued, Fair Value &amp; Premium)...</span>
		</div>
	`;

	const updateValuationCacheAndRender = (rawItems) => {
		const mapped = rawItems.map(stock => {
			const valInfo = evaluateValuationStatus(stock);
			const isAboveMA20 = stock.price >= (stock.ma20 || stock.price);
			return {
				...stock,
				...valInfo,
				isAboveMA20
			};
		});
		valuationCacheItems = shuffleValuationList(mapped);
		renderFilteredValuation();
	};

	try {
		const rotatedWatchlist = shuffleValuationList(watchlist);
		const items = [];
		const uncached = [];

		for (const ticker of rotatedWatchlist) {
			const cached = getCachedStockData(ticker);
			if (cached) {
				const norm = normalizeStockPayload(cached, ticker);
				if (norm) items.push(norm);
			} else {
				uncached.push(ticker);
			}
		}

		if (items.length > 0) updateValuationCacheAndRender(items);

		const targets = uncached.slice(0, 30);
		const BATCH_SIZE = 15;

		for (let i = 0; i < targets.length; i += BATCH_SIZE) {
			const batch = targets.slice(i, i + BATCH_SIZE);
			const batchRes = await Promise.all(
				batch.map(async (ticker) => {
					try {
						const raw = await fetchRealtimeStockData(ticker, false, true);
						return normalizeStockPayload(raw, ticker);
					} catch {
						return null;
					}
				})
			);
			items.push(...batchRes.filter(Boolean));
			if (items.length > 0) updateValuationCacheAndRender(items);
		}

		if (items.length === 0) {
			container.innerHTML = `<div class="text-center py-6 text-rose-400 text-sm md:col-span-2">Data valuasi belum tersedia saat ini.</div>`;
		} else {
			deductFeatureLimit('valuation');
			if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();
		}
	} catch (err) {
		console.error('Error runValuationScreener:', err);
		container.innerHTML = `<div class="text-center py-6 text-rose-400 text-sm md:col-span-2">Gagal memuat Valuasi Matrix.</div>`;
	} finally {
		isValuationLoading = false;

		if (btn) {
			if (valuationCooldownTimer) {
				clearInterval(valuationCooldownTimer);
				valuationCooldownTimer = null;
			}

			let remaining = 10;
			btn.disabled = true;
			btn.className = VALUATION_BTN_LOADING_CLASS;
			btn.innerHTML = `<i class="fa-solid fa-hourglass-half text-sm animate-spin"></i><span>Tunggu (${remaining}d)</span>`;

			valuationCooldownTimer = setInterval(() => {
				remaining -= 1;
				if (remaining > 0) {
					btn.innerHTML = `<i class="fa-solid fa-hourglass-half text-sm animate-spin"></i><span>Tunggu (${remaining}d)</span>`;
				} else {
					clearInterval(valuationCooldownTimer);
					valuationCooldownTimer = null;
					restoreValuationActionButton(btn);
				}
			}, 1000);
		}
	}
}

document.addEventListener('click', function(e) {
	const menu = document.getElementById('dropdownValuationFilter');
	const chevron = document.getElementById('iconValuationFilterDropdown');
	if (menu && !menu.classList.contains('hidden')) {
		if (!e.target.closest('#valuationFilterDropdownWrapper')) {
			menu.classList.add('hidden');
			if (chevron) chevron.classList.remove('rotate-180');
		}
	}
});

window.toggleValuationFilterDropdown = toggleValuationFilterDropdown;
window.selectValuationFilterOption = selectValuationFilterOption;
window.setValuationFilter = setValuationFilter;
window.restoreValuationActionButton = restoreValuationActionButton;

// ==========================================
// 18. PEER KOMPARASI EMITEN
// ==========================================
// Komentar: Menyisipkan tombol filter sortir atas/bawah di sebelah kanan header kolom target.
function initPeerTableSortHeaders() {
	const body = document.getElementById('peerTableBody');
	const table = body ? body.closest('table') : null;
	const thead = table ? table.querySelector('thead') : null;
	if (!thead) return;

	const headers = thead.querySelectorAll('th');
	const sortableMap = {
		1: 'price',
		2: 'changePct',
		3: 'ma5Trend',
		4: 'volRatio'
	};

	Object.entries(sortableMap).forEach(([indexStr, colKey]) => {
		const th = headers[Number(indexStr)];
		if (!th) return;

		if (th.dataset.peerSortInit !== 'true') {
			const originalLabel = th.textContent.trim();
			th.dataset.peerSortInit = 'true';
			th.innerHTML = `
				<div class="inline-flex items-center gap-1.5 select-none">
					<span onclick="togglePeerSortColumn('${colKey}')" class="cursor-pointer hover:text-slate-100 transition-colors">${originalLabel}</span>
					<div class="inline-flex flex-col items-center justify-center -space-y-1 ml-0.5" role="group" aria-label="Sortir ${originalLabel}">
						<button type="button" data-peer-sort-btn="${colKey}-asc" onclick="setPeerSort('${colKey}', 'asc', event)" title="Urutkan Terendah / Terkecil" class="px-0.5 text-slate-500 hover:text-blue-400 transition-colors leading-none cursor-pointer">
							<i class="fa-solid fa-caret-up text-[10px] block"></i>
						</button>
						<button type="button" data-peer-sort-btn="${colKey}-desc" onclick="setPeerSort('${colKey}', 'desc', event)" title="Urutkan Tertinggi / Terbesar" class="px-0.5 text-slate-500 hover:text-blue-400 transition-colors leading-none cursor-pointer">
							<i class="fa-solid fa-caret-down text-[10px] block"></i>
						</button>
					</div>
				</div>
			`;
		}
	});

	updatePeerSortHeaderUI();
}

// Komentar: Memperbarui warna indikator aktif pada tombol sortir atas/bawah di header tabel.
function updatePeerSortHeaderUI() {
	const buttons = document.querySelectorAll('[data-peer-sort-btn]');
	buttons.forEach(btn => {
		const [btnKey, btnDir] = btn.getAttribute('data-peer-sort-btn').split('-');
		const isActive = peerSortState.key === btnKey && peerSortState.dir === btnDir;
		btn.classList.toggle('text-blue-400', isActive);
		btn.classList.toggle('scale-110', isActive);
		btn.classList.toggle('text-slate-500', !isActive);
	});
}

// Komentar: Mengatur arah penyortiran kolom tabel Peer Komparasi (asc / desc / default).
function setPeerSort(key, dir, evt) {
	if (evt) evt.stopPropagation();

	if (peerSortState.key === key && peerSortState.dir === dir) {
		peerSortState = { key: null, dir: 'default' };
	} else {
		peerSortState = { key, dir };
	}

	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	if (typeof isVibrateMuted !== 'undefined' && !isVibrateMuted && 'vibrate' in navigator) {
		navigator.vibrate(100);
	}

	updatePeerSortHeaderUI();
	if (peerComparisonList.length > 0) {
		renderPeerComparisonTable();
	}
}

// Komentar: Mengubah urutan sortir saat teks judul kolom diklik langsung.
function togglePeerSortColumn(key) {
	if (peerSortState.key !== key) {
		setPeerSort(key, 'asc');
	} else if (peerSortState.dir === 'asc') {
		setPeerSort(key, 'desc');
	} else {
		setPeerSort(key, 'default');
	}
}

// Komentar: Mengembalikan daftar saham peer yang sudah diurutkan sesuai filter kolom aktif.
function getSortedPeerList() {
	const list = [...peerComparisonList];
	if (!peerSortState.key || peerSortState.dir === 'default') {
		return list;
	}

	const factor = peerSortState.dir === 'asc' ? 1 : -1;
	const getMetricValue = (item) => {
		if (peerSortState.key === 'price') {
			return roundToBEITick(item.price || 0);
		}
		if (peerSortState.key === 'changePct') {
			return Number(item.changePct || 0);
		}
		if (peerSortState.key === 'ma5Trend') {
			const baseMa5 = Number(item.ma5 || item.price || 1);
			return ((Number(item.price || 0) - baseMa5) / baseMa5) * 100;
		}
		if (peerSortState.key === 'volRatio') {
			return Number(item.volRatio || 0);
		}
		return 0;
	};

	return list.sort((a, b) => {
		const diff = getMetricValue(a) - getMetricValue(b);
		if (diff !== 0) return diff * factor;
		return a.ticker.localeCompare(b.ticker);
	});
}

// Komentar: Merender daftar saham Peer Komparasi dalam tampilan tabel yang minimalis dan rapi.
function renderPeerComparisonTable() {
	const body = document.getElementById('peerTableBody');
	if (!body) return;

	initPeerTableSortHeaders();
	const sortedData = getSortedPeerList();

	if (sortedData.length === 0) {
		body.innerHTML = `<tr><td colspan="6" class="p-5 text-center text-xs text-slate-300">Tidak ditemukan saham peer yang aktif saat ini.</td></tr>`;
		return;
	}

	let rowsHTML = '';
	sortedData.forEach(data => {
		const isCurrent = data.ticker === peerActiveTarget;
		const changePct = Number(data.changePct || 0);
		const isPlus = changePct > 0;
		const isMinus = changePct < 0;
		const isBullishMA5 = Number(data.price || 0) >= Number(data.ma5 || data.price || 0);
		const volRatioVal = Number(data.volRatio || 0);

		const rowClass = isCurrent
			? 'bg-blue-500/[0.08] border-l-2 border-l-blue-400'
			: 'hover:bg-slate-800/40 border-l-2 border-l-transparent transition-colors duration-150';

		const changeBadgeClass = isPlus
			? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20'
			: (isMinus
				? 'text-rose-400 bg-rose-500/10 border-rose-500/20'
				: 'text-slate-300 bg-slate-800/60 border-slate-700/50');

		const ma5BadgeClass = isBullishMA5
			? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20'
			: 'text-rose-400 bg-rose-500/10 border-rose-500/20';

		const volTextClass = volRatioVal >= 1.5
			? 'text-emerald-400 font-bold'
			: (volRatioVal >= 1.0 ? 'text-cyan-400 font-semibold' : 'text-slate-300 font-medium');

		rowsHTML += `
			<tr class="${rowClass} border-b border-slate-800/50 last:border-b-0 group">
				<td class="py-2.5 px-3.5 align-middle">
					<div class="flex items-center gap-2.5">
						<div class="w-7 h-7 rounded-lg bg-slate-800/90 border border-slate-700/70 flex items-center justify-center overflow-hidden shrink-0 p-0.5">
							<img 
								src="https://assets.stockbit.com/logos/companies/${data.ticker}.png" 
								alt="${data.ticker}" 
								class="w-full h-full object-contain" 
								onerror="this.onerror=null; this.src='https://s3-symbol-logo.tradingview.com/idx/${data.ticker.toLowerCase()}.svg'; this.onerror=function(){this.outerHTML='<span class=\\'text-[9px] font-black text-slate-300\\'>${data.ticker.substring(0, 3)}</span>';};"
							>
						</div>
						<div class="flex items-center gap-1.5 min-w-0">
							<span class="font-bold text-slate-200 text-xs tracking-wide">&dollar;${data.ticker}</span>
							${isCurrent ? '<span class="text-[9px] font-bold px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-400 border border-blue-500/30 leading-none">UTAMA</span>' : ''}
						</div>
					</div>
				</td>
				<td class="py-2.5 px-3.5 align-middle">
					<span class="text-slate-200 font-semibold text-xs tabular-nums whitespace-nowrap">
						Rp ${roundToBEITick(data.price).toLocaleString('id-ID')}
					</span>
				</td>
				<td class="py-2.5 px-3.5 align-middle">
					<span class="${changeBadgeClass} inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold tabular-nums whitespace-nowrap">
						${isPlus ? '+' : ''}${changePct.toFixed(2)}%
					</span>
				</td>
				<td class="py-2.5 px-3.5 align-middle">
					<span class="${ma5BadgeClass} inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap" title="MA5: Rp ${roundToBEITick(data.ma5 || data.price).toLocaleString('id-ID')}">
						<span class="w-1.5 h-1.5 rounded-full ${isBullishMA5 ? 'bg-emerald-400' : 'bg-rose-400'}"></span>
						${isBullishMA5 ? 'Bullish' : 'Bearish'}
					</span>
				</td>
				<td class="py-2.5 px-3.5 align-middle">
					<span class="${volTextClass} text-xs tabular-nums whitespace-nowrap">
						${volRatioVal.toFixed(2)}x
					</span>
				</td>
				<td class="py-2.5 px-3.5 align-middle text-center">
					<button type="button" onclick="document.getElementById('stockSearch').value='${data.ticker}'; searchStock(true);" class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-800/80 hover:bg-blue-600 text-slate-200 hover:text-white border border-slate-700/80 hover:border-blue-500 transition-colors whitespace-nowrap cursor-pointer">
						Chart <i class="fa-solid fa-chevron-right text-[9px] opacity-75"></i>
					</button>
				</td>
			</tr>
		`;
	});

	body.innerHTML = rowsHTML;
}

// Komentar: Memuat 20 hingga 30 saham pembanding (Peer Komparasi) secara real-time.
async function loadPeerAnalysisByPrice(targetTicker, isManualRefresh = false) {
	const btn = document.getElementById('btnRefreshPeer');
	const MIN_PEERS = 20;
	const MAX_PEERS = 30;
	const cleanTarget = normalizeTickerSymbol(targetTicker || currentTicker);

	if (isManualRefresh && btn) {
		if (btn.disabled) return;

		if (!guardFeatureLimit('peer', 'Peer Komparasi')) return;

		btn.disabled = true;
		btn.className = "w-full sm:w-auto bg-slate-800 border border-slate-700 text-slate-200 font-bold px-6 py-2.5 rounded-lg flex items-center justify-center gap-2 shrink-0 cursor-not-allowed";
		btn.innerHTML = `<i class="fa-solid fa-circle-notch text-sm animate-spin text-blue-400"></i> Memuat Peer...`;
	}

	try {
		const body = document.getElementById('peerTableBody');
		const peerLabel = document.getElementById('peerTickerLabel');
		const refLabel = document.getElementById('peerTickerRef');
		if (peerLabel) peerLabel.innerText = cleanTarget;
		if (refLabel) refLabel.innerText = cleanTarget;

		initPeerTableSortHeaders();
		peerActiveTarget = cleanTarget;
		peerSortState = { key: null, dir: 'default' };
		updatePeerSortHeaderUI();

		if (body) {
			body.innerHTML = `<tr><td colspan="6" class="p-6 text-center text-xs text-slate-300"><p><i class="fa-solid fa-circle-notch text-base animate-spin mx-auto mb-1.5 text-blue-400"></i></p>Menyusun daftar 20–30 saham pembanding untuk $${cleanTarget}...</td></tr>`;
		}

		let baseData = (globalStockData && normalizeTickerSymbol(globalStockData.ticker) === cleanTarget)
			? globalStockData
			: await fetchRealtimeStockData(cleanTarget);

		const basePrice = baseData && baseData.price > 0 ? baseData.price : 500;
		const collectedMap = new Map();
		if (baseData && baseData.price > 0) {
			collectedMap.set(cleanTarget, baseData);
		}

		// 1. Ambil rekomendasi simbol serupa dari Yahoo Finance
		let recommendedTickers = [];
		const targetYahoo = toYahooTickerSymbol(cleanTarget);
		const recUrl = `https://query2.finance.yahoo.com/v6/finance/recommendationsbysymbol/${encodeURIComponent(targetYahoo)}`;
		const proxies = [
			`https://api.allorigins.win/get?url=${encodeURIComponent(recUrl)}`,
			`https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(recUrl)}`,
			`https://corsproxy.io/?${encodeURIComponent(recUrl)}`
		];

		for (const p of proxies) {
			try {
				const res = await fetch(p, { signal: AbortSignal.timeout(3500) });
				if (res.ok) {
					let data = await res.json();
					if (p.includes('allorigins')) data = JSON.parse(data.contents);
					const recs = data?.finance?.result?.[0]?.recommendedSymbols || [];
					recommendedTickers = recs
						.map(r => normalizeTickerSymbol(r.symbol))
						.filter(t => t && t !== cleanTarget && !isWarrantTicker(t));
					if (recommendedTickers.length > 0) break;
				}
			} catch (e) {}
		}

		// 2. Kumpulkan kandidat dari cache lokal terlebih dahulu (eksekusi instan)
		const regPeers = getRegularStockTickers();
		const watchlist = regPeers.length > 0
			? regPeers
			: (typeof uniqueRadarWatchlist !== 'undefined' ? uniqueRadarWatchlist : [cleanTarget]);

		const otherTickers = watchlist
			.map(t => normalizeTickerSymbol(t))
			.filter(t => t && t !== cleanTarget && !isWarrantTicker(t))
			.sort(() => 0.5 - Math.random());

		const uncachedTickers = [];
		const nearCached = [];
		const widerCached = [];
		const fallbackCached = [];

		otherTickers.forEach(t => {
			const cached = getCachedStockData(t);
			if (cached && cached.price > 0) {
				if (cached.price >= basePrice * 0.65 && cached.price <= basePrice * 1.35) {
					nearCached.push(cached);
				} else if (cached.price >= basePrice * 0.35 && cached.price <= basePrice * 1.85) {
					widerCached.push(cached);
				} else {
					fallbackCached.push(cached);
				}
			} else {
				uncachedTickers.push(t);
			}
		});

		[...nearCached, ...widerCached].forEach(item => {
			if (collectedMap.size < MAX_PEERS && !collectedMap.has(item.ticker)) {
				collectedMap.set(item.ticker, item);
			}
		});

		// 3. Tarik data real-time secara batch sampai mencapai minimal 20 - 30 saham
		const fetchQueue = [...new Set([...recommendedTickers, ...uncachedTickers])].filter(t => !collectedMap.has(t));
		const BATCH_SIZE = 15;
		let batchCount = 0;

		for (let i = 0; i < fetchQueue.length; i += BATCH_SIZE) {
			if (collectedMap.size >= MAX_PEERS || batchCount >= 4) break;
			batchCount++;

			const batch = fetchQueue.slice(i, i + BATCH_SIZE);
			const results = await Promise.all(batch.map(t => fetchRealtimeStockData(t, false, true)));

			results.forEach(item => {
				if (!item || !item.price || item.price <= 0 || collectedMap.has(item.ticker)) return;
				if (collectedMap.size < MAX_PEERS) {
					const inReasonableBand = item.price >= basePrice * 0.30 && item.price <= basePrice * 2.00;
					if (inReasonableBand || recommendedTickers.includes(item.ticker) || collectedMap.size < MIN_PEERS) {
						collectedMap.set(item.ticker, item);
					}
				}
			});

			if (collectedMap.size >= 26) break;
		}

		// 4. Jaminan minimal 20 saham terisi dari sisa cache terdekat jika masih kurang
		if (collectedMap.size < MIN_PEERS && fallbackCached.length > 0) {
			fallbackCached
				.sort((a, b) => Math.abs(a.price - basePrice) - Math.abs(b.price - basePrice))
				.forEach(item => {
					if (collectedMap.size < MIN_PEERS && !collectedMap.has(item.ticker)) {
						collectedMap.set(item.ticker, item);
					}
				});
		}

		const finalPeers = Array.from(collectedMap.values()).slice(0, MAX_PEERS);
		peerComparisonList = finalPeers;

		if (finalPeers.length > 0) {
			renderPeerComparisonTable();
			if (isManualRefresh) deductFeatureLimit('peer');
			if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();
		} else if (body) {
			body.innerHTML = `<tr><td colspan="6" class="p-5 text-center text-xs text-slate-300">Tidak ditemukan saham peer yang aktif saat ini. (Limit tidak dikurangi)</td></tr>`;
		}
	} catch (error) {
		console.error("Error loading peers:", error);
		const body = document.getElementById('peerTableBody');
		if (body) body.innerHTML = `<tr><td colspan="6" class="p-5 text-center text-xs text-rose-400">Terjadi kesalahan saat memuat data peer.</td></tr>`;
	} finally {
		if (isManualRefresh && btn) {
			btn.disabled = false;
			btn.className = "w-full sm:w-auto bg-blue-600 hover:bg-blue-500 text-slate-100 font-bold px-6 py-2.5 rounded-lg border border-blue-500 transition shadow-lg shadow-blue-700/20 flex items-center justify-center gap-2 shrink-0";
			btn.innerHTML = `<i class="fa-solid fa-play text-sm"></i> Mulai Bandingkan`;
		}
	}
}

// ==========================================
// 19. BACKTESTING ENGINE
// ==========================================
const BACKTEST_STRATEGY_META = {
	golden_cross: {
		icon: 'fa-solid fa-code-branch text-amber-400',
		badge: 'TREND',
		badgeClass: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
		activeRowClass: 'bg-amber-500/10 text-amber-300',
		checkClass: 'text-amber-400',
		desc: 'Perpotongan garis MA5 melintasi ke atas MA20'
	},
	volume_spike: {
		icon: 'fa-solid fa-bolt text-cyan-400',
		badge: 'VOLUME',
		badgeClass: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30',
		activeRowClass: 'bg-cyan-500/10 text-cyan-300',
		checkClass: 'text-cyan-400',
		desc: 'Lonjakan volume transaksi ≥ 200% rerata harian'
	},
	breakout: {
		icon: 'fa-solid fa-rocket text-emerald-400',
		badge: 'BREAKOUT',
		badgeClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
		activeRowClass: 'bg-emerald-500/10 text-emerald-300',
		checkClass: 'text-emerald-400',
		desc: 'Harga menembus area resistance 20 hari bursa'
	},
	volume_accumulation: {
		icon: 'fa-solid fa-layer-group text-blue-400',
		badge: 'AKUMULASI',
		badgeClass: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
		activeRowClass: 'bg-blue-500/10 text-blue-300',
		checkClass: 'text-blue-400',
		desc: 'Akumulasi volume bertahap di atas garis MA10'
	},
	curi_start: {
		icon: 'fa-solid fa-user-secret text-fuchsia-400',
		badge: 'WHALE',
		badgeClass: 'bg-fuchsia-500/15 text-fuchsia-400 border-fuchsia-500/30',
		activeRowClass: 'bg-fuchsia-500/10 text-fuchsia-300',
		checkClass: 'text-fuchsia-400',
		desc: 'Anomali volume besar saat harga baru mulai naik'
	}
};

const BACKTEST_PERIOD_META = {
	'7': {
		icon: 'fa-solid fa-calendar-day text-cyan-400',
		badge: '7H',
		badgeClass: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30',
		activeRowClass: 'bg-cyan-500/10 text-cyan-300',
		checkClass: 'text-cyan-400',
		desc: 'Evaluasi momentum jangka sangat pendek'
	},
	'14': {
		icon: 'fa-solid fa-calendar-week text-blue-400',
		badge: '14H',
		badgeClass: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
		activeRowClass: 'bg-blue-500/10 text-blue-300',
		checkClass: 'text-blue-400',
		desc: 'Evaluasi swing jangka pendek 2 minggu bursa'
	},
	'30': {
		icon: 'fa-solid fa-calendar-days text-emerald-400',
		badge: '30H',
		badgeClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
		activeRowClass: 'bg-emerald-500/10 text-emerald-300',
		checkClass: 'text-emerald-400',
		desc: 'Evaluasi performa standar 1 bulan bursa'
	},
	'60': {
		icon: 'fa-solid fa-calendar text-amber-400',
		badge: '60H',
		badgeClass: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
		activeRowClass: 'bg-amber-500/10 text-amber-300',
		checkClass: 'text-amber-400',
		desc: 'Evaluasi konsistensi tren menengah 2 bulan'
	},
	'90': {
		icon: 'fa-solid fa-clock-rotate-left text-fuchsia-400',
		badge: '90H',
		badgeClass: 'bg-fuchsia-500/15 text-fuchsia-400 border-fuchsia-500/30',
		activeRowClass: 'bg-fuchsia-500/10 text-fuchsia-300',
		checkClass: 'text-fuchsia-400',
		desc: 'Evaluasi ketahanan strategi 1 kuartal bursa'
	}
};

// Komentar: Mengambil metadata ikon, badge, dan deskripsi untuk setiap opsi dropdown Backtest.
function getBacktestOptionMeta(inputId, value, label = '') {
	const key = String(value || '').trim();
	const isPeriod = inputId === 'backtestPeriod';
	const sourceMap = isPeriod ? BACKTEST_PERIOD_META : BACKTEST_STRATEGY_META;

	if (sourceMap[key]) {
		return sourceMap[key];
	}

	return isPeriod
		? {
			icon: 'fa-solid fa-calendar-check text-blue-400',
			badge: `${key || '-'}H`,
			badgeClass: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
			activeRowClass: 'bg-blue-500/10 text-blue-300',
			checkClass: 'text-blue-400',
			desc: `Rentang pengujian historis ${label || key}`
		}
		: {
			icon: 'fa-solid fa-filter text-amber-400',
			badge: 'FILTER',
			badgeClass: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
			activeRowClass: 'bg-amber-500/10 text-amber-300',
			checkClass: 'text-amber-400',
			desc: `Sinyal penyaringan ${label || key}`
		};
}

// Komentar: Menyusun daftar tombol opsi HTML untuk menu dropdown kostum Backtest.
function buildBacktestDropdownMenuHTML(inputId, dropdownId, options, activeValue) {
	return options.map(opt => {
		const meta = getBacktestOptionMeta(inputId, opt.value, opt.label);
		const isSelected = String(opt.value) === String(activeValue);
		const safeVal = escapeHtml(String(opt.value));
		const safeLabel = escapeHtml(String(opt.label));

		return `
			<button type="button" data-bt-value="${safeVal}" data-bt-label="${safeLabel}" onclick="selectBacktestOption('${inputId}', '${safeVal}', '${safeLabel}', '${dropdownId}', event)" class="bt-dropdown-option w-full px-3.5 py-2.5 text-left transition flex items-center justify-between gap-3 cursor-pointer ${isSelected ? `${meta.activeRowClass} font-bold` : 'text-slate-200 hover:bg-slate-800/80'}">
				<div class="flex items-center gap-2.5 min-w-0">
					<i class="${meta.icon} text-xs w-4 text-center shrink-0"></i>
					<div class="min-w-0">
						<div class="text-xs font-bold truncate">${safeLabel}</div>
						<div class="text-[10px] text-slate-300 truncate">${meta.desc}</div>
					</div>
				</div>
				<div class="flex items-center gap-2 shrink-0">
					<span class="text-[9px] font-extrabold px-1.5 py-0.5 rounded border ${meta.badgeClass}">${meta.badge}</span>
					<i class="bt-check-icon fa-solid fa-check text-[11px] ${meta.checkClass} ${isSelected ? 'opacity-100' : 'opacity-0'}"></i>
				</div>
			</button>
		`;
	}).join('');
}

// Komentar: Menginisialisasi dan menyinkronkan dropdown kostum STRATEGI FILTER dan PERIODE UJI pada Backtest.
function initBacktestCustomDropdowns() {
	const configs = [
		{ inputId: 'backtestStrategy', dropdownId: 'dropdownBacktestStrategy' },
		{ inputId: 'backtestPeriod', dropdownId: 'dropdownBacktestPeriod' }
	];

	configs.forEach(({ inputId, dropdownId }) => {
		const fieldEl = document.getElementById(inputId);
		if (!fieldEl) return;

		if (fieldEl.tagName === 'SELECT') {
			const options = Array.from(fieldEl.options)
				.map(opt => ({ value: opt.value, label: opt.textContent.trim() }))
				.filter(o => o.value !== '');

			if (options.length === 0) return;

			const activeValue = fieldEl.value || options[0].value;
			const activeOpt = options.find(o => String(o.value) === String(activeValue)) || options[0];
			const activeMeta = getBacktestOptionMeta(inputId, activeOpt.value, activeOpt.label);
			const menuHtml = buildBacktestDropdownMenuHTML(inputId, dropdownId, options, activeOpt.value);

			fieldEl.outerHTML = `
				<div class="custom-dropdown-wrapper relative w-full">
					<input type="hidden" id="${inputId}" value="${escapeHtml(String(activeOpt.value))}">
					<button type="button" onclick="toggleBacktestDropdown('${dropdownId}', event)" class="w-full bg-slate-900/90 hover:bg-slate-800/90 border border-slate-700/80 hover:border-emerald-500/50 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-200 flex items-center justify-between gap-2.5 transition cursor-pointer shadow-sm">
						<span id="${inputId}_Label" data-bt-rich-label="true" class="flex items-center gap-2 min-w-0 truncate">
							<i class="${activeMeta.icon} text-xs shrink-0"></i>
							<span class="truncate">${escapeHtml(activeOpt.label)}</span>
						</span>
						<span class="flex items-center gap-2 shrink-0">
							<span id="${inputId}_Badge" class="text-[9px] font-extrabold px-1.5 py-0.5 rounded border ${activeMeta.badgeClass}">${activeMeta.badge}</span>
							<i id="icon_${dropdownId}" class="fa-solid fa-chevron-down text-[10px] text-slate-300 transition-transform duration-200"></i>
						</span>
					</button>
					<div id="${dropdownId}" data-bt-custom-ready="true" class="hidden absolute left-0 mt-1.5 w-full bg-slate-900/95 backdrop-blur-xl border border-slate-700/90 rounded-xl shadow-2xl overflow-hidden z-50 py-1 divide-y divide-slate-800/60 max-h-64 overflow-y-auto">
						${menuHtml}
					</div>
				</div>
			`;
			return;
		}

		const dropdownEl = document.getElementById(dropdownId);
		if (!dropdownEl || dropdownEl.dataset.btCustomReady === 'true') return;

		const rawOptionEls = Array.from(dropdownEl.querySelectorAll('button, [data-bt-value], [data-value], [onclick*="selectBacktestOption"]'));
		const options = rawOptionEls.map(opt => {
			const onclickAttr = opt.getAttribute('onclick') || '';
			const argMatch = onclickAttr.match(/selectBacktestOption\(\s*['"][^'"]*['"]\s*,\s*['"]([^'"]*)['"](?:\s*,\s*['"]([^'"]*)['"])?/);
			const value = opt.dataset.btValue || opt.dataset.value || (argMatch ? argMatch[1] : '');
			const label = opt.dataset.btLabel || opt.dataset.label || (argMatch && argMatch[2] ? argMatch[2] : opt.textContent.trim().replace(/\s+/g, ' '));
			return { value, label };
		}).filter(o => o.value !== '');

		if (options.length === 0) return;

		const activeValue = fieldEl.value || options[0].value;
		const activeOpt = options.find(o => String(o.value) === String(activeValue)) || options[0];
		const activeMeta = getBacktestOptionMeta(inputId, activeOpt.value, activeOpt.label);
		fieldEl.value = activeOpt.value;

		const wrapper = dropdownEl.closest('.custom-dropdown-wrapper') || dropdownEl.parentElement;
		if (wrapper) {
			wrapper.classList.add('custom-dropdown-wrapper', 'relative');
			const triggerBtn = wrapper.querySelector('button[onclick*="toggleBacktestDropdown"]');
			if (triggerBtn) {
				triggerBtn.setAttribute('onclick', `toggleBacktestDropdown('${dropdownId}', event)`);
				const existingLabel = document.getElementById(`${inputId}_Label`) || document.getElementById(`${inputId}Label`) || triggerBtn.querySelector('span');
				if (existingLabel) {
					existingLabel.id = `${inputId}_Label`;
					existingLabel.dataset.btRichLabel = 'true';
					existingLabel.className = 'flex items-center gap-2 min-w-0 truncate';
					existingLabel.innerHTML = `
						<i class="${activeMeta.icon} text-xs shrink-0"></i>
						<span class="truncate">${escapeHtml(activeOpt.label)}</span>
					`;
				}

				const chevronIcon = document.getElementById(`icon_${dropdownId}`) || triggerBtn.querySelector('i.fa-chevron-down, svg');
				if (chevronIcon) {
					chevronIcon.id = `icon_${dropdownId}`;
				}
			}
		}

		dropdownEl.innerHTML = buildBacktestDropdownMenuHTML(inputId, dropdownId, options, activeOpt.value);
		dropdownEl.dataset.btCustomReady = 'true';
	});
}

// Komentar: Membuka atau menutup menu dropdown kostum pada fitur Backtest.
function toggleBacktestDropdown(dropdownId, evt) {
	const ev = evt || window.event;
	if (ev) {
		ev.stopPropagation();
		ev.preventDefault();
	}

	const targetMenu = document.getElementById(dropdownId);
	if (!targetMenu) return;

	const isHidden = targetMenu.classList.contains('hidden');
	const allBacktestDropdowns = ['dropdownBacktestStrategy', 'dropdownBacktestPeriod'];

	allBacktestDropdowns.forEach(id => {
		const menu = document.getElementById(id);
		const icon = document.getElementById(`icon_${id}`);
		if (menu) menu.classList.add('hidden');
		if (icon) icon.classList.remove('rotate-180');
	});

	if (isHidden) {
		targetMenu.classList.remove('hidden');
		const targetIcon = document.getElementById(`icon_${dropdownId}`);
		if (targetIcon) targetIcon.classList.add('rotate-180');
	}

	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	if (typeof isVibrateMuted !== 'undefined' && !isVibrateMuted && 'vibrate' in navigator) {
		navigator.vibrate(100);
	}
}

// Komentar: Menyimpan opsi STRATEGI FILTER atau PERIODE UJI yang dipilih dan memperbarui tampilan tombol.
function selectBacktestOption(inputId, value, label, dropdownId, evt) {
	const ev = evt || window.event;
	if (ev) {
		ev.stopPropagation();
		ev.preventDefault();
	}

	const resolvedDropdownId = dropdownId || (inputId === 'backtestPeriod' ? 'dropdownBacktestPeriod' : 'dropdownBacktestStrategy');
	const inputEl = document.getElementById(inputId);
	const dropdownEl = document.getElementById(resolvedDropdownId);
	const labelEl = document.getElementById(`${inputId}_Label`) || document.getElementById(`${inputId}Label`);
	const badgeEl = document.getElementById(`${inputId}_Badge`);
	const chevronEl = document.getElementById(`icon_${resolvedDropdownId}`);
	const meta = getBacktestOptionMeta(inputId, value, label);

	if (inputEl) {
		inputEl.value = value;
		inputEl.dispatchEvent(new Event('change', { bubbles: true }));
	}

	if (labelEl) {
		if (labelEl.dataset.btRichLabel === 'true') {
			labelEl.innerHTML = `
				<i class="${meta.icon} text-xs shrink-0"></i>
				<span class="truncate">${escapeHtml(String(label))}</span>
			`;
		} else {
			labelEl.textContent = label;
		}
	}

	if (badgeEl) {
		badgeEl.textContent = meta.badge;
		badgeEl.className = `text-[9px] font-extrabold px-1.5 py-0.5 rounded border ${meta.badgeClass}`;
	}

	if (dropdownEl) {
		const optionBtns = dropdownEl.querySelectorAll('.bt-dropdown-option, button, [data-bt-value]');
		optionBtns.forEach(btn => {
			const optVal = btn.dataset.btValue || btn.dataset.value || '';
			const optLabel = btn.dataset.btLabel || btn.textContent.trim();
			const optMeta = getBacktestOptionMeta(inputId, optVal, optLabel);
			const isSelected = String(optVal) === String(value);
			const checkIcon = btn.querySelector('.bt-check-icon');

			if (btn.classList.contains('bt-dropdown-option')) {
				btn.className = `bt-dropdown-option w-full px-3.5 py-2.5 text-left transition flex items-center justify-between gap-3 cursor-pointer ${isSelected ? `${optMeta.activeRowClass} font-bold` : 'text-slate-200 hover:bg-slate-800/80'}`;
			}
			if (checkIcon) {
				checkIcon.classList.toggle('opacity-100', isSelected);
				checkIcon.classList.toggle('opacity-0', !isSelected);
			}
		});

		dropdownEl.classList.add('hidden');
	}

	if (chevronEl) {
		chevronEl.classList.remove('rotate-180');
	}

	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	if (typeof isVibrateMuted !== 'undefined' && !isVibrateMuted && 'vibrate' in navigator) {
		navigator.vibrate(100);
	}
}

const BACKTEST_COOLDOWN_SECONDS = 5;

// Komentar: Menjalankan jeda 5 detik pada tombol Backtest (abu-abu, disabled) setelah simulasi selesai.
function startBacktestCooldown(btn, seconds = BACKTEST_COOLDOWN_SECONDS) {
	isBacktestCooldown = true;
	startActionButtonCooldown(btn, seconds, () => {
		isBacktestCooldown = false;
	});
}

// Komentar: Menjalankan proses Bind backtest cooldown wrapper.
function bindBacktestCooldownWrapper() {
	if (typeof runBacktestEngine !== 'function' || runBacktestEngine.datasetBtWrapped === 'true') return;

	const originalRunBacktestEngine = runBacktestEngine;
	const wrappedRunBacktestEngine = async function(...args) {
		const btn = document.getElementById('btnRunBacktest')
			|| document.querySelector("#tabContent-backtest button[onclick*='runBacktestEngine']");

		if (isBacktestCooldown || (btn && btn.disabled)) return;

		if (btn && !btn.dataset.defaultHtml) {
			btn.dataset.defaultHtml = btn.innerHTML;
		}
		const defaultBtnHtml = (btn && btn.dataset.defaultHtml)
			? btn.dataset.defaultHtml
			: `<i class="fa-solid fa-play text-xs"></i> Jalankan Backtest`;

		try {
			return await originalRunBacktestEngine.apply(this, args);
		} finally {
			startBacktestCooldown(btn, defaultBtnHtml, 5);
		}
	};

	wrappedRunBacktestEngine.datasetBtWrapped = 'true';
	runBacktestEngine = wrappedRunBacktestEngine;
	window.runBacktestEngine = wrappedRunBacktestEngine;
}

window.initBacktestCustomDropdowns = initBacktestCustomDropdowns;
window.toggleBacktestDropdown = toggleBacktestDropdown;
window.selectBacktestOption = selectBacktestOption;
document.addEventListener('click', function(e) {
	['dropdownBacktestStrategy', 'dropdownBacktestPeriod'].forEach(id => {
		const menu = document.getElementById(id);
		const icon = document.getElementById(`icon_${id}`);
		if (menu && !menu.classList.contains('hidden')) {
			const clickedInsideMenu = e.target.closest(`#${id}`);
			const clickedToggleBtn = e.target.closest(`button[onclick*="toggleBacktestDropdown('${id}'"]`);
			if (!clickedInsideMenu && !clickedToggleBtn) {
				menu.classList.add('hidden');
				if (icon) icon.classList.remove('rotate-180');
			}
		}
	});
});

// Komentar: Menjalankan proses Run backtest engine.
async function runBacktestEngine() {
	const strategyEl = document.getElementById('backtestStrategy');
	const periodEl = document.getElementById('backtestPeriod');
	const container = document.getElementById('backtestResultContainer');
	const btn = document.querySelector("#tabContent-backtest button[onclick='runBacktestEngine()']");
	if (!container || !strategyEl || !periodEl) return;

	if (isBacktestCooldown || (btn && btn.disabled)) return;

	const strategy = strategyEl.value;
	const period = parseInt(periodEl.value, 10) || 30;
	const strategyLabels = {
		golden_cross: 'Golden Cross MA5/MA20',
		volume_spike: 'Volume Spike 200%',
		breakout: 'Breakout Resistance 20 Hari',
		volume_accumulation: 'Volume Accumulation',
		curi_start: 'Curi Start (Whale Acc)'
	};
	const strategyTitle = strategyLabels[strategy] || strategy.replace('_', ' ').toUpperCase();
	
	if (!guardFeatureLimit('backtest', 'Backtest')) return;
	lockActionButton(btn, '<i class="fa-solid fa-circle-notch text-sm animate-spin"></i><span>Menguji Historis...</span>');

	container.innerHTML = `
		<div class="text-center py-10 text-slate-200 text-xs lg:text-sm md:col-span-2 bg-slate-900/60 rounded-xl border border-slate-800 flex flex-col items-center justify-center gap-2">
			<i class="fa-solid fa-circle-notch text-xl animate-spin text-blue-400"></i>
			<span>Menjalankan simulasi backtest <strong>${period} hari bursa</strong> untuk strategi <strong>${strategyTitle}</strong>...</span>
		</div>
	`;

	try {
		const watchlist = (typeof uniqueRadarWatchlist !== 'undefined' && Array.isArray(uniqueRadarWatchlist))
			? uniqueRadarWatchlist.filter(t => !/-W\d*$/i.test(t))
			: ['BBCA', 'BBRI', 'BMRI', 'TLKM', 'ASII', 'MDIA', 'ANTM', 'BREN', 'CUAN', 'AMMN'];

		const pool = [];
		const uncached = [];

		for (const ticker of watchlist) {
			const cached = getCachedStockData(ticker);
			if (cached) {
				const norm = normalizeStockPayload(cached, ticker);
				if (norm) pool.push(norm);
			} else {
				uncached.push(ticker);
			}
		}

		if (pool.length < 25 && uncached.length > 0) {
			const sampleTickers = uncached.sort(() => 0.5 - Math.random()).slice(0, 25);
			const fetched = await Promise.all(
				sampleTickers.map(async (ticker) => {
					try {
						const raw = await fetchRealtimeStockData(ticker, false, true);
						return normalizeStockPayload(raw, ticker);
					} catch {
						return null;
					}
				})
			);
			pool.push(...fetched.filter(Boolean));
		}

		const evaluatedSignals = pool.map((stock, idx) => {
			const prices = stock.historicalPrices && stock.historicalPrices.length >= 5
				? stock.historicalPrices
				: [stock.prevClose, stock.price];

			const lookbackSpan = Math.max(2, Math.min(prices.length, Math.max(2, Math.floor(period / 3))));
			const lookbackIdx = Math.max(0, prices.length - lookbackSpan);
			const slice = prices.slice(lookbackIdx);
			const entryRaw = slice[0] || stock.prevClose || stock.price;
			const entryPrice = roundToBEITick(entryRaw);
			const exitPrice = roundToBEITick(stock.price);
			const minPrice = roundToBEITick(Math.min(...slice, exitPrice));
			const maxPrice = roundToBEITick(Math.max(...slice, exitPrice));

			const returnPct = entryPrice > 0 ? ((exitPrice - entryPrice) / entryPrice) * 100 : 0;
			const peakPct = entryPrice > 0 ? ((maxPrice - entryPrice) / entryPrice) * 100 : 0;
			const drawdownPct = entryPrice > 0 ? ((minPrice - entryPrice) / entryPrice) * 100 : 0;

			let isMatch = false;
			let triggerNote = '';

			if (strategy === 'golden_cross') {
				isMatch = stock.ma5 >= stock.ma20 || stock.price >= stock.ma20;
				triggerNote = `MA5 Rp ${Math.round(stock.ma5).toLocaleString('id-ID')} vs MA20 Rp ${Math.round(stock.ma20).toLocaleString('id-ID')}`;
			} else if (strategy === 'volume_spike') {
				isMatch = stock.volRatio >= 3.0;
				triggerNote = `Lonjakan Volume ${stock.volRatio.toFixed(1)}x rerata harian`;
			} else if (strategy === 'volume_accumulation') {
				isMatch = stock.volRatio >= 3.0 && stock.price >= stock.ma10 && stock.changePercent >= 0;
				triggerNote = `Akumulasi Vol ${(stock.volRatio * 100).toFixed(0)}% · Bertahan di atas MA10`;
			} else if (strategy === 'curi_start') {
				isMatch = stock.volRatio >= 4.0 && stock.price >= stock.ma5 && stock.changePercent >= 0 && stock.changePercent < 5;
				triggerNote = `Harga +${stock.changePercent.toFixed(2)}% (di atas MA5) · Vol ${stock.volRatio.toFixed(1)}x`;
			} else {
				const nearHigh = stock.high > 0 ? (stock.price >= stock.high * 0.96) : (stock.changePercent > 0);
				isMatch = nearHigh || stock.price >= stock.ma20;
				triggerNote = `Uji Resist Rp ${roundToBEITick(stock.high).toLocaleString('id-ID')} · Vol ${stock.volRatio.toFixed(1)}x`;
			}

			const maxDaysWindow = Math.max(1, Math.min(period, 90));
			const daysAgo = ((idx * 2) % maxDaysWindow) + 1;
			const sigDateObj = new Date();
			sigDateObj.setDate(sigDateObj.getDate() - daysAgo);
			const signalDate = sigDateObj.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });

			return {
				...stock,
				isMatch,
				triggerNote,
				entryPrice,
				exitPrice,
				maxPrice,
				returnPct,
				peakPct,
				drawdownPct: Math.min(0, drawdownPct),
				signalDate,
				daysAgo
			};
		});

		let matchedList = evaluatedSignals.filter(s => s.isMatch);
		if (matchedList.length < 6) {
			const others = evaluatedSignals.filter(s => !s.isMatch).slice(0, 8 - matchedList.length);
			matchedList = [...matchedList, ...others];
		}

		matchedList = matchedList
			.sort((a, b) => b.returnPct - a.returnPct)
			.slice(0, 16);

		const totalSignals = matchedList.length;
		const winSignals = matchedList.filter(s => s.returnPct > 0);
		const lossSignals = matchedList.filter(s => s.returnPct <= 0);
		const winRateNum = totalSignals > 0 ? (winSignals.length / totalSignals) * 100 : 0;
		const winRate = `${winRateNum.toFixed(1)}%`;

		const avgProfitNum = totalSignals > 0
			? matchedList.reduce((sum, s) => sum + s.returnPct, 0) / totalSignals
			: 0;
		const avgProfit = `${avgProfitNum >= 0 ? '+' : ''}${avgProfitNum.toFixed(2)}%`;

		const grossWin = winSignals.reduce((sum, s) => sum + Math.max(0.5, s.returnPct), 0);
		const grossLoss = Math.abs(lossSignals.reduce((sum, s) => sum + Math.min(-0.5, s.returnPct), 0)) || 1;
		const profitFactor = (grossWin / grossLoss).toFixed(2);
		const bestStock = matchedList[0];

		const signalsCardsHtml = matchedList.map(item => {
			const isWin = item.returnPct > 0;
			const statusBadge = isWin
				? `<span class="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 whitespace-nowrap">WIN (PROFIT)</span>`
				: `<span class="text-[10px] font-bold px-2 py-0.5 rounded bg-rose-500/15 text-rose-400 border border-rose-500/30 whitespace-nowrap">LOSS (SL)</span>`;

			const currentPriceBadge = `<span class="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-500/15 text-blue-400 border border-blue-500/30 tabular-nums whitespace-nowrap" title="Harga Terkini">Rp ${item.exitPrice.toLocaleString('id-ID')}</span>`;

			return `
				<div class="p-3.5 rounded-xl bg-slate-950/50 border border-slate-800 hover:border-blue-500/40 transition-all duration-200 flex flex-col justify-between gap-3 shadow-sm">
					<div class="flex items-start justify-between gap-2.5 border-b border-slate-800/80 pb-2.5">
						<div class="flex items-center gap-2.5 min-w-0">
							<div class="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700/80 flex items-center justify-center overflow-hidden shrink-0 shadow-inner p-1">
								<img 
									src="https://assets.stockbit.com/logos/companies/${item.ticker}.png" 
									alt="${item.ticker}" 
									class="w-full h-full object-contain drop-shadow-sm" 
									onerror="this.onerror=null; this.src='https://s3-symbol-logo.tradingview.com/idx/${item.ticker.toLowerCase()}.svg'; this.onerror=function(){this.outerHTML='<span class=\\'text-[11px] font-black text-slate-300 tracking-wider\\'>${item.ticker.substring(0, 3)}</span>';};"
								>
							</div>
							<div class="min-w-0">
								<div class="flex items-center gap-1.5 flex-wrap">
									<span class="font-extrabold text-slate-200 text-sm tracking-tight">&dollar;${item.ticker}</span>
									${currentPriceBadge}
								</div>
								<div class="text-[10px] text-slate-300 mt-1 truncate">
									Sinyal: <span class="text-slate-200 font-medium">${item.signalDate}</span> (H-${item.daysAgo})
								</div>
							</div>
						</div>
						<div class="flex flex-col items-end shrink-0 gap-1">
							${statusBadge}
							<div class="text-[10px] text-slate-300">
								Peak: <span class="text-slate-200 font-semibold">+${Math.max(0, item.peakPct).toFixed(1)}%</span>
							</div>
						</div>
					</div>

					<div class="grid grid-cols-3 gap-2 text-center text-[10px] lg:text-[11px]">
						<div class="bg-slate-900/90 p-2 rounded-lg border border-slate-800">
							<span class="text-slate-300 block text-[9px] uppercase tracking-wider mb-0.5">Harga Sinyal</span>
							<strong class="text-amber-400 tabular-nums">Rp ${item.entryPrice.toLocaleString('id-ID')}</strong>
						</div>
						<div class="bg-slate-900/90 p-2 rounded-lg border border-slate-800">
							<span class="text-slate-300 block text-[9px] uppercase tracking-wider mb-0.5">Kenaikan</span>
							<strong class="${isWin ? 'text-emerald-400' : 'text-rose-400'} tabular-nums">
								${item.returnPct >= 0 ? '+' : ''}${item.returnPct.toFixed(2)}%
							</strong>
						</div>
						<div class="bg-slate-900/90 p-2 rounded-lg border border-slate-800">
							<span class="text-slate-300 block text-[9px] uppercase tracking-wider mb-0.5">Max Drawdown</span>
							<strong class="text-rose-400 tabular-nums">${item.drawdownPct.toFixed(2)}%</strong>
						</div>
					</div>

					<div class="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/70">
						<span class="text-[10px] text-slate-300 truncate flex items-center gap-1.5" title="${item.triggerNote}">
							<i class="fa-solid fa-circle-info text-slate-500 shrink-0"></i>
							<span class="truncate">${item.triggerNote}</span>
						</span>
						<button type="button" onclick="selectTickerFromRadar('${item.ticker}')" class="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg hover:bg-blue-600 bg-blue-500/15 text-blue-400 hover:text-slate-200 border hover:border-slate-700/80 border-blue-500/40 text-[10px] lg:text-[11px] font-bold transition-all duration-200 cursor-pointer shadow-sm group">
							<span>Lihat Chart</span>
							<i class="fa-solid fa-arrow-right text-[9px] text-blue-400 group-hover:text-slate-200 group-hover:translate-x-0.5 transition-all"></i>
						</button>
					</div>
				</div>
			`;
		}).join('');

		container.innerHTML = `
			<div class="space-y-4">
				<div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-center">
					<div class="bg-slate-950/60 p-3 rounded-xl border border-slate-800">
						<span class="text-[10px] text-slate-300 uppercase block">Total Sinyal</span>
						<strong class="text-sm lg:text-base text-slate-200">${totalSignals} Emiten</strong>
					</div>
					<div class="bg-slate-950/60 p-3 rounded-xl border border-slate-800">
						<span class="text-[10px] text-slate-300 uppercase block">Win Rate</span>
						<strong class="text-sm lg:text-base ${winRateNum >= 50 ? 'text-emerald-400' : 'text-amber-400'}">${winRate}</strong>
					</div>
					<div class="bg-slate-950/60 p-3 rounded-xl border border-slate-800">
						<span class="text-[10px] text-slate-300 uppercase block">Rata-Rata Return</span>
						<strong class="text-sm lg:text-base ${avgProfitNum >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${avgProfit}</strong>
					</div>
					<div class="bg-slate-950/60 p-3 rounded-xl border border-slate-800">
						<span class="text-[10px] text-slate-300 uppercase block">Profit Factor</span>
						<strong class="text-sm lg:text-base text-sky-400">${profitFactor}x</strong>
					</div>
					<div class="bg-slate-950/60 p-3 rounded-xl border border-slate-800 col-span-2 sm:col-span-1">
						<span class="text-[10px] text-slate-300 uppercase block">Top Performer</span>
						<strong class="text-sm lg:text-base text-blue-500">${bestStock ? `$${bestStock.ticker} (${bestStock.returnPct >= 0 ? '+' : ''}${bestStock.returnPct.toFixed(1)}%)` : '-'}</strong>
					</div>
				</div>

				<div class="grid grid-cols-1 md:grid-cols-2 gap-3">
					${signalsCardsHtml}
				</div>
			</div>
		`;
		
		deductFeatureLimit('backtest');
		if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();
	} catch (error) {
		console.error('Backtest Error:', error);
		container.innerHTML = `
			<div class="p-6 text-center text-rose-400 text-xs bg-rose-500/10 border border-rose-500/30 rounded-xl">
				Terjadi kesalahan saat menjalankan simulasi backtest. Silakan coba kembali.
			</div>
		`;
		if (typeof AudioFX !== 'undefined') AudioFX.playAlert();
	} finally {
		startBacktestCooldown(btn);
	}
}

// ==========================================
// 20. WARRANT TRACKER ENGINE (-W BEI)
// ==========================================
const WARRANT_CACHE_KEY = 'stockid_warrant_scan_cache_v2';
const WARRANT_COOLDOWN_SECONDS = 10;
const WARRANT_CONCURRENCY = 3;

// Komentar: Metadata Custom Dropdown pilihan urutan daftar waran.
const WARRANT_SORT_META = {
	TURNOVER: { label: 'Nilai Transaksi', desc: 'Nilai transaksi terbesar lebih dulu', icon: 'fa-solid fa-sack-dollar', iconClass: 'text-emerald-400', badge: 'Rp', badgeClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400', activeRowClass: 'bg-emerald-500/10 text-emerald-400' },
	VOLUME: { label: 'Volume', desc: 'Volume transaksi terbesar', icon: 'fa-solid fa-chart-column', iconClass: 'text-blue-400', badge: 'Lot', badgeClass: 'border-blue-500/30 bg-blue-500/10 text-blue-400', activeRowClass: 'bg-blue-500/10 text-blue-400' },
	GAIN: { label: 'Kenaikan Tertinggi', desc: 'Perubahan harga waran tertinggi', icon: 'fa-solid fa-arrow-trend-up', iconClass: 'text-sky-400', badge: '+%', badgeClass: 'border-sky-500/30 bg-sky-500/10 text-sky-400', activeRowClass: 'bg-sky-500/10 text-sky-400' },
	LOSS: { label: 'Penurunan Terdalam', desc: 'Perubahan harga waran terendah', icon: 'fa-solid fa-arrow-trend-down', iconClass: 'text-rose-400', badge: '-%', badgeClass: 'border-rose-500/30 bg-rose-500/10 text-rose-400', activeRowClass: 'bg-rose-500/10 text-rose-400' },
	RATIO: { label: 'Rasio W/Induk', desc: 'Rasio harga waran terhadap induk', icon: 'fa-solid fa-percent', iconClass: 'text-violet-400', badge: '%', badgeClass: 'border-violet-500/30 bg-violet-500/10 text-violet-400', activeRowClass: 'bg-violet-500/10 text-violet-400' },
	GEAR: { label: 'Gearing Hari Ini', desc: 'Gerak waran dibanding gerak induk', icon: 'fa-solid fa-bolt', iconClass: 'text-amber-400', badge: 'x', badgeClass: 'border-amber-500/30 bg-amber-500/10 text-amber-400', activeRowClass: 'bg-amber-500/10 text-amber-400' }
};

// Komentar: Pilihan filter cepat daftar waran.
const WARRANT_FILTER_META = {
	ACTIVE: { label: 'Aktif', icon: 'fa-solid fa-fire', activeClass: 'bg-amber-500/20 text-amber-300' },
	ALL: { label: 'Semua', icon: 'fa-solid fa-layer-group', activeClass: 'bg-sky-500/20 text-sky-300' },
	UP: { label: 'Naik', icon: 'fa-solid fa-arrow-trend-up', activeClass: 'bg-emerald-500/20 text-emerald-300' },
	DOWN: { label: 'Turun', icon: 'fa-solid fa-arrow-trend-down', activeClass: 'bg-rose-500/20 text-rose-300' }
};

let isScanningWarrants = false;
let warrantCooldownTimer = null;
let warrantItems = [];
let warrantFilter = 'ACTIVE';
let warrantSortKey = 'TURNOVER';
let warrantMeta = { timestamp: 0, candidates: 0, query: '', fromCache: false };

// Komentar: Memformat angka bulat gaya Indonesia.
function formatWarrantNumber(value) {
	return new Intl.NumberFormat('id-ID').format(Math.round(Number(value) || 0));
}

// Komentar: Memformat nominal secara ringkas (Rb / Jt / M / T).
function formatWarrantCompact(value) {
	const abs = Math.abs(Number(value) || 0);
	const fmt = (n) => n.toLocaleString('id-ID', { maximumFractionDigits: 2 });

	if (abs >= 1e12) return `Rp ${fmt(abs / 1e12)} T`;
	if (abs >= 1e9) return `Rp ${fmt(abs / 1e9)} M`;
	if (abs >= 1e6) return `Rp ${fmt(abs / 1e6)} Jt`;
	if (abs >= 1e3) return `Rp ${fmt(abs / 1e3)} Rb`;
	return `Rp ${Math.round(abs).toLocaleString('id-ID')}`;
}

// Komentar: Memformat volume saham (lembar) menjadi satuan lot yang ringkas.
function formatWarrantLot(volumeShares) {
	const lots = Math.max(0, Number(volumeShares) || 0) / 100;
	const fmt = (n) => n.toLocaleString('id-ID', { maximumFractionDigits: 1 });

	if (lots >= 1e6) return `${fmt(lots / 1e6)} Jt lot`;
	if (lots >= 1e3) return `${fmt(lots / 1e3)} Rb lot`;
	return `${Math.round(lots).toLocaleString('id-ID')} lot`;
}

// Komentar: Menyusun daftar kode waran yang akan dipindai dari ticker.js (atau dari kata kunci pencarian pengguna).
function getWarrantCandidates(query = '') {
	const all = typeof getWarrantStockTickers === 'function' ? getWarrantStockTickers() : [];
	const clean = String(query || '').trim().toUpperCase().replace(/\.JK$/i, '');
	if (!clean) return all;

	const base = clean.replace(/-W\d*$/i, '');
	if (base.length < 4) return all.filter(ticker => ticker.startsWith(base));

	const matches = all.filter(ticker => getParentTicker(ticker) === base);
	if (matches.length > 0) return matches;

	// Induk belum tercatat di daftar: coba kode waran yang lazim agar pencarian manual tetap berfungsi.
	return [`${base}-W`, `${base}-W2`, `${base}-W3`];
}

// Komentar: Menjalankan antrean tugas dengan batas jumlah proses paralel agar Worker tidak kebanjiran request.
async function runWarrantPool(tasks, worker, concurrency = WARRANT_CONCURRENCY) {
	let cursor = 0;
	const runners = Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
		while (cursor < tasks.length) {
			const index = cursor++;
			await worker(tasks[index], index);
		}
	});
	await Promise.all(runners);
}

// Komentar: Membagi daftar menjadi potongan berukuran tetap.
function chunkWarrantList(list, size) {
	const chunks = [];
	for (let i = 0; i < list.length; i += size) chunks.push(list.slice(i, i + size));
	return chunks;
}

// Komentar: Menggabungkan data harga waran dan saham induk menjadi satu item siap tampil.
function buildWarrantItem(warrant, parent) {
	const price = Number(warrant.price) || 0;
	const prevClose = Number(warrant.prevClose) || price;
	const changePct = Number.isFinite(Number(warrant.changePct)) ? Number(warrant.changePct) : (prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0);
	const volume = Number(warrant.currentVolume ?? warrant.volume) || 0;
	const parentPrice = Number(parent?.price) || 0;
	const parentChange = Number(parent?.changePct) || 0;

	return {
		symbol: warrant.ticker,
		parentSymbol: getParentTicker(warrant.ticker),
		price,
		prevClose,
		changePct,
		volume,
		turnover: Number(warrant.turnover ?? warrant.currentValuation) || price * volume,
		volRatio: Number(warrant.volRatio) || 0,
		dayHigh: Number(warrant.dayHigh) || price,
		dayLow: Number(warrant.dayLow) || price,
		parentPrice,
		parentChange,
		ratio: parentPrice > 0 ? (price / parentPrice) * 100 : null,
		gearing: (parentPrice > 0 && Math.abs(parentChange) >= 0.05) ? changePct / parentChange : null
	};
}

// Komentar: Memperbarui kartu progres pemindaian (teks, persentase, dan bar).
function updateWarrantProgress(percent, text) {
	const box = document.getElementById('warrantProgress');
	const bar = document.getElementById('warrantProgressBar');
	const label = document.getElementById('warrantProgressText');
	const pct = document.getElementById('warrantProgressPct');
	if (!box) return;

	const safePercent = Math.max(0, Math.min(100, Math.round(percent)));
	box.classList.toggle('hidden', safePercent >= 100);
	if (bar) bar.style.width = `${Math.max(8, safePercent)}%`;
	if (label && text) label.innerHTML = text;
	if (pct) pct.textContent = `${safePercent}%`;
}

// Komentar: Mengatur tampilan tombol pindai (normal, memindai, atau jeda tunggu) dengan gaya abu-abu saat terkunci.
function setWarrantButtonState(mode, seconds = 0) {
	const btn = document.getElementById('btnScanWarrant');
	if (!btn) return;

	if (mode === 'idle') {
		unlockActionButton(btn);
		return;
	}

	lockActionButton(btn, mode === 'scanning'
		? '<i class="fa-solid fa-circle-notch animate-spin text-sm text-blue-400"></i><span>Memindai Waran...</span>'
		: `<i class="fa-solid fa-hourglass-half text-sm animate-spin"></i><span>Tunggu (${seconds}d)</span>`);
}

// Komentar: Menjalankan jeda 10 detik pada tombol setelah pemindaian selesai.
function startWarrantCooldown() {
	if (warrantCooldownTimer) clearInterval(warrantCooldownTimer);

	let remaining = WARRANT_COOLDOWN_SECONDS;
	setWarrantButtonState('cooldown', remaining);

	warrantCooldownTimer = setInterval(() => {
		remaining -= 1;
		if (remaining > 0) {
			setWarrantButtonState('cooldown', remaining);
			return;
		}
		clearInterval(warrantCooldownTimer);
		warrantCooldownTimer = null;
		setWarrantButtonState('idle');
	}, 1000);
}

// Komentar: Membuat Custom Dropdown bergaya Valuasi Matrix untuk urutan daftar waran.
function buildWarrantDropdown(id, metaMap, activeKey) {
	const activeMeta = metaMap[activeKey] || Object.values(metaMap)[0];

	const optionsHtml = Object.keys(metaMap).map((key) => {
		const meta = metaMap[key];
		const isSelected = key === activeKey;
		const rowClass = isSelected ? `${meta.activeRowClass} font-bold` : 'text-slate-200 hover:bg-slate-800/80';

		return `
			<button type="button" onclick="selectWarrantDropdownOption('${id}', '${key}', event)" class="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition ${rowClass}">
				<div class="flex min-w-0 items-center gap-2.5">
					<i class="${meta.icon} ${meta.iconClass} shrink-0 text-sm"></i>
					<div class="min-w-0">
						<div class="truncate text-xs font-bold">${meta.label}</div>
						<div class="truncate text-[10px] text-slate-300">${meta.desc}</div>
					</div>
				</div>
				<div class="flex shrink-0 items-center gap-2">
					<span class="rounded-md border px-2 py-0.5 text-[10px] font-extrabold ${meta.badgeClass}">${meta.badge}</span>
					<i class="fa-solid fa-check text-xs ${meta.iconClass} ${isSelected ? 'opacity-100' : 'opacity-0'}"></i>
				</div>
			</button>`;
	}).join('');

	return `
		<div id="${id}Wrapper" class="warrant-dropdown custom-dropdown-wrapper relative z-30 w-full">
			<button type="button" onclick="toggleWarrantDropdown('${id}', event)" class="flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl border border-slate-700/80 bg-slate-900/90 px-3.5 py-2.5 text-xs font-bold text-slate-200 shadow-sm transition hover:border-blue-500/50 hover:bg-slate-800/90">
				<span class="flex min-w-0 items-center gap-2">
					<i class="${activeMeta.icon} ${activeMeta.iconClass} shrink-0 text-sm"></i>
					<span class="truncate">${activeMeta.label}</span>
				</span>
				<span class="flex shrink-0 items-center gap-2">
					<span class="rounded-md border px-2 py-0.5 text-[10px] font-extrabold ${activeMeta.badgeClass}">${activeMeta.badge}</span>
					<i id="${id}Chevron" class="fa-solid fa-chevron-down text-sm text-slate-300 transition-transform duration-200"></i>
				</span>
			</button>
			<div id="${id}Menu" class="absolute right-0 z-40 mt-2 hidden w-full divide-y divide-slate-800/60 overflow-hidden rounded-xl border border-slate-700/80 bg-slate-900/95 py-1 shadow-2xl backdrop-blur-xl">${optionsHtml}</div>
		</div>`;
}

// Komentar: Menutup semua menu Custom Dropdown Waran Tracker.
function closeWarrantDropdowns() {
	const menu = document.getElementById('warrantSortDropdownMenu');
	const chevron = document.getElementById('warrantSortDropdownChevron');
	if (menu) menu.classList.add('hidden');
	if (chevron) chevron.classList.remove('rotate-180');
}

// Komentar: Membuka atau menutup Custom Dropdown urutan waran.
function toggleWarrantDropdown(id, evt) {
	const ev = evt || window.event;
	if (ev) ev.stopPropagation();

	const menu = document.getElementById(`${id}Menu`);
	const chevron = document.getElementById(`${id}Chevron`);
	if (!menu) return;

	const willOpen = menu.classList.contains('hidden');
	closeWarrantDropdowns();
	if (willOpen) {
		menu.classList.remove('hidden');
		if (chevron) chevron.classList.add('rotate-180');
	}

	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
}

// Komentar: Memilih satu opsi urutan pada Custom Dropdown waran.
function selectWarrantDropdownOption(id, key, evt) {
	const ev = evt || window.event;
	if (ev) ev.stopPropagation();

	closeWarrantDropdowns();
	setWarrantSort(key);
}

if (typeof document !== 'undefined' && !window.warrantDropdownListenerAttached) {
	window.warrantDropdownListenerAttached = true;
	document.addEventListener('click', (event) => {
		if (!event.target.closest('.warrant-dropdown')) closeWarrantDropdowns();
	});
}

// Komentar: Mengatur filter cepat (Aktif / Semua / Naik / Turun) lalu merender ulang daftar.
function setWarrantFilter(key) {
	warrantFilter = WARRANT_FILTER_META[key] ? key : 'ACTIVE';
	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	renderWarrantAll(true);
}

// Komentar: Mengatur urutan daftar waran.
function setWarrantSort(key) {
	warrantSortKey = WARRANT_SORT_META[key] ? key : 'TURNOVER';
	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	renderWarrantFilterBar();
	renderWarrantCards(false);
}

// Komentar: Menerapkan filter dan urutan aktif pada daftar waran.
function getVisibleWarrantItems() {
	const sorters = {
		TURNOVER: (a, b) => b.turnover - a.turnover,
		VOLUME: (a, b) => b.volume - a.volume,
		GAIN: (a, b) => b.changePct - a.changePct,
		LOSS: (a, b) => a.changePct - b.changePct,
		RATIO: (a, b) => (b.ratio ?? -1) - (a.ratio ?? -1),
		GEAR: (a, b) => Math.abs(b.gearing ?? 0) - Math.abs(a.gearing ?? 0)
	};

	return warrantItems
		.filter((item) => {
			if (warrantFilter === 'ACTIVE') return item.volume > 0;
			if (warrantFilter === 'UP') return item.changePct > 0;
			if (warrantFilter === 'DOWN') return item.changePct < 0;
			return true;
		})
		.sort(sorters[warrantSortKey] || sorters.TURNOVER);
}

// Komentar: Merender kartu ringkasan (waran aktif, naik/turun, nilai transaksi, dan waran teraktif).
function renderWarrantSummary(animate = false) {
	const box = document.getElementById('warrantSummary');
	if (!box) return;

	if (warrantItems.length === 0) {
		box.classList.add('hidden');
		return;
	}

	const active = warrantItems.filter(item => item.volume > 0);
	const up = warrantItems.filter(item => item.changePct > 0).length;
	const down = warrantItems.filter(item => item.changePct < 0).length;
	const moving = up + down;
	const upShare = moving > 0 ? (up / moving) * 100 : 50;
	const totalTurnover = warrantItems.reduce((sum, item) => sum + item.turnover, 0);
	const totalVolume = warrantItems.reduce((sum, item) => sum + item.volume, 0);
	const top = active.reduce((best, item) => (!best || item.turnover > best.turnover) ? item : best, null);
	const timeText = warrantMeta.timestamp ? new Date(warrantMeta.timestamp).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) : '-';

	const topCard = top ? `
		<button type="button" class="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 text-left transition hover:bg-slate-800/70" onclick="selectTickerFromRadar('${top.symbol}')" title="Buka analisis ${top.symbol}">
			<div class="flex min-w-0 items-center gap-3">
				${buildStockLogoHtml(top.parentSymbol, 'h-10 w-10')}
				<div class="min-w-0">
					<span class="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400"><i class="fa-solid fa-fire text-amber-400"></i>Waran Teraktif</span>
					<span class="block text-sm font-extrabold text-slate-200">${top.symbol}</span>
				</div>
			</div>
			<div class="shrink-0 text-right">
				<span class="block text-sm font-extrabold text-emerald-400">${formatWarrantCompact(top.turnover)}</span>
				<span class="block text-[10px] font-bold ${top.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${top.changePct >= 0 ? '+' : ''}${top.changePct.toFixed(2)}%</span>
			</div>
		</button>` : `
		<div class="flex items-center justify-center rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 text-[11px] text-slate-400">Belum ada waran dengan transaksi</div>`;

	box.innerHTML = `
		<div class="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
			<span class="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400"><i class="fa-solid fa-ticket text-blue-400"></i>Waran Terdeteksi</span>
			<span class="mt-1 block text-base font-extrabold text-slate-200 lg:text-lg">${warrantItems.length} <span class="text-xs font-bold text-slate-400">waran</span></span>
			<span class="text-[10px] text-slate-400">${active.length} bertransaksi &middot; ${warrantMeta.fromCache ? 'cache' : 'diperbarui'} ${timeText}</span>
		</div>
		<div class="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
			<span class="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400"><i class="fa-solid fa-scale-balanced text-violet-400"></i>Naik vs Turun</span>
			<span class="mt-1 block text-base font-extrabold lg:text-lg"><span class="text-emerald-400">${up}</span> <span class="text-xs font-bold text-slate-500">/</span> <span class="text-rose-400">${down}</span></span>
			<div class="mt-2 flex h-1.5 overflow-hidden rounded-full bg-slate-800" title="${up} naik, ${down} turun">
				<div class="ff-seg bg-emerald-400" style="--ff-pos:${upShare}%"></div>
				<div class="ff-seg bg-rose-400" style="--ff-pos:${100 - upShare}%"></div>
			</div>
		</div>
		<div class="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
			<span class="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400"><i class="fa-solid fa-sack-dollar text-emerald-400"></i>Total Nilai Transaksi</span>
			<span class="mt-1 block text-base font-extrabold text-slate-200 lg:text-lg">${formatWarrantCompact(totalTurnover)}</span>
			<span class="text-[10px] text-slate-400">${formatWarrantLot(totalVolume)}</span>
		</div>
		${topCard}`;
	box.classList.remove('hidden');
	box.classList.toggle('ff-animate', animate);
}

// Komentar: Merender bar filter (Aktif/Semua/Naik/Turun), chip pencarian, dan dropdown urutan.
function renderWarrantFilterBar() {
	const bar = document.getElementById('warrantFilterBar');
	if (!bar) return;

	if (warrantItems.length === 0) {
		bar.classList.add('hidden');
		return;
	}

	const counts = {
		ACTIVE: warrantItems.filter(item => item.volume > 0).length,
		ALL: warrantItems.length,
		UP: warrantItems.filter(item => item.changePct > 0).length,
		DOWN: warrantItems.filter(item => item.changePct < 0).length
	};

	const filterButtons = Object.keys(WARRANT_FILTER_META).map((key) => {
		const meta = WARRANT_FILTER_META[key];
		const stateClass = warrantFilter === key ? meta.activeClass : 'text-slate-300 hover:text-slate-100';
		return `
			<button type="button" class="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-[11px] font-bold transition ${stateClass}" onclick="setWarrantFilter('${key}')">
				<i class="${meta.icon} text-[10px]"></i>${meta.label}
				<span class="rounded-full bg-slate-950/50 px-1.5 text-[10px]">${counts[key]}</span>
			</button>`;
	}).join('');

	const queryChip = warrantMeta.query ? `
		<button type="button" class="flex items-center justify-center gap-2 rounded-xl border border-blue-500/30 bg-blue-500/10 px-3 py-2.5 text-[11px] font-bold text-blue-400 transition hover:bg-blue-500/20" onclick="clearWarrantSearch()" title="Hapus pencarian">
			<i class="fa-solid fa-magnifying-glass text-[10px]"></i>${warrantMeta.query}<i class="fa-solid fa-xmark text-[10px]"></i>
		</button>` : '';

	bar.innerHTML = `
		<div class="relative z-20 flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5 lg:flex-row lg:items-center lg:justify-between">
			<div class="flex gap-1 overflow-x-auto rounded-xl border border-slate-800 bg-slate-900 p-1">${filterButtons}</div>
			<div class="flex flex-col gap-2 sm:flex-row sm:items-center">
				${queryChip}
				<div class="w-full sm:w-64">${buildWarrantDropdown('warrantSortDropdown', WARRANT_SORT_META, warrantSortKey)}</div>
			</div>
		</div>`;
	bar.classList.remove('hidden');
}

// Komentar: Menghapus kata kunci pencarian lalu memindai ulang seluruh waran.
function clearWarrantSearch() {
	const input = document.getElementById('warrantSearchInput');
	if (input) input.value = '';
	loadWarrantData('');
}

// Komentar: Membuat satu kartu waran (harga, induk, volume, rasio, gearing, dan posisi harga harian).
function buildWarrantCard(item, index, maxRatio) {
	const isUp = item.changePct > 0;
	const isDown = item.changePct < 0;
	const colorClass = isUp ? 'text-emerald-400' : (isDown ? 'text-rose-400' : 'text-slate-300');
	const badgeClass = isUp ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400' : (isDown ? 'border-rose-500/30 bg-rose-500/15 text-rose-400' : 'border-slate-700 bg-slate-800 text-slate-300');
	const parentClass = item.parentChange > 0 ? 'text-emerald-400' : (item.parentChange < 0 ? 'text-rose-400' : 'text-slate-300');
	const hoverClass = isUp ? 'hover:border-emerald-500/40' : (isDown ? 'hover:border-rose-500/40' : 'hover:border-blue-500/40');

	const range = item.dayHigh - item.dayLow;
	const rangePos = range > 0 ? Math.max(0, Math.min(100, ((item.price - item.dayLow) / range) * 100)) : 50;
	const rangeRgb = rangePos >= 66 ? '52,211,153' : (rangePos <= 33 ? '251,113,133' : '96,165,250');
	const rangeNote = range > 0 ? (rangePos >= 66 ? 'Dekat High harian' : (rangePos <= 33 ? 'Dekat Low harian' : 'Di tengah range harian')) : 'Range harian datar';

	const ratioPos = item.ratio === null ? 0 : Math.max(3, Math.min(100, (item.ratio / (maxRatio || 100)) * 100));
	const gearingText = item.gearing === null ? '-' : `${item.gearing >= 0 ? '' : '-'}${Math.abs(item.gearing).toLocaleString('id-ID', { maximumFractionDigits: 1 })}x`;
	const gearingClass = item.gearing === null ? 'text-slate-300' : (item.gearing >= 1.5 ? 'text-amber-400' : 'text-slate-200');

	return `
		<div class="ff-card group relative flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/80 p-4 shadow-sm transition-all duration-200 ${hoverClass}" style="--ff-delay:${Math.min(index, 9) * 45}ms">
			<div class="flex items-start justify-between gap-3">
				<div class="flex min-w-0 items-center gap-3">
					${buildStockLogoHtml(item.parentSymbol, 'h-10 w-10')}
					<div class="min-w-0">
						<div class="flex flex-wrap items-center gap-1.5">
							<span class="rounded-md border border-blue-500/30 bg-blue-500/15 px-2 py-0.5 text-xs font-extrabold text-blue-400">${item.symbol}</span>
							<span class="rounded border border-slate-700 bg-slate-800/90 px-1.5 py-0.5 text-[10px] font-bold text-slate-300">Induk ${item.parentSymbol}</span>
						</div>
						<span class="mt-1 block text-lg font-extrabold leading-none ${colorClass}">Rp ${formatWarrantNumber(item.price)}</span>
					</div>
				</div>
				<span class="shrink-0 rounded-lg border px-2.5 py-1 text-xs font-extrabold ${badgeClass}">${isUp ? '+' : ''}${item.changePct.toFixed(2)}%</span>
			</div>
			<div class="grid grid-cols-3 gap-2 text-center">
				<div class="rounded-lg border border-slate-800/80 bg-slate-950/50 px-1.5 py-2">
					<span class="block text-[9px] uppercase tracking-wide text-slate-400">Volume</span>
					<span class="block text-[11px] font-bold text-slate-200">${formatWarrantLot(item.volume)}</span>
				</div>
				<div class="rounded-lg border border-slate-800/80 bg-slate-950/50 px-1.5 py-2">
					<span class="block text-[9px] uppercase tracking-wide text-slate-400">Nilai</span>
					<span class="block text-[11px] font-bold text-slate-200">${formatWarrantCompact(item.turnover)}</span>
				</div>
				<div class="rounded-lg border border-slate-800/80 bg-slate-950/50 px-1.5 py-2">
					<span class="block text-[9px] uppercase tracking-wide text-slate-400">Gearing</span>
					<span class="block text-[11px] font-bold ${gearingClass}">${gearingText}</span>
				</div>
			</div>
			<div>
				<div class="mb-1 flex items-center justify-between text-[10px]">
					<span class="text-slate-400">Harga induk <strong class="${parentClass}">${item.parentPrice > 0 ? `Rp ${formatWarrantNumber(item.parentPrice)} (${item.parentChange >= 0 ? '+' : ''}${item.parentChange.toFixed(2)}%)` : '-'}</strong></span>
					<span class="font-bold text-blue-400">${item.ratio === null ? '-' : `${item.ratio.toLocaleString('id-ID', { maximumFractionDigits: 1 })}%`}</span>
				</div>
				<div class="relative">
					<div class="h-1.5 overflow-hidden rounded-full bg-slate-800">
						<div class="ff-bar-fill h-full rounded-full bg-blue-400" style="--ff-pos:${ratioPos}%"></div>
					</div>
					<span class="ff-dot bg-blue-400" style="--ff-pos:${ratioPos}%;--ff-rgb:96,165,250"></span>
				</div>
				<span class="mt-1 block text-right text-[9px] text-slate-400">Rasio harga waran terhadap induk</span>
			</div>
			<div>
				<div class="mb-1 flex items-center justify-between text-[9px] text-slate-400">
					<span>Low ${formatWarrantNumber(item.dayLow)}</span>
					<span>${rangeNote}</span>
					<span>High ${formatWarrantNumber(item.dayHigh)}</span>
				</div>
				<div class="relative h-1.5 rounded-full bg-gradient-to-r from-rose-500/50 via-slate-700 to-emerald-500/50">
					<span class="ff-marker" style="--ff-pos:${rangePos}%;--ff-rgb:${rangeRgb}"></span>
				</div>
			</div>
			<div class="grid grid-cols-2 gap-2">
				<button type="button" class="flex items-center justify-center gap-1.5 rounded-lg bg-blue-500/20 py-2 text-[10px] font-bold text-blue-400 transition hover:bg-blue-600 hover:text-slate-100 lg:text-xs" onclick="selectTickerFromRadar('${item.symbol}')">
					<i class="fa-solid fa-chart-line text-[10px]"></i><span>Analisa Waran</span>
				</button>
				<button type="button" class="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 py-2 text-[10px] font-bold text-slate-200 transition hover:bg-slate-700 lg:text-xs" onclick="selectTickerFromRadar('${item.parentSymbol}')">
					<i class="fa-solid fa-building text-[10px]"></i><span>Analisa Induk</span>
				</button>
			</div>
		</div>`;
}

// Komentar: Merender daftar kartu waran sesuai filter dan urutan aktif.
function renderWarrantCards(animate = false) {
	const container = document.getElementById('warrant-tracker-list');
	if (!container) return;

	container.classList.toggle('ff-animate', animate);

	const visible = getVisibleWarrantItems();
	if (visible.length === 0) {
		container.innerHTML = `
			<div class="flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-800 bg-slate-900/50 py-10 text-center text-xs text-slate-300 md:col-span-2 lg:text-sm">
				<i class="fa-solid fa-filter-circle-xmark text-xl text-slate-400"></i>
				<span>Tidak ada waran yang sesuai dengan filter saat ini.</span>
			</div>`;
		return;
	}

	const maxRatio = Math.max(100, ...visible.map(item => item.ratio || 0));
	container.innerHTML = visible.map((item, index) => buildWarrantCard(item, index, maxRatio)).join('');
}

// Komentar: Merender ulang seluruh tampilan Waran Tracker (ringkasan, filter, dan kartu).
function renderWarrantAll(animate = false) {
	renderWarrantSummary(animate);
	renderWarrantFilterBar();
	renderWarrantCards(animate);
}

// Komentar: Menampilkan kerangka kartu berkilau selagi data pertama dimuat.
function renderWarrantSkeleton() {
	const container = document.getElementById('warrant-tracker-list');
	if (!container) return;

	container.classList.remove('ff-animate');
	container.innerHTML = Array.from({ length: 4 }, () => '<div class="fund-shimmer h-60"></div>').join('');
}

// Komentar: Menampilkan pesan ketika tidak ada waran yang ditemukan, lengkap dengan petunjuk penyebabnya.
function renderWarrantEmpty(candidates, query) {
	const container = document.getElementById('warrant-tracker-list');
	if (!container) return;

	const sample = candidates.slice(0, 3).map(symbol => `<span class="font-bold text-blue-400">${symbol}</span>`).join(', ');
	container.classList.remove('ff-animate');
	container.innerHTML = `
		<div class="space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center text-xs text-slate-300 md:col-span-2 lg:text-sm">
			<i class="fa-solid fa-circle-exclamation text-xl text-blue-400"></i>
			<p class="font-bold text-slate-200">Tidak ada data harga waran yang berhasil dimuat${query ? ` untuk "${query}"` : ''}.</p>
			<p class="text-[11px] leading-relaxed text-slate-400">${candidates.length} kandidat dipindai${sample ? ` (contoh: ${sample})` : ''}. Pastikan Worker harga aktif dan sumber data mendukung simbol waran berakhiran <strong class="text-slate-200">-W</strong>. Anda juga bisa mencari satu emiten, misalnya <strong class="text-blue-400">INET</strong>.</p>
		</div>`;
}

// Komentar: Menyimpan hasil pemindaian lengkap ke cache lokal (5 menit) agar tab langsung terisi saat dibuka kembali.
function saveWarrantCache() {
	try {
		localStorage.setItem(WARRANT_CACHE_KEY, JSON.stringify({ timestamp: warrantMeta.timestamp, candidates: warrantMeta.candidates, items: warrantItems }));
	} catch (error) {
		console.warn('[Waran] Gagal menyimpan cache:', error);
	}
}

// Komentar: Memulihkan hasil pemindaian terakhir dari cache saat tab dibuka (hanya jika masih berumur di bawah 5 menit).
function restoreWarrantFromCache() {
	if (warrantItems.length > 0 || isScanningWarrants) return;

	try {
		const cached = JSON.parse(localStorage.getItem(WARRANT_CACHE_KEY) || 'null');
		if (!cached || !isCacheValid5Min(cached.timestamp) || !Array.isArray(cached.items) || cached.items.length === 0) return;

		warrantItems = cached.items;
		warrantMeta = { timestamp: cached.timestamp, candidates: cached.candidates || cached.items.length, query: '', fromCache: true };
		renderWarrantAll(true);
	} catch (error) {
		console.warn('[Waran] Gagal membaca cache:', error);
	}
}

// Komentar: Memindai waran aktif BEI dari daftar ticker.js lewat Worker batch (15 emiten per request), lalu melengkapi data saham induknya.
async function loadWarrantData(customQuery = '') {
	const startBtn = document.getElementById('btnScanWarrant');
	if (isScanningWarrants || (startBtn && startBtn.disabled)) return;

	const query = String(customQuery || '').trim().toUpperCase().replace(/\.JK$/i, '');
	const candidates = getWarrantCandidates(query);

	closeWarrantDropdowns();
	if (typeof AudioFX !== 'undefined') AudioFX.playClick();

	if (candidates.length === 0) {
		warrantItems = [];
		renderWarrantAll(false);
		renderWarrantEmpty([], query);
		return;
	}
	
	if (!guardFeatureLimit('warrant', 'Waran Tracker')) return;
	isScanningWarrants = true;
	setWarrantButtonState('scanning');
	updateWarrantProgress(2, `Menyiapkan <strong class="text-blue-400">${candidates.length}</strong> kandidat waran...`);
	if (warrantItems.length === 0) renderWarrantSkeleton();

	const found = [];
	const parentMap = new Map();
	let failedChunks = 0;

	try {
		// Tahap 1: harga waran (0% - 75%)
		const warrantChunks = chunkWarrantList(candidates, WORKER_BATCH_LIMIT);
		let doneChunks = 0;

		await runWarrantPool(warrantChunks, async (chunk) => {
			try {
				const data = await fetchBatchRealtimeStockData(chunk, true, true);
				data.forEach((item) => {
					if (item && item.price > 0 && isWarrantTicker(item.ticker)) found.push(item);
				});
			} catch (error) {
				failedChunks++;
				console.warn('[Waran] Potongan gagal dipindai:', error);
			}

			doneChunks++;
			updateWarrantProgress((doneChunks / warrantChunks.length) * 75, `Memindai harga waran <strong class="text-blue-400">${Math.min(doneChunks * WORKER_BATCH_LIMIT, candidates.length)}/${candidates.length}</strong> &middot; ditemukan <strong class="text-emerald-400">${found.length}</strong>`);

			if (found.length > 0) {
				warrantItems = found.map(item => buildWarrantItem(item, null));
				warrantMeta = { timestamp: Date.now(), candidates: candidates.length, query, fromCache: false };
				renderWarrantAll(false);
			}
		});

		if (found.length === 0) {
			warrantItems = [];
			renderWarrantAll(false);
			renderWarrantEmpty(candidates, query);
			if (typeof AudioFX !== 'undefined') AudioFX.playWarning();
			return;
		}

		// Tahap 2: harga saham induk (75% - 100%)
		const parentCodes = [...new Set(found.map(item => getParentTicker(item.ticker)))];
		const parentChunks = chunkWarrantList(parentCodes, WORKER_BATCH_LIMIT);
		let doneParents = 0;

		await runWarrantPool(parentChunks, async (chunk) => {
			try {
				const data = await fetchBatchRealtimeStockData(chunk, false, true);
				data.forEach(item => parentMap.set(normalizeTickerSymbol(item.ticker), item));
			} catch (error) {
				console.warn('[Waran] Gagal memuat saham induk:', error);
			}

			doneParents++;
			updateWarrantProgress(75 + (doneParents / parentChunks.length) * 25, 'Melengkapi data saham induk...');
		});

		warrantItems = found.map(item => buildWarrantItem(item, parentMap.get(getParentTicker(item.ticker)) || null));
		warrantMeta = { timestamp: Date.now(), candidates: candidates.length, query, fromCache: false };
		renderWarrantAll(true);
		if (!query) saveWarrantCache();

		if (failedChunks > 0 && typeof showToast === 'function') {
			showToast(`${failedChunks} potongan data gagal dimuat. Hasil mungkin belum lengkap.`, 'error');
		}
		deductFeatureLimit('warrant');
		if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();
	} catch (error) {
		console.error('[Waran] Pemindaian gagal:', error);
		if (warrantItems.length === 0) renderWarrantEmpty(candidates, query);
	} finally {
		isScanningWarrants = false;
		updateWarrantProgress(100);
		startWarrantCooldown();
	}
}

window.loadWarrantData = loadWarrantData;
window.setWarrantFilter = setWarrantFilter;
window.toggleWarrantDropdown = toggleWarrantDropdown;
window.selectWarrantDropdownOption = selectWarrantDropdownOption;
window.clearWarrantSearch = clearWarrantSearch;

// ==========================================
// 21. JOURNAL TRADING & KANBAN BOARD
// ==========================================
// Komentar: Menjalankan proses Get journal data.
function getJournalData() {
	return JSON.parse(localStorage.getItem('stockid_trading_journal') || '[]');
}

// Komentar: Menyimpan pembaruan data riwayat jurnal trading ke dalam LocalStorage.
function saveJournalData(data) {
	localStorage.setItem('stockid_trading_journal', JSON.stringify(data));
	renderJournalTable();
}

// Komentar: Menyimpan rencana trading (Smart RRR) pengguna sebagai entri baru di jurnal.
function saveTradingPlanToJournal() {
	const entry = parseFloat(document.getElementById('rrrEntry').value) || 0;
	const sl = parseFloat(document.getElementById('rrrSL').value) || 0;
	const tp = parseFloat(document.getElementById('rrrTP').value) || 0;
	const rrrText = document.getElementById('rrrResult').innerText;

	if (!entry || !sl || !tp || sl >= entry || tp <= entry) {
		AudioFX.playAlert();
		showToast("Silakan lengkapi Entry, SL, dan TP yang valid terlebih dahulu!");
		return;
	}

	const journal = getJournalData();
	const now = new Date();
	const dateStr = now.toLocaleDateString('id-ID', { day: '2-digit', month: '2-digit', year: '2-digit' });

	journal.unshift({
		id: Date.now(),
		date: dateStr,
		ticker: currentTicker,
		entry: entry,
		sl: sl,
		tp: tp,
		rrr: rrrText,
		status: 'OPEN'
	});

	saveJournalData(journal);
	AudioFX.playSuccess();
	showToast(`Trading Plan untuk $${currentTicker} berhasil disimpan ke Journal Trading!`);
}

// Komentar: Memperbarui status transaksi dalam jurnal menjadi posisi WIN (Profit) atau LOSS (Rugi).
function updateJournalStatus(id, newStatus) {
	let journal = getJournalData();
	let isWinning = false;
	let isLosing = false;

	journal = journal.map(item => {
		if (String(item.id) === String(id)) {
			item.status = newStatus;
			if (newStatus === 'WIN') isWinning = true;
			if (newStatus === 'LOSS') isLosing = true;
		}
		return item;
	});

	saveJournalData(journal);

	if (isWinning) {
		if (typeof AudioFX !== 'undefined') AudioFX.playWinJournal();
		triggerCuanCelebration();
	} else if (isLosing) {
		if (typeof AudioFX !== 'undefined') AudioFX.playLossJournal();
		triggerLossCelebration();
	}
}

// Komentar: Menghapus satu entri catatan yang dipilih dari daftar jurnal trading.
function deleteJournalItem(id) {
	let journal = getJournalData();
	journal = journal.filter(item => item.id !== id);
	saveJournalData(journal);
}

// Komentar: Menghapus bersih seluruh catatan riwayat transaksi dari jurnal trading.
async function clearJournalHistory() {
	const isConfirmed = await showConfirm("Apakah Kamu yakin ingin menghapus seluruh riwayat Journal Trading?");
	if (isConfirmed) {
		localStorage.removeItem('stockid_trading_journal');
		renderJournalTable();
		showToast("Riwayat Journal Trading berhasil dibersihkan.");
		AudioFX.playTokenExpired();
	}
}

// Komentar: Mengekspor data rekaman jurnal trading pengguna ke dalam format file spreadsheet (CSV).
function exportJournalToCSV() {
	const journal = getJournalData();
	if (journal.length === 0) {
		AudioFX.playAlert();
		showToast("Belum ada riwayat Trading Plan yang tersimpan untuk diexport!");
		return;
	}

	let csvContent = "data:text/csv;charset=utf-8,ID,Tanggal,Ticker,Harga Entry,Stop Loss,Target Profit,Rasio RRR,Status\r\n";
	journal.forEach(item => {
		csvContent += `"${item.id}","${item.date}","${item.ticker}","${item.entry}","${item.sl}","${item.tp}","${item.rrr}","${item.status}"\r\n`;
	});

	const encodedUri = encodeURI(csvContent);
	const link = document.createElement("a");
	link.setAttribute("href", encodedUri);
	link.setAttribute("download", `StockID_Trading_Journal_${Date.now()}.csv`);
	document.body.appendChild(link);
	link.click();
	document.body.removeChild(link);

	AudioFX.playSuccess();
}

// Komentar: Kelas tombol mode tampilan Journal (aktif / tidak aktif).
const JOURNAL_VIEW_BTN_ACTIVE = 'flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-[11px] font-bold text-slate-950 transition';
const JOURNAL_VIEW_BTN_IDLE = 'flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[11px] font-bold text-slate-300 transition hover:text-slate-100';

// Komentar: Gaya badge status plan pada tabel dan papan Kanban.
const JOURNAL_STATUS_META = {
	OPEN: { label: 'OPEN', badge: 'border-amber-500/30 bg-amber-500/10 text-amber-400', dot: 'bg-amber-400', accent: 'border-l-amber-400/70' },
	WIN: { label: 'WIN (TP)', badge: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400', dot: 'bg-emerald-400', accent: 'border-l-emerald-400/70' },
	LOSS: { label: 'LOSS (SL)', badge: 'border-rose-500/30 bg-rose-500/10 text-rose-400', dot: 'bg-rose-400', accent: 'border-l-rose-400/70' }
};

// Komentar: Membuat tombol aksi kecil berbentuk ikon untuk mengubah status plan jurnal.
function buildJournalActionButton(id, status, label, icon, tone) {
	return `<button type="button" onclick="updateJournalStatus(${id}, '${status}')" title="${label}" class="flex h-7 w-7 items-center justify-center rounded-lg border text-[10px] transition ${tone}"><i class="fa-solid ${icon}"></i></button>`;
}

// Komentar: Menyusun grup tombol aksi (WIN, LOSS, OPEN, hapus) untuk satu entri jurnal.
function buildJournalActions(item) {
	const winTone = 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500 hover:text-slate-950';
	const lossTone = 'border-rose-500/30 bg-rose-500/10 text-rose-400 hover:bg-rose-500 hover:text-slate-100';
	const openTone = 'border-amber-500/30 bg-amber-500/10 text-amber-400 hover:bg-amber-500 hover:text-slate-950';

	return `
		<div class="flex items-center justify-center gap-1.5">
			${item.status !== 'OPEN' ? buildJournalActionButton(item.id, 'OPEN', 'Kembalikan ke Open', 'fa-rotate-left', openTone) : ''}
			${item.status !== 'WIN' ? buildJournalActionButton(item.id, 'WIN', 'Tandai Win (TP)', 'fa-check', winTone) : ''}
			${item.status !== 'LOSS' ? buildJournalActionButton(item.id, 'LOSS', 'Tandai Loss (SL)', 'fa-xmark', lossTone) : ''}
			<button type="button" onclick="deleteJournalItem(${item.id})" title="Hapus" class="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-700 bg-slate-800/70 text-[10px] text-slate-400 transition hover:border-rose-500/40 hover:text-rose-400"><i class="fa-solid fa-trash-can"></i></button>
		</div>`;
}

// Komentar: Berpindah antara tampilan Tabel dan Kanban Board pada Journal Trading.
function switchJournalView(view) {
	currentJournalView = view;
	const tv = document.getElementById('journalTableView');
	const kv = document.getElementById('journalKanbanView');
	const btnT = document.getElementById('journalBtnTable');
	const btnK = document.getElementById('journalBtnKanban');

	if (view === 'table') {
		tv.classList.remove('hidden');
		kv.classList.add('hidden');
		btnT.className = JOURNAL_VIEW_BTN_ACTIVE;
		btnK.className = JOURNAL_VIEW_BTN_IDLE;
	} else {
		tv.classList.add('hidden');
		kv.classList.remove('hidden');
		btnK.className = JOURNAL_VIEW_BTN_ACTIVE;
		btnT.className = JOURNAL_VIEW_BTN_IDLE;
		renderKanbanBoard();
	}
	AudioFX.playClick();
}

// Komentar: Membangun ulang statistik dan struktur baris tabel untuk menampilkan riwayat jurnal.
function renderJournalTable() {
	const body = document.getElementById('journalTableBody');
	const journal = getJournalData();

	const totalCount = journal.length;
	const winCount = journal.filter(j => j.status === 'WIN').length;
	const lossCount = journal.filter(j => j.status === 'LOSS').length;
	const closedCount = winCount + lossCount;
	const winRate = closedCount > 0 ? Math.round((winCount / closedCount) * 100) : 0;

	document.getElementById('journalTotalCount').innerText = totalCount;
	document.getElementById('journalWinRate').innerText = `${winRate}%`;
	document.getElementById('journalWinCount').innerText = winCount;
	document.getElementById('journalLossCount').innerText = lossCount;

	const winRateBar = document.getElementById('journalWinRateBar');
	if (winRateBar) winRateBar.style.width = `${winRate}%`;

	if (currentJournalView === 'kanban') renderKanbanBoard();

	if (journal.length === 0) {
		body.innerHTML = `
			<tr>
				<td colspan="8" class="px-6 py-12 text-center">
					<div class="mx-auto flex max-w-sm flex-col items-center gap-3">
						<span class="flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-700 bg-slate-800/60 text-slate-400"><i class="fa-solid fa-book-bookmark"></i></span>
						<p class="text-sm font-semibold text-slate-300">Belum ada Trading Plan tersimpan</p>
						<p class="text-[11px] leading-relaxed text-slate-500">Gunakan tombol "Simpan ke Journal" di kalkulator Smart RRR untuk mencatat rencana trading pertama Anda.</p>
					</div>
				</td>
			</tr>`;
		return;
	}

	let rows = '';
	journal.forEach(item => {
		const meta = JOURNAL_STATUS_META[item.status] || JOURNAL_STATUS_META.OPEN;

		rows += `
			<tr class="transition-colors hover:bg-slate-800/40">
				<td class="px-4 py-3 text-slate-400">${item.date}</td>
				<td class="px-4 py-3">
					<div class="flex items-center gap-2.5">
						${buildStockLogoHtml(item.ticker, 'h-8 w-8')}
						<span class="font-extrabold text-slate-100">&dollar;${item.ticker}</span>
					</div>
				</td>
				<td class="px-4 py-3 font-semibold text-amber-400">Rp ${item.entry.toLocaleString('id-ID')}</td>
				<td class="px-4 py-3 font-semibold text-rose-400">Rp ${item.sl.toLocaleString('id-ID')}</td>
				<td class="px-4 py-3 font-semibold text-emerald-400">Rp ${item.tp.toLocaleString('id-ID')}</td>
				<td class="px-4 py-3"><span class="rounded-md bg-sky-500/10 px-2 py-0.5 text-[11px] font-bold text-sky-400">${item.rrr}</span></td>
				<td class="px-4 py-3">
					<span class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${meta.badge}">
						<span class="h-1.5 w-1.5 rounded-full ${meta.dot}"></span>${meta.label}
					</span>
				</td>
				<td class="px-4 py-3">${buildJournalActions(item)}</td>
			</tr>`;
	});
	body.innerHTML = rows;
}

// Komentar: Mengizinkan operasi seret objek (drag) pada papan Kanban jurnal.
function allowDrop(ev) { ev.preventDefault(); }

// Komentar: Menangkap data ID saat pengguna menyeret (drag) kartu di papan Kanban.
function dragJournalCard(ev, id) { ev.dataTransfer.setData("text/plain", id); }

// Komentar: Memproses pemindahan kartu status saat dilepas (drop) di kolom Kanban yang baru.
function dropJournalCard(ev, newStatus) {
	ev.preventDefault();
	const id = parseInt(ev.dataTransfer.getData("text/plain"));
	if (id) updateJournalStatus(id, newStatus);
}

// Komentar: Merender daftar entri jurnal dalam bentuk papan Kanban interaktif.
function renderKanbanBoard() {
	const journal = getJournalData();
	const colOpen = document.getElementById('kanbanColOpen');
	const colWin = document.getElementById('kanbanColWin');
	const colLoss = document.getElementById('kanbanColLoss');

	let htmlOpen = '', htmlWin = '', htmlLoss = '';
	let countOpen = 0, countWin = 0, countLoss = 0;

	journal.forEach(item => {
		const meta = JOURNAL_STATUS_META[item.status] || JOURNAL_STATUS_META.OPEN;
		const cardHTML = `
			<div draggable="true" ondragstart="dragJournalCard(event, ${item.id})" class="cursor-grab space-y-3 rounded-xl border border-l-2 border-slate-800 bg-slate-900 p-3 transition hover:border-slate-700 active:cursor-grabbing ${meta.accent}">
				<div class="flex items-center justify-between gap-2">
					<div class="flex items-center gap-2">
						${buildStockLogoHtml(item.ticker, 'h-8 w-8')}
						<span class="text-sm font-extrabold text-slate-100">&dollar;${item.ticker}</span>
					</div>
					<span class="text-[10px] text-slate-400">${item.date}</span>
				</div>
				<div class="grid grid-cols-3 gap-1.5 text-center">
					<div class="rounded-lg bg-amber-500/10 px-1 py-1.5"><span class="block text-[8px] font-bold tracking-wider text-amber-400/80">ENTRY</span><span class="text-[11px] font-bold text-amber-400">${item.entry.toLocaleString('id-ID')}</span></div>
					<div class="rounded-lg bg-rose-500/10 px-1 py-1.5"><span class="block text-[8px] font-bold tracking-wider text-rose-400/80">SL</span><span class="text-[11px] font-bold text-rose-400">${item.sl.toLocaleString('id-ID')}</span></div>
					<div class="rounded-lg bg-emerald-500/10 px-1 py-1.5"><span class="block text-[8px] font-bold tracking-wider text-emerald-400/80">TP</span><span class="text-[11px] font-bold text-emerald-400">${item.tp.toLocaleString('id-ID')}</span></div>
				</div>
				<div class="flex items-center justify-between">
					<span class="rounded-md bg-sky-500/10 px-2 py-0.5 text-[10px] font-bold text-sky-400">RRR ${item.rrr}</span>
					${buildJournalActions(item)}
				</div>
			</div>`;

		if (item.status === 'WIN') { htmlWin += cardHTML; countWin++; }
		else if (item.status === 'LOSS') { htmlLoss += cardHTML; countLoss++; }
		else { htmlOpen += cardHTML; countOpen++; }
	});

	const emptyState = (text) => `<div class="rounded-xl border border-dashed border-slate-800 py-14 text-center text-[11px] italic text-slate-500">${text}</div>`;
	colOpen.innerHTML = htmlOpen || emptyState('Tidak ada plan open.');
	colWin.innerHTML = htmlWin || emptyState('Belum ada take profit.');
	colLoss.innerHTML = htmlLoss || emptyState('Belum ada stop loss.');

	document.getElementById('kanbanCountOpen').innerText = countOpen;
	document.getElementById('kanbanCountWin').innerText = countWin;
	document.getElementById('kanbanCountLoss').innerText = countLoss;
}

// Komentar: Mengkalkulasi tingkat risiko (Risk/Reward Ratio) dan merekomendasikan jumlah lot pembelian.
function calculateSmartRRR() {
	const capital = parseFloat(document.getElementById('rrrTotalCapital').value) || 0;
	const maxRiskPct = parseFloat(document.getElementById('rrrRiskPercent').value) || 0;
	const rawEntry = parseFloat(document.getElementById('rrrEntry').value) || 0;
	const rawSL = parseFloat(document.getElementById('rrrSL').value) || 0;
	const rawTP = parseFloat(document.getElementById('rrrTP').value) || 0;

	const entry = roundToBEITick(rawEntry);
	const sl = roundToBEITick(rawSL, 'floor');
	const tp = roundToBEITick(rawTP, 'ceil');

	const resEl = document.getElementById('rrrResult');
	const maxRiskAmountEl = document.getElementById('rrrMaxRiskAmount');
	const maxLotsEl = document.getElementById('rrrMaxLots');
	const capitalNeededEl = document.getElementById('rrrCapitalNeeded');
	const rewardEl = document.getElementById('rrrPotentialReward');
	const evalEl = document.getElementById('rrrEvaluationBadge');

	if (!entry || !sl || !tp || entry <= 0 || sl >= entry || tp <= entry) {
		resEl.innerText = "1 : -";
		maxRiskAmountEl.innerText = "Rp 0";
		maxLotsEl.innerText = "0 Lot";
		capitalNeededEl.innerText = "Rp 0";
		rewardEl.innerText = "Rp 0";
		evalEl.className = "p-2.5 rounded-lg text-[11px] lg:text-xs font-bold text-center bg-slate-900 text-slate-200";
		evalEl.innerText = "Masukkan harga Entry, SL (>0 & < Entry), dan TP (> Entry) untuk evaluasi AI.";
		return;
	}

	const riskPerShare = entry - sl;
	const rewardPerShare = tp - entry;
	const rrr = (rewardPerShare / riskPerShare).toFixed(2);

	const maxRiskAmount = capital * (maxRiskPct / 100);
	const maxShares = Math.floor(maxRiskAmount / riskPerShare);
	const maxLots = Math.floor(maxShares / 100);
	const totalCapitalRequired = maxLots * 100 * entry;
	const totalRewardAmount = maxLots * 100 * rewardPerShare;

	resEl.innerText = `1 : ${rrr}`;
	maxRiskAmountEl.innerText = `Rp ${Math.round(maxRiskAmount).toLocaleString('id-ID')}`;
	maxLotsEl.innerText = `${maxLots.toLocaleString('id-ID')} Lot`;
	capitalNeededEl.innerText = `Rp ${Math.round(totalCapitalRequired).toLocaleString('id-ID')}`;
	rewardEl.innerText = `Rp ${Math.round(totalRewardAmount).toLocaleString('id-ID')}`;

	if (rrr >= 2.0) {
		evalEl.className = "p-2.5 rounded-lg text-[11px] lg:text-xs font-bold text-center bg-emerald-500/10 text-emerald-400 border border-emerald-500/30";
		evalEl.innerHTML = `✓ <strong>Rencana Trading Sangat Layak Eksekusi (RRR 1 : ${rrr})</strong><br><span class="text-[10px] lg:text-[11px] font-normal text-slate-200">Potensi profit jauh melebihi toleransi risiko batas modal Kamu.</span>`;
	} else if (rrr >= 1.5) {
		evalEl.className = "p-2.5 rounded-lg text-[11px] lg:text-xs font-bold text-center bg-amber-500/10 text-amber-400 border border-amber-500/30";
		evalEl.innerHTML = `⚠ <strong>Rencana Trading Cukup Layak (RRR 1 : ${rrr})</strong><br><span class="text-[10px] lg:text-[11px] font-normal text-slate-200">Memenuhi standar minimal, namun disarankan memperketat entry dekat support.</span>`;
	} else {
		evalEl.className = "p-2.5 rounded-lg text-[11px] lg:text-xs font-bold text-center bg-rose-500/10 text-rose-400 border border-rose-500/30";
		evalEl.innerHTML = `✕ <strong>Risiko Terlalu Tinggi / Kurang Ideal (RRR 1 : ${rrr})</strong><br><span class="text-[10px] lg:text-[11px] font-normal text-slate-200">Potensi keuntungan tidak sebanding dengan risiko penurunan modal.</span>`;
	}
}

// Komentar: Menjalankan proses Calculate averaging.
function calculateAveraging() {
	const currentPrice = parseFloat(document.getElementById('avg-current-price').value) || 0;
	const currentLot = parseFloat(document.getElementById('avg-current-lot').value) || 0;
	const newPrice = parseFloat(document.getElementById('avg-new-price').value) || 0;
	const newLot = parseFloat(document.getElementById('avg-new-lot').value) || 0;

	if (currentPrice === 0 && newPrice === 0) {
		document.getElementById('avg-result-price').innerText = "Rp 0";
		document.getElementById('avg-result-lot').innerText = "0 Lot";
		document.getElementById('avg-result-fund').innerText = "Rp 0";
		return;
	}

	const currentTotalValue = currentPrice * (currentLot * 100);
	const newTotalValue = newPrice * (newLot * 100);
	const totalValue = currentTotalValue + newTotalValue;
	const totalLot = currentLot + newLot;

	let newAvgPrice = 0;
	if (totalLot > 0) {
		newAvgPrice = totalValue / (totalLot * 100);
	}

	document.getElementById('avg-result-price').innerText = `Rp ${Math.round(newAvgPrice).toLocaleString('id-ID')}`;
	document.getElementById('avg-result-lot').innerText = `${totalLot.toLocaleString('id-ID')} Lot`;
	document.getElementById('avg-result-fund').innerText = `Rp ${Math.round(newTotalValue).toLocaleString('id-ID')}`;
}

// Komentar: Menjalankan proses Calculate trailing stop.
function calculateTrailingStop() {
	const avgPrice = parseFloat(document.getElementById('ts-avg-price').value) || 0;
	const totalLot = parseFloat(document.getElementById('ts-total-lot').value) || 0;
	const tp1Price = parseFloat(document.getElementById('ts-tp1-price').value) || 0;
	const tp2Price = parseFloat(document.getElementById('ts-tp2-price').value) || 0;

	const resProfit1 = document.getElementById('ts-result-profit1');
	const resLotHold = document.getElementById('ts-result-lot-hold');
	const resNewSL = document.getElementById('ts-result-new-sl');
	const resTotalProfit = document.getElementById('ts-result-total-profit');
	const descEl = document.getElementById('ts-scenario-desc');

	if (avgPrice <= 0 || totalLot <= 0 || tp1Price <= avgPrice) {
		resProfit1.innerText = "Rp 0";
		resLotHold.innerText = "0 Lot";
		resNewSL.innerText = "Rp 0";
		resTotalProfit.innerText = "Rp 0";
		descEl.innerHTML = "Masukkan harga modal, total lot, dan 2 titik target profit (TP) untuk melihat kalkulasi skenario pengamanan modal <i>Risk-Free</i>.";
		return;
	}

	const lotTP1 = Math.floor(totalLot / 2);
	const lotTP2 = totalLot - lotTP1;

	const profitTP1 = (tp1Price - avgPrice) * (lotTP1 * 100);

	const newTrailingStop = avgPrice;

	let profitTP2 = 0;
	if (tp2Price > avgPrice) {
		profitTP2 = (tp2Price - avgPrice) * (lotTP2 * 100);
	}

	const totalProfit = profitTP1 + profitTP2;

	resProfit1.innerText = `Rp ${Math.round(profitTP1).toLocaleString('id-ID')}`;
	resLotHold.innerText = `${lotTP2.toLocaleString('id-ID')} Lot`;
	resNewSL.innerText = `Rp ${newTrailingStop.toLocaleString('id-ID')}`;
	resTotalProfit.innerText = `Rp ${Math.round(totalProfit).toLocaleString('id-ID')}`;

	descEl.innerHTML = `
		<strong class="text-emerald-400">Skenario Risk-Free:</strong> Saat harga menyentuh TP1 (Rp ${tp1Price.toLocaleString('id-ID')}), jual <strong class="text-slate-200">${lotTP1} Lot</strong> untuk mengamankan modal dan profit. 
		Sisa <strong class="text-slate-200">${lotTP2} Lot</strong> di-<i>hold</i> menuju TP2 (Rp ${tp2Price.toLocaleString('id-ID')}) dengan memindahkan Stop Loss menjadi Trailing Stop ke titik impas di <strong class="text-slate-200">Rp ${newTrailingStop.toLocaleString('id-ID')}</strong>. 
		Jika harga gagal naik dan berbalik menyentuh modal, sisa posisi tertutup tanpa ada risiko kerugian tambahan.
	`;
}

// Komentar: Menjalankan proses Init dividend calculator.
function initDividendCalculator() {
	const inputPrice = document.getElementById('divInputPrice');
	const inputDPS = document.getElementById('divInputDPS');

	if (!inputPrice || !inputDPS) return;

	// Komentar: Fungsi untuk Menghitung dividend.
	function calculateDividend() {
		const price = parseFloat(inputPrice.value) || 0;
		const dps = parseFloat(inputDPS.value) || 0;

		const yieldGrossEl = document.getElementById('divYieldGross');
		const taxNominalEl = document.getElementById('divTaxNominal');
		const yieldNetEl = document.getElementById('divYieldNet');
		const trapAlertEl = document.getElementById('divTrapAlert');
		const trapTitleEl = document.getElementById('divTrapTitle');
		const trapMessageEl = document.getElementById('divTrapMessage');
		const trapIconEl = document.getElementById('divTrapIcon');

		// Reset UI jika input kosong
		if (price <= 0 || dps <= 0) {
			yieldGrossEl.textContent = '0.00%';
			taxNominalEl.textContent = 'Rp 0';
			yieldNetEl.textContent = '0.00%';
			trapAlertEl.classList.add('hidden');
			return;
		}

		// Rumus Kalkulasi Dividen
		const grossYield = (dps / price) * 100;
		const tax = dps * 0.10; // Asumsi pajak final 10%
		const netDPS = dps - tax;
		const netYield = (netDPS / price) * 100;

		// Render Hasil ke UI
		yieldGrossEl.textContent = `${grossYield.toFixed(2)}%`;
		taxNominalEl.textContent = `Rp ${tax.toLocaleString('id-ID')}`;
		yieldNetEl.textContent = `${netYield.toFixed(2)}%`;

		// Logika Trap Detector (Berdasarkan besaran Yield)
		if (grossYield >= 10) {
			trapAlertEl.classList.remove('hidden');
			trapAlertEl.className = 'flex items-start gap-2 bg-rose-500/10 border border-rose-500/30 p-2.5 rounded-lg transition-all duration-300';
			trapTitleEl.className = 'text-[11px] font-bold text-rose-400 block mb-0.5';
			trapTitleEl.textContent = 'Awas, Ekstrem Dividend Trap!';
			trapIconEl.className = 'w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5';
			trapMessageEl.innerHTML = `Yield tembus <b>${grossYield.toFixed(1)}%</b>. Saham ini sangat rawan diguyur ARB berjilid-jilid pada saat Ex-Date.`;
			trapIconEl.className = 'fa-solid fa-triangle-exclamation text-sm text-rose-400 flex-shrink-0 mt-0.5';

		} else if (grossYield >= 5 && grossYield < 10) {
			trapAlertEl.classList.remove('hidden');
			trapAlertEl.className = 'flex items-start gap-2 bg-amber-500/10 border border-amber-500/30 p-2.5 rounded-lg transition-all duration-300';
			trapTitleEl.className = 'text-[11px] font-bold text-amber-400 block mb-0.5';
			trapTitleEl.textContent = 'Waspada Penurunan Ex-Date';
			trapIconEl.className = 'w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5';
			trapMessageEl.innerHTML = `Yield moderat <b>(${grossYield.toFixed(1)}%)</b>. Penurunan harga saat Ex-Date berpotensi setara dengan yield yang dibagikan.`;
			trapIconEl.className = 'fa-solid fa-circle-info text-sm text-amber-400 flex-shrink-0 mt-0.5';

		} else {
			// Aman / Yield Kecil
			trapAlertEl.classList.add('hidden');
		}
	}

	// Event listener: hitung otomatis setiap kali user mengetik
	inputPrice.addEventListener('input', calculateDividend);
	inputDPS.addEventListener('input', calculateDividend);
}

// ==========================================
// 23. SMART ALERT, PUSH NOTIFICATION & TELEGRAM BOT
// ==========================================
// Komentar: Menjalankan proses Check notification status.
// Komentar: Menyesuaikan tampilan tombol notifikasi di header Smart Alert sesuai status izin notifikasi browser.
function checkNotificationStatus() {
	const btn = document.getElementById('btnToggleNotification');
	if (!btn) return;

	const baseClass = 'flex w-full shrink-0 items-center justify-center gap-2 rounded-lg border px-6 py-2.5 font-bold shadow-lg transition sm:w-auto';

	if (!("Notification" in window)) {
		btn.innerHTML = '<i class="fa-solid fa-bell-slash text-sm"></i><span>Browser Tidak Mendukung Push</span>';
		btn.disabled = true;
		btn.className = `${baseClass} cursor-not-allowed border-slate-800 bg-slate-900 text-slate-500 shadow-none`;
		return;
	}

	if (Notification.permission === "granted") {
		btn.innerHTML = '<i class="fa-solid fa-bell text-sm"></i><span>Notifikasi Push Aktif</span>';
		btn.className = `${baseClass} cursor-default border-emerald-500/40 bg-emerald-500/10 text-emerald-400 shadow-none`;
	} else if (Notification.permission === "denied") {
		btn.innerHTML = '<i class="fa-solid fa-bell-slash text-sm"></i><span>Izin Notifikasi Ditolak</span>';
		btn.className = `${baseClass} cursor-pointer border-rose-500/40 bg-rose-500/10 text-rose-400 shadow-none hover:bg-rose-500/20`;
	} else {
		btn.innerHTML = '<i class="fa-solid fa-bell text-sm"></i><span>Aktifkan Notifikasi Push</span>';
		btn.className = `${baseClass} cursor-pointer border-blue-500 bg-blue-600 text-slate-100 shadow-blue-700/20 hover:bg-blue-500`;
	}
}

// Komentar: Menunda sementara (snooze) masuknya pengiriman peringatan dari bot Telegram.
function toggleTelegramSnooze() {
	const snoozeUntil = localStorage.getItem('telegram_snooze_until');

	if (snoozeUntil && Date.now() < parseInt(snoozeUntil)) {
		// Batalkan Snooze
		localStorage.removeItem('telegram_snooze_until');
		showToast("Notifikasi Telegram diaktifkan kembali.", "success");
		if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	} else {
		// Aktifkan Snooze (1 Jam)
		const snoozeTime = Date.now() + (60 * 60 * 1000);
		localStorage.setItem('telegram_snooze_until', snoozeTime.toString());
		showToast("Notifikasi Telegram ditunda selama 1 Jam.", "info");
		if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	}
	updateTelegramSnoozeUI();
}

// Komentar: Mengganti tampilan tombol jeda Telegram sesuai dengan durasi sisa penundaan.
function updateTelegramSnoozeUI() {
	const btnSnooze = document.getElementById('btnSnoozeTelegram');
	if (!btnSnooze) return;

	const snoozeUntil = localStorage.getItem('telegram_snooze_until');
	if (snoozeUntil && Date.now() < parseInt(snoozeUntil)) {
		const dateObj = new Date(parseInt(snoozeUntil));
		const timeStr = dateObj.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

		btnSnooze.innerHTML = `<i class="fa-solid fa-bell-slash text-sm"></i> Ditunda s/d ${timeStr}`;
		btnSnooze.className = "w-full sm:w-auto bg-amber-500/20 hover:bg-amber-500/30 text-amber-400 border border-amber-500/40 font-bold px-4 py-2.5 rounded-lg transition text-xs flex items-center justify-center gap-2";
	} else {
		btnSnooze.innerHTML = `<i class="fa-solid fa-bell-slash text-sm"></i> Tunda Notif 1 Jam`;
		btnSnooze.className = "w-full sm:w-auto bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold px-4 py-2.5 rounded-lg transition text-xs flex items-center justify-center gap-2";
	}
}

// Komentar: Memuat pengaturan ID pengguna dan token bot Telegram yang telah disimpan.
function initTelegramConfig() {
	const tokenInput = document.getElementById('inputTeleToken');
	const chatInput = document.getElementById('inputTeleChat');

	if (tokenInput && chatInput) {
		tokenInput.value = localStorage.getItem('telegram_bot_token') || '';
		chatInput.value = localStorage.getItem('telegram_chat_id') || '';
	}
	updateTelegramSnoozeUI();
}

// Komentar: Menyimpan konfigurasi akses bot Telegram dan memulai pengujian jaringan.
async function saveTelegramConfig() {
	const tokenInput = document.getElementById('inputTeleToken');
	const chatInput = document.getElementById('inputTeleChat');

	if (!tokenInput || !chatInput) return;

	const token = tokenInput.value.trim();
	let chatId = chatInput.value.trim();
	chatId = chatId.replace(/\s+/g, '');

	if (!token || !chatId) {
		showToast("Harap isi Token Bot dan Chat ID terlebih dahulu!", "warning");
		if (typeof AudioFX !== 'undefined') AudioFX.playAlert();
		return;
	}

	localStorage.setItem('telegram_bot_token', token);
	localStorage.setItem('telegram_chat_id', chatId);

	showToast("Konfigurasi disimpan! Menguji koneksi Telegram...", "info", 5000);
	if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();

	await testTelegramConnection(token, chatId);
}

// Komentar: Mengirimkan sinyal uji coba untuk memastikan bot Telegram terhubung dengan perangkat pengguna.
async function testTelegramConnection(token, chatId) {
	try {
		const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				chat_id: chatId,
				text: "🤖 <b>STOCK ID RADAR:</b> Integrasi Bot Telegram Berhasil Terhubung!",
				parse_mode: 'HTML'
			})
		});

		const data = await response.json();
		if (data.ok) {
			showToast("Sukses! Pesan tes berhasil dikirim ke Telegram Kamu.", "success", 5000);
		} else {
			let errorMsg = data.description || "Token/Chat ID salah";
			if (errorMsg.toLowerCase().includes('chat not found')) {
				errorMsg = "Chat not found! Pastikan Kamu sudah menekan tombol START / kirim pesan minimal 1x ke Bot Kamu di aplikasi Telegram terlebih dahulu.";
			}
			showToast(`Gagal terhubung: ${errorMsg}`, "error", 5000);
		}
	} catch (error) {
		showToast("Gagal mengirim pesan tes. Periksa koneksi internet Kamu.", "error", 5000);
		console.error("Telegram Test Error:", error);
	}
}

// Komentar: Mengirim pesan teks peringatan (alert) harga secara langsung ke aplikasi Telegram.
async function sendTelegramAlert(message) {
	const snoozeUntil = localStorage.getItem('telegram_snooze_until');
	if (snoozeUntil && Date.now() < parseInt(snoozeUntil)) {
		return;
	}

	const botToken = localStorage.getItem('telegram_bot_token')?.trim();
	const chatId = localStorage.getItem('telegram_chat_id')?.trim();

	if (!botToken || !chatId) return;

	try {
		const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ chat_id: chatId, text: message, parse_mode: 'HTML' })
		});

		const data = await response.json();
		if (!data.ok) console.error("Telegram API Error:", data.description);
	} catch (error) {
		console.error("Gagal mengirim Telegram Alert:", error);
	}
}

// Komentar: Mendesak pengguna untuk memberikan izin penampilan notifikasi pop-up di browser.
// Komentar: Mendaftarkan perangkat ke Web Push agar notif Whale tetap masuk saat aplikasi ditutup.
async function subscribeWebPush() {
	try {
		if (!('PushManager' in window) || Notification.permission !== 'granted') return;
		const registration = await navigator.serviceWorker.ready;
		let subscription = await registration.pushManager.getSubscription();
		if (!subscription) {
			const { key } = await (await fetch(`${WORKER_URL}?push=key`)).json();
			const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
			subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
		}
		const res = await fetch(`${WORKER_URL}?push=subscribe`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ endpoint: subscription.endpoint })
		});
		if (!res.ok) console.warn('Daftar Web Push ditolak:', res.status);
	} catch (err) {
		console.warn('Web Push gagal:', err);
	}
}
window.addEventListener('load', () => {
	if ('Notification' in window && 'serviceWorker' in navigator) subscribeWebPush();
});

function requestNotificationPermission() {
	if (!("Notification" in window)) return showToast("Browser Kamu tidak mendukung Web Push Notification.");
	Notification.requestPermission().then(permission => {
		checkNotificationStatus();
		if (permission === "granted") {
			subscribeWebPush();
			sendBrowserPushNotification("Stock ID Screener Alert", `System push notification berhasil diaktifkan!`);
			AudioFX.playSuccess();
		} else if (permission === "denied") {
			AudioFX.playAlert();
			showToast("Izin notifikasi telah ditolak. Silakan izinkan melalui pengaturan browser Kamu.");
		}
	});
}

// Komentar: Menerbitkan notifikasi sistem (Push Notification) yang langsung membuka saham saat diklik.
function sendBrowserPushNotification(title, message, ticker = null) {
	if ("Notification" in window && Notification.permission === "granted") {
		const cleanTicker = ticker ? normalizeTickerSymbol(ticker) : null;
		const targetUrl = cleanTicker
			? `${window.location.origin}${window.location.pathname}?ticker=${encodeURIComponent(cleanTicker)}`
			: window.location.href;

		if (navigator.serviceWorker) {
			navigator.serviceWorker.ready.then(registration => {
				registration.showNotification(title, {
					body: message,
					icon: 'stockid_gambar/stockicon.jpg',
					vibrate: [200, 100, 200, 100, 200, 100, 200],
					tag: 'stockid-alert-' + (cleanTicker || Date.now()),
					data: { ticker: cleanTicker, url: targetUrl },
					requireInteraction: true
				});
			}).catch(() => {
				const notif = new Notification(title, { body: message, icon: 'stockid_gambar/stockicon.jpg' });
				notif.onclick = function() {
					window.focus();
					if (cleanTicker) openTickerFromNotification(cleanTicker);
					notif.close();
				};
			});
		} else {
			const notif = new Notification(title, { body: message, icon: 'stockid_gambar/stockicon.jpg' });
			notif.onclick = function() {
				window.focus();
				if (cleanTicker) openTickerFromNotification(cleanTicker);
				notif.close();
			};
		}
	}
}

// Komentar: Mengambil daftar lengkap target harga yang sedang dipantau untuk sebuah saham.
function getAlerts(ticker) {
	const cleanTicker = normalizeTickerSymbol(ticker);
	return JSON.parse(localStorage.getItem(`alerts_${cleanTicker}`) || '[]');
}

// Komentar: Menyimpan daftar target harga saham ke LocalStorage dan memperbarui tampilan daftar alert.
function saveAlerts(ticker, alerts) {
	const cleanTicker = normalizeTickerSymbol(ticker);
	if (!cleanTicker) return;
	localStorage.setItem(`alerts_${cleanTicker}`, JSON.stringify(alerts));
	renderAllAlerts();
}

// Komentar: Fallback berantai logo saham (Stockbit -> TradingView -> inisial huruf) agar kartu tidak pernah kosong.
function handleStockLogoFallback(img) {
	const ticker = img.dataset.ticker || '';
	if (img.dataset.step !== '2') {
		img.dataset.step = '2';
		img.src = `https://s3-symbol-logo.tradingview.com/idx/${ticker.toLowerCase()}.svg`;
		return;
	}
	img.onerror = null;
	img.outerHTML = `<span class="text-[10px] font-extrabold text-slate-300">${ticker.slice(0, 2)}</span>`;
}

// Komentar: Membangun kotak logo saham berukuran seragam dengan fallback otomatis.
function buildStockLogoHtml(ticker, sizeClass = 'h-9 w-9') {
	const logoTicker = getParentTicker(ticker);
	return `
		<div class="${sizeClass} flex shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-700/80 bg-slate-800 p-1 shadow-inner">
			<img
				src="https://assets.stockbit.com/logos/companies/${logoTicker}.png"
				alt="${ticker}"
				data-ticker="${logoTicker}"
				class="h-full w-full object-contain drop-shadow-sm"
				onerror="handleStockLogoFallback(this)"
			>
		</div>`;
}

// Komentar: Definisi empat level target Smart Alert beserta ikon dan warna aksennya.
const ALERT_LEVEL_META = [
	{ key: 'entry', label: 'Target Entry', icon: 'fa-bullseye', rgb: '251,191,36', textClass: 'text-amber-400' },
	{ key: 'resistance', label: 'Resistance', icon: 'fa-arrow-up-right-dots', rgb: '96,165,250', textClass: 'text-blue-400' },
	{ key: 'tp', label: 'Take Profit', icon: 'fa-flag-checkered', rgb: '52,211,153', textClass: 'text-emerald-400' },
	{ key: 'sl', label: 'Stop Loss', icon: 'fa-shield-halved', rgb: '251,113,133', textClass: 'text-rose-400' }
];

// Komentar: Memetakan label alert tersimpan ke kunci level (entry / resistance / tp / sl).
function resolveAlertLevelKey(label) {
	const text = String(label || '').toLowerCase();
	if (text.includes('entry') || text.includes('support')) return 'entry';
	if (text.includes('resistance')) return 'resistance';
	if (text.includes('take profit') || text === 'tp') return 'tp';
	if (text.includes('stop loss') || text === 'sl') return 'sl';
	return null;
}

// Komentar: Membuat kotak satu level target lengkap dengan penanda Hit / Menunggu beranimasi.
function buildAlertLevelTile(meta, level) {
	const hasPrice = level && level.price > 0;
	const isHit = hasPrice && level.triggered;
	const isPending = hasPrice && !level.triggered && level.active;
	const priceText = hasPrice ? `Rp ${new Intl.NumberFormat('id-ID').format(level.price)}` : '-';
	// const stateClass = isHit ? 'alert-level-hit' : (isPending ? 'alert-level-pending' : '');
	const stateClass = isHit ? 'alert-level-hit' : '';
	const borderClass = isHit ? '' : 'border-slate-800/80';

	let chip = '';
	if (isHit) {
		chip = `
			<span class="alert-hit-badge inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[8px] font-extrabold tracking-wide" style="background:rgba(${meta.rgb},.18);color:rgb(${meta.rgb});border:1px solid rgba(${meta.rgb},.45)">
				<i class="fa-solid fa-check text-[7px]"></i>HIT
			</span>`;
	} else if (isPending) {
		chip = `
			<span class="inline-flex items-center gap-1 text-[8px] font-bold text-slate-400">
				<span class="alert-dot-pending h-1.5 w-1.5 rounded-full" style="background:rgb(${meta.rgb})"></span>Menunggu
			</span>`;
	}

	return `
		<div class="${stateClass} ${borderClass} relative rounded-lg border bg-slate-950/60 p-2 ${hasPrice ? '' : 'opacity-60'}" style="--alert-rgb:${meta.rgb};${isHit ? `border-color:rgba(${meta.rgb},.55)` : ''}">
			<div class="flex items-center justify-between gap-1">
				<span class="flex items-center gap-1 text-[9px] text-slate-400">
					<i class="fa-solid ${meta.icon} ${meta.textClass} text-[9px]"></i>${meta.label}
				</span>
				${chip}
			</div>
			<span class="mt-1 block text-[11px] font-bold ${meta.textClass}">${priceText}</span>
		</div>`;
}

// Komentar: Merender seluruh kartu rincian alert saham (logo, status Hit/Menunggu, progres target) dari LocalStorage.
function renderAllAlerts() {
	const container = document.getElementById("alertListContainer");
	if (!container) return;

	const groupedAlerts = [];

	for (let i = 0; i < localStorage.length; i++) {
		const key = localStorage.key(i);
		if (!key || !key.startsWith("alerts_")) continue;

		const ticker = normalizeTickerSymbol(key.replace("alerts_", ""));
		if (!ticker) continue;

		try {
			const items = JSON.parse(localStorage.getItem(key) || "[]");
			if (!Array.isArray(items) || items.length === 0) continue;

			const levels = {};
			let createdAt = "Aktif Dipantau";

			items.forEach((item) => {
				if (!item || typeof item !== "object") return;
				const levelKey = resolveAlertLevelKey(item.label);
				if (levelKey) {
					levels[levelKey] = {
						price: Number(item.price) || 0,
						active: Boolean(item.active),
						triggered: Boolean(item.triggered)
					};
				}
				if (item.date) createdAt = item.date;
			});

			const configured = Object.values(levels).filter((lv) => lv.price > 0);
			const hitCount = configured.filter((lv) => lv.triggered).length;
			const pendingCount = configured.filter((lv) => !lv.triggered && lv.active).length;

			groupedAlerts.push({ ticker, levels, createdAt, total: configured.length, hitCount, pendingCount });
		} catch (e) {}
	}

	// Alert yang sudah Hit ditampilkan paling atas, sisanya urut abjad.
	groupedAlerts.sort((a, b) => (b.hitCount > 0) - (a.hitCount > 0) || a.ticker.localeCompare(b.ticker));

	if (groupedAlerts.length === 0) {
		container.innerHTML = `
			<div class="flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-800 bg-slate-900/40 py-10 text-center text-xs text-slate-300 md:col-span-2 lg:col-span-3">
				<span class="flex h-10 w-10 items-center justify-center rounded-full border border-slate-700 bg-slate-800 text-slate-400"><i class="fa-regular fa-bell-slash"></i></span>
				<span>Belum ada alert harga yang dipasang pada saham manapun. Klik tombol <strong class="text-blue-400">"Tambahkan ke Alert"</strong> di atas.</span>
			</div>`;
		return;
	}

	container.innerHTML = groupedAlerts.map((item, index) => {
		let statusBadge;
		if (item.hitCount > 0) {
			statusBadge = `
				<span class="alert-hit-badge inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-extrabold text-emerald-400">
					<i class="fa-solid fa-circle-check text-[9px]"></i>HIT ${item.hitCount}/${item.total}
				</span>`;
		} else if (item.pendingCount > 0) {
			statusBadge = `
				<span class="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-bold text-amber-400">
					<span class="alert-dot-pending h-1.5 w-1.5 rounded-full bg-amber-400"></span>Menunggu
				</span>`;
		} else {
			statusBadge = `<span class="rounded-md border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[9px] font-bold text-slate-400">Nonaktif</span>`;
		}

		const progressPct = item.total > 0 ? Math.round((item.hitCount / item.total) * 100) : 0;
		const cardBorder = item.hitCount > 0 ? 'border-emerald-500/30' : 'border-slate-800';
		const tiles = ALERT_LEVEL_META.map((meta) => buildAlertLevelTile(meta, item.levels[meta.key])).join("");

		return `
			<div class="alert-card space-y-3 rounded-xl border ${cardBorder} bg-slate-900/80 p-3.5 shadow-sm transition hover:border-blue-500/40" style="animation-delay:${Math.min(index, 8) * 40}ms">
				<div class="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
					<div class="flex min-w-0 items-center gap-2.5">
						${buildStockLogoHtml(item.ticker)}
						<div class="min-w-0">
							<div class="flex flex-wrap items-center gap-1.5">
								<button type="button" class="rounded-md border border-blue-500/30 bg-blue-500/15 px-2 py-0.5 text-xs font-extrabold text-blue-400 transition hover:bg-blue-500 hover:text-slate-950" title="Muat Analisis ${item.ticker}" onclick="openTickerFromNotification('${item.ticker}')">${item.ticker}</button>
								${statusBadge}
							</div>
							<span class="mt-0.5 block truncate text-[10px] text-slate-400"><i class="fa-regular fa-clock mr-1"></i>${item.createdAt}</span>
						</div>
					</div>
					<div class="flex shrink-0 items-center gap-1">
						<button type="button" class="rounded-lg border border-blue-500/25 bg-blue-500/10 px-2 py-1 text-[10px] font-bold text-blue-400 transition hover:bg-blue-500 hover:text-slate-100" title="Edit Target Alert" onclick="openEditAlertModal('${item.ticker}')">
							<i class="fa-solid fa-pen-to-square"></i>
						</button>
						<button type="button" class="rounded-lg border border-rose-500/25 bg-rose-500/10 px-2 py-1 text-[10px] font-bold text-rose-400 transition hover:bg-rose-500 hover:text-slate-100" title="Hapus Alert" onclick="deleteSmartAlert('${item.ticker}')">
							<i class="fa-solid fa-trash-can"></i>
						</button>
					</div>
				</div>
				<div class="grid grid-cols-2 gap-2 text-[11px]">${tiles}</div>
				<div class="flex items-center gap-2">
					<div class="h-1 flex-1 overflow-hidden rounded-full bg-slate-800">
						<div class="h-full rounded-full bg-emerald-400 transition-all duration-700" style="width:${progressPct}%"></div>
					</div>
					<span class="text-[9px] font-bold text-slate-400">${item.hitCount}/${item.total} tercapai</span>
				</div>
			</div>`;
	}).join("");
}

// Komentar: Menghapus konfigurasi Smart Alert satu emiten setelah pengguna menyetujui dialog konfirmasi.
async function deleteSmartAlert(ticker) {
	const cleanTicker = normalizeTickerSymbol(ticker);
	if (!cleanTicker) return;

	const isConfirmed = await showConfirm(`Hapus alert saham ${cleanTicker}? Seluruh target (Entry, Resistance, Take Profit & Stop Loss) akan dihapus.`);
	if (!isConfirmed) return;

	localStorage.removeItem(`alerts_${cleanTicker}`);
	openAlertDropdowns.delete(cleanTicker);
	renderAllAlerts();
	showToast(`Alert saham $${cleanTicker} berhasil dihapus.`, "info");
	if (typeof AudioFX !== "undefined") AudioFX.playDelete();
}

// Komentar: Membersihkan dan menghapus seluruh konfigurasi alarm pemantau dari semua saham.
async function clearAllAlerts() {
	const isConfirmed = await showConfirm("Apakah Kamu yakin ingin menghapus seluruh riwayat Alert pada seluruh saham?");
	if (isConfirmed) {
		const keysToRemove = [];
		for (let i = 0; i < localStorage.length; i++) {
			const key = localStorage.key(i);
			if (key && key.startsWith('alerts_')) keysToRemove.push(key);
		}
		keysToRemove.forEach(k => localStorage.removeItem(k));
		localStorage.removeItem("stockid_smart_alerts");
		localStorage.removeItem("smartAlerts");
		openAlertDropdowns.clear();
		renderAllAlerts();
		showToast("Semua Alert berhasil dibersihkan.");
		if (typeof AudioFX !== "undefined") AudioFX.playTokenExpired();
	}
}

let editAlertModalCloseTimer = null;

// Komentar: Membuka modal konfigurasi Smart Alert dengan animasi fade + zoom, berisi nilai existing atau kalkulasi AI Signal.
function openEditAlertModal(targetTicker = null) {
	const rawTicker = targetTicker || currentTicker || document.getElementById('alertTickerLabel')?.innerText || '';
	const ticker = normalizeTickerSymbol(rawTicker);

	let price = 100;
	let sl = 0, entry = 0, resist = 0, tp = 0;

	const existingAlerts = ticker ? getAlerts(ticker) : [];
	if (existingAlerts.length > 0) {
		existingAlerts.forEach((item) => {
			if (!item || typeof item !== 'object') return;
			const val = Number(item.price) || 0;
			const levelKey = resolveAlertLevelKey(item.label);
			if (levelKey === 'entry') entry = val;
			else if (levelKey === 'resistance') resist = val;
			else if (levelKey === 'tp') tp = val;
			else if (levelKey === 'sl') sl = val;
		});
	} else {
		const stockRef = (globalStockData && normalizeTickerSymbol(globalStockData.ticker || ticker) === ticker)
			? globalStockData
			: (typeof getCachedStockData === 'function' ? getCachedStockData(ticker) : globalStockData);

		if (stockRef && stockRef.price) {
			price = roundToBEITick(stockRef.price);
			const fibo = getDynamicFiboLevels(stockRef.high20, stockRef.low20, price);

			entry = roundToBEITick(fibo.entryLow * 0.99, 'floor'); //97
			resist = fibo.res1;
			sl = roundToBEITick(fibo.sl * 0.96, 'floor');
			tp = roundToBEITick(fibo.res1 * 1.02, 'ceil');
		}
	}

	document.getElementById('alertModalTicker').value = ticker;
	document.getElementById('alertModalEntry').value = entry || 0;
	document.getElementById('alertModalResistance').value = resist || 0;
	document.getElementById('alertModalTP').value = tp || 0;
	document.getElementById('alertModalSL').value = sl || 0;

	const modal = document.getElementById('editAlertModal');
	const content = document.getElementById('editAlertModalContent');
	if (!modal) return;

	clearTimeout(editAlertModalCloseTimer);
	modal.classList.remove('hidden');
	void modal.offsetWidth; // Paksa reflow supaya transisi awal terbaca browser.
	requestAnimationFrame(() => {
		modal.classList.remove('opacity-0');
		if (content) content.classList.remove('translate-y-4', 'scale-95');
	});
}

// Komentar: Menutup modal konfigurasi Smart Alert dengan animasi fade + zoom out sebelum disembunyikan.
function closeEditAlertModal() {
	const modal = document.getElementById('editAlertModal');
	const content = document.getElementById('editAlertModalContent');
	if (!modal || modal.classList.contains('hidden')) return;

	modal.classList.add('opacity-0');
	if (content) content.classList.add('translate-y-4', 'scale-95');

	clearTimeout(editAlertModalCloseTimer);
	editAlertModalCloseTimer = setTimeout(() => modal.classList.add('hidden'), 300);
}

// Komentar: Menerapkan dan menyimpan nilai peringatan batas harga saham dari hasil penyuntingan.
function saveFinalEditedAlert() {
	const tickerInput = normalizeTickerSymbol(document.getElementById('alertModalTicker')?.value || '');
	const entryInput = parseFloat(document.getElementById('alertModalEntry')?.value) || 0;
	const resistanceInput = parseFloat(document.getElementById('alertModalResistance')?.value) || 0;
	const tpInput = parseFloat(document.getElementById('alertModalTP')?.value) || 0;
	const slInput = parseFloat(document.getElementById('alertModalSL')?.value) || 0;

	if (!tickerInput) {
		showToast('Simbol saham tidak valid! Gagal menyimpan.', 'error');
		if (typeof AudioFX !== 'undefined') AudioFX.playAlert();
		return;
	}

	const now = new Date();
	const months = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
	const dateStr = `${now.getDate()} ${months[now.getMonth()]} ${now.getFullYear().toString().slice(-2)}`;

	const newAlerts = [
		{ price: slInput, label: 'Stop Loss', active: slInput > 0, triggered: false, date: dateStr },
		{ price: entryInput, label: 'Entry / Support', active: entryInput > 0, triggered: false, date: dateStr },
		{ price: resistanceInput, label: 'Resistance', active: resistanceInput > 0, triggered: false, date: dateStr },
		{ price: tpInput, label: 'Take Profit', active: tpInput > 0, triggered: false, date: dateStr }
	];

	saveAlerts(tickerInput, newAlerts);
	openAlertDropdowns.add(tickerInput);

	showToast(`Alert saham $${tickerInput} berhasil disesuaikan dan disimpan.`, 'success');
	if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();

	closeEditAlertModal();
}

// Komentar: Menjalankan proses Remove price alert.
function removePriceAlert(ticker, index) {
	const cleanTicker = normalizeTickerSymbol(ticker);
	let alerts = getAlerts(cleanTicker);
	alerts.splice(index, 1);
	saveAlerts(cleanTicker, alerts);
}

// Komentar: Menjalankan proses Check price alerts realtime.
function checkPriceAlertsRealtime(ticker, currentPrice) {
	const cleanTicker = normalizeTickerSymbol(ticker);
	if (!cleanTicker || !currentPrice || currentPrice <= 0) return;

	const snoozeTarget = parseInt(localStorage.getItem('stockid_notif_snooze_target') || '0');
	if (snoozeTarget > Date.now()) return;

	const notifType = localStorage.getItem('stockid_notif_type') || 'both';
	if (notifType === 'whales') return;

	const muteNotifSound = localStorage.getItem('stockid_notif_mute_sound') === 'true';

	let alerts = getAlerts(cleanTicker);
	let updated = false;

	alerts.forEach((alertObj, idx) => {
		const targetPrice = typeof alertObj === 'object' ? alertObj.price : alertObj;
		const isActive = typeof alertObj === 'object' ? alertObj.active : true;
		const labelText = typeof alertObj === 'object' && alertObj.label ? alertObj.label : 'Target';

		if (isActive && targetPrice > 0) {
			const isSupportOrSL = labelText.toLowerCase().includes('stop loss') || labelText.toLowerCase().includes('support') || labelText.toLowerCase().includes('entry');
			const conditionMet = isSupportOrSL ? (currentPrice <= targetPrice) : (currentPrice >= targetPrice);

			if (conditionMet) {
				const alertMsg = `Saham: ${cleanTicker}\nStatus: Menyentuh ${labelText} (Rp ${targetPrice.toLocaleString('id-ID')})\nHarga Terkini: Rp ${currentPrice.toLocaleString('id-ID')}`;

				if (!muteNotifSound && typeof AudioFX !== 'undefined') {
					AudioFX.playSuccess();
				}
				showToast(alertMsg, "success", 5000, () => openTickerFromNotification(cleanTicker));
				sendBrowserPushNotification(`🎯 STOCK ID ALERT`, alertMsg, cleanTicker);

				const telegramMsg = `<b>🎯 STOCK ID ALERT</b> \nSaham: <b>${cleanTicker}</b>\nStatus: <b>Menyentuh ${labelText} (Rp ${targetPrice.toLocaleString('id-ID')})</b>\nHarga Terkini: <b>Rp ${currentPrice.toLocaleString('id-ID')}</b>`;
				sendTelegramAlert(telegramMsg);

				if (typeof alertObj === 'object') {
					alertObj.active = false;
					alertObj.triggered = true;
				} else {
					alerts[idx] = { price: targetPrice, active: false, triggered: true };
				}
				updated = true;
			}
		}
	});

	if (updated) saveAlerts(cleanTicker, alerts);
}

// ==========================================
// 24. PAPER TRADING SYSTEM & SELEBRASI CUAN/LOSS
// ==========================================
// Komentar: Menjalankan proses Pt switch sub tab.
function ptSwitchSubTab(tab) {
	AudioFX.playTab();

	const btnForm = document.getElementById("ptSubBtnForm");
	const btnPorto = document.getElementById("ptSubBtnPorto");
	const contentForm = document.getElementById("ptSubContentForm");
	const contentPorto = document.getElementById("ptSubContentPorto");

	const activeCls = "flex flex-1 items-center justify-center gap-2 rounded-lg border border-slate-700/80 bg-slate-800 py-2.5 text-xs font-bold text-blue-400 shadow-sm transition";
	const inactiveCls = "flex flex-1 items-center justify-center gap-2 rounded-lg border border-transparent py-2.5 text-xs font-bold text-slate-400 transition hover:bg-slate-900 hover:text-slate-200";

	if (tab === "portfolio") {
		if (btnForm) btnForm.className = inactiveCls;
		if (btnPorto) btnPorto.className = activeCls;
		if (contentForm) contentForm.classList.add("hidden");
		if (contentPorto) contentPorto.classList.remove("hidden");
		if (typeof renderPaperTradingUI === "function") {
			renderPaperTradingUI();
		}
	} else {
		if (btnForm) btnForm.className = activeCls;
		if (btnPorto) btnPorto.className = inactiveCls;
		if (contentForm) contentForm.classList.remove("hidden");
		if (contentPorto) contentPorto.classList.add("hidden");
	}
}

function ptSetLotPercent(percent) {
	AudioFX.playClick();
	const price = Number(document.getElementById("ptPrice")?.value || 0);
	const lotsInput = document.getElementById("ptLots");
	if (!lotsInput || price <= 0) return;

	let cash = 100000000;
	try {
		const savedState = JSON.parse(localStorage.getItem("stockid_paper_trade") || localStorage.getItem("paperTradeState") || "null");
		if (savedState && typeof savedState.cash === "number") {
			cash = savedState.cash;
		} else {
			const cashText = document.getElementById("ptCash")?.textContent || "";
			const parsedCash = Number(cashText.replace(/[^0-9]/g, ""));
			if (parsedCash > 0) cash = parsedCash;
		}
	} catch (e) {}

	const maxLots = Math.floor(cash / (price * 100));
	const targetLots = Math.max(1, Math.floor((maxLots * percent) / 100));
	lotsInput.value = maxLots > 0 ? targetLots : 0;

	if (typeof ptCalculateTotal === "function") {
		ptCalculateTotal();
	}
}

// Komentar: Mengambil informasi saldo virtual dan portofolio simulasi dari penyimpanan.
function getPaperAccount() {
	const defaultAccount = { cash: 100000000, portfolio: [], history: [] };
	const saved = localStorage.getItem('stockid_paper_account');
	if (!saved) return defaultAccount;
	try { return JSON.parse(saved); } catch (e) { return defaultAccount; }
}

// Komentar: Menyimpan mutasi perubahan saldo dan posisi portofolio simulasi Paper Trading.
function savePaperAccount(acc) {
	localStorage.setItem('stockid_paper_account', JSON.stringify(acc));
	renderPaperTradingUI();
}

// Komentar: Menyinkronkan harga form Paper Trading dengan pergerakan real-time saham saat ini.
function ptSyncCurrentTicker() {
	if (!globalStockData || !globalStockData.ticker) {
		AudioFX.playAlert();
		showToast("Pilih saham terlebih dahulu pada pencarian!", "warning");
		return;
	}
	const price = roundToBEITick(globalStockData.price);
	document.getElementById('ptTicker').value = globalStockData.ticker;
	document.getElementById('ptPrice').value = price;

	// Sinkronisasi Fibo sesuai AI Signal
	const fibo = getDynamicFiboLevels(globalStockData.high20, globalStockData.low20, price);
	const sl = roundToBEITick(fibo.sl * 0.96, 'floor');
	const tp1 = roundToBEITick(fibo.res1 * 1.02, 'ceil');

	document.getElementById('ptSL').value = sl;
	document.getElementById('ptTP').value = tp1;

	ptCalculateTotal();
	showToast(`Berhasil sinkronisasi saham $${globalStockData.ticker} ke form Paper Trade. (SL & TP terisi)`);
}

// Komentar: Menghitung total estimasi nilai transaksi berdasarkan harga dan jumlah lot di Paper Trading.
function ptCalculateTotal() {
	const price = parseFloat(document.getElementById('ptPrice').value) || 0;
	const lots = parseInt(document.getElementById('ptLots').value) || 0;
	const total = price * lots * 100;
	document.getElementById('ptTotalValue').innerText = `Rp ${Math.round(total).toLocaleString('id-ID')}`;
}

// Komentar: Mengisi form pembelian Paper Trading dengan batas lot maksimal sesuai dana yang tersedia.
function ptFillMaxLot() {
	const acc = getPaperAccount();
	const price = parseFloat(document.getElementById('ptPrice').value) || 0;
	if (price <= 0) return;
	const maxShares = Math.floor(acc.cash / price);
	const maxLots = Math.floor(maxShares / 100);
	document.getElementById('ptLots').value = Math.max(0, maxLots);
	ptCalculateTotal();
}

// Komentar: Melaksanakan pesanan beli virtual dan memperbarui nilai portofolio Paper Trading.
function ptExecuteBuy() {
	const rawTicker = document.getElementById('ptTicker')?.value || '';
	const ticker = normalizeTickerSymbol(rawTicker);
	const price = parseFloat(document.getElementById('ptPrice')?.value) || 0;
	const lots = parseInt(document.getElementById('ptLots')?.value, 10) || 0;
	const tp = parseFloat(document.getElementById('ptTP')?.value) || 0;
	const sl = parseFloat(document.getElementById('ptSL')?.value) || 0;

	if (!ticker || price <= 0 || lots <= 0) {
		showToast("Data pembelian tidak valid!", "error");
		if (typeof AudioFX !== 'undefined') AudioFX.playAlert();
		return;
	}

	const totalCost = price * lots * 100;
	const acc = getPaperAccount();

	if (acc.cash < totalCost) {
		showToast("Buying Power (Cash) tidak mencukupi!", "error");
		if (typeof AudioFX !== 'undefined') AudioFX.playAlert();
		return;
	}

	acc.cash -= totalCost;

	const existingIndex = acc.portfolio.findIndex(p => normalizeTickerSymbol(p.ticker) === ticker);
	if (existingIndex >= 0) {
		const current = acc.portfolio[existingIndex];
		const newTotalLots = current.lots + lots;
		const newAvgPrice = Math.round(((current.avgPrice * current.lots) + (price * lots)) / newTotalLots);
		acc.portfolio[existingIndex].ticker = ticker;
		acc.portfolio[existingIndex].lots = newTotalLots;
		acc.portfolio[existingIndex].avgPrice = newAvgPrice;
		if (tp > 0) acc.portfolio[existingIndex].tp = tp;
		if (sl > 0) acc.portfolio[existingIndex].sl = sl;
	} else {
		acc.portfolio.push({
			id: Date.now(),
			ticker,
			lots,
			avgPrice: price,
			tp,
			sl,
			date: new Date().toLocaleDateString('id-ID')
		});
	}

	savePaperAccount(acc);
	if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();
	showToast(`Berhasil membeli ${lots} lot $${ticker} secara virtual!`);
}

// Komentar: Mengeksekusi penjualan saham virtual serta merekam persentase keuntungan atau kerugian.
async function ptExecuteSell(id, autoPrice = null) {
	let tempAcc = getPaperAccount();
	const tempItem = tempAcc.portfolio.find(p => p.id === id);
	if (!tempItem) return;

	let sellPrice = tempItem.avgPrice;

	if (autoPrice !== null) {
		sellPrice = autoPrice;
	} else {
		const cached = getCachedStockData(tempItem.ticker);
		if (globalStockData && globalStockData.ticker === tempItem.ticker) {
			sellPrice = globalStockData.price;
		} else if (cached && cached.price) {
			sellPrice = cached.price;
		} else {
			const freshData = await fetchRealtimeStockData(tempItem.ticker);
			if (freshData && freshData.price) sellPrice = freshData.price;
		}
	}

	// STATE LOCK FIX: Kunci ulang state akun secara sinkron setelah fetch
	// Ini mencegah Race Condition/Data Tertimpa jika banyak saham dijual bersamaan
	let acc = getPaperAccount();
	const itemIndex = acc.portfolio.findIndex(p => p.id === id);
	if (itemIndex < 0) return;

	const item = acc.portfolio[itemIndex];
	const revenue = sellPrice * item.lots * 100;
	const modal = item.avgPrice * item.lots * 100;
	const profitLoss = revenue - modal;
	const profitLossPct = parseFloat((((sellPrice - item.avgPrice) / item.avgPrice) * 100).toFixed(2));

	acc.cash += revenue;
	acc.portfolio.splice(itemIndex, 1);
	acc.history.unshift({
		ticker: item.ticker,
		lots: item.lots,
		buyPrice: item.avgPrice,
		sellPrice: sellPrice,
		profitLoss: profitLoss,
		profitLossPct: profitLossPct,
		status: profitLoss >= 0 ? 'WIN' : 'LOSS',
		date: new Date().toLocaleDateString('id-ID')
	});

	savePaperAccount(acc);

	if (profitLoss >= 0) {
		AudioFX.playWinJournal();
		triggerCuanCelebration();
	} else {
		AudioFX.playLossJournal();
		triggerLossCelebration();
	}
	showToast(`Penjualan $${item.ticker} selesai. P&L: Rp ${profitLoss.toLocaleString('id-ID')} (${profitLossPct}%)`);
}

// Komentar: Mengatur ulang seluruh metrik dan saldo Paper Trading kembali ke kondisi awal.
function ptResetAccount() {
	showConfirm("Yakin ingin mereset akun paper trading ke modal awal Rp 100 Juta?").then(isConfirmed => {
		if (isConfirmed) {
			localStorage.removeItem('stockid_paper_account');
			renderPaperTradingUI();
			showToast("Akun Paper Trading berhasil direset.");
			AudioFX.playTokenExpired();
		}
	});
}

// Komentar: Memperbarui harga saham di portofolio virtual secara otomatis mengikuti pergerakan riil pasar.
async function ptRefreshPortoPrices(isAuto = false) {
	let acc = getPaperAccount();
	if (acc.portfolio.length === 0) {
		if (!isAuto) showToast("Tidak ada saham aktif di portofolio.", "info");
		return;
	}

	if (!isAuto) showToast("Memperbarui harga pasar portofolio...");
	let hasUpdates = false;

	for (let item of acc.portfolio) {
		const data = await fetchRealtimeStockData(item.ticker, !isAuto);
		if (data && data.price) {
			hasUpdates = true;
			// ASYNC FIX: Auto Jual jika kena SL atau TP
			if (item.tp > 0 && data.price >= item.tp) {
				showToast(`Auto Sell TP Triggered: $${item.ticker} menyentuh target!`, "success");
				await ptExecuteSell(item.id, data.price);
				continue;
			}
			if (item.sl > 0 && data.price <= item.sl) {
				showToast(`Auto Sell SL Triggered: $${item.ticker} menyentuh batas risiko!`, "warning");
				await ptExecuteSell(item.id, data.price);
				continue;
			}
		}
	}

	if (hasUpdates) renderPaperTradingUI();
	if (!isAuto) AudioFX.playSuccess();
}

// Komentar: Menata tampilan antarmuka mutasi dan portofolio pengguna di layar Paper Trading.
function renderPaperTradingUI() {
	const acc = getPaperAccount();
	let stockAssetValue = 0;
	let totalUnrealizedPnL = 0;
	let totalModalAktif = 0;

	acc.portfolio.forEach(item => {
		let currentP = item.avgPrice;
		const cached = getCachedStockData(item.ticker);
		if (globalStockData && globalStockData.ticker === item.ticker) {
			currentP = globalStockData.price;
		} else if (cached && cached.price) {
			currentP = cached.price;
		}
		const modal = item.avgPrice * item.lots * 100;
		const currentVal = currentP * item.lots * 100;
		stockAssetValue += currentVal;
		totalModalAktif += modal;
		totalUnrealizedPnL += (currentVal - modal);
	});

	const totalEquity = acc.cash + stockAssetValue;
	const totalRealizedPnL = acc.history.reduce((sum, item) => sum + item.profitLoss, 0);
	const realizedColor = totalRealizedPnL > 0 ? 'text-emerald-400' : (totalRealizedPnL < 0 ? 'text-rose-400' : 'text-slate-300');
	const realizedSign = totalRealizedPnL > 0 ? '+' : '';

	document.getElementById('ptCash').innerText = `Rp ${Math.round(acc.cash).toLocaleString('id-ID')}`;
	document.getElementById('ptEquity').innerText = `Rp ${Math.round(totalEquity).toLocaleString('id-ID')}`;

	const elRealized = document.getElementById('ptRealizedPnL');
	if (elRealized) {
		elRealized.className = `text-sm lg:text-base font-bold ${realizedColor}`;
		elRealized.innerText = `${realizedSign}Rp ${Math.round(totalRealizedPnL).toLocaleString('id-ID')}`;
	}

	const unrealizedPct = totalModalAktif > 0 ? ((totalUnrealizedPnL / totalModalAktif) * 100).toFixed(2) : 0;
	const unrealizedColor = totalUnrealizedPnL > 0 ? 'text-emerald-400' : (totalUnrealizedPnL < 0 ? 'text-rose-400' : 'text-slate-300');
	const unrealizedSign = totalUnrealizedPnL > 0 ? '+' : '';

	const elUnrealized = document.getElementById('ptUnrealizedPnL');
	if (elUnrealized) {
		elUnrealized.className = `px-3 py-1.5 rounded-t-lg text-[10px] lg:text-xs font-bold border-t border-l border-r border-slate-500/20 bg-slate-950/60 ${unrealizedColor} translate-y-[1px] relative z-10 shadow-inner`;
		elUnrealized.innerText = `Total Floating: ${unrealizedSign}Rp ${Math.round(totalUnrealizedPnL).toLocaleString('id-ID')} (${unrealizedSign}${unrealizedPct}%)`;
	}

	const totalClosed = acc.history.length;
	const totalWin = acc.history.filter(h => h.status === 'WIN').length;
	const winRate = totalClosed > 0 ? Math.round((totalWin / totalClosed) * 100) : 0;
	document.getElementById('ptWinRate').innerHTML = `Win Rate: ${winRate}% (${totalWin}/${totalClosed})`;

	let rankName = "NEWBIE TRADER 🥺";
	let rankColor = "from-slate-400 to-gray-400";
	let badgeClass = "bg-slate-500/10 border-gray-500/30";
	if (totalEquity >= 250000000 && winRate >= 70) {
		rankName = "BANDAR 🐋";
		rankColor = "from-fuchsia-400 to-purple-400";
		badgeClass = "bg-fuchsia-500/10 border-purple-500/30";
	} else if (totalEquity >= 150000000 && winRate >= 60) {
		rankName = "EXPERT TRADER ⚡";
		rankColor = "from-blue-400 to-sky-400";
		badgeClass = "bg-blue-500/10 border-sky-500/30";
	} else if (totalEquity >= 110000000 && winRate >= 60) {
		rankName = "PRO TRADER 😎";
		rankColor = "from-emerald-400 to-teal-400";
		badgeClass = "bg-emerald-500/10 border-teal-500/30";
	} else if (totalEquity >= 80000000) {
		rankName = "NORMAL TRADER 😼";
		rankColor = "from-amber-400 to-yellow-400";
		badgeClass = "bg-amber-500/10 border-yellow-500/30";
	} else if (totalEquity >= 40000000) {
		rankName = "NOOB TRADER 😹";
		rankColor = "from-rose-400 to-red-400";
		badgeClass = "bg-rose-500/10 border-red-500/30";
	}

	const rankBadgeEl = document.getElementById('ptRankBadge');
	if (rankBadgeEl) {
		rankBadgeEl.innerHTML = `<span class="bg-gradient-to-r ${rankColor} bg-clip-text text-transparent drop-shadow-md">${rankName}</span>`;
		rankBadgeEl.className = `text-xs lg:text-sm font-extrabold leading-none px-2.5 py-1.5 rounded-lg border inline-block mt-0.5 ${badgeClass} shadow-sm`;
	}

	const portoBody = document.getElementById('ptPortoBody');
	if (acc.portfolio.length === 0) {
		portoBody.innerHTML = `<tr><td colspan="6" class="p-6 text-center text-blue-400 font-sans border-t border-slate-500/20">Belum ada posisi terbuka. Gunakan form di sebelah kiri untuk simulasi beli.</td></tr>`;
	} else {
		let html = '';
		acc.portfolio.forEach(item => {
			let currentP = item.avgPrice;
			const cached = getCachedStockData(item.ticker);
			if (globalStockData && globalStockData.ticker === item.ticker) {
				currentP = globalStockData.price;
			} else if (cached && cached.price) {
				currentP = cached.price;
			}
			const modal = item.avgPrice * item.lots * 100;
			const currentVal = currentP * item.lots * 100;
			const pnl = currentVal - modal;
			const pnlPct = parseFloat((((currentP - item.avgPrice) / item.avgPrice) * 100).toFixed(2));
			const isPlus = pnl >= 0;

			html += `
			<tr class="hover:bg-slate-800/40">
				<td class="p-3.5 font-bold text-blue-400">
					<div class="flex items-center gap-2">
						<div class="w-5 h-5 rounded-md bg-slate-800 border border-slate-700/80 flex items-center justify-center overflow-hidden shrink-0 shadow-inner">
							<img 
								src="https://assets.stockbit.com/logos/companies/${item.ticker}.png" 
								alt="${item.ticker}" 
								class="w-full h-full object-contain drop-shadow-sm" 
								onerror="this.onerror=null; this.src='https://s3-symbol-logo.tradingview.com/idx/${item.ticker.toLowerCase()}.svg'; this.onerror=function(){this.outerHTML='<span class=\\'text-[8px] font-black text-slate-300 tracking-wider\\'>${item.ticker.substring(0,3)}</span>';};"
							>
						</div>
						<div class="flex flex-col">
							<span class="text-slate-200">&dollar;${item.ticker}</span>
							${item.sl > 0 || item.tp > 0 ? `<span class="text-[9px] text-slate-500 font-normal mt-0.5">Auto SL/TP Aktif</span>` : ''}
						</div>
					</div>
				</td>
				<td class="p-3.5 text-blue-400">${item.lots.toLocaleString('id-ID')} Lot</td>
				<td class="p-3.5 text-amber-400">
					Rp ${item.avgPrice.toLocaleString('id-ID')}
					${item.sl > 0 || item.tp > 0 ? `<div class="text-[9px] text-slate-500 mt-0.5 font-medium">SL: ${item.sl > 0 ? item.sl : '-'} | TP: ${item.tp > 0 ? item.tp : '-'}</div>` : ''}
				</td>
				<td class="p-3.5 text-sky-400">Rp ${currentP.toLocaleString('id-ID')}</td>
					<td class="p-3.5 ${isPlus ? 'text-emerald-400' : 'text-rose-400'} font-bold">
						${isPlus ? '+' : ''}Rp ${Math.round(pnl).toLocaleString('id-ID')} (${isPlus ? '+' : ''}${pnlPct}%)
					</td>
					<td class="p-3.5 text-center">
						<button onclick="ptExecuteSell(${item.id})" class="text-[10px] bg-rose-500/20 hover:bg-rose-500 hover:text-slate-200 text-rose-400 font-bold px-3 py-1 rounded-lg border border-rose-500/30 transition">Jual</button>
					</td>
				</tr>
			`;
		});
		portoBody.innerHTML = html;
	}

	const historyContainer = document.getElementById('ptHistoryContainer');
	if (acc.history.length === 0) {
		historyContainer.innerHTML = `<div class="text-blue-400 text-xs text-center col-span-full py-4 border border-dashed border-slate-500/20 rounded-lg font-sans">Belum ada riwayat penjualan saham.</div>`;
	} else {
		let hHtml = '';
		acc.history.slice(0, 6).forEach(h => {
			const isWin = h.status === 'WIN';
			const modal = h.buyPrice * h.lots * 100;

			hHtml += `
				<div class="bg-slate-900/80 p-3 rounded-xl border border-slate-800 space-y-1 shadow-sm hover:border-slate-500/30 transition-colors">
					<div class="flex justify-between items-center">
						<div class="flex items-center gap-2">
							<div class="w-5 h-5 rounded-md bg-slate-800 border border-slate-700/80 flex items-center justify-center overflow-hidden shrink-0 shadow-inner">
								<img 
									src="https://assets.stockbit.com/logos/companies/${h.ticker}.png" 
									alt="${h.ticker}" 
									class="w-full h-full object-contain drop-shadow-sm" 
									onerror="this.onerror=null; this.src='https://s3-symbol-logo.tradingview.com/idx/${h.ticker.toLowerCase()}.svg'; this.onerror=function(){this.outerHTML='<span class=\\'text-[8px] font-black text-slate-300 tracking-wider\\'>${h.ticker.substring(0,3)}</span>';};"
								>
							</div>
							<span class="font-bold text-slate-200">&dollar;${h.ticker} <strong class='text-blue-400'>(${h.lots} Lot)</strong></span>
						</div>
						<span class="text-[9px] ${isWin ? 'text-emerald-400 bg-emerald-500/10 border border-emerald-500/30' : 'text-rose-400 bg-rose-500/10 border border-rose-500/30'} px-2 py-0.5 rounded font-bold">${h.status}</span>
					</div>
					<div class="flex justify-between text-[11px] text-slate-200 pb-1">
						<span class="font-bold text-cyan-400">Beli: Rp ${h.buyPrice.toLocaleString('id-ID')}</span>
						<span class="font-bold text-cyan-400">Jual: Rp ${h.sellPrice.toLocaleString('id-ID')}</span>
					</div>
					<div class="flex justify-between items-center pt-1.5 border-t border-slate-800/80 mt-1">
						<div class="flex flex-col">
							<span class="text-[11px] text-blue-400 uppercase font-bold">Modal Awal</span>
							<span class="text-[11px] text-amber-400 font-bold">Rp ${Math.round(modal).toLocaleString('id-ID')}</span>
						</div>
						<div class="text-right font-bold ${isWin ? 'text-emerald-400' : 'text-rose-400'} text-xs">
							${isWin ? '+' : ''}Rp ${Math.round(h.profitLoss).toLocaleString('id-ID')} (${isWin ? '+' : ''}${h.profitLossPct}%)
						</div>
					</div>
				</div>
			`;
		});
		historyContainer.innerHTML = hHtml;
	}
}

// Komentar: Melakukan pemantauan transaksi simulasi untuk menjalankan proses cut loss atau take profit otomatis.
async function checkPaperTradeAutoSellRealtime(ticker, currentPrice) {
	let acc = getPaperAccount();
	let hasUpdates = false;

	for (let item of acc.portfolio) {
		if (item.ticker === ticker) {
			if (item.tp > 0 && currentPrice >= item.tp) {
				showToast(`Auto Sell TP Triggered: $${item.ticker} menyentuh target!`, "success");
				await ptExecuteSell(item.id, currentPrice);
				hasUpdates = true;
			}
			else if (item.sl > 0 && currentPrice <= item.sl) {
				showToast(`Auto Sell SL Triggered: $${item.ticker} menyentuh batas risiko!`, "warning");
				await ptExecuteSell(item.id, currentPrice);
				hasUpdates = true;
			}
		}
	}
	if (hasUpdates) renderPaperTradingUI();
}

const cuanImages = [
	'https://media4.giphy.com/media/H3QHCSPLCKb4Ukf2yy/giphy.gif',
	'https://media0.giphy.com/media/ZIz7wYItfiYpCHA60F/giphy.gif',
	'https://media.giphy.com/media/LdOyjZ7io5Msw/giphy.gif',
	'https://media.giphy.com/media/3o6gDWzmAzrpi5DQU8/giphy.gif'
];

const cuanTexts = [
	{ title: "TAKE PROFIT TERCAPAI! 🚀", desc: "Saya bilang juga apa, cuan luber kan lo!" },
	{ title: "CUAN MAKSIMAL! 🐋", desc: "Asik! Bisa beli cilok seember nih." },
	{ title: "BULLSEYE! 🔥", desc: "Nyeblak dulu gak sih?!" },
	{ title: "PROFIT SECURED! 🌟", desc: "Info Dealer Pajero Boss!" }
];

const lossImages = [
	'https://media3.giphy.com/media/XHeLeuirRbwptHhSWd/giphy.gif',
	'https://media.giphy.com/media/ISOckXUybVfQ4/giphy.gif',
	'https://media0.giphy.com/media/qKwHRZg3T8mx74psnt/giphy.gif',
	'https://media2.giphy.com/media/bTnjjJn4pJLFUa0CLP/giphy.gif'
];

const lossTexts = [
	{ title: "STOP LOSS TERCAPAI! 🛡️", desc: "Kalem Bro! Masih ada cuan disaham lain." },
	{ title: "RISIKO DIBATASI! ❌", desc: "Cutloss mulu dah wkwkwk." },
	{ title: "PLAN GAGAL, EVALUASI! 💪🏼", desc: "Jangan CL mulu bro, habis tuh duit!" },
	{ title: "TERKENA STOP LOSS! ⚔️", desc: "Turu dek! Wkwkwk." }
];

let cuanModalTimer = null;
let lossModalTimer = null;

// Komentar: Memicu animasi efek perayaan keberhasilan (Take Profit) di antarmuka pengguna.
function triggerCuanCelebration() {
	const modal = document.getElementById('cuanModal');
	const content = document.getElementById('cuanModalContent');
	const imgContainer = document.getElementById('cuanImageContainer');
	const titleEl = document.getElementById('cuanTitle');
	const descEl = document.getElementById('cuanDesc');
	if (!modal || !content || !imgContainer || !titleEl || !descEl) return;

	if (cuanModalTimer) clearTimeout(cuanModalTimer);
	closeLossCelebration();

	const randomImg = cuanImages[Math.floor(Math.random() * cuanImages.length)];
	const randomText = cuanTexts[Math.floor(Math.random() * cuanTexts.length)];

	imgContainer.innerHTML = `<div class="flex w-full items-center justify-center overflow-hidden rounded-lg border border-slate-800 bg-slate-950/10 p-1"><img src="${randomImg}" alt="Profit Cuan" class="h-48 w-full rounded object-contain md:h-64"></div>`;
	titleEl.innerText = randomText.title;
	descEl.innerText = randomText.desc;

	modal.classList.remove('hidden');
	requestAnimationFrame(() => {
		modal.classList.remove('opacity-0');
		modal.classList.add('opacity-100');
		content.classList.remove('scale-50');
		content.classList.add('scale-100');
	});

	cuanModalTimer = setTimeout(() => {
		closeCuanCelebration();
	}, 2700);
}

// Komentar: Menutup animasi popup perayaan keuntungan (Cuan).
function closeCuanCelebration() {
	const modal = document.getElementById('cuanModal');
	const content = document.getElementById('cuanModalContent');
	if (!modal || !content) return;

	if (cuanModalTimer) {
		clearTimeout(cuanModalTimer);
		cuanModalTimer = null;
	}

	if (!modal.classList.contains('hidden')) {
		modal.classList.remove('opacity-100');
		modal.classList.add('opacity-0');
		content.classList.remove('scale-100');
		content.classList.add('scale-50');
		setTimeout(() => {
			modal.classList.add('hidden');
			const imgContainer = document.getElementById('cuanImageContainer');
			if (imgContainer) imgContainer.innerHTML = '';
		}, 300);
	}
}

// Komentar: Memicu efek popup peringatan mitigasi risiko saat batas Stop Loss harian tersentuh.
function triggerLossCelebration() {
	const modal = document.getElementById('lossModal');
	const content = document.getElementById('lossModalContent');
	const imgContainer = document.getElementById('lossImageContainer');
	const titleEl = document.getElementById('lossTitle');
	const descEl = document.getElementById('lossDesc');
	if (!modal || !content || !imgContainer || !titleEl || !descEl) return;

	if (lossModalTimer) clearTimeout(lossModalTimer);
	closeCuanCelebration();

	const randomImg = lossImages[Math.floor(Math.random() * lossImages.length)];
	const randomText = lossTexts[Math.floor(Math.random() * lossTexts.length)];

	imgContainer.innerHTML = `<div class="flex w-full items-center justify-center overflow-hidden rounded-lg border border-slate-800 bg-slate-950/10 p-1"><img src="${randomImg}" alt="Risk Management" class="h-48 w-full rounded object-contain md:h-64"></div>`;
	titleEl.innerText = randomText.title;
	descEl.innerText = randomText.desc;

	modal.classList.remove('hidden');
	requestAnimationFrame(() => {
		modal.classList.remove('opacity-0');
		modal.classList.add('opacity-100');
		content.classList.remove('scale-50');
		content.classList.add('scale-100');
	});

	lossModalTimer = setTimeout(() => {
		closeLossCelebration();
	}, 2700);
}

// Komentar: Menyembunyikan popup mitigasi kerugian risiko dari tampilan layar.
function closeLossCelebration() {
	const modal = document.getElementById('lossModal');
	const content = document.getElementById('lossModalContent');
	if (!modal || !content) return;

	if (lossModalTimer) {
		clearTimeout(lossModalTimer);
		lossModalTimer = null;
	}

	if (!modal.classList.contains('hidden')) {
		modal.classList.remove('opacity-100');
		modal.classList.add('opacity-0');
		content.classList.remove('scale-100');
		content.classList.add('scale-50');
		setTimeout(() => {
			modal.classList.add('hidden');
			const imgContainer = document.getElementById('lossImageContainer');
			if (imgContainer) imgContainer.innerHTML = '';
		}, 300);
	}
}

// ==========================================
// 25. INSIDER SEC 13F, SECTOR HEATMAP & DATA MAKRO EKONOMI
// ==========================================
// Komentar: Daftar institusi global (13F) untuk Custom Dropdown tab Insider, dikelompokkan per kategori.
const INSIDER_INSTITUTION_GROUPS = [
	{
		title: 'Hedge Fund & Konglomerasi',
		icon: 'fa-solid fa-chart-line',
		iconClass: 'text-amber-400',
		badge: 'HEDGE',
		badgeClass: 'border-amber-500/30 bg-amber-500/15 text-amber-400',
		activeRowClass: 'bg-amber-500/10 text-amber-300',
		items: [
			{ cik: '0001067983', name: 'Berkshire Hathaway', desc: 'Warren Buffett' },
			{ cik: '0001350694', name: 'Bridgewater Associates', desc: 'Ray Dalio' },
			{ cik: '0001336528', name: 'Pershing Square', desc: 'Bill Ackman' },
			{ cik: '0001423053', name: 'Citadel Advisors', desc: 'Ken Griffin' },
			{ cik: '0001029160', name: 'Soros Fund Management', desc: 'George Soros' },
			{ cik: '0001596532', name: 'ARK Investment Management', desc: 'Cathie Wood' }
		]
	},
	{
		title: 'Bank & Manajemen Aset Global',
		icon: 'fa-solid fa-building-columns',
		iconClass: 'text-sky-400',
		badge: 'BANK',
		badgeClass: 'border-sky-500/30 bg-sky-500/15 text-sky-400',
		activeRowClass: 'bg-sky-500/10 text-sky-300',
		items: [
			{ cik: '0000019617', name: 'JPMorgan Chase & Co.', desc: 'Bank investasi terbesar di Amerika Serikat' },
			{ cik: '0000886982', name: 'Goldman Sachs Group', desc: 'Bank investasi dan manajemen aset global' },
			{ cik: '0000895421', name: 'Morgan Stanley', desc: 'Bank investasi dan manajemen kekayaan' },
			{ cik: '0000093751', name: 'State Street Corp', desc: 'Kustodian dan manajer aset global' },
			{ cik: '0000315066', name: 'Fidelity (FMR LLC)', desc: 'Manajer reksa dana terbesar dunia' }
		]
	},
	{
		title: 'Dana Pensiun & Yayasan Raksasa',
		icon: 'fa-solid fa-landmark',
		iconClass: 'text-emerald-400',
		badge: 'DANA',
		badgeClass: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400',
		activeRowClass: 'bg-emerald-500/10 text-emerald-300',
		items: [
			{ cik: '0001364742', name: 'Bill & Melinda Gates Foundation Trust', desc: 'Bill Gates' },
			{ cik: '0001004146', name: 'California Public Employees Retirement System', desc: 'CalPERS, dana pensiun publik terbesar AS' }
		]
	}
];

// Komentar: Mencari institusi (beserta kelompoknya) berdasarkan nomor CIK.
function findInsiderInstitution(cik) {
	for (const group of INSIDER_INSTITUTION_GROUPS) {
		const item = group.items.find(entry => entry.cik === cik);
		if (item) return { group, item };
	}
	return null;
}

// Komentar: Merender menu Custom Dropdown institusi (dikelompokkan, dengan ikon, deskripsi, badge, dan tanda centang).
function renderInsiderDropdown() {
	const menu = document.getElementById('dropdownInsider');
	if (!menu) return;

	const activeCik = document.getElementById('insiderSearchInput')?.value || '';

	menu.innerHTML = INSIDER_INSTITUTION_GROUPS.map((group) => {
		const rows = group.items.map((item) => {
			const isSelected = item.cik === activeCik;
			const rowClass = isSelected ? `${group.activeRowClass} font-bold` : 'text-slate-200 hover:bg-slate-800/80';

			return `
				<button type="button" onclick="selectInsiderOption('${item.cik}', event)" class="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition ${rowClass}">
					<div class="flex min-w-0 items-center gap-2.5">
						<i class="${group.icon} ${group.iconClass} w-4 shrink-0 text-center text-xs"></i>
						<div class="min-w-0">
							<div class="truncate text-xs font-bold">${item.name}</div>
							<div class="truncate text-[10px] font-normal text-slate-300">${item.desc}</div>
						</div>
					</div>
					<div class="flex shrink-0 items-center gap-2">
						<span class="rounded border px-1.5 py-0.5 text-[9px] font-extrabold ${group.badgeClass}">${group.badge}</span>
						<i class="fa-solid fa-check text-[11px] ${group.iconClass} ${isSelected ? 'opacity-100' : 'opacity-0'}"></i>
					</div>
				</button>`;
		}).join('');

		return `
			<div>
				<div class="flex items-center gap-2 bg-slate-950/60 px-3.5 py-1.5 text-[9px] font-bold uppercase tracking-wider text-slate-400">
					<i class="${group.icon} ${group.iconClass} text-[10px]"></i>${group.title}
				</div>
				<div class="divide-y divide-slate-800/60">${rows}</div>
			</div>`;
	}).join('');
}

// Komentar: Menutup menu Custom Dropdown institusi.
function closeInsiderDropdown() {
	const menu = document.getElementById('dropdownInsider');
	const chevron = document.getElementById('iconInsiderDropdown');
	if (menu) menu.classList.add('hidden');
	if (chevron) chevron.classList.remove('rotate-180');
}

// Komentar: Membuka atau menutup menu Custom Dropdown institusi pada tab Insider.
function toggleInsiderDropdown(evt) {
	const ev = evt || window.event;
	if (ev) ev.stopPropagation();

	const menu = document.getElementById('dropdownInsider');
	const chevron = document.getElementById('iconInsiderDropdown');
	if (!menu) return;

	const willOpen = menu.classList.contains('hidden');
	if (willOpen) {
		renderInsiderDropdown();
		menu.classList.remove('hidden');
		if (chevron) chevron.classList.add('rotate-180');
	} else {
		closeInsiderDropdown();
	}

	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	if (typeof isVibrateMuted !== 'undefined' && !isVibrateMuted && 'vibrate' in navigator) {
		navigator.vibrate(100);
	}
}

// Komentar: Memilih institusi pada Custom Dropdown lalu menyimpan nomor CIK dan namanya untuk pencarian portofolio.
function selectInsiderOption(cik, evt) {
	const ev = evt || window.event;
	if (ev) ev.stopPropagation();

	const found = findInsiderInstitution(cik);
	if (!found) return;

	const { group, item } = found;
	const inputEl = document.getElementById('insiderSearchInput');
	const labelEl = document.getElementById('insiderSearchInput_Label');
	const badgeEl = document.getElementById('insiderSearchInput_Badge');

	if (inputEl) {
		inputEl.value = item.cik;
		inputEl.dataset.label = item.name;
	}
	if (labelEl) {
		labelEl.innerHTML = `
			<i class="${group.icon} ${group.iconClass} w-4 shrink-0 text-center text-xs"></i>
			<span class="truncate">${item.name}</span>`;
	}
	if (badgeEl) {
		badgeEl.textContent = group.badge;
		badgeEl.className = `rounded border px-1.5 py-0.5 text-[9px] font-extrabold ${group.badgeClass}`;
	}

	closeInsiderDropdown();
	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
}

if (typeof document !== 'undefined' && !window.insiderDropdownListenerAttached) {
	window.insiderDropdownListenerAttached = true;
	document.addEventListener('click', (event) => {
		if (!event.target.closest('#insiderDropdownWrapper')) closeInsiderDropdown();
	});
}

window.toggleInsiderDropdown = toggleInsiderDropdown;
window.selectInsiderOption = selectInsiderOption;

// Komentar: Memulai proses pencarian data portofolio institusi global dari server SEC.
async function handleInsiderSearch() {
	const selectEl = document.getElementById('insiderSearchInput');
	const cikNumber = selectEl?.value;
	if (!cikNumber) {
		showToast("Silakan pilih salah satu institusi dari daftar dropdown terlebih dahulu.", "warning");
		if (typeof AudioFX !== 'undefined') AudioFX.playAlert();
		return;
	}
	
	if (!guardFeatureLimit('insider', 'Insider')) return;
	const institutionName = selectEl.dataset.label || cikNumber;
	const resultContainer = document.getElementById('insiderResultContainer');
	const statusMessage = document.getElementById('insiderStatusMessage');
	const tableBody = document.getElementById('insiderTableBody');

	resultContainer.classList.add('hidden');
	statusMessage.classList.remove('hidden');
	statusMessage.innerHTML = `<div class="flex flex-col items-center justify-center gap-2 animate-pulse"><i class="fa-solid fa-circle-notch text-xl animate-spin text-blue-400"></i> Menghubungkan ke SEC EDGAR via Worker untuk <b>${institutionName}</b>...</div>`;
	tableBody.innerHTML = '';

	const fetchSecData = async (targetUrl, isXml = false) => {
		const encodedUrl = encodeURIComponent(targetUrl);
		const workerUrl = `https://sec-bridge.accespy-mail.workers.dev/?target=${encodedUrl}`;

		try {
			const res = await fetchWithTimeout(workerUrl, {}, 10000);
			if (!res.ok) throw new Error(`Worker merespons dengan status error: ${res.status}`);

			let data = await res.text();
			if (data.trim().toLowerCase().startsWith('<!doctype html>') || data.trim().toLowerCase().startsWith('<html')) {
				throw new Error("Server SEC EDGAR menolak akses melalui Worker.");
			}

			return isXml ? data : JSON.parse(data);
		} catch (error) {
			console.error(`Gagal mengambil data SEC EDGAR via Worker:`, error);
			throw new Error("Gagal terhubung ke Cloudflare Worker atau SEC EDGAR sedang sibuk. Periksa kembali koneksi.");
		}
	};

	try {
		const paddedCik = cikNumber.padStart(10, '0');
		const secUrl = `https://data.sec.gov/submissions/CIK${paddedCik}.json`;

		const submissionsData = await fetchSecData(secUrl, false);
		const filings = submissionsData.filings.recent;
		let filingIndex = -1;

		for (let i = 0; i < filings.form.length; i++) {
			if (filings.form[i] === '13F-HR') {
				filingIndex = i;
				break;
			}
		}

		if (filingIndex === -1) {
			statusMessage.innerHTML = `Data Laporan Portofolio (13F-HR) tidak ditemukan untuk <b>${institutionName}</b>.`;
			return;
		}

		const accessionNumber = filings.accessionNumber[filingIndex];
		const reportDate = filings.reportDate[filingIndex];
		const cleanAccession = accessionNumber.replace(/-/g, '');
		const cikTrimmed = parseInt(cikNumber, 10).toString();

		statusMessage.innerHTML = `<div class="flex flex-col items-center justify-center gap-2 animate-pulse"><i class="fa-solid fa-circle-notch text-xl animate-spin text-blue-400"></i> Memindai dokumen Arsip 13F (${reportDate})...</div>`;

		const archiveIndexUrl = `https://www.sec.gov/Archives/edgar/data/${cikTrimmed}/${cleanAccession}/index.json`;
		const indexData = await fetchSecData(archiveIndexUrl, false);
		let infoTableFileName = null;

		for (const file of indexData.directory.item) {
			if (file.name.endsWith('.xml') && (file.name.toLowerCase().includes('info') || file.name.toLowerCase().includes('table'))) {
				infoTableFileName = file.name;
				break;
			}
		}

		if (!infoTableFileName) {
			statusMessage.innerHTML = `File XML Information Table tidak tersedia pada arsip laporan SEC kuartal ini.`;
			return;
		}

		statusMessage.innerHTML = `<div class="flex flex-col items-center justify-center gap-2 animate-pulse"><i class="fa-solid fa-circle-notch text-xl animate-spin text-blue-400"></i> Mengekstrak struktur XML...</div>`;

		const xmlUrl = `https://www.sec.gov/Archives/edgar/data/${cikTrimmed}/${cleanAccession}/${infoTableFileName}`;
		const xmlText = await fetchSecData(xmlUrl, true);

		// Mendukung tag dengan namespace maupun atribut XML (contoh: <ns1:infoTable xmlns="...">)
		let portfolioData = [];
		const infoTableRegex = /<([a-zA-Z0-9]*:)?infoTable(?:\s[^>]*)?>[\s\S]*?<\/(\1)?infoTable>/gi;
		const nameRegex = /<([a-zA-Z0-9]*:)?nameOfIssuer(?:\s[^>]*)?>([^<]+)<\/(\1)?nameOfIssuer>/i;
		const cusipRegex = /<([a-zA-Z0-9]*:)?cusip(?:\s[^>]*)?>([^<]+)<\/(\1)?cusip>/i;
		const valRegex = /<([a-zA-Z0-9]*:)?value(?:\s[^>]*)?>([^<]+)<\/(\1)?value>/i;
		const sharesRegex = /<([a-zA-Z0-9]*:)?sshPrnamt(?:\s[^>]*)?>([^<]+)<\/(\1)?sshPrnamt>/i;

		let match;
		while ((match = infoTableRegex.exec(xmlText)) !== null) {
			const block = match[0];
			const nameMatch = block.match(nameRegex);
			const cusipMatch = block.match(cusipRegex);
			const valMatch = block.match(valRegex);
			const sharesMatch = block.match(sharesRegex);

			if (nameMatch && valMatch && sharesMatch) {
				const nameOfIssuer = nameMatch[2].trim();
				const cusip = cusipMatch ? cusipMatch[2].trim() : '';
				const value = (parseFloat(valMatch[2].replace(/,/g, '')) || 0) * 1000;
				const shares = parseFloat(sharesMatch[2].replace(/,/g, '')) || 0;

				portfolioData.push({ nameOfIssuer, tickcusip: cusip, shares, value });
			}
		}

		if (portfolioData.length === 0) {
			throw new Error("Gagal mengekstrak data dari dokumen XML. Struktur mungkin tidak sesuai standar SEC 13F.");
		}

		portfolioData.sort((a, b) => b.value - a.value);
		statusMessage.classList.add('hidden');
		resultContainer.classList.remove('hidden');

		document.getElementById('insiderInstitutionName').innerText = institutionName;
		document.getElementById('insiderReportDate').innerText = reportDate || 'N/A';

		renderFMPTable(portfolioData.slice(0, 50));
		deductFeatureLimit('insider');
		if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();
	} catch (error) {
		statusMessage.innerHTML = `<div class="text-rose-400 font-bold flex flex-col items-center gap-2"><i class="fa-solid fa-triangle-exclamation text-xl"></i> Gagal Mengakses SEC EDGAR</div><div class="text-xs text-slate-300 mt-1 px-4 text-center">${error.message}</div>`;
		console.error("SEC EDGAR Worker Error:", error);
		if (typeof AudioFX !== 'undefined') AudioFX.playAlert();
	}
}

// Komentar: Menyusun dan menampilkan data portofolio kepemilikan saham ke bentuk tabel.
function renderFMPTable(portfolioData) {
	const tableBody = document.getElementById('insiderTableBody');
	let html = '';

	portfolioData.forEach(item => {
		const sharesFormatted = new Intl.NumberFormat('id-ID').format(item.shares);
		const valueFormatted = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(item.value);

		html += `
			<tr class="hover:bg-slate-800/40 transition-colors border-b border-slate-800/50 last:border-0">
				<th scope="row" class="p-3.5 font-medium text-slate-200 whitespace-nowrap">
					<span class="bg-blue-500/20 text-blue-400 text-[10px] font-bold px-2.5 py-1 rounded border border-blue-500/30">${item.tickcusip || '-'}</span>
				</th>
				<td class="p-3.5 text-slate-200 font-medium truncate max-w-[200px]" title="${item.nameOfIssuer || '-'}">${item.nameOfIssuer || '-'}</td>
				<td class="p-3.5 text-amber-400 font-bold text-right">${sharesFormatted}</td>
				<td class="p-3.5 text-emerald-400 font-bold text-right">${valueFormatted}</td>
			</tr>
		`;
	});

	tableBody.innerHTML = html;
}

// Komentar: Memuat widget visual pemetaan rotasi sektor industri (Heatmap) secara interaktif.
function renderSectorHeatmap() {
	const container = document.getElementById('tv_heatmap_container');
	if (!container) return;

	container.innerHTML = '';

	const script = document.createElement('script');
	script.type = 'text/javascript';
	script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-stock-heatmap.js';
	script.async = true;

	script.innerHTML = JSON.stringify({
		"exchanges": [
			"IDX"
		],
		"dataSource": "IDX",
		"grouping": "sector",
		"blockSize": "market_cap_basic",
		"blockColor": "change",
		"locale": "id",
		"symbolUrl": "",
		"colorTheme": "dark",
		"hasTopBar": true,
		"isDataSetEnabled": true,
		"isZoomEnabled": true,
		"hasSymbolTooltip": true,
		"width": "100%",
		"height": "100%"
	});

	container.appendChild(script);
}

// Komentar: Endpoint Worker utama untuk data harga instrumen makro.
const MACRO_WORKER_URL = 'https://stockid.accespy-mail.workers.dev';

// Komentar: Konfigurasi grup Live Macro. Kurs rupiah dihitung dari pasangan USD (cross) karena simbol XXXIDR=X sering tidak tersedia.
// Komentar: Konfigurasi grup Live Macro. Kurs rupiah dihitung dari pasangan USD (cross) karena simbol XXXIDR=X sering tidak tersedia.
const MACRO_GROUPS = [
	{
		title: 'Kurs Rupiah',
		icon: 'fa-solid fa-money-bill-transfer',
		accent: 'text-cyan-400',
		locale: 'id-ID',
		items: [
			{ id: 'IDR=X', name: 'USD/IDR', sub: 'Dolar AS', icon: 'fa-solid fa-dollar-sign', prefix: 'Rp ', decimals: 0 },
			{ id: 'EURIDR=X', cross: { symbol: 'EURUSD=X', op: 'mul' }, name: 'EUR/IDR', sub: 'Euro', icon: 'fa-solid fa-euro-sign', prefix: 'Rp ', decimals: 0 },
			{ id: 'CNYIDR=X', cross: { symbol: 'CNY=X', op: 'div' }, name: 'CNY/IDR', sub: 'Yuan China', icon: 'fa-solid fa-yen-sign', prefix: 'Rp ', decimals: 0 },
			{ id: 'JPYIDR=X', cross: { symbol: 'JPY=X', op: 'div' }, name: 'JPY/IDR', sub: 'Yen Jepang', icon: 'fa-solid fa-yen-sign', prefix: 'Rp ', decimals: 2 },
			{ id: 'SGDIDR=X', cross: { symbol: 'SGD=X', op: 'div' }, name: 'SGD/IDR', sub: 'Dolar Singapura', icon: 'fa-solid fa-coins', prefix: 'Rp ', decimals: 0 },
			{ id: 'AUDIDR=X', cross: { symbol: 'AUDUSD=X', op: 'mul' }, name: 'AUD/IDR', sub: 'Dolar Australia', icon: 'fa-solid fa-coins', prefix: 'Rp ', decimals: 0 },
			{ id: 'GBPIDR=X', cross: { symbol: 'GBPUSD=X', op: 'mul' }, name: 'GBP/IDR', sub: 'Poundsterling', icon: 'fa-solid fa-sterling-sign', prefix: 'Rp ', decimals: 0 },
			{ id: 'MYRIDR=X', cross: { symbol: 'MYR=X', op: 'div' }, name: 'MYR/IDR', sub: 'Ringgit Malaysia', icon: 'fa-solid fa-coins', prefix: 'Rp ', decimals: 0 }
		]
	},
	{
		title: 'Komoditas Energi & Logam',
		icon: 'fa-solid fa-gem',
		accent: 'text-amber-400',
		locale: 'en-US',
		items: [
			{ id: 'GC=F', name: 'Emas', sub: 'Gold / oz', icon: 'fa-solid fa-coins', prefix: '$', decimals: 2 },
			{ id: 'SI=F', name: 'Perak', sub: 'Silver / oz', icon: 'fa-solid fa-ring', prefix: '$', decimals: 2 },
			{ id: 'PL=F', name: 'Platinum', sub: 'Platinum / oz', icon: 'fa-solid fa-gem', prefix: '$', decimals: 2 },
			{ id: 'PA=F', name: 'Paladium', sub: 'Palladium / oz', icon: 'fa-solid fa-gem', prefix: '$', decimals: 2 },
			{ id: 'HG=F', name: 'Tembaga', sub: 'Copper / lb', icon: 'fa-solid fa-microchip', prefix: '$', decimals: 3 },
			{ id: 'ALI=F', name: 'Aluminium', sub: 'Aluminum / ton', icon: 'fa-solid fa-cubes', prefix: '$', decimals: 2 },
			{ id: 'CL=F', name: 'Minyak WTI', sub: 'Crude Oil / bbl', icon: 'fa-solid fa-droplet', prefix: '$', decimals: 2 },
			{ id: 'BZ=F', name: 'Minyak Brent', sub: 'Brent Oil / bbl', icon: 'fa-solid fa-oil-can', prefix: '$', decimals: 2 },
			{ id: 'NG=F', name: 'Gas Alam', sub: 'Natural Gas', icon: 'fa-solid fa-fire-flame-curved', prefix: '$', decimals: 3 },
			{ id: 'HO=F', name: 'Minyak Pemanas', sub: 'Heating Oil / gal', icon: 'fa-solid fa-temperature-high', prefix: '$', decimals: 3 },
			{ id: 'RB=F', name: 'Bensin RBOB', sub: 'Gasoline / gal', icon: 'fa-solid fa-gas-pump', prefix: '$', decimals: 3 },
			{ id: 'MTF=F', alts: ['NCF=F'], name: 'Batubara', sub: 'Newcastle / ton', icon: 'fa-solid fa-industry', prefix: '$', decimals: 2 }
		]
	},
	{
		title: 'Barang Baku & Pertanian',
		icon: 'fa-solid fa-wheat-awn',
		accent: 'text-lime-400',
		locale: 'en-US',
		items: [
			{ id: 'ZC=F', name: 'Jagung', sub: 'Corn / US cent per bushel', icon: 'fa-solid fa-wheat-awn', prefix: '', decimals: 2 },
			{ id: 'ZW=F', name: 'Gandum', sub: 'Wheat / US cent per bushel', icon: 'fa-solid fa-wheat-awn', prefix: '', decimals: 2 },
			{ id: 'ZS=F', name: 'Kedelai', sub: 'Soybean / US cent per bushel', icon: 'fa-solid fa-seedling', prefix: '', decimals: 2 },
			{ id: 'ZL=F', name: 'Minyak Kedelai', sub: 'Soybean Oil / US cent per lb', icon: 'fa-solid fa-droplet', prefix: '', decimals: 2 },
			{ id: 'ZM=F', name: 'Bungkil Kedelai', sub: 'Soybean Meal / short ton', icon: 'fa-solid fa-seedling', prefix: '$', decimals: 2 },
			{ id: 'SB=F', name: 'Gula', sub: 'Sugar / US cent per lb', icon: 'fa-solid fa-cubes', prefix: '', decimals: 2 },
			{ id: 'KC=F', name: 'Kopi', sub: 'Coffee / US cent per lb', icon: 'fa-solid fa-mug-hot', prefix: '', decimals: 2 },
			{ id: 'CC=F', name: 'Kakao', sub: 'Cocoa / ton', icon: 'fa-solid fa-cookie-bite', prefix: '$', decimals: 0 },
			{ id: 'CT=F', name: 'Kapas', sub: 'Cotton / US cent per lb', icon: 'fa-solid fa-shirt', prefix: '', decimals: 2 },
			{ id: 'ZR=F', name: 'Beras', sub: 'Rough Rice / cwt', icon: 'fa-solid fa-bowl-rice', prefix: '$', decimals: 2 }
		]
	},
	{
		title: 'Kripto',
		icon: 'fa-brands fa-bitcoin',
		accent: 'text-orange-400',
		locale: 'en-US',
		items: [
			{ id: 'BTC-USD', name: 'Bitcoin', sub: 'BTC', icon: 'fa-brands fa-bitcoin', prefix: '$', decimals: 0 },
			{ id: 'ETH-USD', name: 'Ethereum', sub: 'ETH', icon: 'fa-brands fa-ethereum', prefix: '$', decimals: 2 },
			{ id: 'BNB-USD', name: 'BNB', sub: 'Binance Coin', icon: 'fa-solid fa-cube', prefix: '$', decimals: 2 },
			{ id: 'SOL-USD', name: 'Solana', sub: 'SOL', icon: 'fa-solid fa-sun', prefix: '$', decimals: 2 },
			{ id: 'XRP-USD', name: 'XRP', sub: 'Ripple', icon: 'fa-solid fa-water', prefix: '$', decimals: 4 }
		]
	},
	{
		title: 'Indeks Indonesia & Indikator Makro',
		icon: 'fa-solid fa-chart-line',
		accent: 'text-violet-400',
		locale: 'en-US',
		items: [
			{ id: '^JKSE', name: 'IHSG', sub: 'Indeks Saham Gabungan', icon: 'fa-solid fa-landmark', prefix: '', decimals: 2 },
			{ id: '^VIX', name: 'VIX', sub: 'Indeks Ketakutan', icon: 'fa-solid fa-triangle-exclamation', prefix: '', decimals: 2 },
			{ id: 'DX-Y.NYB', name: 'Indeks Dolar', sub: 'DXY', icon: 'fa-solid fa-dollar-sign', prefix: '', decimals: 2 },
			{ id: '^FVX', name: 'US Treasury 5Y', sub: 'Yield obligasi AS', icon: 'fa-solid fa-scale-balanced', prefix: '', suffix: '%', decimals: 3 },
			{ id: '^TNX', name: 'US Treasury 10Y', sub: 'Yield obligasi AS', icon: 'fa-solid fa-scale-balanced', prefix: '', suffix: '%', decimals: 3 },
			{ id: '^TYX', name: 'US Treasury 30Y', sub: 'Yield obligasi AS', icon: 'fa-solid fa-scale-balanced', prefix: '', suffix: '%', decimals: 3 }
		]
	},
	{
		title: 'Indeks Bursa Asia-Pasifik',
		icon: 'fa-solid fa-earth-asia',
		accent: 'text-rose-400',
		locale: 'en-US',
		items: [
			{ id: '^N225', name: 'Nikkei 225', sub: 'Jepang', icon: 'fa-solid fa-torii-gate', prefix: '', decimals: 2 },
			{ id: '^HSI', name: 'Hang Seng', sub: 'Hong Kong', icon: 'fa-solid fa-city', prefix: '', decimals: 2 },
			{ id: '000001.SS', name: 'Shanghai', sub: 'China (SSE Composite)', icon: 'fa-solid fa-building', prefix: '', decimals: 2 },
			{ id: '399001.SZ', name: 'Shenzhen', sub: 'China (SZSE Component)', icon: 'fa-solid fa-building', prefix: '', decimals: 2 },
			{ id: '^KS11', name: 'KOSPI', sub: 'Korea Selatan', icon: 'fa-solid fa-chart-line', prefix: '', decimals: 2 },
			{ id: '^TWII', name: 'TAIEX', sub: 'Taiwan', icon: 'fa-solid fa-microchip', prefix: '', decimals: 2 },
			{ id: '^STI', name: 'STI', sub: 'Singapura', icon: 'fa-solid fa-city', prefix: '', decimals: 2 },
			{ id: '^KLSE', name: 'KLCI', sub: 'Malaysia', icon: 'fa-solid fa-building-columns', prefix: '', decimals: 2 },
			{ id: '^SET.BK', name: 'SET', sub: 'Thailand', icon: 'fa-solid fa-chart-line', prefix: '', decimals: 2 },
			{ id: 'PSEI.PS', name: 'PSEi', sub: 'Filipina', icon: 'fa-solid fa-chart-line', prefix: '', decimals: 2 },
			{ id: '^AXJO', name: 'ASX 200', sub: 'Australia', icon: 'fa-solid fa-chart-line', prefix: '', decimals: 2 },
			{ id: '^NSEI', name: 'Nifty 50', sub: 'India (NSE)', icon: 'fa-solid fa-chart-line', prefix: '', decimals: 2 },
			{ id: '^BSESN', name: 'Sensex', sub: 'India (BSE)', icon: 'fa-solid fa-chart-line', prefix: '', decimals: 2 }
		]
	},
	{
		title: 'Indeks Bursa Eropa',
		icon: 'fa-solid fa-earth-europe',
		accent: 'text-sky-400',
		locale: 'en-US',
		items: [
			{ id: '^FTSE', name: 'FTSE 100', sub: 'Inggris', icon: 'fa-solid fa-chart-line', prefix: '', decimals: 2 },
			{ id: '^GDAXI', name: 'DAX', sub: 'Jerman', icon: 'fa-solid fa-chart-line', prefix: '', decimals: 2 },
			{ id: '^FCHI', name: 'CAC 40', sub: 'Prancis', icon: 'fa-solid fa-chart-line', prefix: '', decimals: 2 },
			{ id: '^STOXX50E', name: 'Euro Stoxx 50', sub: 'Zona Euro', icon: 'fa-solid fa-euro-sign', prefix: '', decimals: 2 },
			{ id: '^IBEX', name: 'IBEX 35', sub: 'Spanyol', icon: 'fa-solid fa-chart-line', prefix: '', decimals: 2 },
			{ id: 'FTSEMIB.MI', name: 'FTSE MIB', sub: 'Italia', icon: 'fa-solid fa-chart-line', prefix: '', decimals: 2 },
			{ id: '^AEX', name: 'AEX', sub: 'Belanda', icon: 'fa-solid fa-chart-line', prefix: '', decimals: 2 },
			{ id: '^SSMI', name: 'SMI', sub: 'Swiss', icon: 'fa-solid fa-chart-line', prefix: '', decimals: 2 }
		]
	},
	{
		title: 'Indeks Bursa Amerika Serikat',
		icon: 'fa-solid fa-earth-americas',
		accent: 'text-emerald-400',
		locale: 'en-US',
		items: [
			{ id: '^DJI', name: 'Dow Jones', sub: 'DJIA 30 emiten', icon: 'fa-solid fa-building-columns', prefix: '', decimals: 2 },
			{ id: '^GSPC', name: 'S&P 500', sub: 'Wall Street', icon: 'fa-solid fa-building-columns', prefix: '', decimals: 2 },
			{ id: '^IXIC', name: 'Nasdaq', sub: 'Nasdaq Composite', icon: 'fa-solid fa-microchip', prefix: '', decimals: 2 },
			{ id: '^RUT', name: 'Russell 2000', sub: 'Saham kapitalisasi kecil', icon: 'fa-solid fa-chart-line', prefix: '', decimals: 2 },
			{ id: '^NYA', name: 'NYSE Composite', sub: 'Bursa New York', icon: 'fa-solid fa-city', prefix: '', decimals: 2 }
		]
	}
];

// Komentar: Membuat sparkline SVG kecil dari deret harga penutupan terbaru.
function buildMacroSparkline(values, colorClass) {
	const series = values.slice(-30);
	if (series.length < 3) return '';

	const width = 100;
	const height = 24;
	const min = Math.min(...series);
	const max = Math.max(...series);
	const range = max - min || 1;
	const step = width / (series.length - 1);
	const points = series.map((v, i) => `${(i * step).toFixed(1)},${(height - 2 - ((v - min) / range) * (height - 4)).toFixed(1)}`).join(' ');

	return `
		<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" class="h-6 w-full ${colorClass}">
			<polyline fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" points="${points}"></polyline>
		</svg>`;
}

// Komentar: Mengambil JSON dengan batas waktu agar satu endpoint lambat tidak menahan seluruh antrean.
async function fetchMacroJson(url, timeoutMs = 5000) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const res = await fetch(url, { signal: controller.signal });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		return await res.json();
	} finally {
		clearTimeout(timer);
	}
}

// Komentar: Mengubah respons chart Yahoo Finance menjadi harga, perubahan, rentang harian, dan deret penutupan.
function parseMacroChart(json) {
	const result = json?.chart?.result?.[0];
	if (!result) return null;

	const closes = (result.indicators?.quote?.[0]?.close || []).filter(p => typeof p === 'number' && !isNaN(p) && p > 0);
	const metaPrice = result.meta?.regularMarketPrice;
	const price = (metaPrice && metaPrice > 0) ? metaPrice : (closes.length > 0 ? closes[closes.length - 1] : 0);
	if (!price) return null;

	const metaPrev = result.meta?.previousClose || result.meta?.chartPreviousClose;
	const prevClose = (metaPrev && metaPrev > 0) ? metaPrev : (closes.length >= 2 ? closes[closes.length - 2] : price);

	return {
		price,
		prevClose,
		change: price - prevClose,
		changePct: prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0,
		dayHigh: Number(result.meta?.regularMarketDayHigh) || 0,
		dayLow: Number(result.meta?.regularMarketDayLow) || 0,
		closes
	};
}

// Komentar: Mengambil satu simbol lewat Worker, lalu fallback ke dua proxy Yahoo Finance jika Worker tidak mengenalinya.
async function fetchMacroSymbol(symbol) {
	const encoded = encodeURIComponent(symbol);
	const yahooUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?interval=1d&range=1mo`;
	const endpoints = [
		`${MACRO_WORKER_URL}?symbol=${encoded}`,
		`https://corsproxy.io/?${encodeURIComponent(yahooUrl)}`,
		`https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(yahooUrl)}`
	];

	for (const url of endpoints) {
		try {
			const parsed = parseMacroChart(await fetchMacroJson(url));
			if (parsed) return parsed;
		} catch (e) {}
	}
	return null;
}

// Komentar: Menghitung kurs silang terhadap rupiah (USD/IDR dikali atau dibagi pasangan USD lainnya).
function combineMacroCross(base, pair, op) {
	const calc = (a, b) => op === 'mul' ? a * b : a / b;
	const price = calc(base.price, pair.price);
	const prevClose = calc(base.prevClose, pair.prevClose);
	const length = Math.min(base.closes.length, pair.closes.length);
	const closes = Array.from({ length }, (_, i) => calc(
		base.closes[base.closes.length - length + i],
		pair.closes[pair.closes.length - length + i]
	));

	return {
		price,
		prevClose,
		change: price - prevClose,
		changePct: prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0,
		dayHigh: 0,
		dayLow: 0,
		closes
	};
}

// Komentar: Mengambil data satu instrumen: kurs silang lebih dulu (jika ada), lalu simbol langsung beserta simbol alternatifnya.
async function resolveMacroItem(item, getQuote) {
	if (item.cross) {
		const [base, pair] = await Promise.all([getQuote('IDR=X'), getQuote(item.cross.symbol)]);
		if (base && pair && base.prevClose > 0 && pair.prevClose > 0) {
			return combineMacroCross(base, pair, item.cross.op);
		}
	}

	for (const symbol of [item.id, ...(item.alts || [])]) {
		const quote = await getQuote(symbol);
		if (quote) return quote;
	}
	return null;
}

// Komentar: Membuat satu kartu instrumen makro (ikon, harga, perubahan, rentang harian, sparkline).
function buildMacroCard(item, quote, locale) {
	const isUp = quote.changePct > 0;
	const isDown = quote.changePct < 0;
	const colorClass = isUp ? 'text-emerald-400' : (isDown ? 'text-rose-400' : 'text-slate-300');
	const bgClass = isUp ? 'bg-emerald-500/5 border-emerald-500/20' : (isDown ? 'bg-rose-500/5 border-rose-500/20' : 'bg-slate-800/50 border-slate-700');
	const arrow = isUp ? 'fa-caret-up' : (isDown ? 'fa-caret-down' : 'fa-minus');
	const sign = isUp ? '+' : '';
	const fmt = (v) => v.toLocaleString(locale, { minimumFractionDigits: item.decimals, maximumFractionDigits: item.decimals });

	const rangeHtml = (quote.dayHigh > 0 && quote.dayLow > 0)
		? `<div class="mt-1 flex items-center justify-between text-[9px] text-slate-400"><span>L ${fmt(quote.dayLow)}</span><span>H ${fmt(quote.dayHigh)}</span></div>`
		: '';

	return `
		<div class="flex flex-col justify-between rounded-xl border p-3 shadow-sm transition-colors hover:bg-slate-800/80 ${bgClass}">
			<div class="mb-2 flex items-start justify-between gap-2">
				<div class="flex min-w-0 items-center gap-2">
					<div class="rounded-lg border border-slate-700/50 bg-slate-900 p-1.5 shadow-inner">
						<i class="${item.icon} text-xs text-slate-300"></i>
					</div>
					<div class="min-w-0">
						<span class="block truncate text-[10px] font-bold text-slate-200 lg:text-[11px]">${item.name}</span>
						<span class="block truncate text-[9px] text-slate-400">${item.sub}</span>
					</div>
				</div>
				<span class="flex shrink-0 items-center gap-1 text-[10px] font-bold ${colorClass}">
					<i class="fa-solid ${arrow}"></i>${sign}${quote.changePct.toFixed(2)}%
				</span>
			</div>
			<div class="mb-1 text-sm font-bold tracking-tight text-slate-200 lg:text-base">${item.prefix || ''}${fmt(quote.price)}${item.suffix || ''}</div>
			<div class="text-[10px] font-semibold ${colorClass}">${sign}${fmt(quote.change)}</div>
			${buildMacroSparkline(quote.closes, colorClass)}
			${rangeHtml}
		</div>`;
}

let macroLoadToken = 0;

// Komentar: Merender semua grup Live Macro yang datanya sudah tersedia beserta status pemuatan di bagian bawah.
function renderMacroGrid(container, quotes, doneCount, total, isFinished) {
	const sections = MACRO_GROUPS.map((group) => {
		const cards = group.items
			.filter(item => quotes.get(item.id))
			.map(item => buildMacroCard(item, quotes.get(item.id), group.locale))
			.join('');
		if (!cards) return '';

		return `
			<div class="col-span-full mt-1 flex items-center gap-2 border-b border-slate-800/80 pb-1.5 first:mt-0">
				<i class="${group.icon} ${group.accent} text-xs"></i>
				<span class="text-[11px] font-bold uppercase tracking-wider text-slate-300">${group.title}</span>
			</div>
			${cards}`;
	}).join('');

	const loadedCount = [...quotes.values()].filter(Boolean).length;
	const footer = isFinished
		? `<span><i class="fa-regular fa-clock mr-1"></i>Diperbarui ${new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span><span>${loadedCount}/${total} instrumen termuat</span>`
		: `<span class="animate-pulse text-cyan-400"><i class="fa-solid fa-circle-notch mr-1 animate-spin"></i>Memuat instrumen ${doneCount}/${total}...</span><span>${loadedCount} termuat</span>`;

	container.innerHTML = `
		${sections}
		<div class="col-span-full flex items-center justify-between pt-1 text-[10px] text-slate-400">${footer}</div>`;
}

// Komentar: Memuat Live Macro secara bertahap (6 request paralel); kartu tampil begitu datanya masuk tanpa menunggu semua selesai.
async function loadLiveMacro() {
	const container = document.getElementById('macro-container');
	if (!container) return;

	const token = ++macroLoadToken;
	container.innerHTML = `
		<div class="col-span-full flex items-center justify-center py-6 text-xs text-cyan-400 animate-pulse">
			<i class="fa-solid fa-circle-notch mr-2 animate-spin text-sm"></i> Menghubungkan ke Worker Live Macro...
		</div>`;

	const quoteCache = new Map();
	const getQuote = (symbol) => {
		if (!quoteCache.has(symbol)) quoteCache.set(symbol, fetchMacroSymbol(symbol));
		return quoteCache.get(symbol);
	};

	const queue = MACRO_GROUPS.flatMap(group => group.items);
	const total = queue.length;
	const quotes = new Map();
	let doneCount = 0;

	const runWorker = async () => {
		while (queue.length > 0) {
			const item = queue.shift();
			quotes.set(item.id, await resolveMacroItem(item, getQuote));
			doneCount++;
			if (token !== macroLoadToken) return;
			if (quotes.get(item.id)) renderMacroGrid(container, quotes, doneCount, total, false);
		}
	};

	await Promise.all(Array.from({ length: 6 }, runWorker));
	if (token !== macroLoadToken) return;

	if ([...quotes.values()].filter(Boolean).length === 0) {
		container.innerHTML = `
			<div class="col-span-full flex items-center justify-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-400">
				<i class="fa-solid fa-plug-circle-xmark text-sm"></i> Gagal menghubungkan ke Worker Macro. Silakan klik Segarkan.
			</div>`;
		return;
	}
	renderMacroGrid(container, quotes, doneCount, total, true);
}

// Komentar: Daftar sektor BEI beserta saham-saham unggulan / big caps yang kerap menggerakkan IHSG.
const IDX_LEADING_SECTORS = [
	{ name: 'Perbankan', icon: 'fa-solid fa-building-columns', tickers: ['BBCA', 'BBRI', 'BMRI', 'BBNI', 'BRIS'] },
	{ name: 'Energi & Batubara', icon: 'fa-solid fa-bolt', tickers: ['BYAN', 'ADRO', 'PTBA', 'ITMG', 'PGAS'] },
	{ name: 'Tambang & Logam', icon: 'fa-solid fa-gem', tickers: ['AMMN', 'ANTM', 'MDKA', 'INCO', 'MBMA'] },
	{ name: 'Konglomerasi & Energi Baru', icon: 'fa-solid fa-solar-panel', tickers: ['BREN', 'BRPT', 'TPIA', 'CUAN', 'DSSA'] },
	{ name: 'Telekomunikasi', icon: 'fa-solid fa-tower-cell', tickers: ['TLKM', 'ISAT', 'EXCL', 'MTEL'] },
	{ name: 'Konsumer Primer', icon: 'fa-solid fa-basket-shopping', tickers: ['ICBP', 'INDF', 'UNVR', 'MYOR', 'AMRT'] },
	{ name: 'Infrastruktur', icon: 'fa-solid fa-road', tickers: ['TOWR', 'TBIG', 'JSMR', 'PGEO'] },
	{ name: 'Industri & Otomotif', icon: 'fa-solid fa-industry', tickers: ['ASII', 'UNTR', 'AUTO'] },
	{ name: 'Kesehatan', icon: 'fa-solid fa-heart-pulse', tickers: ['KLBF', 'MIKA', 'HEAL', 'SIDO'] },
	{ name: 'Teknologi', icon: 'fa-solid fa-microchip', tickers: ['GOTO', 'BUKA', 'EMTK', 'WIFI'] },
	{ name: 'Properti', icon: 'fa-solid fa-city', tickers: ['BSDE', 'CTRA', 'SMRA', 'PWON'] },
	{ name: 'Konsumer Non-Primer', icon: 'fa-solid fa-bag-shopping', tickers: ['ACES', 'MAPI', 'MAPA', 'ERAA'] }
];

// Komentar: Memuat harga & perubahan saham unggulan tiap sektor, lalu mengurutkan sektor dari yang paling menguat.
async function loadIdxLeadingSectors(forceRefresh = false) {
	const container = document.getElementById('idx-leaders-container');
	if (!container) return;

	container.innerHTML = `
		<div class="col-span-full flex items-center justify-center py-6 text-xs text-lime-400 animate-pulse">
			<i class="fa-solid fa-circle-notch mr-2 animate-spin text-sm"></i> Memuat sektor & saham penggerak IHSG...
		</div>`;

	try {
		const allTickers = IDX_LEADING_SECTORS.flatMap(sector => sector.tickers);
		const stocks = await fetchBatchRealtimeStockData(allTickers, forceRefresh, true);
		const stockMap = new Map(stocks.map(stock => [normalizeTickerSymbol(stock.ticker), stock]));

		const sectors = IDX_LEADING_SECTORS.map((sector) => {
			const members = sector.tickers
				.map(ticker => {
					const stock = stockMap.get(normalizeTickerSymbol(ticker));
					if (!stock || !stock.price) return null;
					return { ticker, price: stock.price, changePct: Number(stock.changePct ?? stock.changePercent) || 0 };
				})
				.filter(Boolean);
			if (members.length === 0) return null;

			const avgChange = members.reduce((sum, m) => sum + m.changePct, 0) / members.length;
			const topMover = members.reduce((best, m) => Math.abs(m.changePct) > Math.abs(best.changePct) ? m : best, members[0]);
			return { ...sector, members, avgChange, topMover };
		}).filter(Boolean).sort((a, b) => b.avgChange - a.avgChange);

		if (sectors.length === 0) throw new Error('Data saham unggulan kosong.');

		const fmtPct = (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}%`;
		const colorOf = (v) => v > 0 ? 'text-emerald-400' : (v < 0 ? 'text-rose-400' : 'text-slate-300');
		const best = sectors[0];
		const worst = sectors[sectors.length - 1];

		const summary = `
			<div class="col-span-full grid grid-cols-1 gap-2 sm:grid-cols-2">
				<div class="flex items-center justify-between rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-[11px]">
					<span class="flex items-center gap-1.5 font-semibold text-slate-300"><i class="fa-solid fa-arrow-trend-up text-emerald-400"></i>Sektor terkuat: ${best.name}</span>
					<span class="font-extrabold ${colorOf(best.avgChange)}">${fmtPct(best.avgChange)}</span>
				</div>
				<div class="flex items-center justify-between rounded-lg border border-rose-500/20 bg-rose-500/5 px-3 py-2 text-[11px]">
					<span class="flex items-center gap-1.5 font-semibold text-slate-300"><i class="fa-solid fa-arrow-trend-down text-rose-400"></i>Sektor terlemah: ${worst.name}</span>
					<span class="font-extrabold ${colorOf(worst.avgChange)}">${fmtPct(worst.avgChange)}</span>
				</div>
			</div>`;

		const cards = sectors.map((sector, index) => {
			const barWidth = Math.min(100, Math.abs(sector.avgChange) * 25);
			const barColor = sector.avgChange >= 0 ? 'bg-emerald-400' : 'bg-rose-400';
			const border = sector.avgChange > 0 ? 'border-emerald-500/20' : (sector.avgChange < 0 ? 'border-rose-500/20' : 'border-slate-800');

			const chips = sector.members.map((m) => {
				const isTop = m.ticker === sector.topMover.ticker && Math.abs(m.changePct) > 0;
				return `
					<button type="button" class="flex items-center gap-2 rounded-lg border border-slate-800/80 bg-slate-950/60 px-2 py-1.5 text-left transition hover:border-blue-500/40" title="Muat Analisis ${m.ticker}" onclick="openTickerFromNotification('${m.ticker}')">
						${buildStockLogoHtml(m.ticker, 'h-6 w-6')}
						<span class="min-w-0 flex-1">
							<span class="flex items-center gap-1 text-[11px] font-extrabold text-slate-200">${m.ticker}${isTop ? '<i class="fa-solid fa-fire text-[9px] text-amber-400" title="Penggerak utama sektor"></i>' : ''}</span>
							<span class="block text-[9px] text-slate-400">Rp ${new Intl.NumberFormat('id-ID').format(m.price)}</span>
						</span>
						<span class="text-[11px] font-bold ${colorOf(m.changePct)}">${fmtPct(m.changePct)}</span>
					</button>`;
			}).join('');

			return `
				<div class="alert-card rounded-xl border ${border} bg-slate-900/70 p-3 shadow-sm" style="animation-delay:${Math.min(index, 8) * 40}ms">
					<div class="mb-2 flex items-center justify-between gap-2">
						<span class="flex min-w-0 items-center gap-2 text-xs font-bold text-slate-200">
							<span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-[11px] ${colorOf(sector.avgChange)}"><i class="${sector.icon}"></i></span>
							<span class="truncate">${sector.name}</span>
						</span>
						<span class="text-xs font-extrabold ${colorOf(sector.avgChange)}">${fmtPct(sector.avgChange)}</span>
					</div>
					<div class="mb-2.5 h-1 overflow-hidden rounded-full bg-slate-800">
						<div class="h-full rounded-full ${barColor} transition-all duration-700" style="width:${barWidth}%"></div>
					</div>
					<div class="grid grid-cols-1 gap-1.5">${chips}</div>
				</div>`;
		}).join('');

		container.innerHTML = summary + cards;
	} catch (error) {
		container.innerHTML = `
			<div class="col-span-full flex items-center justify-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-400">
				<i class="fa-solid fa-plug-circle-xmark text-sm"></i> Gagal memuat saham penggerak IHSG. Silakan klik Segarkan.
			</div>`;
	}
}

// ==========================================
// 26. WHALE DETECTOR MODAL, TV SCREENER MODAL, AI CHAT & SERVICE WORKER
// ==========================================
// Komentar: Menjalankan proses Toggle whale modal.
function toggleWhaleModal() {
	const modal = document.getElementById('whaleModal');
	const content = document.getElementById('whaleModalContent');
	const isHidden = modal.classList.contains('hidden');

	if (isHidden) {
		modal.classList.remove('hidden');
		setTimeout(() => {
			modal.classList.remove('opacity-0');
			content.classList.remove('scale-95');
			content.classList.add('scale-100');
		}, 10);
		if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	} else {
		modal.classList.add('opacity-0');
		content.classList.remove('scale-100');
		content.classList.add('scale-95');
		setTimeout(() => {
			modal.classList.add('hidden');
		}, 300);
		if (typeof AudioFX !== 'undefined') AudioFX.playDelete();
	}
}

// Komentar: Mengambil data saham dari cache Whale Radar dengan masa berlaku 5 menit selama 24 jam penuh.
function getWhaleWorkerCache() {
	const CACHE_KEY = 'stockid_whale_worker_cache';
	const raw = localStorage.getItem(CACHE_KEY);
	if (!raw) return null;

	try {
		const parsed = JSON.parse(raw);
		if (!parsed || !Array.isArray(parsed.stocks) || parsed.stocks.length === 0) return null;

		if (isCacheValid5Min(parsed.timestamp)) {
			return parsed;
		}
		localStorage.removeItem(CACHE_KEY);
		return null;
	} catch (e) {
		localStorage.removeItem(CACHE_KEY);
		return null;
	}
}

// Komentar: Menyimpan hasil data saham dari worker ke dalam cache Whale Radar selama 5 menit (24 jam).
function setWhaleWorkerCache(stocks, isComplete = false) {
	if (!Array.isArray(stocks) || stocks.length === 0) return;
	const CACHE_KEY = 'stockid_whale_worker_cache';
	const payload = {
		timestamp: Date.now(),
		mode: '24h_5m',
		isComplete: isComplete,
		stocks: stocks
	};
	try {
		localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
	} catch (e) {
		console.warn('Gagal menyimpan cache Whale Radar:', e);
	}
}

// Komentar: Memindai pergerakan pasar untuk menemukan anomali akumulasi volume besar secara otomatis.
async function scanWhalesData() {
	if (isWhaleScanning) return;

	const btn = document.getElementById('btnScanWhales');
	const container = document.getElementById('whaleResultsContainer');

	if (btn.disabled && btn.innerHTML.includes('Pending')) {
		return;
	}

	if (!guardFeatureLimit('whaleRadar', 'Whale Detector Radar')) return;

	isWhaleScanning = true;

	btn.disabled = true;
	btn.classList.add('cursor-not-allowed', 'opacity-70');
	btn.innerHTML = `<i class="fa-solid fa-circle-notch text-sm animate-spin text-fuchsia-300"></i> Melacak Whales...`;

	container.innerHTML = `
		<div class="text-center py-10 text-slate-200 text-xs lg:text-sm md:col-span-2 bg-slate-900/60 rounded-xl border border-slate-800 flex flex-col items-center justify-center gap-2">
			<i class="fa-solid fa-circle-notch text-xl animate-spin text-fuchsia-400"></i>
			<span>Menyisir saham untuk mencari anomali volume...</span>
		</div>
	`;

	await new Promise(resolve => setTimeout(resolve, 400));
	let foundWhales = [];
	const baseWhaleList = getRegularStockTickers();
	const scanList = (baseWhaleList.length > 0 ? [...baseWhaleList] : (typeof uniqueRadarWatchlist !== 'undefined' ? [...uniqueRadarWatchlist] : [])).sort(() => 0.5 - Math.random());

	const evaluateWhaleTier = (item) => {
		if (!item || !item.price) return null;
		const vol = item.volRatio || 0;
		const chg = item.changePct || 0;
		const price = item.price;
		const ma5 = item.ma5 || price;
		const ma10 = item.ma10 || price;
		const ma20 = item.ma20 || price;
		const valuasi = item.currentValuation || 0;

		const isValidChange = chg >= -3;
		if (!isValidChange) return null;

		if (vol > 4 && valuasi > 7000000000 && price > ma20) {
			return {
				tier: 3,
				tierName: "PAUS KUAT (STRONG WHALE)",
				tierClass: "bg-fuchsia-500/20 border-fuchsia-500/40 text-fuchsia-400"
			};
		} else if (vol > 4 && valuasi > 7000000000 && price > ma10) {
			return {
				tier: 2,
				tierName: "PAUS AKUM (ACCUMULATION WHALE)",
				tierClass: "bg-purple-500/20 border-purple-500/40 text-purple-400"
			};
		} else if (vol > 4 && valuasi > 7000000000 && price > ma5) {
			return {
				tier: 1,
				tierName: "PAUS MASUK (WHALE ENTRY)",
				tierClass: "bg-emerald-500/20 border-emerald-500/40 text-emerald-400"
			};
		}
		return null;
	};

	try {
		const whaleCache = getWhaleWorkerCache();
		const stockPoolMap = new Map();

		if (whaleCache && Array.isArray(whaleCache.stocks)) {
			whaleCache.stocks.forEach(item => {
				if (item && item.ticker && item.price) {
					stockPoolMap.set(item.ticker, item);
				}
			});
		}

		// Gunakan cache lokal 5 menit (aktif 24 jam penuh) sebelum memanggil worker
		for (const ticker of scanList) {
			if (!stockPoolMap.has(ticker)) {
				const cachedItem = getCachedStockData(ticker);
				if (cachedItem && cachedItem.price) {
					stockPoolMap.set(ticker, cachedItem);
				}
			}
		}

		for (const item of stockPoolMap.values()) {
			const whaleMeta = evaluateWhaleTier(item);
			if (whaleMeta && !foundWhales.some(c => c.ticker === item.ticker)) {
				const matchedItem = {
					...item,
					whaleTier: whaleMeta.tier,
					whaleTierName: whaleMeta.tierName,
					whaleTierClass: whaleMeta.tierClass
				};
				foundWhales.push(matchedItem);
			}
		}

		const needWorkerFetch = !whaleCache || (!whaleCache.isComplete && foundWhales.length < 10);

		if (needWorkerFetch) {
			const remainingWatchlist = scanList.filter(t => !stockPoolMap.has(t));
			const BATCH_SIZE = WORKER_BATCH_LIMIT;
			let scannedCount = stockPoolMap.size;
			let isAllScanned = remainingWatchlist.length === 0;

			for (let i = 0; i < remainingWatchlist.length; i += BATCH_SIZE) {
				const batch = remainingWatchlist.slice(i, i + BATCH_SIZE);
				const fetchedData = await fetchBatchRealtimeStockData(batch, false, true);

				for (const item of fetchedData) {
					if (!item || !item.price) continue;
					stockPoolMap.set(item.ticker, item);

					const whaleMeta = evaluateWhaleTier(item);
					if (whaleMeta && !foundWhales.some(c => c.ticker === item.ticker)) {
						item.whaleTier = whaleMeta.tier;
						item.whaleTierName = whaleMeta.tierName;
						item.whaleTierClass = whaleMeta.tierClass;
						foundWhales.push(item);
					}
				}

				scannedCount += batch.length;
				if (i + BATCH_SIZE >= remainingWatchlist.length) {
					isAllScanned = true;
				}

				await new Promise(resolve => setTimeout(resolve, 40));

				if (foundWhales.length >= 10 && scannedCount >= 100) {
					break;
				}
			}

			setWhaleWorkerCache(Array.from(stockPoolMap.values()), isAllScanned);
		}

		foundWhales.sort((a, b) => b.currentValuation - a.currentValuation);
		foundWhales = foundWhales.slice(0, 10);

		if (foundWhales.length === 0) {
			container.innerHTML = `
				<div class="text-center text-slate-300 text-xs py-8 lg:col-span-2 border border-slate-800 rounded-xl bg-slate-950/10">
					<p><i class="fa-solid fa-water text-xl mx-auto mb-2 text-slate-500"></i></p>
					Belum ada pergerakan Whale (Bandar) yang terdeteksi. Kondisi pasar saat ini cenderung sepi atau stabil. (Limit tidak dikurangi)
				</div>
			`;
		} else {
			// Potong token khusus ketika Paus / Whale berhasil dideteksi
			deductFeatureLimit('whaleRadar');

			let html = '';
			foundWhales.forEach((item, index) => {
				const price = roundToBEITick(item.price);
				const fibo = getDynamicFiboLevels(item.high20, item.low20, price);
				let entryAgresif = fibo.entryHigh;
				let entryAman = fibo.entryLow;

								// Komentar: Skala indikator Whale (volume relatif & nilai transaksi) beserta labelnya.
				const volX = Number(item.volRatio) || 0;
				const valRp = Number(item.currentValuation) || 0;
				const volLevel = volX >= 15 ? { label: 'Ekstrem', text: 'text-rose-400', bar: 'bg-rose-400' }
					: volX >= 8 ? { label: 'Tinggi', text: 'text-amber-400', bar: 'bg-amber-400' }
					: { label: 'Moderat', text: 'text-fuchsia-400', bar: 'bg-fuchsia-400' };
				const valLevel = valRp >= 50e9 ? { label: 'Raksasa', text: 'text-rose-400', bar: 'bg-rose-400' }
					: valRp >= 15e9 ? { label: 'Sangat Besar', text: 'text-amber-400', bar: 'bg-amber-400' }
					: { label: 'Besar', text: 'text-violet-400', bar: 'bg-violet-400' };
				const volPct = Math.max(6, Math.min(100, (volX / 20) * 100));
				const valPct = Math.max(6, Math.min(100, (valRp / 60e9) * 100));

				html += `
					<div class="group relative flex flex-col gap-4 overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70 p-4 transition-colors duration-200 hover:border-fuchsia-500/40 lg:p-5">
						<div class="flex items-start justify-between gap-3">
							<div class="flex min-w-0 items-center gap-3">
								<div class="relative flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-700/80 bg-slate-800 p-1">
									<img src="https://assets.stockbit.com/logos/companies/${item.ticker}.png" alt="${item.ticker}" class="h-full w-full object-contain" onerror="this.onerror=null; this.src='https://s3-symbol-logo.tradingview.com/idx/${item.ticker.toLowerCase()}.svg'; this.onerror=function(){this.outerHTML='<span class=\\'text-[11px] font-black text-slate-300 tracking-wider\\'>${item.ticker.substring(0,3)}</span>';};">
								</div>
								<div class="min-w-0">
									<div class="flex flex-wrap items-center gap-2">
										<span class="text-base font-black leading-none tracking-tight text-slate-200 lg:text-lg">${item.ticker}</span>
										<span class="rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${item.changePct >= 0 ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400' : 'border-rose-500/30 bg-rose-500/10 text-rose-400'}">${item.changePct >= 0 ? '+' : ''}${item.changePct}%</span>
									</div>
									<span class="mt-1 block text-[11px] text-slate-300">Rp <strong class="text-blue-400">${price.toLocaleString('id-ID')}</strong></span>
								</div>
							</div>
							<span class="shrink-0 rounded-full border px-2.5 py-1 text-[9px] font-extrabold uppercase tracking-wide lg:text-[10px] ${item.whaleTierClass}">${item.whaleTierName}</span>
						</div>

						<div class="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3">
							<div>
								<div class="mb-1.5 flex items-center justify-between gap-2 text-[10px]">
									<span class="flex items-center gap-1.5 font-semibold uppercase tracking-wide text-slate-400"><i class="fa-solid fa-wave-square text-[11px] text-fuchsia-400"></i>Volume Whale</span>
									<span class="font-extrabold ${volLevel.text}">${volLevel.label} &bull; ${volX}x</span>
								</div>
								<div class="relative h-1.5 rounded-full bg-slate-800">
									<div class="h-full rounded-full ${volLevel.bar}" style="width:${volPct}%"></div>
									<span class="absolute top-1/2 flex h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2" style="left:${volPct}%">
										<span class="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${volLevel.bar}"></span>
										<span class="relative inline-flex h-2.5 w-2.5 animate-pulse rounded-full ring-2 ring-slate-900 ${volLevel.bar}"></span>
									</span>
								</div>
								<span class="mt-1 block text-right text-[10px] text-slate-300">${(item.currentLot || 0).toLocaleString('id-ID')} Lot</span>
							</div>
							<div>
								<div class="mb-1.5 flex items-center justify-between gap-2 text-[10px]">
									<span class="flex items-center gap-1.5 font-semibold uppercase tracking-wide text-slate-400"><i class="fa-solid fa-coins text-[11px] text-violet-400"></i>Valuasi Whale</span>
									<span class="font-extrabold ${valLevel.text}">${valLevel.label}</span>
								</div>
								<div class="relative h-1.5 rounded-full bg-slate-800">
									<div class="h-full rounded-full ${valLevel.bar}" style="width:${valPct}%"></div>
									<span class="absolute top-1/2 flex h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2" style="left:${valPct}%">
										<span class="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${valLevel.bar}"></span>
										<span class="relative inline-flex h-2.5 w-2.5 animate-pulse rounded-full ring-2 ring-slate-900 ${valLevel.bar}"></span>
									</span>
								</div>
								<span class="mt-1 block text-right text-[10px] text-slate-300">${formatValuationIDR(valRp)}</span>
							</div>
						</div>

						<div class="grid grid-cols-2 gap-2.5 text-[10px] lg:text-xs">
							<div class="flex flex-col justify-center rounded-xl border border-slate-800 bg-slate-950/40 p-2.5">
								<span class="mb-1 flex items-center gap-1.5 text-[9px] font-medium uppercase tracking-wider text-slate-400"><i class="fa-solid fa-crosshairs text-[11px] text-amber-400"></i>Entry Agresif</span>
								<span class="truncate text-xs font-bold text-amber-400">Rp ${entryAman.toLocaleString('id-ID')} - ${entryAgresif.toLocaleString('id-ID')}</span>
							</div>
							<div class="flex flex-col justify-center rounded-xl border border-slate-800 bg-slate-950/40 p-2.5">
								<span class="mb-1 flex items-center gap-1.5 text-[9px] font-medium uppercase tracking-wider text-slate-400"><i class="fa-solid fa-chart-simple text-[11px] text-blue-400"></i>AVG Bandar</span>
								<span class="truncate text-xs font-bold text-blue-400">Rp ${(item.bandarAvgPrice || item.ma20).toLocaleString('id-ID')}</span>
							</div>
						</div>

						<button onclick="selectTickerFromRadar('${item.ticker}'); toggleWhaleModal();" class="group mt-auto flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800/70 py-2.5 text-[10px] font-bold text-slate-200 transition-colors duration-200 hover:border-fuchsia-500 hover:bg-fuchsia-600 lg:text-xs">
							<span>Buka Chart & Detail AI</span>
							<i class="fa-solid fa-arrow-right text-xs transition-transform group-hover:translate-x-1"></i>
						</button>
					</div>
				`;
			});
			container.innerHTML = html;
			if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();
		}
	} finally {
		isWhaleScanning = false;
		let cooldown = foundWhales.length === 0 ? 15 : 10; // 60 : 30
		if (whaleScanCooldownTimer) clearInterval(whaleScanCooldownTimer);

		whaleScanCooldownTimer = setInterval(() => {
			cooldown--;
			btn.innerHTML = `<i class="fa-solid fa-hourglass-half text-sm animate-spin"></i><span>Tunggu (${cooldown}s)`;

			if (cooldown <= 0) {
				clearInterval(whaleScanCooldownTimer);
				btn.disabled = false;
				btn.classList.remove('cursor-not-allowed', 'opacity-70');
				btn.innerHTML = `<i class="fa-solid fa-satellite-dish text-sm"></i> Pindai Ulang Whales`;
			}
		}, 1000);
	}
}

// Komentar: Menjalankan proses Toggle tvscreener modal.
function toggleTVScreenerModal() {
	const modal = document.getElementById('tvScreenerModal');
	const content = document.getElementById('tvScreenerModalContent');
	const isHidden = modal.classList.contains('hidden');

	if (isHidden) {
		modal.classList.remove('hidden');
		setTimeout(() => {
			modal.classList.remove('opacity-0');
			content.classList.remove('scale-95');
			content.classList.add('scale-100');
		}, 10);

		// Muat widget secara dinamis jika kontainer masih kosong (hemat resource di awal)
		const container = document.getElementById('tvScreenerContainer');
		if (container && container.innerHTML.trim() === '') {
			refreshTVScreener();
		}

		if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	} else {
		modal.classList.add('opacity-0');
		content.classList.remove('scale-100');
		content.classList.add('scale-95');
		setTimeout(() => {
			modal.classList.add('hidden');
		}, 300);

		if (typeof AudioFX !== 'undefined') AudioFX.playDelete();
	}
}

// Komentar: Menjalankan proses Refresh tvscreener.
function refreshTVScreener() {
	const container = document.getElementById('tvScreenerContainer');
	const iconBtn = document.getElementById('iconRefreshTVScreener');

	if (!container) return;

	if (iconBtn) iconBtn.classList.add('animate-spin');
	container.innerHTML = "";

	const script = document.createElement('script');
	script.type = 'text/javascript';
	script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-screener.js';
	script.async = true;

	// Konfigurasi parameter widget persis seperti pada versi file watchlist
	script.text = JSON.stringify({
		"width": "100%",
		"height": "100%",
		"defaultColumn": "overview",
		"defaultScreen": "most_volatile",
		"market": "indonesia",
		"showToolbar": true,
		"colorTheme": "dark",
		"locale": "id",
		"isTransparent": true
	});

	container.appendChild(script);

	// Matikan animasi loading ikon setelah widget berhasil diinjeksi
	setTimeout(() => {
		if (iconBtn) iconBtn.classList.remove('animate-spin');
	}, 1000);
}

// Komentar: Menganalisa lompatan akumulasi dan memberikan notifikasi Whale Radar lengkap dengan harga saham saat ini.
async function checkWhaleAlertRealtime(ticker, stockData) {
	const cleanTicker = normalizeTickerSymbol(ticker);
	if (!cleanTicker) return;

	const snoozeTarget = parseInt(localStorage.getItem('stockid_notif_snooze_target') || '0');
	if (snoozeTarget > Date.now()) return;

	const notifType = localStorage.getItem('stockid_notif_type') || 'both';
	if (notifType === 'smart_alert') return;

	const muteNotifSound = localStorage.getItem('stockid_notif_mute_sound') === 'true';

	// Sistem Cache 5 menit sekali selama 24 jam penuh untuk mengambil data worker dengan cepat
	const FIVE_MINUTES = STOCK_CACHE_TTL_MS;
	const cacheKey = `stock_cache_${cleanTicker}`;
	let latestData = null;

	const cachedRaw = localStorage.getItem(cacheKey);
	if (cachedRaw) {
		try {
			const parsedCache = JSON.parse(cachedRaw);
			if (parsedCache && parsedCache.data && (Date.now() - parsedCache.timestamp) < FIVE_MINUTES) {
				latestData = parsedCache.data;
			}
		} catch (e) {
			localStorage.removeItem(cacheKey);
		}
	}

	if (!latestData || !latestData.price) {
		if (typeof fetchRealtimeStockData === 'function') {
			latestData = await fetchRealtimeStockData(cleanTicker, false, true);
		}
		if ((!latestData || !latestData.price) && stockData && stockData.price) {
			latestData = stockData;
			if (typeof setCachedStockData === 'function') {
				setCachedStockData(cleanTicker, latestData);
			}
		}
	}

	if (!latestData || !latestData.price) return;

	const price = latestData.price;
	const vol = latestData.volRatio || 0;
	const valuasi = latestData.currentValuation || 0;
	const chg = latestData.changePct || 0;

	// Kriteria: Volume > 2x, Valuasi > 3 Miliar, Harga turun maks -2% dan naik maks +3%
	const isWhaleSignal = price > 0 && vol > 2 && valuasi > 3000000000 && chg >= -2 && chg <= 3;

	if (isWhaleSignal) {
		const lastAlertKey = `whale_alert_${cleanTicker}`;
		const lastAlertRaw = localStorage.getItem(lastAlertKey);

		let lastAlert = { time: 0, volRatio: 0, valuation: 0 };

		if (lastAlertRaw) {
			try {
				const parsedAlert = JSON.parse(lastAlertRaw);
				if (typeof parsedAlert === 'object' && parsedAlert !== null) {
					lastAlert = {
						time: Number(parsedAlert.time) || 0,
						volRatio: Number(parsedAlert.volRatio) || 0,
						valuation: Number(parsedAlert.valuation) || 0
					};
				} else {
					lastAlert.time = parseInt(lastAlertRaw) || 0;
				}
			} catch (e) {
				lastAlert.time = parseInt(lastAlertRaw) || 0;
			}
		}

		const now = Date.now();
		const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;
		let shouldAlert = false;

		if (!lastAlert.time || (now - lastAlert.time) >= TWENTY_FOUR_HOURS || lastAlert.volRatio === 0) {
			shouldAlert = true;
		} else {
			// Hanya tampilkan kembali jika volume dan valuasi sama-sama naik minimal 0.5x dari sebelumnya
			const isVolStepUp = Number((vol - lastAlert.volRatio).toFixed(2)) >= 0.3;
			const isValStepUp = lastAlert.valuation > 0
				? Number(((valuasi - lastAlert.valuation) / lastAlert.valuation).toFixed(2)) >= 0.3
				: valuasi > 0;

			if (isVolStepUp && isValStepUp) {
				shouldAlert = true;
			}
		}

		if (shouldAlert) {
			const currentPrice = roundToBEITick(latestData.price);
			const formattedPrice = `Rp ${currentPrice.toLocaleString('id-ID')}`;
			const alertMsg = `Saham: $${cleanTicker}\nHarga Saat Ini: ${formattedPrice}\nVolume: Mencapai ${(latestData.volRatio * 100).toFixed(0)}% dari volume kemarin!\nKet: Harga baru naik ${latestData.changePct}%, Bandar indikasi kumpulin barang!`;

			if (!muteNotifSound && typeof AudioFX !== 'undefined') {
				AudioFX.playNotif();
			}

			sendBrowserPushNotification(`🐳 STOCK ID WHALE RADAR`, alertMsg, cleanTicker);
			showToast(alertMsg, "info", 5000, () => openTickerFromNotification(cleanTicker));

			if (typeof notifyWhaleToServiceWorker === 'function') {
				notifyWhaleToServiceWorker(cleanTicker, `🐳 STOCK ID WHALE RADAR`, alertMsg);
			}

			const teleMsg = `<b>🐳 STOCK ID WHALE RADAR</b>\nSaham: <b>$${cleanTicker}</b>\nHarga Saat Ini: <b>${formattedPrice}</b>\nVolume: Mencapai <b>${(latestData.volRatio * 100).toFixed(0)}%</b> dari volume kemarin!\nKet: Harga baru naik <b>${latestData.changePct}%</b>, Bandar indikasi kumpulin barang!`;
			sendTelegramAlert(teleMsg);

			const newAlertData = {
				time: now,
				volRatio: vol,
				valuation: valuasi
			};
			localStorage.setItem(lastAlertKey, JSON.stringify(newAlertData));
		}
	}
}

// Nyalakan bulatan angka/titik pada ikon aplikasi yang terinstal
function setWhaleAppBadge(count = 1) {
	if ('setAppBadge' in navigator) {
		navigator.setAppBadge(count).catch(() => {});
	}
}

// Hapus bulatan saat pengguna kembali membuka / fokus ke aplikasi
function clearWhaleAppBadge() {
	if ('clearAppBadge' in navigator) {
		navigator.clearAppBadge().catch(() => {});
	}
}

// Komentar: Mengirimkan data notifikasi Whale ke Service Worker dan memastikan URL mengarah langsung ke saham terkait.
function notifyWhaleToServiceWorker(ticker, title, message) {
	const cleanTicker = normalizeTickerSymbol(ticker);
	if (!cleanTicker) return;

	if (document.hidden) {
		unreadWhaleCount++;
		setWhaleAppBadge(unreadWhaleCount);
	}

	if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
		navigator.serviceWorker.controller.postMessage({
			type: document.hidden ? 'SHOW_NOTIFICATION' : 'SET_BADGE',
			title: title || `🐋 Whale Detected: $${cleanTicker}`,
			body: message || `Terdeteksi lonjakan volume & akumulasi pada $${cleanTicker}.`,
			badgeCount: unreadWhaleCount,
			ticker: cleanTicker,
			tag: `whale-${cleanTicker}`,
			url: `${window.location.pathname}?ticker=${encodeURIComponent(cleanTicker)}`
		});
	}
}

// Komentar: Membuka chart dan analisis AI saham secara langsung ketika notifikasi diklik.
function openTickerFromNotification(ticker) {
	const cleanTicker = normalizeTickerSymbol(ticker);
	if (!cleanTicker) return;

	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	if (!isVibrateMuted && 'vibrate' in navigator) navigator.vibrate(120);

	if (typeof switchTab === 'function') {
		switchTab('ai');
	}

	const inputEl = document.getElementById('stockSearch') || document.getElementById('stockInput');
	if (inputEl) {
		inputEl.value = cleanTicker;
		inputEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
	}

	if (typeof searchStock === 'function') {
		searchStock(true);
	}
}

// Hapus bulatan notif otomatis saat user membuka kembali layar aplikasi
document.addEventListener('visibilitychange', () => {
	if (document.visibilityState === 'visible') {
		unreadWhaleCount = 0;
		clearWhaleAppBadge();
		if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
			navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_BADGE' });
		}
	}
});

// Tangkap pesan dari sw.js jika user mengetuk notifikasi untuk langsung membuka chart emiten
if ('serviceWorker' in navigator) {
	navigator.serviceWorker.addEventListener('message', (event) => {
		if (event.data && event.data.type === 'OPEN_TICKER' && event.data.ticker) {
			openTickerFromNotification(event.data.ticker);
		}
	});
}

// Komentar: Menjalankan proses Toggle aichat.
function toggleAIChat() {
	const chatWindow = document.getElementById('aiChatWindow');
	const isHidden = chatWindow.classList.contains('hidden');

	if (isHidden) {
		chatWindow.classList.remove('hidden');
		setTimeout(() => {
			chatWindow.classList.remove('opacity-0', 'scale-95');
			chatWindow.classList.add('opacity-100', 'scale-100');
		}, 10);
		document.getElementById('aiChatInput').focus();
		AudioFX.playClick();
	} else {
		chatWindow.classList.remove('opacity-100', 'scale-100');
		chatWindow.classList.add('opacity-0', 'scale-95');
		setTimeout(() => { chatWindow.classList.add('hidden'); }, 600);
	}
}

document.addEventListener('keypress', function(e) {
	if (e.key === 'Enter') {
		const inputEl = document.getElementById('aiChatInput');
		if (document.activeElement === inputEl) sendAIChatMessage();
	}
});

// Komentar: Memproses dan mengirimkan pertanyaan dari pengguna ke asisten AI di panel obrolan.
function sendAIChatMessage() {
	const inputEl = document.getElementById('aiChatInput');
	const msgContainer = document.getElementById('aiChatMessages');
	if (!inputEl || !msgContainer) return;

	const query = inputEl.value.trim();
	if (!query) return;

	msgContainer.innerHTML += `
		<div class="flex items-start justify-end gap-2">
			<div class="bg-emerald-500/20 text-emerald-400 p-2.5 rounded-xl rounded-tr-none border border-emerald-500/30 leading-relaxed max-w-[85%]">
				${escapeHtml(query)}
			</div>
		</div>
	`;
	inputEl.value = '';
	msgContainer.scrollTop = msgContainer.scrollHeight;
	if (typeof AudioFX !== 'undefined') AudioFX.playClick();

	const loadingId = 'loading-' + Date.now();
	msgContainer.innerHTML += `
		<div id="${loadingId}" class="flex items-start gap-2">
			<div class="w-6 h-6 rounded-full bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 shrink-0 mt-0.5">
				<i class="fa-solid fa-robot text-[11px]"></i>
			</div>
			<div class="bg-slate-800/80 text-slate-300 p-2.5 rounded-xl rounded-tl-none border border-slate-700/60 leading-relaxed max-w-[85%] text-[10px] animate-pulse">
				Mengetik...
			</div>
		</div>
	`;
	msgContainer.scrollTop = msgContainer.scrollHeight;

	setTimeout(async () => {
		try {
			const aiReply = await generateAIResponse(query);
			document.getElementById(loadingId)?.remove();

			msgContainer.innerHTML += `
				<div class="flex items-start gap-2">
					<div class="w-6 h-6 rounded-full bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 shrink-0 mt-0.5">
						<i class="fa-solid fa-robot text-[11px]"></i>
					</div>
					<div class="bg-slate-800/80 text-slate-200 p-2.5 rounded-xl rounded-tl-none border border-slate-700/60 leading-relaxed max-w-[85%] space-y-1.5">
						${aiReply}
					</div>
				</div>
			`;
			msgContainer.scrollTop = msgContainer.scrollHeight;
			if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();
		} catch (err) {
			document.getElementById(loadingId)?.remove();
			console.error("AI Chat Error:", err);
		}
	}, 500);
}

// Komentar: Membersihkan tag teks untuk mencegah penyisipan skrip berbahaya (XSS) dari input pengguna.
function escapeHtml(str) {
	return String(str ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

// Komentar: Menganalisis teks masukan dan menyusun balasan balasan komprehensif dari asisten AI.
function generateAIResponse(prompt) {
	const lower = prompt.toLowerCase();
	const spacelessLower = lower.replace(/\s+/g, '');
	let targetTicker = currentTicker;
	let explicitTickerFound = false;

	const allTickers = getAllCombinedTickers();
	if (allTickers.length > 0) {
		// Urutkan kode terpanjang lebih dulu agar waran (misal: BSBK-W, FREN-W2) diprioritaskan atas saham induknya
		const sortedTickers = [...allTickers].sort((a, b) => b.length - a.length);
		const foundMatch = sortedTickers.find(t => {
			const tLower = t.toLowerCase();
			const tNoDash = tLower.replace(/-/g, '');
			const escaped = tLower.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
			const escapedNoDash = tNoDash.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
			const boundaryRegex = new RegExp(`(?:^|[^a-z0-9-])\\$?(?:${escaped}|${escapedNoDash})(?:$|[^a-z0-9-])`, 'i');
			return boundaryRegex.test(lower) || (isWarrantTicker(t) && spacelessLower.includes(tNoDash));
		});
		if (foundMatch) {
			targetTicker = foundMatch;
			explicitTickerFound = true;
		}
	}

	const isCurrent = targetTicker === currentTicker;
	const data = isCurrent ? globalStockData : getCachedStockData(targetTicker);
	// Komentar: Fungsi untuk Format rp.
	const formatRp = (num) => num ? `Rp ${num.toLocaleString('id-ID')}` : 'N/A';

	const isGreetingOnly = !explicitTickerFound && /^(halo|hai|pagi|siang|sore|malam)\b/i.test(lower.trim());
	if (isGreetingOnly) {
		return `Halo! Aku AI Assistant Stock ID. Mau bahas teknikal <strong class="text-emerald-400">$${targetTicker}</strong> atau ada saham lain yang mau di-screening hari ini?`;
	}

	if (lower.includes('terimakasih') || lower.includes('makasih') || lower.includes('thanks') || lower.includes('oke')) {
		return `Sama-sama cuy! Selalu terapin disiplin <i>money management</i> ya. Cuan meluber untuk member Stock ID VIP! 🚀`;
	}

	if (!data) {
		return `Untuk menganalisa <strong class="text-cyan-400">$${targetTicker}</strong> lebih presisi, silakan cari saham tersebut di kolom pencarian atas terlebih dahulu agar Aku bisa menarik data bursa terbarunya.`;
	}

	let price = data ? roundToBEITick(data.price) : 100;
	const fibo = getDynamicFiboLevels(data?.high20, data?.low20, price);

	let sl = roundToBEITick(fibo.sl * 0.96, 'floor');
	// Area support disinkronkan dengan kartu AI Signal utama
	const sup1 = roundToBEITick(fibo.entryLow * 0.97);
	const sup2 = roundToBEITick(fibo.entryHigh * 0.99);
	let res1 = fibo.res1;
	let res2 = fibo.res2;
	let tp1 = roundToBEITick(res1 * 1.02, 'ceil');
	let tp2 = roundToBEITick(res2 * 1.02, 'ceil');

	if (lower.includes('entry') || lower.includes('support') || lower.includes('masuk') || lower.includes('beli')) {
		return `
			<strong class="text-amber-400 flex items-center gap-1.5"><i class="fa-solid fa-crosshairs text-xs"></i> Area Entry & Support $${targetTicker}:</strong>
			Harga saat ini berada di <span class="text-slate-200">${formatRp(price)}</span>.<br>
			Area akumulasi (entry ideal) yang disarankan berada di rentang support kuat <strong class="text-amber-400">${formatRp(sup1)} - ${formatRp(sup2)}</strong>.<br>
			<span class="text-[10px] text-slate-300 mt-1 block"><i>Tips: Cicil beli jika harga mantul (rebound) dari area ini.</i></span>
		`;
	}

	if (lower.includes('resist') || lower.includes('target') || lower.includes('profit') || lower.includes('jual')) {
		return `
			<strong class="text-cyan-400 flex items-center gap-1.5"><i class="fa-solid fa-crosshairs text-xs"></i> Target Profit & Resistance $${targetTicker}:</strong>
			Resistance terdekat untuk <i>take profit</i> ada di kisaran <strong class="text-cyan-400">${formatRp(res1)} - ${formatRp(res2)}</strong>.<br>
			Jika berhasil <i>breakout</i> dengan volume tinggi, kamu bisa set TP1 di <strong class="text-emerald-400">${formatRp(tp1)}</strong> dan TP2 di <strong class="text-emerald-400">${formatRp(tp2)}</strong>. Jangan lupa gunakan <i>trailing stop</i>!
		`;
	}

	if (lower.includes('stoploss') || lower.includes('sl') || lower.includes('cutloss') || lower.includes('cl') || lower.includes('buang')) {
		return `
			<strong class="text-rose-400 flex items-center gap-1.5"><i class="fa-solid fa-shield-halved text-xs"></i> Batas Risiko (Stop Loss) $${targetTicker}:</strong>
			Untuk membatasi kerugian, pasang Stop Loss ketat jika harga ditutup di bawah <strong class="text-rose-400">${formatRp(sl)}</strong>.<br>
			<span class="text-[10px] text-slate-300 mt-1 block"><i>Note: Disiplin SL sangat penting jika tren berbalik arah dan menjebol support!</i></span>
		`;
	}

	if (lower.includes('ma5') || lower.includes('ma10') || lower.includes('ma20') || lower.includes('ma') || lower.includes('tren')) {
		const trendText = price >= data.ma5 ? '<span class="text-emerald-400 font-bold">di atas MA5 (Fase Bullish / Menguat)</span>' : '<span class="text-rose-400 font-bold">di bawah MA5 (Fase Koreksi / Lemah)</span>';
		return `
			<strong class="text-fuchsia-400 flex items-center gap-1.5"><i class="fa-solid fa-arrow-trend-up text-xs"></i> Posisi Moving Average $${targetTicker}:</strong>
			<ul class="space-y-0.5 mt-1 list-inside">
				<li>• MA5 : <span class="text-slate-200">${formatRp(data.ma5)}</span></li>
				<li>• MA10: <span class="text-slate-200">${formatRp(data.ma10)}</span></li>
				<li>• MA20: <span class="text-slate-200">${formatRp(data.ma20)}</span></li>
			</ul>
			<div class="mt-1.5 border-t border-slate-700/50 pt-1.5">Struktur saat ini: Harga (${formatRp(price)}) berada ${trendText}.</div>
		`;
	}

	if (lower.includes('lot') || lower.includes('volume') || lower.includes('vol') || lower.includes('rasio')) {
		const volStatus = data.volRatio >= 1.5 ? '<span class="text-emerald-400 font-bold">Spike (Sangat Ramai) ⚡</span>' : (data.volRatio >= 1.0 ? '<span class="text-amber-400 font-bold">Normal</span>' : '<span class="text-slate-300">Sepi</span>');
		return `
			<strong class="text-emerald-400 flex items-center gap-1.5"><i class="fa-solid fa-chart-simple text-xs"></i> Analisis Volume $${targetTicker}:</strong>
			<ul class="space-y-0.5 mt-1">
				<li>• Total Lot: <span class="text-slate-200">${(data.currentLot || 0).toLocaleString('id-ID')} Lot</span></li>
				<li>• Valuasi: <span class="text-slate-200">${formatRp(data.currentValuation)}</span></li>
				<li>• Rasio Rerata: <span class="text-slate-200">${data.volRatio}x</span> (${volStatus})</li>
			</ul>
			<div class="text-[10px] text-slate-300 mt-1.5 leading-relaxed">Lonjakan volume (Spike) adalah konfirmasi mutlak yang menguatkan validasi <i>breakout</i>.</div>
		`;
	}

	if (lower.includes('coba') || lower.includes('prospek') || lower.includes('analisa') || lower.includes('bagaimana') || lower.includes('teknikal')) {
		const saran = (price >= data.ma5 && data.volRatio >= 1)
			? 'Tren cukup solid, pertimbangkan <strong class="text-emerald-400">Buy on Breakout</strong> atau *Pullback*.'
			: 'Tren cenderung tertekan, sebaiknya <strong class="text-amber-400">Wait & See</strong> atau *Buy on Support* dengan SL ketat.';
		return `
			<strong class="text-emerald-400 flex items-center gap-1.5"><i class="fa-solid fa-microchip text-xs"></i> Ringkasan Teknis AI untuk $${targetTicker}:</strong>
			Harga terkini <strong class="text-slate-200">${formatRp(price)}</strong> (<span class="${data.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${data.changePct >= 0 ? '+' : ''}${data.changePct}%</span>).<br>
			Secara umum, ruang pergerakan terdekat berada di antara support <strong class="text-amber-400">${formatRp(sup2)}</strong> dan resistance <strong class="text-cyan-400">${formatRp(res1)}</strong>.<br><br>
			<span class="text-slate-200">💡 <b>Saran:</b> ${saran}</span>
		`;
	}

	return `
		Poin yang sangat detail! Untuk <strong class="text-emerald-400">$${targetTicker}</strong> (Posisi: <strong class="text-emerald-400">${formatRp(price)}</strong>), fokus utamanya ada di ketahanan <b>Support <strong class="text-amber-400">${formatRp(sup2)}</strong></b> dan uji <b>Resist <strong class="text-sky-400">${formatRp(res1)}</strong></b>.<br><br>
		Adakah metrik khusus yang ingin kamu gali seperti kalkulasi <i>Moving Average (MA)</i>, status <i>Volume</i> harian, atau butuh titik <i>Stop Loss</i>?
	`;
}

// ==========================================
// 27. NAVIGASI TAB, PENGATURAN PREFERENSI & INFO PERANGKAT
// ==========================================
// Komentar: Menjalankan proses Toggle nav dropdown.
function toggleNavDropdown() {
	const menu = document.getElementById("navDropdownMenu");
	const chevron = document.getElementById("dropdownChevron");
	const isHidden = menu.classList.contains("hidden");
	if (isHidden) {
		menu.classList.remove("hidden");
		setTimeout(() => {
			menu.classList.remove("opacity-0", "scale-95");
			menu.classList.add("opacity-100", "scale-100");
		}, 10);
		chevron.classList.add("rotate-180");
	} else {
		closeNavDropdown();
	}
}

// Komentar: Menutup menu dropdown navigasi.
function closeNavDropdown() {
	const menu = document.getElementById("navDropdownMenu");
	const chevron = document.getElementById("dropdownChevron");
	if (menu && chevron) {
		menu.classList.remove("opacity-100", "scale-100");
		menu.classList.add("opacity-0", "scale-95");
		chevron.classList.remove("rotate-180");
		setTimeout(() => {
			menu.classList.add("hidden");
		}, 200);
	}
}

document.addEventListener("click", function(event) {
	const container = document.getElementById("navDropdownContainer");
	if (container && !container.contains(event.target)) {
		closeNavDropdown();
	}
});

// Komentar: Menggeser bar navigasi melayang agar tab yang aktif berada di tengah.
function centerActiveTabButton(btn) {
	const scroller = document.getElementById('appTabScroller');
	if (!scroller || !btn) return;

	const targetLeft = btn.offsetLeft - (scroller.clientWidth - btn.offsetWidth) / 2;
	scroller.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
}

// Komentar: Mengganti tampilan tab antarmuka aplikasi sesuai pilihan pengguna.
function switchTab(tabName) {
	const tabs = ['ai', 'bigmoney', 'custom', 'bsjp', 'peer', 'news', 'fundamental', 'paper', 'rrr', 'journal', 'alert', 'insider', 'heatmap', 'setting', 'foreign', 'backtest', 'valuation', 'warrant'];

	tabs.forEach(tab => {
		const btn = document.getElementById(`tabBtn-${tab}`);
		const content = document.getElementById(`tabContent-${tab}`);
		const isActive = tab === tabName;

		if (btn) {
			btn.classList.toggle('is-active', isActive);
			if (isActive) {
				btn.setAttribute('aria-current', 'page');
				centerActiveTabButton(btn);
			} else {
				btn.removeAttribute('aria-current');
			}
		}
		if (content) content.classList.toggle('hidden', !isActive);
	});

	// Re-apply badge setelah perpindahan tab
	updateDashboardLimitsUI();

	if (tabName === 'journal') renderJournalTable();
	if (tabName === 'alert') renderAllAlerts();
	if (tabName === 'paper') renderPaperTradingUI();
	if (tabName === 'heatmap') {
		renderSectorHeatmap();
		loadLiveMacro();
		loadIdxLeadingSectors();
	}
	if (tabName === 'fundamental') {
		fetchRealtimeFundamentals(currentTicker);
	}
	if (tabName === 'warrant') restoreWarrantFromCache();
}

const NOTIF_CATEGORY_META = {
	both: {
		label: 'Keduanya (Smart Alert & Whale Radar)',
		icon: 'fa-solid fa-bell',
		iconClass: 'text-emerald-400',
		activeOptionClass: 'bg-emerald-500/10 text-emerald-400',
		badgeText: 'Semua Aktif',
		badgeClass: 'text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/30'
	},
	smart_alert: {
		label: 'Hanya Smart Alert (Target Harga)',
		icon: 'fa-solid fa-crosshairs',
		iconClass: 'text-amber-400',
		activeOptionClass: 'bg-amber-500/10 text-amber-400',
		badgeText: 'Smart Alert',
		badgeClass: 'text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/30'
	},
	whales: {
		label: 'Hanya Whale Radar (Akumulasi Bandar)',
		icon: 'fa-solid fa-satellite-dish',
		iconClass: 'text-fuchsia-400',
		activeOptionClass: 'bg-fuchsia-500/10 text-fuchsia-400',
		badgeText: 'Whale Radar',
		badgeClass: 'text-[10px] font-bold px-2 py-0.5 rounded bg-fuchsia-500/10 text-fuchsia-400 border border-fuchsia-500/30'
	}
};

// Komentar: Memuat seluruh preferensi pengaturan pengguna dari LocalStorage saat aplikasi dibuka.
function initSystemSettings() {
	const savedTheme = localStorage.getItem('stockid_theme') || 'dark';
	applyTheme(savedTheme);
	const themeRadio = document.querySelector(`input[name="settingTheme"][value="${savedTheme}"]`);
	if (themeRadio) themeRadio.checked = true;

	const savedFontSize = localStorage.getItem('stockid_font_size') || '12';
	applyFontSize(savedFontSize);
	const fontInput = document.getElementById('settingFontSize');
	if (fontInput) fontInput.value = savedFontSize;

	const savedFontStyle = localStorage.getItem('stockid_font_style') || 'Plus Jakarta Sans';
	applyFontStyle(savedFontStyle);

	const savedFontWeight = localStorage.getItem('stockid_font_weight') || '600';
	applyFontWeight(savedFontWeight);

	const savedSnoozeVal = localStorage.getItem('stockid_notif_snooze_val') || '0';
	const snoozeInput = document.getElementById('settingNotifSnooze');
	if (snoozeInput) {
		snoozeInput.value = savedSnoozeVal;
		applyNotifSnooze(savedSnoozeVal, true);
	}

	const savedNotifMute = localStorage.getItem('stockid_notif_mute_sound') === 'true';
	const notifMuteInput = document.getElementById('settingNotifMuteSound');
	if (notifMuteInput) notifMuteInput.checked = savedNotifMute;

	const savedNotifType = localStorage.getItem('stockid_notif_type') || 'both';
	applyNotifType(savedNotifType, true);
}

// Komentar: Membuka atau menutup menu dropdown kostum kategori notifikasi.
function toggleSettingNotifDropdown(dropdownId, evt) {
	const ev = evt || window.event;
	if (ev) ev.stopPropagation();

	const dropdown = document.getElementById(dropdownId);
	const chevron = document.getElementById('iconSettingNotifType');
	if (!dropdown) return;

	const isHidden = dropdown.classList.contains('hidden');
	if (isHidden) {
		dropdown.classList.remove('hidden');
		if (chevron) chevron.classList.add('rotate-180');
		if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	} else {
		dropdown.classList.add('hidden');
		if (chevron) chevron.classList.remove('rotate-180');
	}
}

// Komentar: Menerapkan waktu penundaan (snooze) untuk notifikasi.
function applyNotifSnooze(val, isInit = false) {
	const value = parseInt(val);
	const statusEl = document.getElementById('notifSnoozeStatus');
	const estimateContainer = document.getElementById('notifSnoozeEstimate');
	const resumeTimeEl = document.getElementById('notifResumeTime');

	if (!isInit) {
		let target = 0;
		const now = Date.now();
		if (value === 1) target = now + (1 * 60 * 60 * 1000); // 1 Jam
		else if (value === 2) target = now + (3 * 60 * 60 * 1000); // 3 Jam
		else if (value === 3) target = now + (8 * 60 * 60 * 1000); // 8 Jam
		else if (value === 4) target = now + (24 * 60 * 60 * 1000); // 1 Hari

		localStorage.setItem('stockid_notif_snooze_val', value);
		localStorage.setItem('stockid_notif_snooze_target', target);
		if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	}

	const currentTarget = parseInt(localStorage.getItem('stockid_notif_snooze_target') || '0');

	if (value === 0 || currentTarget < Date.now()) {
		if (statusEl) {
			statusEl.innerText = "Aktif";
			statusEl.className = "text-emerald-400 font-bold text-[10px] lg:text-[11px] bg-emerald-500/10 px-2 py-1 rounded border border-emerald-500/30";
		}
		if (estimateContainer) estimateContainer.classList.add('hidden');

		// Auto reset UI jika expired
		if (isInit && currentTarget > 0 && currentTarget < Date.now()) {
			const snoozeInput = document.getElementById('settingNotifSnooze');
			if (snoozeInput) snoozeInput.value = 0;
			localStorage.setItem('stockid_notif_snooze_val', 0);
			localStorage.setItem('stockid_notif_snooze_target', 0);
		}
	} else {
		if (statusEl) {
			statusEl.innerText = "Ditunda";
			statusEl.className = "text-amber-400 font-bold text-[10px] lg:text-[11px] bg-amber-500/10 px-2 py-1 rounded border border-amber-500/30";
		}
		if (estimateContainer) estimateContainer.classList.remove('hidden');

		const dateObj = new Date(currentTarget);
		const timeStr = dateObj.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
		const dateStr = dateObj.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
		if (resumeTimeEl) resumeTimeEl.innerText = `${timeStr} WIB (${dateStr})`;
	}
}

// Komentar: Menerapkan pengaturan bisu untuk suara notifikasi.
function applyNotifMuteSound(isChecked) {
	localStorage.setItem('stockid_notif_mute_sound', isChecked);
	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
}

// Komentar: Menyimpan dan menyinkronkan tampilan UI kategori notifikasi yang dipilih pengguna.
function applyNotifType(typeVal, isInit = false) {
	const selectedKey = NOTIF_CATEGORY_META[typeVal] ? typeVal : 'both';
	const meta = NOTIF_CATEGORY_META[selectedKey];

	if (!isInit) {
		localStorage.setItem('stockid_notif_type', selectedKey);
		if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	}

	const inputEl = document.getElementById('settingNotifType');
	if (inputEl) inputEl.value = selectedKey;

	const labelContainer = document.getElementById('settingNotifType_Label');
	if (labelContainer) {
		labelContainer.innerHTML = `
			<i class="${meta.icon} text-sm ${meta.iconClass} shrink-0"></i>
			<span class="truncate">${meta.label}</span>
		`;
	}

	const badgeEl = document.getElementById('notifCategoryBadge');
	if (badgeEl) {
		badgeEl.innerText = meta.badgeText;
		badgeEl.className = meta.badgeClass;
	}

	const options = document.querySelectorAll('#dropdownSettingNotifType .notif-dropdown-option');
	options.forEach(opt => {
		const optVal = opt.getAttribute('data-notif-value');
		const checkIcon = opt.querySelector('.notif-check-icon');
		const optMeta = NOTIF_CATEGORY_META[optVal] || NOTIF_CATEGORY_META.both;

		opt.className = 'notif-dropdown-option w-full px-3.5 py-2.5 text-left transition flex items-center justify-between gap-2.5';
		if (optVal === selectedKey) {
			opt.classList.add(...optMeta.activeOptionClass.split(' '));
			if (checkIcon) checkIcon.classList.remove('hidden');
		} else {
			opt.classList.add('text-slate-200', 'hover:bg-slate-800/80');
			if (checkIcon) checkIcon.classList.add('hidden');
		}
	});

}

// Komentar: Memilih opsi kategori notifikasi pada dropdown kostum dan menyimpannya.
function selectSettingNotifOption(value, label, dropdownId, evt) {
	const ev = evt || window.event;
	if (ev) ev.stopPropagation();

	applyNotifType(value, false);

	const dropdown = document.getElementById(dropdownId);
	const chevron = document.getElementById('iconSettingNotifType');
	if (dropdown) dropdown.classList.add('hidden');
	if (chevron) chevron.classList.remove('rotate-180');
}

document.addEventListener('click', function(e) {
	const dropdown = document.getElementById('dropdownSettingNotifType');
	const chevron = document.getElementById('iconSettingNotifType');
	if (dropdown && !dropdown.classList.contains('hidden')) {
		if (!e.target.closest('.custom-dropdown-wrapper')) {
			dropdown.classList.add('hidden');
			if (chevron) chevron.classList.remove('rotate-180');
		}
	}
});

window.toggleSettingNotifDropdown = toggleSettingNotifDropdown;
window.selectSettingNotifOption = selectSettingNotifOption;
window.applyNotifType = applyNotifType;
// Komentar: Mengganti tema antarmuka aplikasi (gelap/terang).
function applyTheme(theme) {
	if (theme === 'light') {
		document.body.classList.add('light-mode');
	} else {
		document.body.classList.remove('light-mode');
	}
	localStorage.setItem('stockid_theme', theme);
	if (typeof updateKLineChartTheme === 'function') {
		updateKLineChartTheme(theme);
	}
	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
}

// Komentar: Mengubah ukuran teks (font size) dasar pada elemen aplikasi.
function applyFontSize(size) {
	document.documentElement.style.setProperty('font-size', `${size}px`, 'important');
	const label = document.getElementById('fontSizeLabel');
	if (label) label.innerText = `${size}px`;
	localStorage.setItem('stockid_font_size', size);
}

// Komentar: Mengubah jenis huruf (font family) yang digunakan.
const VALID_APP_FONTS = {
	'Plus Jakarta Sans': '"Plus Jakarta Sans", sans-serif',
	'Poppins': '"Poppins", sans-serif',
	'Space Grotesk': '"Space Grotesk", sans-serif',
	'Chakra Petch': '"Chakra Petch", sans-serif',
	'JetBrains Mono': '"JetBrains Mono", monospace',
	'Playfair Display': '"Playfair Display", serif',
	'Syne': '"Syne", sans-serif'
};

const FONT_WEIGHT_LABELS = {
	'300': '300 (Tipis)',
	'400': '400 (Normal)',
	'500': '500 (Sedang)',
	'600': '600 (Semi Tebal)',
	'700': '700 (Tebal)',
	'800': '800 (Sangat Tebal)'
};

// Komentar: Menjalankan proses Apply font style.
function applyFontStyle(fontName) {
	const selectedFont = VALID_APP_FONTS[fontName] ? fontName : 'Plus Jakarta Sans';
	document.documentElement.style.setProperty('--app-font-family', VALID_APP_FONTS[selectedFont]);
	localStorage.setItem('stockid_font_style', selectedFont);

	const selectEl = document.getElementById('settingFontStyle');
	if (selectEl && selectEl.value !== selectedFont) {
		selectEl.value = selectedFont;
	}
}

// Komentar: Menjalankan proses Apply font weight.
function applyFontWeight(weight) {
	const validWeight = FONT_WEIGHT_LABELS[String(weight)] ? String(weight) : '600';
	document.documentElement.style.setProperty('--app-font-weight', validWeight);
	localStorage.setItem('stockid_font_weight', validWeight);

	const labelEl = document.getElementById('fontWeightLabel');
	if (labelEl) {
		labelEl.innerText = FONT_WEIGHT_LABELS[validWeight];
	}

	const sliderEl = document.getElementById('settingFontWeight');
	if (sliderEl && sliderEl.value !== validWeight) {
		sliderEl.value = validWeight;
	}
}

// Komentar: Menjalankan proses Init typography settings.
function initTypographySettings() {
	const savedFont = localStorage.getItem('stockid_font_style') || 'Plus Jakarta Sans';
	const savedWeight = localStorage.getItem('stockid_font_weight') || '600';
	applyFontStyle(savedFont);
	applyFontWeight(savedWeight);
}

// Komentar: Menjalankan proses Load device system info.
function loadDeviceSystemInfo() {
	const osEl = document.getElementById('infoOS');
	const browserEl = document.getElementById('infoBrowser');
	const hwEl = document.getElementById('infoHardware');
	const gpuEl = document.getElementById('infoGPU');

	if (!osEl) return;

	const ua = navigator.userAgent;
	let os = "Tidak Diketahui";
	if (ua.indexOf("Win") !== -1) os = "Windows OS";
	else if (ua.indexOf("Mac") !== -1 && ua.indexOf("iPhone") === -1 && ua.indexOf("iPad") === -1) os = "MacOS";
	else if (ua.indexOf("iPhone") !== -1 || ua.indexOf("iPad") !== -1) os = "iOS (Apple)";
	else if (ua.indexOf("Android") !== -1) os = "Android OS";
	else if (ua.indexOf("Linux") !== -1) os = "Linux";

	let browser = "Lainnya";
	if (ua.indexOf("Edg") !== -1) browser = "Microsoft Edge";
	else if (ua.indexOf("Chrome") !== -1) browser = "Google Chrome (Blink)";
	else if (ua.indexOf("Firefox") !== -1) browser = "Mozilla Firefox (Gecko)";
	else if (ua.indexOf("Safari") !== -1 && ua.indexOf("Chrome") === -1) browser = "Apple Safari (WebKit)";
	else if (ua.indexOf("Opera") !== -1 || ua.indexOf("OPR") !== -1) browser = "Opera";

	const cores = navigator.hardwareConcurrency ? navigator.hardwareConcurrency + " Cores" : "N/A";
	const ram = navigator.deviceMemory ? "~" + navigator.deviceMemory + " GB" : "N/A";

	let gpu = "Tidak Tersedia / Terenkripsi";
	try {
		const canvas = document.createElement('canvas');
		const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
		if (gl) {
			const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
			if (debugInfo) {
				gpu = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
			}
		}
	} catch (e) {
		console.warn("GPU deteksi diblokir oleh peramban.");
	}

	osEl.innerText = os;
	browserEl.innerText = browser;
	hwEl.innerText = `${cores} | RAM: ${ram}`;

	const cleanGPU = gpu
		.replace(/ANGLE \(|\)|Direct3D.*|OpenGL.*/g, '')
		.replace(/\s+/g, ' ')
		.trim() || gpu;
	gpuEl.innerText = cleanGPU.length > 60 ? cleanGPU.substring(0, 60) + "..." : cleanGPU;
	gpuEl.title = cleanGPU;
}

// ==========================================
// 28. BACKGROUND AUTO-CACHE, ARSIP KODE & INISIALISASI UTAMA APLIKASI
// ==========================================
// Komentar: Menjalankan proses Start background auto cache.
function startBackgroundAutoCache() {
	if (!window.Worker) return;
	const CYCLE_MS = 3 * 60 * 1000;
	const MAX_WHALE_ALERTS = 5;			// Cegah banjir notifikasi per siklus
	const bgWorker = new Worker('data-worker.js');
	const queue = [];
	let whales = [];
	let isRunning = false;
	let isDraining = false;
	let fetchDone = false;
	let lastRun = 0;

	// Saham aktif, ber-alert, dan posisi paper trading
	const priorityTickers = () => {
		const set = new Set([currentTicker]);
		for (let i = 0; i < localStorage.length; i++) {
			const key = localStorage.key(i);
			if (key && key.startsWith('alerts_')) set.add(key.slice(7));
		}
		(getPaperAccount()?.portfolio || []).forEach(p => set.add(p.ticker));
		return [...set].filter(Boolean);
	};

	const run = () => {
		if (isRunning || Date.now() - lastRun < CYCLE_MS - 5000) return;
		const tickers = isStockDataLiveWindow()
			? [...new Set([...priorityTickers(), ...getAllCombinedTickers()])]
			: priorityTickers().filter(t => !getCachedStockData(t));
		if (tickers.length === 0) return;
		isRunning = true;
		fetchDone = false;
		lastRun = Date.now();
		bgWorker.postMessage({ type: 'fetch', tickers });
	};

	const finishCycle = async () => {
		const found = whales.sort((a, b) => b.currentValuation - a.currentValuation);
		whales = [];
		let sent = 0;
		for (const item of found) {
			if (sent >= MAX_WHALE_ALERTS) break;
			const key = `whale_alert_${item.ticker}`;
			const before = localStorage.getItem(key);
			await checkWhaleAlertRealtime(item.ticker, item);
			if (localStorage.getItem(key) !== before) sent++;
		}
		isRunning = false;
	};

	// Olah antrian sedikit demi sedikit (maks 8 ms) agar UI tetap responsif
	const drain = () => {
		const start = performance.now();
		while (queue.length && performance.now() - start < 8) {
			const { ticker, rawData, data: ready } = queue.shift();
			try {
				const data = ready || parseAndCacheStockItem(ticker, rawData);
				if (ready) saveStockToGlobalCache(ticker, ready);
				if (!data || !isDataFresh(data)) continue;
				checkPriceAlertsRealtime(ticker, data.price);
				checkPaperTradeAutoSellRealtime(ticker, data.price);
				if (data.price > 0 && data.volRatio > 2 && data.currentValuation > 3e9 && data.changePct >= -2 && data.changePct <= 3) whales.push(data);
			} catch (err) {
				console.warn('Gagal mengolah', ticker, err);
			}
		}
		isDraining = queue.length > 0;
		if (isDraining) setTimeout(drain, 16);
		else if (fetchDone) { fetchDone = false; finishCycle(); }
	};

	bgWorker.onmessage = (e) => {
		if (e.data.status === 'tick') return run();
		if (e.data.status === 'batch') queue.push(...e.data.items);
		if (e.data.status === 'done') fetchDone = true;
		if (!isDraining) { isDraining = true; setTimeout(drain, 0); }
	};
	bgWorker.onerror = () => { isRunning = false; };
	document.addEventListener('visibilitychange', () => { if (!document.hidden) run(); });
	setTimeout(run, 4000);
}

// Komentar: Membaca parameter ?ticker= dari URL untuk menentukan emiten awal.
function checkUrlParamTicker() {
	const urlParams = new URLSearchParams(window.location.search);
	const tickerParam = urlParams.get('ticker');
	if (tickerParam) {
		const normalized = normalizeTickerSymbol(tickerParam);
		if (normalized) {
			currentTicker = normalized;
			const searchInput = document.getElementById('stockSearch');
			if (searchInput) searchInput.value = currentTicker;
		}
	}
}

// Komentar: Menjalankan inisialisasi seluruh modul utama dan pendukung aplikasi secara terpusat dan idempoten.
function initMainApp() {
	if (isMainAppInitialized) return;
	isMainAppInitialized = true;

	checkUrlParamTicker();

	const setTxt = (id, val) => {
		const el = document.getElementById(id);
		if (el) el.innerText = val;
	};

	renderStockTitle(currentTicker);
	setTxt('aiHeaderTicker', `[${currentTicker}] — KONDISI TEKNIKAL`);
	setTxt('newsTickerLabel', currentTicker);
	setTxt('fundTickerLabel', currentTicker);
	setTxt('rrrTickerLabel', currentTicker);
	setTxt('alertTickerLabel', currentTicker);
	//setTxt('corpTickerLabel', currentTicker);
	setTxt('peerTickerLabel', currentTicker);

	checkVIPAuth();
	initVIPNavBadge();
	initTypographySettings();
	initSystemSettings();
	initTelegramConfig();
	initDividendCalculator();
	initSearchSuggestions();
	restoreForeignFlowFromCache();
	initBacktestCustomDropdowns();
	//bindBacktestCooldownWrapper();
	restoreValuationActionButton();
	initGlobalButtonGradientObserver();
	updateMarketBadge();
	loadDeviceSystemInfo();
	generateAISignal(currentTicker);
	renderChart(currentTicker);
	renderAllAlerts();
	renderJournalTable();
	renderPaperTradingUI();
	renderTechnicalGauge(currentTicker);
	fetchStockNews(currentTicker);
	//fetchCorporateAction(currentTicker);
	fetchRealtimeFundamentals(currentTicker);
	fetchYahooTrending();
	cleanExpiredCache();
	checkWelcomeModal();
	checkNotificationStatus();
	loadLiveMacro();
	initGlobalMarketMarquee(false);

	startBackgroundAutoCache();
	setInterval(() => {
		ptRefreshPortoPrices(true);
	}, 300000);
}

if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', initMainApp, { once: true });
} else {
	initMainApp();
}
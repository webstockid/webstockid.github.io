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
let isWarrantLoading = false;
let foreignFlowCooldownTimer = null;
let valuationCooldownTimer = null;
let backtestCooldownTimer = null;
let isBacktestCooldown = false;
let isWarrantScanning = false;
 // 3 Menit
let globalMarqueeRefreshTimer = null;

let openAlertDropdowns = new Set();
let isHeatmapLoaded = false;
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

// Helper kecil untuk memastikan format ticker bersih
function targetCleanTicker(arr) {
	return arr;
}

// ==========================================
// 3. SISTEM CACHE, WAKTU PASAR BEI & UTILITAS MATEMATIKA/UI DASAR
// ==========================================
// Komentar: Menjalankan proses Is market open.
function isMarketOpen() {
	const now = new Date();
	const day = now.getDay();
	if (day === 0 || day === 6) return false;
	const hours = now.getHours();
	return hours >= 9 && hours < 16;
}

// Komentar: Membersihkan data cache saham dan berita yang sudah kedaluwarsa dari LocalStorage.
function cleanExpiredCache() {
	const FIVE_MINUTES = 5 * 60 * 1000;
	const TEN_MINUTES = 10 * 60 * 1000;
	for (let i = localStorage.length - 1; i >= 0; i--) {
		const key = localStorage.key(i);
		if (key) {
			try {
				if (key.startsWith('stock_cache_')) {
					const item = JSON.parse(localStorage.getItem(key));
					if (Date.now() - item.timestamp >= FIVE_MINUTES) {
						localStorage.removeItem(key);
					}
				} else if (key.startsWith('news_cache_')) {
					const item = JSON.parse(localStorage.getItem(key));
					if (Date.now() - item.timestamp >= TEN_MINUTES) {
						localStorage.removeItem(key);
					}
				}
			} catch(e) {
				localStorage.removeItem(key);
			}
		}
	}
}

// Komentar: Mengambil data saham dari cache LocalStorage jika belum kedaluwarsa.
function getCachedStockData(ticker) {
	const cacheKey = `stock_cache_${ticker}`;
	const cachedRaw = localStorage.getItem(cacheKey);
	if (!cachedRaw) return null;
	try {
		const cache = JSON.parse(cachedRaw);
		const FIVE_MINUTES = 5 * 60 * 1000;
		if (Date.now() - cache.timestamp < FIVE_MINUTES) {
			return cache.data;
		}
	} catch (e) {
		console.warn(`Error parsing cache for ${ticker}`);
	}
	return null;
}

// Komentar: Menyimpan data saham terbaru ke dalam cache LocalStorage.
function setCachedStockData(ticker, data) {
	if (!data) return;
	const cacheKey = `stock_cache_${ticker}`;
	const cachePayload = {
		timestamp: Date.now(),
		data: data
	};
	localStorage.setItem(cacheKey, JSON.stringify(cachePayload));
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
	
	let araRaw = 0;
	let arbRaw = 0;
	let araLimitPct = 0;
	let arbLimitPct = 0;
	
	let isAraNominal = false;
	let isArbNominal = false;

	// Peraturan Auto Rejection Simetris BEI & Papan Pemantauan Khusus (FCA)
	if (prevClose >= 1 && prevClose <= 10) {
		// Khusus saham FCA harga Rp 1 - Rp 10 (Mutlak Rp 1)
		araRaw = prevClose + 1;
		arbRaw = Math.max(1, prevClose - 1);
		isAraNominal = true;
		isArbNominal = true;
	} else if (prevClose > 10 && prevClose < 50) {
		// Khusus saham FCA harga Rp 11 - Rp 49 (Limit 10%)
		araLimitPct = 0.10;
		arbLimitPct = 0.10;
		araRaw = prevClose + (prevClose * araLimitPct);
		arbRaw = prevClose - (prevClose * arbLimitPct);
	} else if (prevClose >= 50 && prevClose <= 200) {
		// Papan Reguler/Pengembangan harga Rp 50 - Rp 200 (Simetris 35%)
		araLimitPct = 0.35;
		arbLimitPct = 0.35;
		araRaw = prevClose + (prevClose * araLimitPct);
		arbRaw = prevClose - (prevClose * arbLimitPct);
	} else if (prevClose > 200 && prevClose <= 5000) {
		// Papan Reguler/Pengembangan harga > Rp 200 - Rp 5.000 (Simetris 25%)
		araLimitPct = 0.25;
		arbLimitPct = 0.25;
		araRaw = prevClose + (prevClose * araLimitPct);
		arbRaw = prevClose - (prevClose * arbLimitPct);
	} else if (prevClose > 5000) {
		// Papan Reguler/Pengembangan harga > Rp 5.000 (Simetris 20%)
		araLimitPct = 0.20;
		arbLimitPct = 0.20;
		araRaw = prevClose + (prevClose * araLimitPct);
		arbRaw = prevClose - (prevClose * arbLimitPct);
	}

	// Format teks presentase atau nominal untuk UI
	const araText = isAraNominal ? "Rp 1" : `${(araLimitPct * 100).toFixed(0)}%`;
	const arbText = isArbNominal ? "Rp 1" : `${(arbLimitPct * 100).toFixed(0)}%`;

	return {
		ara: roundToBEITick(araRaw, 'floor'),
		arb: Math.max(1, roundToBEITick(arbRaw, 'ceil')), // Memastikan harga tidak tembus ke angka 0
		araText: araText,
		arbText: arbText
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
const UNLIMITED_TOKENS = ["VIPKING", "SULTANVIP", "AEZAKMI"];
 // 2 Token khusus tanpa limit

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
	"AEZAKMI": { "tanggalExpired": "2090-01-01" },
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

// Komentar: Mengambil batas pemakaian harian fitur berdasarkan jenis token VIP.
function getDailyLimits(token) {
	if (!token) return null;
	const dateStr = new Date().toLocaleDateString('id-ID');
	const key = `stockid_limits_${token}_${dateStr}`;
	let limits = localStorage.getItem(key);
	
	const defaultLimits = {
		search: 100,
		radar: 50,
		customRadar: 50,
		bsjpRadar: 50,
		whaleRadar: 50,
		peer: 50
	};

	if (limits) {
		try {
			return JSON.parse(limits);
		} catch (e) {
			return defaultLimits;
		}
	} else {
		for (let i = localStorage.length - 1; i >= 0; i--) {
			const k = localStorage.key(i);
			if (k && k.startsWith(`stockid_limits_${token}_`) && k !== key) {
				localStorage.removeItem(k);
			}
		}
		localStorage.setItem(key, JSON.stringify(defaultLimits));
		return defaultLimits;
	}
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
	//const whaleTriggers = document.querySelectorAll("[onclick*='toggleWhaleModal'], [onclick*='scanWhales']");
	//whaleTriggers.forEach(btn => applyBadgeToElement(btn, limits.whaleRadar));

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

function playSound(key = "click") {
	AudioFX.playSoundKey(key);
}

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
			setTimeout(applyGlobalButtonGradients, 1000);
		}
	});

	observer.observe(document.body, { childList: true, subtree: true });
}

// ==========================================
// 6. ENGINE PENGAMBILAN DATA REAL-TIME (FETCH & PARSER BURSA)
// ==========================================
const WORKER_URL = 'https://stockid-api.accespy-mail.workers.dev';
const WORKER_BATCH_LIMIT = 25;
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

// Komentar: Menyimpan hasil olahan emiten ke sistem cache global frontend jika tersedia.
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

// Komentar: Mengolah respon JSON mentah Yahoo Finance v8/chart menjadi metrik teknikal & bandarmologi BEI.
function parseYahooChartResult(rawTicker, rawJson) {
	const result = rawJson?.chart?.result?.[0];
	if (!result || !result.meta) return null;

	const ticker = rawTicker.replace(/\.JK$/i, '').toUpperCase();
	const isWarrant = ticker.length > 4;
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

		const wibDateStr = new Date(timestamps[i] * 1000).toLocaleDateString('en-CA', {
			timeZone: 'Asia/Jakarta'
		});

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
	const price = Number(meta.regularMarketPrice || lastCandle?.close || 0);
	if (!price || price <= 0) return null;

	// Hitung Previous Close & persentase perubahan harian
	const prevSession = sessions.length >= 2 ? sessions[sessions.length - 2] : null;
	const prevClose = Number(prevSession?.close || meta.chartPreviousClose || meta.previousClose || price);
	const changePct = prevClose > 0 ? Number((((price - prevClose) / prevClose) * 100).toFixed(2)) : 0;

	// Hitung Volume, Lot, Valuasi, dan Harga Rata-Rata Bandar (VWAP sesi terakhir)
	const latestSession = sessions[sessions.length - 1];
	const todayVolumeShares = latestSession?.volume || meta.regularMarketVolume || 0;
	const bandarAvgPrice = (latestSession && latestSession.volume > 0)
		? Math.round(latestSession.turnover / latestSession.volume)
		: Math.round(price);

	const currentLot = Math.round(todayVolumeShares / 100);
	const currentValuation = Math.round(todayVolumeShares * (bandarAvgPrice || price));

	// Hitung Rasio Lonjakan Volume & Valuasi terhadap rata-rata hari sebelumnya
	const prevSessions = sessions.slice(0, -1);
	const avgPrevVolume = prevSessions.length > 0
		? prevSessions.reduce((acc, s) => acc + s.volume, 0) / prevSessions.length
		: todayVolumeShares;
	const avgPrevTurnover = prevSessions.length > 0
		? prevSessions.reduce((acc, s) => acc + s.turnover, 0) / prevSessions.length
		: currentValuation;

	const volRatio = avgPrevVolume > 0 ? Number((todayVolumeShares / avgPrevVolume).toFixed(2)) : 1;
	const valRatio = avgPrevTurnover > 0 ? Number((currentValuation / avgPrevTurnover).toFixed(2)) : 1;

	// Hitung Moving Average (MA5, MA10, MA20) serta High20 & Low20 untuk level Fibonacci
	const recentCloses = validCandles.slice(-20).map(c => c.close);
	const calcSMA = (arr, period) => {
		if (arr.length === 0) return price;
		const slice = arr.slice(-period);
		const sum = slice.reduce((a, b) => a + b, 0);
		return Math.round(sum / slice.length);
	};

	const ma5 = calcSMA(recentCloses, 5);
	const ma10 = calcSMA(recentCloses, 10);
	const ma20 = calcSMA(recentCloses, 20);

	const recent20Candles = validCandles.slice(-20);
	const high20 = recent20Candles.length > 0
		? Math.max(...recent20Candles.map(c => c.high), price)
		: price;
	const low20 = recent20Candles.length > 0
		? Math.min(...recent20Candles.map(c => c.low), price)
		: price;

	// Tambahan properti untuk Asing Flow (CLV), Valuasi Matrix (52W), Custom Radar (RSI) & Backtest
	const dayHigh = Number(meta.regularMarketDayHigh || latestSession?.high || price);
	const dayLow = Number(meta.regularMarketDayLow || latestSession?.low || price);
	const fiftyTwoWeekHigh = Number(meta.fiftyTwoWeekHigh || high20);
	const fiftyTwoWeekLow = Number(meta.fiftyTwoWeekLow || low20);
	const historicalPrices = validCandles.map(c => c.close);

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
		volRatio,
		valRatio,
		high20,
		low20,
		fiftyTwoWeekHigh,
		fiftyTwoWeekLow,
		currentLot,
		currentValuation,
		bandarAvgPrice,
		historicalPrices
	};
}

// Komentar: Mengambil data 1 emiten secara real-time (untuk Chart Detail, Kalkulator, atau pencarian tunggal).
async function fetchRealtimeStockData(rawTicker, forceRefresh = false, silent = false) {
	if (!rawTicker) return null;
	const cleanTicker = rawTicker.replace(/\.JK$/i, '').trim().toUpperCase();

	if (!forceRefresh && typeof getCachedStockData === 'function') {
		const cached = getCachedStockData(cleanTicker);
		if (cached && cached.price) return cached;
	}

	const yahooSymbol = `${cleanTicker}.JK`;
	try {
		const response = await fetch(`${WORKER_URL}?symbol=${encodeURIComponent(yahooSymbol)}`);
		if (!response.ok) {
			throw new Error(`HTTP ${response.status}`);
		}

		const rawJson = await response.json();
		const parsedStock = parseYahooChartResult(cleanTicker, rawJson);

		if (parsedStock) {
			saveStockToGlobalCache(cleanTicker, parsedStock);
		}
		return parsedStock;
	} catch (error) {
		if (!silent && typeof showToast === 'function') {
			showToast(`Saham $${cleanTicker} Sudah Desleting: ${error.message}`, 'error');
		}
		return null;
	}
}

// Komentar: Mengambil hingga 25 emiten sekaligus dalam 1 kali request ke endpoint ?symbols= Cloudflare Worker.
async function fetchBatchRealtimeStockData(tickers = [], forceRefresh = false, silent = true) {
	if (!Array.isArray(tickers) || tickers.length === 0) return [];

	const cleanList = [...new Set(
		tickers.map(t => String(t).replace(/\.JK$/i, '').trim().toUpperCase()).filter(Boolean)
	)];

	const finalMap = new Map();
	const toFetch = [];

	// 1. Cek cache lokal terlebih dahulu jika tidak dipaksa refresh
	for (const ticker of cleanList) {
		if (!forceRefresh && typeof getCachedStockData === 'function') {
			const cached = getCachedStockData(ticker);
			if (cached && cached.price) {
				finalMap.set(ticker, cached);
				continue;
			}
		}
		toFetch.push(ticker);
	}

	if (toFetch.length === 0) {
		return cleanList.map(t => finalMap.get(t)).filter(Boolean);
	}

	// 2. Pecah menjadi potongan maksimal 25 emiten sesuai batas subrequest Cloudflare Worker
	for (let i = 0; i < toFetch.length; i += WORKER_BATCH_LIMIT) {
		const chunk = toFetch.slice(i, i + WORKER_BATCH_LIMIT);
		const yahooSymbols = chunk.map(t => `${t}.JK`).join(',');
		const requestUrl = `${WORKER_URL}?symbols=${encodeURIComponent(yahooSymbols)}`;

		try {
			let batchPromise = activeBatchRequests.get(requestUrl);
			if (!batchPromise) {
				batchPromise = fetch(requestUrl).then(async (res) => {
					if (!res.ok) throw new Error(`Batch HTTP ${res.status}`);
					return res.json();
				});
				activeBatchRequests.set(requestUrl, batchPromise);
			}

			const payload = await batchPromise;
			activeBatchRequests.delete(requestUrl);

			if (payload && payload.results && typeof payload.results === 'object') {
				for (const ticker of chunk) {
					const symKey = `${ticker}.JK`;
					const rawItem = payload.results[symKey];
					if (rawItem && !rawItem.error) {
						const parsed = parseYahooChartResult(ticker, rawItem);
						if (parsed) {
							saveStockToGlobalCache(ticker, parsed);
							finalMap.set(ticker, parsed);
						}
					}
				}
			} else {
				throw new Error('Format respon batch tidak dikenali.');
			}
		} catch (batchErr) {
			activeBatchRequests.delete(requestUrl);
			// Fallback otomatis ke mode single-request jika endpoint batch gagal
			const fallbackResults = await Promise.all(
				chunk.map(ticker => fetchRealtimeStockData(ticker, forceRefresh, silent))
			);
			for (const item of fallbackResults) {
				if (item && item.ticker) {
					finalMap.set(item.ticker, item);
				}
			}
		}
	}

	return cleanList.map(t => finalMap.get(t)).filter(Boolean);
}

// Komentar: Membersihkan dan memetakan data mentah bursa (mendukung saham reguler & waran).
function parseYahooDataGlobal(json, ticker) {
	const result = json?.chart?.result?.[0] || json?.results?.[0];
	if (!result) return null;

	const cleanTicker = normalizeTickerSymbol(ticker);
	const isWarrant = isWarrantTicker(cleanTicker);
	const timestamps = result.timestamp || [];
	const quote = result.indicators?.quote?.[0] || result.quote;
	const prices = quote?.close?.filter(p => typeof p === 'number' && !isNaN(p) && p > 0) || [];
	const volumes = quote?.volume?.filter(v => typeof v === 'number' && !isNaN(v) && v >= 0) || [];
	const highs = quote?.high?.filter(h => typeof h === 'number' && !isNaN(h) && h > 0) || [];
	const lows = quote?.low?.filter(l => typeof l === 'number' && !isNaN(l) && l > 0) || [];

	const metaPrice = result.meta?.regularMarketPrice;
	const metaPrev = result.meta?.previousClose || result.meta?.chartPreviousClose;

	if (!isWarrant && prices.length < 5) return null;
	if (isWarrant && prices.length === 0 && (!metaPrice || metaPrice <= 0) && (!metaPrev || metaPrev <= 0)) return null;

	const currentPrice = (metaPrice && metaPrice > 0)
		? metaPrice
		: (prices.length > 0 ? prices[prices.length - 1] : (isWarrant ? metaPrev : 0));
	if (!currentPrice || currentPrice <= 0) return null;

	const fallbackPrev = prices.length >= 2 ? prices[prices.length - 2] : currentPrice;
	const previousClose = (metaPrev && metaPrev > 0) ? metaPrev : fallbackPrev;
	const changePct = previousClose > 0
		? parseFloat((((currentPrice - previousClose) / previousClose) * 100).toFixed(2))
		: 0;

	const validPrices = prices.length > 0 ? prices : [currentPrice];
	const getMA = (p) => roundToBEITick(validPrices.slice(-p).reduce((a, b) => a + b, 0) / Math.min(p, validPrices.length));
	const ma5 = getMA(5);
	const ma10 = getMA(10);
	const ma20 = getMA(20);

	const validHighs = highs.length > 0 ? highs : validPrices;
	const validLows = lows.length > 0 ? lows : validPrices;
	const high20 = validHighs.length >= 20 ? roundToBEITick(Math.max(...validHighs.slice(-20))) : roundToBEITick(Math.max(...validHighs));
	const low20 = validLows.length >= 20 ? roundToBEITick(Math.min(...validLows.slice(-20))) : roundToBEITick(Math.min(...validLows));

	let dailyData = {};
	let totalVol20 = 0;
	let totalValue20 = 0;
	const len = prices.length;
	const period = Math.min(20, len);

	for (let i = 0; i < len; i++) {
		if (timestamps[i] && volumes[i] != null && prices[i] != null) {
			let date = new Date(timestamps[i] * 1000);
			let dayStr = date.toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta' });

			if (!dailyData[dayStr]) {
				dailyData[dayStr] = { volume: 0, valuasi: 0 };
			}

			let p = prices[i];
			let h = highs[i] || p;
			let l = lows[i] || p;
			let typicalPrice = (h + l + p) / 3;

			dailyData[dayStr].volume += volumes[i];
			dailyData[dayStr].valuasi += (typicalPrice * volumes[i]);
		}

		if (i >= len - period) {
			let p = prices[i];
			let h = highs[i] || p;
			let l = lows[i] || p;
			let v = volumes[i] || 0;
			let typicalPrice = (h + l + p) / 3;

			totalVol20 += v;
			totalValue20 += (typicalPrice * v);
		}
	}

	const dailyKeys = Object.keys(dailyData);
	let volYesterday = 1;
	let valYesterday = 1;

	if (dailyKeys.length >= 2) {
		volYesterday = dailyData[dailyKeys[dailyKeys.length - 2]].volume || 1;
		valYesterday = dailyData[dailyKeys[dailyKeys.length - 2]].valuasi || 1;
	} else if (dailyKeys.length === 1) {
		volYesterday = dailyData[dailyKeys[0]].volume || 1;
		valYesterday = dailyData[dailyKeys[0]].valuasi || 1;
	}

	const currentVolume = volumes.length > 0 ? volumes[volumes.length - 1] : 0;
	const realVolume = result.meta?.regularMarketVolume || (dailyKeys.length > 0 ? dailyData[dailyKeys[dailyKeys.length - 1]].volume : currentVolume);

	const currentLot = Math.floor(realVolume / 100);
	const currentValuation = realVolume * currentPrice;

	const volRatio = parseFloat((realVolume / volYesterday).toFixed(2));
	const valRatio = parseFloat((currentValuation / valYesterday).toFixed(2));
	const bandarAvgPrice = totalVol20 > 0 ? roundToBEITick(totalValue20 / totalVol20) : roundToBEITick(currentPrice);

	const raw52High = result.meta?.fiftyTwoWeekHigh;
	const raw52Low = result.meta?.fiftyTwoWeekLow;
	const fiftyTwoWeekHigh = (raw52High && raw52High > 0) ? roundToBEITick(raw52High) : high20;
	const fiftyTwoWeekLow = (raw52Low && raw52Low > 0) ? roundToBEITick(raw52Low) : low20;

	return {
		ticker: cleanTicker,
		isWarrant,
		price: roundToBEITick(currentPrice),
		prevClose: roundToBEITick(previousClose),
		changePct, ma5, ma10, ma20, currentVolume, volYesterday, volRatio, valRatio, high20, low20,
		fiftyTwoWeekHigh, fiftyTwoWeekLow,
		currentLot, currentValuation, bandarAvgPrice,
		historicalPrices: validPrices
	};
}

// Helper normalisasi payload dari fetchRealtimeStockData agar kompatibel dengan worker utama
function normalizeStockPayload(raw, ticker) {
	if (!raw) return null;

	if (typeof raw.price === 'number') {
		const prev = raw.prevClose || raw.previousClose || raw.price;
		const vol = raw.volume || (raw.currentLot ? raw.currentLot * 100 : raw.currentVolume) || 0;
		const avgVol = raw.avgVolume || raw.averageDailyVolume10Day || raw.volYesterday || vol || 1;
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
			volRatioDirect: typeof raw.volRatio === 'number' ? raw.volRatio : null,
			volRatio: volRatio,
			turnover: raw.currentValuation || (raw.price * vol),
			ma5: raw.ma5 || raw.price,
			ma10: raw.ma10 || raw.price,
			ma20: raw.ma20 || raw.price,
			bandarAvgPrice: raw.bandarAvgPrice || raw.ma20 || raw.price,
			historicalPrices: histPrices,
			changePercent: typeof raw.changePercent === 'number'
				? raw.changePercent
				: (typeof raw.changePct === 'number' ? raw.changePct : ((raw.price - prev) / (prev || 1)) * 100)
		};
	}

	const result = raw?.chart?.result?.[0] || raw;
	const meta = result?.meta;
	if (!meta || !meta.regularMarketPrice) return null;

	const price = meta.regularMarketPrice;
	const prevClose = meta.chartPreviousClose || meta.previousClose || price;
	const quote = result?.indicators?.quote?.[0] || {};
	const validCloses = (quote.close || []).filter(c => c != null && c > 0);
	const validHighs = (quote.high || []).filter(h => h != null && h > 0);
	const validLows = (quote.low || []).filter(l => l != null && l > 0);
	const validVols = (quote.volume || []).filter(v => v != null && v > 0);
	const avgVol = validVols.length
		? validVols.reduce((sum, v) => sum + v, 0) / validVols.length
		: (meta.regularMarketVolume || 1);
	const lastVol = meta.regularMarketVolume || validVols[validVols.length - 1] || 0;
	const calcMA = (period) => {
		if (!validCloses.length) return price;
		const slice = validCloses.slice(-period);
		return slice.reduce((a, b) => a + b, 0) / slice.length;
	};

	const high20Val = validHighs.length > 0 ? Math.max(...validHighs.slice(-20), price) : price;
	const low20Val = validLows.length > 0 ? Math.min(...validLows.slice(-20), price) : price;
	const high52wVal = meta.fiftyTwoWeekHigh || (validHighs.length > 0 ? Math.max(...validHighs, price) : high20Val);
	const low52wVal = meta.fiftyTwoWeekLow || (validLows.length > 0 ? Math.min(...validLows, price) : low20Val);

	return {
		ticker,
		price,
		prevClose,
		open: meta.regularMarketOpen || price,
		high: meta.regularMarketDayHigh || price,
		low: meta.regularMarketDayLow || price,
		high20: high20Val,
		low20: low20Val,
		high52w: high52wVal,
		low52w: low52wVal,
		fiftyTwoWeekHigh: high52wVal,
		fiftyTwoWeekLow: low52wVal,
		volume: lastVol,
		avgVolume: avgVol,
		volRatio: lastVol / (avgVol || 1),
		turnover: price * lastVol,
		ma5: calcMA(5),
		ma10: calcMA(10),
		ma20: calcMA(20),
		bandarAvgPrice: calcMA(20),
		historicalPrices: validCloses,
		changePercent: ((price - prevClose) / (prevClose || 1)) * 100
	};
}

// ==========================================
// 7. GLOBAL MARKET MARQUEE & RADAR SAHAM TRENDING (HEADER LIVE)
// ==========================================
const GLOBAL_MARQUEE_CACHE_KEY = 'stockid_global_market_marquee_v1';
const GLOBAL_MARQUEE_CACHE_TTL = 3 * 60 * 1000;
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
			animation: stockidGlobalMarqueeFlow 48s linear infinite;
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
	const WORKER_URL = 'https://stockid-api.accespy-mail.workers.dev';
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

// Pada bagian awal fungsi searchStock(bypassCooldown = false), normalisasi input:
// const input = normalizeTickerSymbol(document.getElementById('stockSearch').value);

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

		if (!checkAndUpdateLimit('search', false)) {
			showToast("Limit harian pencarian saham Kamu telah habis (50x/hari).", "error");
			if (typeof AudioFX !== 'undefined') AudioFX.playAlert();
			return;
		}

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

		setTxt('stockTitle', toTradingViewSymbol(currentTicker));
		setTxt('aiHeaderTicker', `[${currentTicker}] — KONDISI TEKNIKAL`);
		setTxt('newsTickerLabel', currentTicker);
		setTxt('fundTickerLabel', currentTicker);
		setTxt('rrrTickerLabel', currentTicker);
		setTxt('alertTickerLabel', currentTicker);
		setTxt('corpTickerLabel', currentTicker);
		setTxt('peerTickerLabel', currentTicker);

		renderChart(currentTicker);
		renderTechnicalGauge(currentTicker);
		renderAllAlerts();
		generateAISignal(currentTicker, false);
		fetchRealtimeFundamentals(currentTicker);
		fetchStockNews(currentTicker);
		fetchCorporateAction(currentTicker);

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
	subIndicators: new Map([['SAR', null], ['VOL', null], ['MACD', null]]),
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
	const CACHE_TTL = 3 * 60 * 1000;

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
// Komentar: Menjalankan proses Show aiskeleton loading.
function showAISkeletonLoading() {
	document.getElementById('aiVerdikText').innerHTML = `<span class="inline-block w-32 h-5 skeleton rounded"></span>`;
	document.getElementById('aiScoreBadge').innerHTML = `<span class="inline-block w-12 h-4 skeleton rounded"></span>`;
	document.getElementById('aiVerdikDesc').innerHTML = `
		<div class="space-y-2 py-1">
			<div class="w-full h-3 skeleton rounded"></div>
			<div class="w-4/5 h-3 skeleton rounded"></div>
			<div class="w-3/4 h-3 skeleton rounded"></div>
		</div>
	`;
	document.getElementById('aiBuktiUtamaList').innerHTML = `
		<li class="h-6 skeleton rounded w-full"></li>
		<li class="h-6 skeleton rounded w-full"></li>
		<li class="h-6 skeleton rounded w-full"></li>
		<li class="h-6 skeleton rounded w-full"></li>
	`;
	document.getElementById('mapSupport1').innerHTML = `<span class="inline-block w-20 h-4 skeleton rounded"></span>`;
	document.getElementById('mapResist1').innerHTML = `<span class="inline-block w-20 h-4 skeleton rounded"></span>`;
	document.getElementById('mapTP').innerHTML = `<span class="inline-block w-20 h-4 skeleton rounded"></span>`;
	document.getElementById('mapSL').innerHTML = `<span class="inline-block w-20 h-4 skeleton rounded"></span>`;
	document.getElementById('tpBarSL').innerHTML = `<span class="inline-block w-12 h-3 skeleton rounded"></span>`;
	document.getElementById('tpBarCurrent').innerHTML = `<span class="inline-block w-16 h-3 skeleton rounded"></span>`;
	document.getElementById('tpBarTP').innerHTML = `<span class="inline-block w-12 h-3 skeleton rounded"></span>`;
	document.getElementById('tpProgressBar').style.width = '0%';
	document.getElementById('tpProgressPercent').innerText = `Menghitung posisi teknikal...`;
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
		checkPriceAlertsRealtime(cleanTicker, cachedData.price);
		checkWhaleAlertRealtime(cleanTicker, cachedData);

		fetchRealtimeStockData(cleanTicker, true).then(freshData => {
			if (freshData) {
				globalStockData = freshData;
				renderAISignalUI(cleanTicker, freshData, false);
				checkPriceAlertsRealtime(cleanTicker, freshData.price);
				checkWhaleAlertRealtime(cleanTicker, freshData);
			}
		});
		return;
	}

	showAISkeletonLoading();

	const stockData = await fetchRealtimeStockData(cleanTicker, false);
	if (stockData && stockData.ticker === cleanTicker) {
		globalStockData = stockData;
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
	let verdikClass = "font-bold text-amber-400 text-sm lg:text-base";
	let scoreClass = "font-bold bg-slate-800 text-amber-400 px-2.5 py-0.5 rounded text-xs lg:text-sm border border-slate-700";

	if (stockData) {
		renderAraArbUI(stockData.prevClose);
		const isAboveMA5 = stockData.price > stockData.ma5;
		const isAboveMA10 = stockData.price > stockData.ma10;
		const isAboveMA20 = stockData.price > stockData.ma20;
		const isVolSpike = stockData.volRatio >= 1.5;

		if (stockData.price > stockData.ma20 && stockData.changePct > 4 && stockData.volRatio >= 2) {
			score = 5;
			verdik = "STRONG BULLISH BREAKOUT";
			verdikClass = "font-bold text-emerald-400 text-sm lg:text-base";
			scoreClass = "font-bold bg-slate-800 text-emerald-400 px-2.5 py-0.5 rounded text-xs lg:text-sm border border-slate-700";
		} else if (stockData.price > stockData.ma20 && stockData.changePct > 1 && stockData.volRatio >= 2) {
			score = 4;
			verdik = "BULLISH ACCUMULATION";
			verdikClass = "font-bold text-emerald-400 text-sm lg:text-base";
			scoreClass = "font-bold bg-slate-800 text-emerald-400 px-2.5 py-0.5 rounded text-xs lg:text-sm border border-slate-700";
		} else if (stockData.price > stockData.ma10 && stockData.changePct > 1 && stockData.volRatio >= 1) {
			score = 4;
			verdik = "BULLISH ACCUMULATION";
			verdikClass = "font-bold text-emerald-400 text-sm lg:text-base";
			scoreClass = "font-bold bg-slate-800 text-emerald-400 px-2.5 py-0.5 rounded text-xs lg:text-sm border border-slate-700";
		} else if (stockData.price > stockData.ma10 && stockData.changePct >= -2 && stockData.changePct <= 2) {
			score = 3;
			verdik = "KONSOLIDASI";
			verdikClass = "font-bold text-amber-400 text-sm lg:text-base";
			scoreClass = "font-bold bg-slate-800 text-amber-400 px-2.5 py-0.5 rounded text-xs lg:text-sm border border-slate-700";
		} else if (stockData.price > stockData.ma5 && stockData.changePct >= -4 && stockData.changePct <= 2) {
			score = 3;
			verdik = "KONSOLIDASI";
			verdikClass = "font-bold text-amber-400 text-sm lg:text-base";
			scoreClass = "font-bold bg-slate-800 text-amber-400 px-2.5 py-0.5 rounded text-xs lg:text-sm border border-slate-700";
		} else if (stockData.price < stockData.ma20 && stockData.changePct < -4) {
			score = 1;
			verdik = "SELLING PRESSURE";
			verdikClass = "font-bold text-rose-400 text-sm lg:text-base";
			scoreClass = "font-bold bg-slate-800 text-rose-400 px-2.5 py-0.5 rounded text-xs lg:text-sm border border-slate-700";
		} else if (stockData.price < stockData.ma10 && stockData.changePct >= -8 && stockData.changePct <= 1) {
			score = 2;
			verdik = "BEARISH CORRECTION";
			verdikClass = "font-bold text-rose-400 text-sm lg:text-base";
			scoreClass = "font-bold bg-slate-800 text-rose-400 px-2.5 py-0.5 rounded text-xs lg:text-sm border border-slate-700";
		}

		verdikEl.innerText = verdik;
		verdikEl.className = verdikClass;
		scoreEl.innerText = `${score}/5`;
		scoreEl.className = scoreClass;

		const trendText = stockData.changePct >= 0 ? `menguat +${stockData.changePct}%` : `terkoreksi ${stockData.changePct}%`;
		const volText = isVolSpike 
			? `<strong class="text-emerald-400">terjadi lonjakan volume (${stockData.volRatio}x rerata volume harian)</strong>` 
			: `volume transaksi cenderung moderat <strong class="text-amber-400">(${stockData.volRatio}x rerata volume harian)</strong>`;
		
		const maAlignText = (isAboveMA5 && isAboveMA10 && isAboveMA20)
			? "Struktur tren berada dalam susunan <strong class='text-emerald-400'>Bullish Alignment</strong> (Harga > MA5 > MA10 > MA20). Ini menandakan partisipasi pembeli mendominasi penuh seluruh horizon waktu jangka pendek."
			: (!isAboveMA10 && !isAboveMA20)
			? "Posisi harga berada <strong class='text-rose-400'>dibawah MA10 & MA20</strong>, mengindikasikan tekanan jual jangka pendek yang intensif dan kurva pergerakan dalam fase penurunan beruntun (*downtrend*)."
			: "Pergerakan harga berada dalam zona konsolidasi dinamis antar garis rata-rata, mengisyaratkan perebutan momentum antara kubu *bulls* dan *bears*.";

		descEl.innerHTML = `
			<p class="leading-relaxed"><strong class="text-slate-200"><u>Mengapa?</u></strong> Saham <strong class="text-emerald-400 font-bold">${ticker}</strong> saat ini diperdagangkan pada level harga Rp ${price.toLocaleString('id-ID')} (${trendText}). ${maAlignText}</p>
			<p class="leading-relaxed pt-1.5 border-t border-slate-900/60"><strong class="text-slate-200"><u>Analisis Likuiditas & Volume</u>:</strong> Terdeteksi bahwa ${volText}. Tingkat aktivitas volume ini mengonfirmasi kekuatan partisipasi institusi atau pelaku pasar utama dalam mendukung pergerakan harga hari ini.</p>
			<p class="leading-relaxed pt-1.5 border-t border-slate-900/60"><strong class="text-slate-200"><u>Rentang Volatilitas 20 Hari</u>:</strong> Pergerakan saham ${ticker} bergerak dalam koridor rentang antara Rp ${stockData.low20.toLocaleString('id-ID')} <strong class="text-amber-400">(Low MA20)</strong> hingga Rp ${stockData.high20.toLocaleString('id-ID')} <strong class="text-emerald-400">(High MA20)</strong>.</p>
		`;

		const turnoverAI = stockData.currentValuation || (price * (stockData.currentVolume || (stockData.currentLot || 0) * 100));
		const directionAI = stockData.price >= (stockData.prevClose || stockData.price) ? 1 : -1;
		const netFlowAI = turnoverAI * directionAI * Math.min(stockData.volRatio || 1, 3);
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

		buktiEl.innerHTML = `
			<li class="flex justify-between items-center bg-slate-900/60 p-2 rounded border border-slate-800/80">
				<span class="flex items-center gap-1.5">
					<i class="fa-solid fa-circle-dollar-to-slot text-sm"></i> Harga: 
					<strong class="text-blue-400 font-bold">Rp${price.toLocaleString('id-ID')}</strong> 
					(${stockData.changePct >= 0 ? '+' : ''}${stockData.changePct}%)
				</span>
				<span class="text-[10px] lg:text-[11px] text-blue-400">${isCached ? 'Cache Instant' : 'Live Data'}</span>
			</li>
			<li class="flex justify-between items-center bg-slate-900/60 p-2 rounded border border-slate-800/80">
				<span class="flex items-center gap-1.5">
					<i class="fa-solid fa-chart-column text-sm"></i> Volume Transaksi:
				</span>
				<span class="text-slate-200 font-bold">${(stockData.currentLot || 0).toLocaleString('id-ID')} Lot</span>
			</li>
			<li class="flex justify-between items-center bg-slate-900/60 p-2 rounded border border-slate-800/80">
				<span class="flex items-center gap-1.5">
					<i class="fa-solid fa-chart-column text-sm"></i> Valuasi Transaksi:
				</span>
				<span class="text-slate-200 font-bold">${formatValuationIDR(stockData.currentValuation)}</span>
			</li>
			<li class="flex justify-between items-center bg-slate-900/60 p-2 rounded border border-slate-800/80">
				<span class="flex items-center gap-1.5">
					<i class="fa-solid fa-user-secret text-sm"></i> Estimasi AVG Bandar:
				</span>
				<span class="text-fuchsia-400 font-bold">Rp ${(stockData.bandarAvgPrice || price).toLocaleString('id-ID')}</span>
			</li>
			<li class="flex justify-between items-center bg-slate-900/60 p-2 rounded border border-slate-800/80">
				<span class="flex items-center gap-1.5">
					<i class="fa-solid fa-chart-line text-sm"></i> Posisi Tren MA5 / MA10 / MA20:
				</span>
				<span class="text-slate-200 font-bold">Rp ${stockData.ma5.toLocaleString('id-ID')} / ${stockData.ma10.toLocaleString('id-ID')} / ${stockData.ma20.toLocaleString('id-ID')}</span>
			</li>
			<li class="flex justify-between items-center bg-slate-900/60 p-2 rounded border border-slate-800/80">
				<span class="flex items-center gap-1.5">
					<i class="fa-solid fa-sliders text-sm"></i> Rasio Volume vs Rerata Harian:
				</span>
				<span class="font-bold ${isVolSpike ? 'text-emerald-400' : 'text-slate-200'}">${stockData.volRatio}x ${isVolSpike ? '(Spike Active)' : '(Normal)'}</span>
			</li>
			<li class="flex justify-between items-center bg-slate-900/60 p-2 rounded border border-slate-800/80">
				<span class="flex items-center gap-1.5">
					<i class="fa-solid fa-arrow-right-arrow-left text-sm"></i> Estimasi Asing Flow:
				</span>
				<span class="font-bold ${isNetBuyAI ? 'text-emerald-400' : 'text-rose-400'} flex items-center gap-1.5">
					<span class="text-[9px] px-1.5 py-0.5 rounded border ${isNetBuyAI ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400' : 'bg-rose-500/15 border-rose-500/30 text-rose-400'}">${isNetBuyAI ? 'NET BUY' : 'NET SELL'}</span>
					<span>${isNetBuyAI ? '+' : '-'}${netFlowTextAI}</span>
				</span>
			</li>
			<li class="flex justify-between items-center bg-slate-900/60 p-2 rounded border border-slate-800/80">
				<span class="flex items-center gap-1.5">
					<i class="fa-solid fa-scale-balanced text-sm"></i> Valuasi Matrix (52W):
				</span>
				<span class="font-bold ${valEvalAI.textClass} flex items-center gap-1.5">
					<span class="text-[9px] px-1.5 py-0.5 rounded border ${valEvalAI.badgeClass}">${valEvalAI.status}</span>
					<span>(${valEvalAI.positionPct.toFixed(1)}%)</span>
				</span>
			</li>
		`;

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
			actionBoardEl.innerHTML = `
				<div class="flex items-center justify-between mb-1">
					<span class="text-[10px] lg:text-[11px] font-bold text-slate-200 uppercase tracking-wider">Rekomendasi Aksi:</span>
					<span class="font-bold border px-2 py-0.5 rounded text-[10px] lg:text-[11px] ${actionColor}">${actionLabel}</span>
				</div>
				<p class="text-[10px] lg:text-[11px] text-slate-200 leading-relaxed">${actionDesc}</p>
				
				<div class="mt-3 pt-3 border-t border-slate-800/80">
					<div class="flex justify-between items-center mb-1.5">
						<span class="text-[10px] lg:text-[11px] font-bold text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
							<span class="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span> POWER METER VOLUME:
						</span>
						<span class="font-bold text-[10px] lg:text-[11px] ${bandarColor}">${bandarStatus}</span>
					</div>
					
					<!-- Perubahan Animasi Progress Bar -->
					<div class="w-full bg-slate-950/10 rounded-full h-3 border border-slate-700/80 overflow-hidden relative p-0.5 shadow-inner">
						<div id="bandarProgressBar" class="bg-gradient-to-r ${bandarBarColor} h-full rounded-full transition-all duration-1000 ease-out relative flex items-center justify-end" style="width: 0%">
							<!-- Titik kelap-kelip di ujung -->
							<div class="w-2 h-2 mr-0.5 bg-white rounded-full shadow-[0_0_10px_#ffffff] animate-ping"></div>
						</div>
					</div>
					
					<div class="flex justify-between text-[8px] lg:text-[9px] text-slate-300 mt-1 font-bold">
						<span>Distribusi</span>
						<span>Netral</span>
						<span>Akumulasi</span>
					</div>
				</div>
			`;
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

	document.getElementById('aiSkenarioBox').innerHTML = `
		<p><strong>(a) Konfirmasi Bullish:</strong> Jika harga bertahan di atas support Rp ${sup2.toLocaleString('id-ID')} dengan volume stabil, target uji resistance berada di Rp ${res1.toLocaleString('id-ID')}. Penembusan resistance dapat memicu akselerasi ke TP2 Rp ${tp2.toLocaleString('id-ID')}.</p>
		<p><strong>(b) Consolidate / Retest:</strong> Apabila terjadi tekanan koreksi, perhatikan reaksi akumulasi pada rentang Rp ${sup1.toLocaleString('id-ID')} - Rp ${sup2.toLocaleString('id-ID')}.</p>
		<p><strong>(c) Batas Invalidasi:</strong> Penembusan di bawah Stop Loss Rp ${sl.toLocaleString('id-ID')} membatalkan struktur bullish short-term dan berisiko melanjutkan penurunan.</p>
	`;

	const rrrRatioVal = ((tp2 - price) / Math.max(1, (price - sl))).toFixed(2);
	kesimpulanEl.innerHTML = `
		<p>• Area akumulasi optimal disarankan pada rentang support <strong>Rp ${sup1.toLocaleString('id-ID')} - Rp ${sup2.toLocaleString('id-ID')}</strong>.</p>
		<p>• Proyeksi Rasio Risk/Reward (RRR) pada harga saat ini adalah <strong>1 : ${rrrRatioVal}</strong>.</p>
		<p>• Selalu pasang pembatas risiko di bawah <strong>Rp ${sl.toLocaleString('id-ID')}</strong> untuk menjaga keterpaparan modal dari kecenderungan volatilitas pasar.</p>
	`;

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
// Komentar: Memuat dan memasang widget rasio kesehatan finansial perusahaan dari TradingView.
async function fetchRealtimeFundamentals(ticker) {
	const customContainer = document.getElementById('yahooFundamentalContainer');
	const tvContainer = document.getElementById('tv_fundamental_container');
	
	// Sembunyikan UI custom lama karena kita beralih ke Widget TradingView
	if (customContainer) {
		customContainer.classList.add('hidden');
		customContainer.innerHTML = '';
	}
	
	if (!tvContainer) return;
	
	// Update label tab agar sesuai dengan sumber data
	const labelMetrik = document.querySelector('#tabContent-fundamental .text-fuchsia-400.font-bold:not(#fundTickerLabel)');
	if (labelMetrik) {
		labelMetrik.innerHTML = '<i class="fa-solid fa-chart-simple text-xs inline"></i> TradingView Financials';
	}
	
	// Tampilkan container utama TradingView dan bersihkan isi sebelumnya
	tvContainer.classList.remove('hidden');
	tvContainer.innerHTML = '';
	
	// Setup format simbol khusus untuk Bursa Efek Indonesia (contoh: IDX:BBCA)
	// 1. Pada fetchRealtimeFundamentals(ticker) — ubah baris setup simbol TradingView:
	const tvSymbol = toTradingViewSymbol(ticker);
	
	const profileWrapper = document.createElement('div');
	profileWrapper.className = "tradingview-widget-container w-full mb-4 rounded-xl overflow-hidden border border-slate-800 shadow-sm bg-slate-900/60";
	
	const profileInner = document.createElement('div');
	profileInner.className = "tradingview-widget-container__widget w-full";
	profileWrapper.appendChild(profileInner);
	tvContainer.appendChild(profileWrapper);
	
	const scriptProfile = document.createElement('script');
	scriptProfile.type = 'text/javascript';
	scriptProfile.src = 'https://s3.tradingview.com/external-embedding/embed-widget-symbol-profile.js';
	scriptProfile.async = true;
	
	const configProfile = {
		"width": "100%",
		"height": "200",
		"colorTheme": "dark",
		"isTransparent": true,
		"symbol": tvSymbol,
		"locale": "id"
	};
	
	scriptProfile.innerHTML = JSON.stringify(configProfile);
	profileInner.appendChild(scriptProfile);
	
	const financialWrapper = document.createElement('div');
	financialWrapper.className = "tradingview-widget-container h-[600px] w-full rounded-xl overflow-hidden border border-slate-800 shadow-sm bg-slate-900/60";
	
	const financialInner = document.createElement('div');
	financialInner.className = "tradingview-widget-container__widget h-full w-full";
	financialWrapper.appendChild(financialInner);
	tvContainer.appendChild(financialWrapper);
	
	const scriptFinancials = document.createElement('script');
	scriptFinancials.type = 'text/javascript';
	scriptFinancials.src = 'https://s3.tradingview.com/external-embedding/embed-widget-financials.js';
	scriptFinancials.async = true;
	
	const configFinancials = {
		"colorTheme": "dark",
		"isTransparent": true,
		"largeChartUrl": "",
		"displayMode": "regular",
		"width": "100%",
		"height": "100%",
		"symbol": tvSymbol,
		"locale": "id"
	};
	
	scriptFinancials.innerHTML = JSON.stringify(configFinancials);
	financialInner.appendChild(scriptFinancials);
	
	// Render ikon dan jalankan audio jika fungsi tersedia di global
	if (typeof AudioFX !== 'undefined') {
		AudioFX.playSuccess();
	}
}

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
	if (pubDateRaw) {
		const parsedDate = new Date(pubDateRaw);
		if (!isNaN(parsedDate.getTime())) {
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
		date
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

// Komentar: Menarik ringkasan berita terbaru emiten untuk disisipkan ke panel konteks AI.
async function fetchStockNewsForAI(ticker) {
	const aiNewsList = document.getElementById('aiBeritaList');
	if (!aiNewsList) return;

	try {
		const items = await fetchGoogleNewsRSS(`${ticker} saham IDX`, 'ai_news');
		if (items.length > 0) {
			let beritaHTML = '';
			items.slice(0, 4).forEach(item => {
				beritaHTML += `<div class="bg-slate-900/50 p-2 rounded border border-slate-800/80">• <strong>${item.source} (${item.date}):</strong> ${item.title}</div>`;
			});
			aiNewsList.innerHTML = beritaHTML;
		} else {
			aiNewsList.innerHTML = `<div>Belum ada rilis berita khusus untuk saham ${ticker} saat ini.</div>`;
		}
	} catch (e) {
		aiNewsList.innerHTML = `<div>Belum ada rilis berita terkini. Gunakan indikator teknikal pada chart.</div>`;
	}
}

// Komentar: Mengambil feed RSS secara paralel dari berbagai proxy/API (rss2json, allorigins, codetabs, corsproxy) dengan fallback Bing News.
async function fetchGoogleNewsRSS(query, cacheType = 'news') {
	const cacheKey = `${cacheType}_cache_${query.replace(/[^a-zA-Z0-9]/g, '_')}`;
	const FIFTEEN_MINUTES = 15 * 60 * 1000;

	try {
		const cachedRaw = localStorage.getItem(cacheKey);
		if (cachedRaw) {
			const cache = JSON.parse(cachedRaw);
			if (Date.now() - cache.timestamp < FIFTEEN_MINUTES && Array.isArray(cache.data) && cache.data.length > 0) {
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

	let parsedItems = [];
	try {
		parsedItems = await fetchFromFeedUrl(googleRssUrl);
	} catch (googleErr) {
		try {
			parsedItems = await fetchFromFeedUrl(bingRssUrl);
		} catch (bingErr) {
			throw new Error("Koneksi feed berita sedang sibuk/dibatasi. Silakan klik tombol muat ulang.");
		}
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

// Komentar: Memuat daftar berita terbaru saham yang sedang dipantau.
async function fetchStockNews(ticker) {
	const container = document.getElementById('newsContainer');
	if (!container) return;

	container.className = 'w-full rounded-xl border border-slate-800 bg-slate-900/60 mt-2 p-4';
	container.innerHTML = `<div class="flex flex-col items-center justify-center h-32 gap-2"><i class="fa-solid fa-circle-notch text-xl animate-spin text-blue-400"></i><span class="text-xs text-slate-300">Menghubungkan Berita Realtime ${ticker}...</span></div>`;

	try {
		const query = `${ticker} saham IDX`;
		const newsItems = await fetchGoogleNewsRSS(query, 'news');

		if (newsItems.length > 0) {
			let html = '<div class="grid grid-cols-1 md:grid-cols-2 gap-4">';
			newsItems.slice(0, 8).forEach(item => {
				html += `
					<a href="${item.link}" target="_blank" rel="noopener noreferrer" class="block p-4 bg-slate-950/40 hover:bg-slate-800/80 border border-slate-800/80 hover:border-emerald-500/40 rounded-xl transition duration-200 shadow-sm flex flex-col justify-between group">
						<div>
							<div class="flex items-center justify-between mb-2">
								<span class="text-[10px] lg:text-xs bg-emerald-500/10 text-emerald-400 font-bold px-2 py-0.5 rounded border border-emerald-500/20">${item.source}</span>
								<span class="text-[10px] lg:text-xs text-slate-300 font-medium">${item.date}</span>
							</div>
							<h4 class="text-xs lg:text-sm font-bold text-slate-200 group-hover:text-emerald-400 transition-colors line-clamp-2 leading-relaxed">${item.title}</h4>
						</div>
					</a>
				`;
			});
			html += '</div>';
			container.innerHTML = html;
			if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();
		} else {
			container.innerHTML = `<div class="text-center text-slate-300 text-xs lg:text-sm py-8">Belum ada rilis berita terkini untuk emiten $${ticker}.</div>`;
		}
	} catch (e) {
		console.warn("Gagal memuat Berita RSS:", e);
		container.innerHTML = `
			<div class="text-center py-8 space-y-3">
				<p class="text-rose-400 text-xs lg:text-sm font-semibold">${e.message}</p>
				<button onclick="fetchStockNews('${ticker}')" class="text-xs bg-slate-800 hover:bg-slate-700 text-emerald-400 px-3 py-1.5 rounded-lg border border-slate-700 transition font-bold">
					<i class="fa-solid fa-rotate-right text-xs inline mr-1"></i> Coba Lagi
				</button>
			</div>
		`;
	}
}

// Komentar: Memuat agenda aksi korporasi (dividen, RUPS, laporan keuangan, buyback, rights issue) saham terkait.
async function fetchCorporateAction(ticker) {
	const container = document.getElementById('corporateContainer');
	if (!container) return;

	container.className = 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3';
	container.innerHTML = `<div class="text-center text-slate-200 text-xs lg:text-sm py-10 lg:col-span-3 flex flex-col items-center gap-2"><i class="fa-solid fa-circle-notch text-xl animate-spin mx-auto text-fuchsia-400"></i><span class="text-xs text-slate-300">Menyisir Aksi Korporasi $${ticker}...</span></div>`;

	try {
		const query = `${ticker} saham dividen OR RUPS OR laporan keuangan OR buyback OR rights issue`;
		const corpItems = await fetchGoogleNewsRSS(query, 'corp');

		if (corpItems.length > 0) {
			let html = '';
			corpItems.slice(0, 6).forEach(item => {
				html += `
					<a href="${item.link}" target="_blank" rel="noopener noreferrer" class="block p-3.5 bg-slate-950/40 hover:bg-slate-800/80 border border-slate-800 hover:border-fuchsia-500/40 rounded-xl transition duration-150 shadow-sm col-span-1 flex flex-col justify-between group">
						<div>
							<div class="flex items-center justify-between gap-1.5 mb-2">
								<span class="text-[9px] lg:text-[10px] bg-fuchsia-500/10 text-fuchsia-400 font-bold px-2 py-0.5 rounded border border-fuchsia-500/20 truncate max-w-[150px]">${item.source}</span>
								<span class="text-[10px] lg:text-xs text-slate-300 shrink-0 font-medium">${item.date}</span>
							</div>
							<h4 class="text-xs lg:text-sm font-bold text-slate-200 group-hover:text-fuchsia-400 transition-colors line-clamp-3 leading-relaxed">${item.title}</h4>
						</div>
					</a>
				`;
			});
			container.innerHTML = html;
			if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();
		} else {
			container.innerHTML = `<div class="text-center text-slate-300 text-xs lg:text-sm py-8 lg:col-span-3">Belum ada agenda aksi korporasi / dividen tercatat untuk $${ticker}.</div>`;
		}
	} catch (e) {
		console.warn("Gagal memuat Aksi Korporasi RSS:", e);
		container.innerHTML = `
			<div class="text-center py-8 lg:col-span-3 space-y-3">
				<p class="text-rose-400 text-xs lg:text-sm font-semibold">${e.message}</p>
				<button onclick="fetchCorporateAction('${ticker}')" class="text-xs bg-slate-800 hover:bg-slate-700 text-fuchsia-400 px-3 py-1.5 rounded-lg border border-slate-700 transition font-bold">
					<i class="fa-solid fa-rotate-right text-xs inline mr-1"></i> Coba Cek Ulang
				</button>
			</div>
		`;
	}
}

// ==========================================
// 13. RADAR SAHAM OTOMATIS (AUTO SCREENER / BIG MONEY RADAR)
// ==========================================
// Komentar: Menjalankan proses Start radar process.
async function startRadarProcess() {
	if (isRadarScanning) return;

	if (!checkAndUpdateLimit('radar', false)) {
		showToast("Limit harian Radar Saham Kamu telah habis (20x/hari).", "error");
		if (typeof AudioFX !== 'undefined') AudioFX.playAlert();
		return;
	}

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

		if (changePct > 0 && changePct < 5 && item.volRatio >= (targetRasio * 4) && item.price >= item.ma5) {
			statusSignal = '<i class="fa-solid fa-wave-square text-xs inline"></i> Curi Start (Whale Acc)';
			statusClass = "from-fuchsia-600/30 to-fuchsia-500/10 border-fuchsia-500/30 text-fuchsia-400";
			alasanTeknikal = `<strong>Anomali Volume Terdeteksi!</strong> Harga berada diatas MA5 dan saham baru naik tipis (<strong>+${changePct}%</strong>), tapi volume hari ini sudah mencapai <strong>${(item.volRatio * 100).toFixed(0)}%</strong> dari total volume seharian kemarin. Bandar terindikasi sedang kumpulin barang.`;
		} else if (changePct > 0 && changePct < 10 && item.ma5 > item.ma20 && item.price >= item.ma5) {
			statusSignal = '<i class="fa-solid fa-rocket text-xs inline"></i> Golden Cross Setup';
			statusClass = "from-yellow-600/30 to-amber-500/10 border-yellow-500/30 text-yellow-400";
			alasanTeknikal = `Sinyal perpotongan garis MA5 melintasi naik MA10/MA20 (*Golden Cross*). Pola pembalikan arah berpotensi terbentuk.`;
		} else if (changePct > 4 && item.volRatio < (targetRasio * 1)) {
			statusSignal = '<i class="fa-solid fa-triangle-exclamation text-xs inline"></i> Jebakan Batman (Fake Breakout)';
			statusClass = "from-rose-600/30 to-rose-500/10 border-rose-500/30 text-rose-400";
			alasanTeknikal = `<strong>Waspada!</strong> Harga naik sangat tinggi (<strong>+${changePct}%</strong>) namun tidak didukung oleh volume yang kuat (Hanya <strong>${(item.volRatio * 100).toFixed(0)}%</strong> dari volume kemarin). Kenaikan ini rawan dibanting. Hati-hati FOMO!`;
		} else if (changePct > 1 && item.volRatio >= (targetRasio * 3)) {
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

	// Pada runCustomScreener() — perbaiki pengecekan RSI & pesan limit 20x/hari:
	if (!checkAndUpdateLimit('customRadar', false)) {
		showToast("Limit harian Custom Radar Kamu telah habis (20x/hari).", "error");
		if (typeof AudioFX !== 'undefined') AudioFX.playAlert();
		return;
	}
	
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
					// if (ruleRSI === 'OVERSOLD' && rsiValue >= 20) matchRSI = false;
					// if (ruleRSI === 'OVERBOUGHT' && rsiValue <= 100) matchRSI = false;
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

// ==========================================
// 15. BSJP RADAR (BELI SORE JUAL PAGI)
// ==========================================
// Komentar: Mengecek apakah waktu saat ini berada pada jam bursa aktif (09:00 - 16:00 WIB) untuk siklus cache 5 menit BSJP.
function isBSJPIntradayCacheActive() {
	const now = new Date();
	const wibDate = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
	const day = wibDate.getDay();
	if (day === 0 || day === 6) return false;
	const hours = wibDate.getHours();
	return hours >= 9 && hours < 16;
}

// Komentar: Menghasilkan kunci tanggal sesi bursa WIB untuk penyimpanan data worker setelah jam 16.00.
function getBSJPClosingSessionKey() {
	const now = new Date();
	const wibDate = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
	if (wibDate.getHours() < 9) {
		wibDate.setDate(wibDate.getDate() - 1);
	}
	if (wibDate.getDay() === 0) {
		wibDate.setDate(wibDate.getDate() - 2);
	} else if (wibDate.getDay() === 6) {
		wibDate.setDate(wibDate.getDate() - 1);
	}
	const year = wibDate.getFullYear();
	const month = String(wibDate.getMonth() + 1).padStart(2, '0');
	const day = String(wibDate.getDate()).padStart(2, '0');
	return `${year}-${month}-${day}`;
}

// Komentar: Mengambil data saham dari cache BSJP Radar sesuai aturan jam 09.00-16.00 (5 menit) atau data worker setelah jam 16.00.
function getBSJPWorkerCache() {
	const CACHE_KEY = 'stockid_bsjp_worker_cache';
	const FIVE_MINUTES = 5 * 60 * 1000;
	const raw = localStorage.getItem(CACHE_KEY);
	if (!raw) return null;

	try {
		const parsed = JSON.parse(raw);
		if (!parsed || !Array.isArray(parsed.stocks) || parsed.stocks.length === 0) return null;

		if (isBSJPIntradayCacheActive()) {
			if (parsed.mode === 'intraday' && (Date.now() - parsed.timestamp) < FIVE_MINUTES) {
				return parsed;
			}
			return null;
		} else {
			const sessionKey = getBSJPClosingSessionKey();
			if (parsed.mode === 'closing' && parsed.sessionKey === sessionKey) {
				return parsed;
			}
			return null;
		}
	} catch (e) {
		localStorage.removeItem(CACHE_KEY);
		return null;
	}
}

// Komentar: Menyimpan hasil data saham dari worker ke dalam cache BSJP Radar.
function setBSJPWorkerCache(stocks, isComplete = false, customTimestamp = null) {
	if (!Array.isArray(stocks) || stocks.length === 0) return;
	const CACHE_KEY = 'stockid_bsjp_worker_cache';
	const isIntraday = isBSJPIntradayCacheActive();
	const compactStocks = stocks.map(item => ({
		ticker: item.ticker,
		isWarrant: item.isWarrant || false,
		price: item.price,
		prevClose: item.prevClose,
		changePct: item.changePct,
		ma5: item.ma5,
		ma10: item.ma10,
		ma20: item.ma20,
		volRatio: item.volRatio,
		valRatio: item.valRatio,
		high20: item.high20,
		low20: item.low20,
		currentLot: item.currentLot,
		currentValuation: item.currentValuation,
		bandarAvgPrice: item.bandarAvgPrice
	}));
	const payload = {
		timestamp: customTimestamp || Date.now(),
		mode: isIntraday ? 'intraday' : 'closing',
		sessionKey: isIntraday ? null : getBSJPClosingSessionKey(),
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
	
	if (!checkAndUpdateLimit('bsjpRadar', false)) {
		showToast("Limit harian BSJP Radar Kamu telah habis (20x/hari).", "error");
		if (typeof AudioFX !== 'undefined') AudioFX.playAlert();
		return;
	}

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
		const isIntraday = isBSJPIntradayCacheActive();
		const bsjpCache = getBSJPWorkerCache();
		const stockPoolMap = new Map();

		if (bsjpCache && Array.isArray(bsjpCache.stocks)) {
			bsjpCache.stocks.forEach(item => {
				if (item && item.ticker && item.price) {
					stockPoolMap.set(item.ticker, item);
				}
			});
		}

		if (isIntraday) {
			for (const ticker of shuffledWatchlist) {
				if (!stockPoolMap.has(ticker)) {
					const cachedItem = getCachedStockData(ticker);
					if (cachedItem && cachedItem.price) {
						stockPoolMap.set(ticker, cachedItem);
					}
				}
			}
		}

		for (const item of stockPoolMap.values()) {
			if (isMatchBSJPCriteria(item)) {
				if (!bsjpCandidates.some(c => c.ticker === item.ticker)) {
					bsjpCandidates.push(item);
				}
			}
		}

		const needWorkerFetch = !bsjpCache || (!bsjpCache.isComplete && bsjpCandidates.length < 6);

		if (needWorkerFetch) {
			const remainingWatchlist = shuffledWatchlist.filter(t => !stockPoolMap.has(t));
			const BATCH_SIZE = 25;
			let isAllScanned = remainingWatchlist.length === 0;

			for (let i = 0; i < remainingWatchlist.length; i += BATCH_SIZE) {
				const batch = remainingWatchlist.slice(i, i + BATCH_SIZE);
				const fetchedData = await fetchBatchRealtimeStockData(
					batch,
					isIntraday && !bsjpCache,
					true
				);

				for (const item of fetchedData) {
					if (!item || !item.price) continue;
					stockPoolMap.set(item.ticker, item);

					if (isMatchBSJPCriteria(item)) {
						if (!bsjpCandidates.some(c => c.ticker === item.ticker)) {
							bsjpCandidates.push(item);
						}
					}
				}

				if (i + BATCH_SIZE >= remainingWatchlist.length) {
					isAllScanned = true;
				}

				await new Promise(resolve => setTimeout(resolve, 40));

				if (bsjpCandidates.length >= 12) {
					break;
				}
			}

			setBSJPWorkerCache(
				Array.from(stockPoolMap.values()),
				isAllScanned,
				bsjpCache ? bsjpCache.timestamp : null
			);
		}
		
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
			btn.innerHTML = `<i class="fa-solid fa-circle-notch text-sm animate-spin text-blue-400"></i> Pending (${cooldown}s)`;
			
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
const FOREIGN_FLOW_CACHE_TTL = 5 * 60 * 1000;
 // 5 menit
const FOREIGN_FLOW_TARGET_PER_SIDE = 20;

 // 20 Net Buy + 20 Net Sell = 40 saham

const FOREIGN_FLOW_TYPE_META = {
	ALL: {
		label: 'Semua Arah Flow',
		desc: 'Tampilkan Net Buy & Net Sell',
		icon: 'fa-solid fa-layer-group',
		iconClass: 'text-blue-400',
		badgeClass: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
		activeRowClass: 'bg-blue-500/10 text-blue-300'
	},
	BUY: {
		label: 'Net Buy',
		desc: 'Hanya akumulasi beli asing',
		icon: 'fa-solid fa-arrow-trend-up',
		iconClass: 'text-emerald-400',
		badgeClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
		activeRowClass: 'bg-emerald-500/10 text-emerald-300'
	},
	SELL: {
		label: 'Net Sell',
		desc: 'Hanya distribusi jual asing',
		icon: 'fa-solid fa-arrow-trend-down',
		iconClass: 'text-rose-400',
		badgeClass: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
		activeRowClass: 'bg-rose-500/10 text-rose-300'
	}
};

const FOREIGN_FLOW_NOMINAL_META = {
	ALL: {
		label: 'Semua Nominal',
		desc: 'Seluruh skala nilai transaksi',
		icon: 'fa-solid fa-layer-group',
		iconClass: 'text-blue-400',
		badgeClass: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
		activeRowClass: 'bg-blue-500/10 text-blue-300'
	},
	TRILIUN: {
		label: 'Triliun (≥ 1 T)',
		desc: 'Arus dana skala Triliun',
		icon: 'fa-solid fa-coins',
		iconClass: 'text-fuchsia-400',
		badgeClass: 'bg-fuchsia-500/15 text-fuchsia-400 border-fuchsia-500/30',
		activeRowClass: 'bg-fuchsia-500/10 text-fuchsia-300'
	},
	MILIAR: {
		label: 'Miliar (≥ 1 M)',
		desc: 'Arus dana skala Miliar',
		icon: 'fa-solid fa-sack-dollar',
		iconClass: 'text-emerald-400',
		badgeClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
		activeRowClass: 'bg-emerald-500/10 text-emerald-300'
	},
	JUTA: {
		label: 'Juta (≥ 1 Jt)',
		desc: 'Arus dana skala Juta',
		icon: 'fa-solid fa-money-bill-1-wave',
		iconClass: 'text-cyan-400',
		badgeClass: 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30',
		activeRowClass: 'bg-cyan-500/10 text-cyan-300'
	},
	RIBU: {
		label: 'Ribu (< 1 Jt)',
		desc: 'Arus dana skala Ribu',
		icon: 'fa-solid fa-money-bill-1',
		iconClass: 'text-slate-300',
		badgeClass: 'bg-slate-500/15 text-slate-200 border-slate-500/30',
		activeRowClass: 'bg-slate-500/10 text-slate-200'
	}
};

let foreignFlowCacheItems = [];
let foreignFlowTypeFilter = 'ALL';
let foreignFlowNominalFilter = 'ALL';
let foreignFlowScanInProgress = false;
// Komentar: Memformat nominal estimasi arus dana asing ke satuan Rupiah (Ribu/Juta/Miliar/Triliun).
function formatForeignFlowNominal(val) {
	const absVal = Math.abs(Number(val) || 0);
	if (absVal <= 0) return 'Rp 0';
	if (absVal >= 1e12) return `Rp ${(absVal / 1e12).toFixed(2)} Triliun`;
	if (absVal >= 1e9) return `Rp ${(absVal / 1e9).toFixed(2)} Miliar`;
	if (absVal >= 1e6) return `Rp ${(absVal / 1e6).toFixed(2)} Juta`;
	if (absVal >= 1e3) return `Rp ${(absVal / 1e3).toFixed(2)} Ribu`;
	return `Rp ${Math.round(absVal).toLocaleString('id-ID')}`;
}

// Komentar: Mengelompokkan skala nominal arus dana asing untuk kebutuhan filter cepat.
function getNominalScaleCategory(val) {
	const absVal = Math.abs(Number(val) || 0);
	if (absVal >= 1e12) return 'TRILIUN';
	if (absVal >= 1e9) return 'MILIAR';
	if (absVal >= 1e6) return 'JUTA';
	return 'RIBU';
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

// Komentar: Menyusun daftar seimbang 20 saham Net Buy dan 20 saham Net Sell (total 40 saham).
function buildBalancedForeignFlowList(items, targetPerSide = FOREIGN_FLOW_TARGET_PER_SIDE) {
	const activeVolList = items.filter(item => item.volume > 0);
	const zeroVolList = items.filter(item => item.volume <= 0);
	const prioritizedPool = [...activeVolList, ...zeroVolList];

	const netBuyItems = prioritizedPool
		.filter(item => item.netFlowEstimate >= 0)
		.sort((a, b) => Math.abs(b.netFlowEstimate) - Math.abs(a.netFlowEstimate))
		.slice(0, targetPerSide);

	const netSellItems = prioritizedPool
		.filter(item => item.netFlowEstimate < 0)
		.sort((a, b) => Math.abs(b.netFlowEstimate) - Math.abs(a.netFlowEstimate))
		.slice(0, targetPerSide);

	return [...netBuyItems, ...netSellItems]
		.sort((a, b) => Math.abs(b.netFlowEstimate) - Math.abs(a.netFlowEstimate));
}

// Komentar: Membangun markup HTML Custom Dropdown untuk filter ARAH FLOW dan NOMINAL.
function buildForeignFlowFilterBarHTML() {
	const typeOptionsHtml = Object.keys(FOREIGN_FLOW_TYPE_META).map(key => {
		const meta = FOREIGN_FLOW_TYPE_META[key];
		return `
			<button type="button" data-ff-type="${key}" onclick="selectForeignFlowOption('type', '${key}', event)" class="ff-type-option w-full px-3.5 py-2.5 text-left transition flex items-center justify-between gap-3 cursor-pointer text-slate-200 hover:bg-slate-800/80">
				<div class="flex items-center gap-2.5 min-w-0">
					<i class="${meta.icon} text-sm ${meta.iconClass} shrink-0"></i>
					<div class="min-w-0">
						<div class="text-xs font-bold truncate">${meta.label}</div>
						<div class="text-[10px] text-slate-300 truncate">${meta.desc}</div>
					</div>
				</div>
				<div class="flex items-center gap-2 shrink-0">
					<span id="ffTypeCount-${key}" class="text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${meta.badgeClass}">0</span>
					<i class="fa-solid fa-check ff-check-icon text-xs ${meta.iconClass} opacity-0"></i>
				</div>
			</button>
		`;
	}).join('');

	const nominalOptionsHtml = Object.keys(FOREIGN_FLOW_NOMINAL_META).map(key => {
		const meta = FOREIGN_FLOW_NOMINAL_META[key];
		return `
			<button type="button" data-ff-nominal="${key}" onclick="selectForeignFlowOption('nominal', '${key}', event)" class="ff-nominal-option w-full px-3.5 py-2.5 text-left transition flex items-center justify-between gap-3 cursor-pointer text-slate-200 hover:bg-slate-800/80">
				<div class="flex items-center gap-2.5 min-w-0">
					<i class="${meta.icon} text-sm ${meta.iconClass} shrink-0"></i>
					<div class="min-w-0">
						<div class="text-xs font-bold truncate">${meta.label}</div>
						<div class="text-[10px] text-slate-300 truncate">${meta.desc}</div>
					</div>
				</div>
				<div class="flex items-center gap-2 shrink-0">
					<span id="ffNominalCount-${key}" class="text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${meta.badgeClass}">0</span>
					<i class="fa-solid fa-check ff-check-icon text-xs ${meta.iconClass} opacity-0"></i>
				</div>
			</button>
		`;
	}).join('');

	return `
		<div id="foreignFlowCustomFilterBar" class="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-950/60 p-3.5 rounded-xl border border-slate-800 mb-4">
			<div class="custom-dropdown-wrapper relative">
				<label class="text-[10px] font-bold text-slate-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
					<i class="fa-solid fa-arrow-right-arrow-left text-[11px] text-sky-400"></i>
					<span>ARAH FLOW</span>
				</label>
				<button type="button" onclick="toggleForeignFlowDropdown('dropdownFfType', 'iconFfTypeDropdown', event)" class="w-full bg-slate-900/90 hover:bg-slate-800/90 border border-slate-700/80 hover:border-sky-500/50 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-200 flex items-center justify-between gap-2.5 transition cursor-pointer shadow-sm">
					<span id="ffTypeSelectedLabel" class="flex items-center gap-2 min-w-0">
						<i class="fa-solid fa-layer-group text-sm text-sky-400 shrink-0"></i>
						<span class="truncate">Semua Arah Flow</span>
					</span>
					<span class="flex items-center gap-2 shrink-0">
						<span id="ffTypeSelectedBadge" class="text-[10px] font-extrabold px-2 py-0.5 rounded-md border bg-sky-500/15 text-sky-400 border-sky-500/30">0</span>
						<i id="iconFfTypeDropdown" class="fa-solid fa-chevron-down text-sm text-slate-300 transition-transform duration-200"></i>
					</span>
				</button>
				<div id="dropdownFfType" class="hidden absolute left-0 mt-2 w-full bg-slate-900/95 backdrop-blur-xl border border-slate-700/80 rounded-xl shadow-2xl overflow-hidden z-40 py-1 divide-y divide-slate-800/60">
					${typeOptionsHtml}
				</div>
			</div>

			<div class="custom-dropdown-wrapper relative">
				<label class="text-[10px] font-bold text-slate-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
					<i class="fa-solid fa-coins text-[11px] text-emerald-400"></i>
					<span>NOMINAL</span>
				</label>
				<button type="button" onclick="toggleForeignFlowDropdown('dropdownFfNominal', 'iconFfNominalDropdown', event)" class="w-full bg-slate-900/90 hover:bg-slate-800/90 border border-slate-700/80 hover:border-sky-500/50 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-200 flex items-center justify-between gap-2.5 transition cursor-pointer shadow-sm">
					<span id="ffNominalSelectedLabel" class="flex items-center gap-2 min-w-0">
						<i class="fa-solid fa-coins text-sm text-sky-400 shrink-0"></i>
						<span class="truncate">Semua Nominal</span>
					</span>
					<span class="flex items-center gap-2 shrink-0">
						<span id="ffNominalSelectedBadge" class="text-[10px] font-extrabold px-2 py-0.5 rounded-md border bg-sky-500/15 text-sky-400 border-sky-500/30">0</span>
						<i id="iconFfNominalDropdown" class="fa-solid fa-chevron-down text-sm text-slate-300 transition-transform duration-200"></i>
					</span>
				</button>
				<div id="dropdownFfNominal" class="hidden absolute left-0 mt-2 w-full bg-slate-900/95 backdrop-blur-xl border border-slate-700/80 rounded-xl shadow-2xl overflow-hidden z-40 py-1 divide-y divide-slate-800/60">
					${nominalOptionsHtml}
				</div>
			</div>
		</div>
	`;
}

// Komentar: Memperbarui label aktif, tanda centang, dan jumlah emiten pada Custom Dropdown Asing Flow.
function updateForeignFlowDropdownUI() {
	const typeCounts = {
		ALL: foreignFlowCacheItems.length,
		BUY: foreignFlowCacheItems.filter(s => s.netFlowEstimate >= 0).length,
		SELL: foreignFlowCacheItems.filter(s => s.netFlowEstimate < 0).length
	};

	const typeFilteredPool = foreignFlowCacheItems.filter(s => {
		if (foreignFlowTypeFilter === 'BUY') return s.netFlowEstimate >= 0;
		if (foreignFlowTypeFilter === 'SELL') return s.netFlowEstimate < 0;
		return true;
	});

	const nominalCounts = {
		ALL: typeFilteredPool.length,
		TRILIUN: typeFilteredPool.filter(s => getNominalScaleCategory(s.netFlowEstimate) === 'TRILIUN').length,
		MILIAR: typeFilteredPool.filter(s => getNominalScaleCategory(s.netFlowEstimate) === 'MILIAR').length,
		JUTA: typeFilteredPool.filter(s => getNominalScaleCategory(s.netFlowEstimate) === 'JUTA').length,
		RIBU: typeFilteredPool.filter(s => getNominalScaleCategory(s.netFlowEstimate) === 'RIBU').length
	};

	const activeTypeMeta = FOREIGN_FLOW_TYPE_META[foreignFlowTypeFilter] || FOREIGN_FLOW_TYPE_META.ALL;
	const typeLabelEl = document.getElementById('ffTypeSelectedLabel');
	const typeBadgeEl = document.getElementById('ffTypeSelectedBadge');
	if (typeLabelEl) {
		typeLabelEl.innerHTML = `
			<i class="${activeTypeMeta.icon} text-sm ${activeTypeMeta.iconClass} shrink-0"></i>
			<span class="truncate">${activeTypeMeta.label}</span>
		`;
	}
	if (typeBadgeEl) {
		typeBadgeEl.innerText = typeCounts[foreignFlowTypeFilter] ?? 0;
		typeBadgeEl.className = `text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${activeTypeMeta.badgeClass}`;
	}

	const activeNominalMeta = FOREIGN_FLOW_NOMINAL_META[foreignFlowNominalFilter] || FOREIGN_FLOW_NOMINAL_META.ALL;
	const nominalLabelEl = document.getElementById('ffNominalSelectedLabel');
	const nominalBadgeEl = document.getElementById('ffNominalSelectedBadge');
	if (nominalLabelEl) {
		nominalLabelEl.innerHTML = `
			<i class="${activeNominalMeta.icon} text-sm ${activeNominalMeta.iconClass} shrink-0"></i>
			<span class="truncate">${activeNominalMeta.label}</span>
		`;
	}
	if (nominalBadgeEl) {
		nominalBadgeEl.innerText = nominalCounts[foreignFlowNominalFilter] ?? 0;
		nominalBadgeEl.className = `text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${activeNominalMeta.badgeClass}`;
	}

	document.querySelectorAll('.ff-type-option').forEach(btn => {
		const key = btn.getAttribute('data-ff-type');
		const meta = FOREIGN_FLOW_TYPE_META[key] || FOREIGN_FLOW_TYPE_META.ALL;
		const isSelected = key === foreignFlowTypeFilter;
		const checkIcon = btn.querySelector('.ff-check-icon');
		const countEl = document.getElementById(`ffTypeCount-${key}`);

		if (countEl) countEl.innerText = typeCounts[key] ?? 0;
		btn.className = `ff-type-option w-full px-3.5 py-2.5 text-left transition flex items-center justify-between gap-3 cursor-pointer ${isSelected ? `${meta.activeRowClass} font-bold` : 'text-slate-200 hover:bg-slate-800/80'}`;
		if (checkIcon) {
			checkIcon.classList.toggle('opacity-100', isSelected);
			checkIcon.classList.toggle('opacity-0', !isSelected);
		}
	});

	document.querySelectorAll('.ff-nominal-option').forEach(btn => {
		const key = btn.getAttribute('data-ff-nominal');
		const meta = FOREIGN_FLOW_NOMINAL_META[key] || FOREIGN_FLOW_NOMINAL_META.ALL;
		const isSelected = key === foreignFlowNominalFilter;
		const checkIcon = btn.querySelector('.ff-check-icon');
		const countEl = document.getElementById(`ffNominalCount-${key}`);

		if (countEl) countEl.innerText = nominalCounts[key] ?? 0;
		btn.className = `ff-nominal-option w-full px-3.5 py-2.5 text-left transition flex items-center justify-between gap-3 cursor-pointer ${isSelected ? `${meta.activeRowClass} font-bold` : 'text-slate-200 hover:bg-slate-800/80'}`;
		if (checkIcon) {
			checkIcon.classList.toggle('opacity-100', isSelected);
			checkIcon.classList.toggle('opacity-0', !isSelected);
		}
	});

}

// Komentar: Mengganti kontrol filter tombol lama pada ARAH FLOW dan NOMINAL menjadi Custom Dropdown yang rapi.
function initForeignFlowCustomDropdowns() {
	if (document.getElementById('foreignFlowCustomFilterBar')) {
		updateForeignFlowDropdownUI();
		return;
	}

	const typeBtn = document.getElementById('ffTypeBtn-ALL');
	const nomBtn = document.getElementById('ffNominalBtn-ALL');
	const listContainer = document.getElementById('foreign-flow-list') || document.getElementById('asing-flow-container');

	if (typeBtn && nomBtn) {
		let commonParent = typeBtn.parentElement;
		while (commonParent && !commonParent.contains(nomBtn)) {
			commonParent = commonParent.parentElement;
		}

		if (
			commonParent &&
			commonParent.id !== 'tabContent-foreign' &&
			!commonParent.querySelector('#foreign-flow-list, #asing-flow-container') &&
			!commonParent.querySelector('button[onclick*="loadForeignFlowData"]')
		) {
			commonParent.outerHTML = buildForeignFlowFilterBarHTML();
		} else if (commonParent) {
			let typeGroup = typeBtn;
			while (typeGroup && typeGroup.parentElement !== commonParent) {
				typeGroup = typeGroup.parentElement;
			}
			let nomGroup = nomBtn;
			while (nomGroup && nomGroup.parentElement !== commonParent) {
				nomGroup = nomGroup.parentElement;
			}

			if (
				typeGroup &&
				nomGroup &&
				typeGroup !== nomGroup &&
				!typeGroup.querySelector('#foreign-flow-list, #asing-flow-container') &&
				!nomGroup.querySelector('#foreign-flow-list, #asing-flow-container')
			) {
				typeGroup.outerHTML = buildForeignFlowFilterBarHTML();
				nomGroup.remove();
			} else if (listContainer) {
				listContainer.insertAdjacentHTML('beforebegin', buildForeignFlowFilterBarHTML());
			}
		}
	} else if (listContainer) {
		listContainer.insertAdjacentHTML('beforebegin', buildForeignFlowFilterBarHTML());
	}

	updateForeignFlowDropdownUI();
}

// Komentar: Membuka atau menutup menu Custom Dropdown pada fitur Asing Flow.
function toggleForeignFlowDropdown(dropdownId, chevronId, evt) {
	const ev = evt || window.event;
	if (ev) ev.stopPropagation();

	const targetMenu = document.getElementById(dropdownId);
	const targetChevron = document.getElementById(chevronId);
	if (!targetMenu) return;

	const isHidden = targetMenu.classList.contains('hidden');

	['dropdownFfType', 'dropdownFfNominal'].forEach(id => {
		const menu = document.getElementById(id);
		if (menu) menu.classList.add('hidden');
	});
	['iconFfTypeDropdown', 'iconFfNominalDropdown'].forEach(id => {
		const icon = document.getElementById(id);
		if (icon) icon.classList.remove('rotate-180');
	});

	if (isHidden) {
		targetMenu.classList.remove('hidden');
		if (targetChevron) targetChevron.classList.add('rotate-180');
	}

	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	if (typeof isVibrateMuted !== 'undefined' && !isVibrateMuted && 'vibrate' in navigator) {
		navigator.vibrate(100);
	}
}

// Komentar: Memilih opsi dari Custom Dropdown ARAH FLOW atau NOMINAL lalu menerapkan filter.
function selectForeignFlowOption(group, value, evt) {
	const ev = evt || window.event;
	if (ev) ev.stopPropagation();

	['dropdownFfType', 'dropdownFfNominal'].forEach(id => {
		const menu = document.getElementById(id);
		if (menu) menu.classList.add('hidden');
	});
	['iconFfTypeDropdown', 'iconFfNominalDropdown'].forEach(id => {
		const icon = document.getElementById(id);
		if (icon) icon.classList.remove('rotate-180');
	});

	setForeignFlowFilter(group, value);
}

// Komentar: Menutup Custom Dropdown Asing Flow ketika pengguna mengklik di luar area dropdown.
document.addEventListener('click', function(e) {
	if (!e.target.closest('#foreignFlowCustomFilterBar .custom-dropdown-wrapper')) {
		['dropdownFfType', 'dropdownFfNominal'].forEach(id => {
			const menu = document.getElementById(id);
			if (menu && !menu.classList.contains('hidden')) {
				menu.classList.add('hidden');
			}
		});
		['iconFfTypeDropdown', 'iconFfNominalDropdown'].forEach(id => {
			const icon = document.getElementById(id);
			if (icon) icon.classList.remove('rotate-180');
		});
	}
});

// Komentar: Mengatur filter arah transaksi (ALL/BUY/SELL) dan skala nominal (RIBU/JUTA/MILIAR/TRILIUN) pada tab Asing Flow.
function setForeignFlowFilter(group, value) {
	if (group === 'type') {
		foreignFlowTypeFilter = FOREIGN_FLOW_TYPE_META[value] ? value : 'ALL';
	} else if (group === 'nominal') {
		foreignFlowNominalFilter = FOREIGN_FLOW_NOMINAL_META[value] ? value : 'ALL';
	}

	initForeignFlowCustomDropdowns();

	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	if (typeof isVibrateMuted !== 'undefined' && !isVibrateMuted && 'vibrate' in navigator) {
		navigator.vibrate(100);
	}
	if (foreignFlowCacheItems.length > 0) {
		renderFilteredForeignFlow();
	}
}

// Komentar: Merender kartu hasil pemindaian Asing Flow ke antarmuka sesuai filter aktif.
function renderFilteredForeignFlow() {
	initForeignFlowCustomDropdowns();

	const container = document.getElementById('foreign-flow-list') || document.getElementById('asing-flow-container');
	if (!container) return;

	const filtered = foreignFlowCacheItems.filter(stock => {
		const isNetBuy = stock.netFlowEstimate >= 0;
		if (foreignFlowTypeFilter === 'BUY' && !isNetBuy) return false;
		if (foreignFlowTypeFilter === 'SELL' && isNetBuy) return false;

		if (foreignFlowNominalFilter !== 'ALL') {
			const scale = getNominalScaleCategory(stock.netFlowEstimate);
			if (scale !== foreignFlowNominalFilter) return false;
		}
		return true;
	});

	if (filtered.length === 0) {
		const activeTypeLabel = (FOREIGN_FLOW_TYPE_META[foreignFlowTypeFilter] || FOREIGN_FLOW_TYPE_META.ALL).label;
		const activeNominalLabel = (FOREIGN_FLOW_NOMINAL_META[foreignFlowNominalFilter] || FOREIGN_FLOW_NOMINAL_META.ALL).label;
		container.innerHTML = `
			<div class="text-center py-8 text-slate-300 text-xs lg:text-sm md:col-span-2 bg-slate-900/50 rounded-xl border border-slate-800">
				Tidak ada emiten yang sesuai dengan filter <strong>${activeTypeLabel}</strong> &amp; nominal <strong>${activeNominalLabel}</strong>.
			</div>
		`;
		return;
	}

	container.innerHTML = filtered.map(stock => {
		const isNetBuy = stock.netFlowEstimate >= 0;
		const formattedNominal = formatForeignFlowNominal(stock.netFlowEstimate);
		const prefixSign = stock.netFlowEstimate > 0 ? '+' : (stock.netFlowEstimate < 0 ? '-' : '');
		const badgeClass = isNetBuy
			? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
			: 'bg-rose-500/15 text-rose-400 border-rose-500/30';

		return `
			<div class="p-4 rounded-xl bg-slate-900/75 border border-slate-800 hover:border-sky-500/40 transition-all duration-200 shadow-sm flex flex-col justify-between gap-3">
				<div class="flex items-center justify-between gap-3">
					<div class="flex items-center gap-3 min-w-0">
						<div class="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700/80 flex items-center justify-center overflow-hidden shrink-0 shadow-inner p-1">
							<img 
								src="https://assets.stockbit.com/logos/companies/${stock.ticker}.png" 
								alt="${stock.ticker}" 
								class="w-full h-full object-contain drop-shadow-sm" 
								onerror="this.onerror=null; this.src='https://s3-symbol-logo.tradingview.com/idx/${stock.ticker.toLowerCase()}.svg'; this.onerror=function(){this.outerHTML='<span class=\\'text-[11px] font-black text-slate-300 tracking-wider\\'>${stock.ticker.substring(0, 3)}</span>';};"
							>
						</div>
						<div class="min-w-0">
							<div class="flex items-center gap-2 flex-wrap">
								<span class="font-extrabold text-slate-200 text-sm lg:text-base">&dollar;${stock.ticker}</span>
								<span class="font-extrabold text-xs lg:text-sm ${isNetBuy ? 'text-emerald-400' : 'text-rose-400'}">
									(${prefixSign}${formattedNominal})
								</span>
							</div>
							<div class="text-[11px] text-slate-300 mt-1 truncate">
								Harga: <strong class="text-slate-200">Rp ${stock.price.toLocaleString('id-ID')}</strong> 
								(<span class="${stock.changePercent >= 0 ? 'text-emerald-400' : 'text-rose-400'}">${stock.changePercent >= 0 ? '+' : ''}${stock.changePercent.toFixed(2)}%</span>) · Vol: <strong class="text-blue-400">${stock.volRatio.toFixed(1)}x</strong>
							</div>
						</div>
					</div>
					<div class="text-right shrink-0 flex flex-col items-end">
						<span class="text-[10px] font-bold px-2 py-0.5 rounded border ${badgeClass}">
							${isNetBuy ? 'NET BUY' : 'NET SELL'}
						</span>
						<div class="text-[10px] text-slate-500 mt-1">Est. Foreign Flow (${stock.foreignWeight}%)</div>
					</div>
				</div>

				<button onclick="selectTickerFromRadar('${stock.ticker}')" class="mt-4 w-full bg-blue-500/20 hover:bg-blue-600 text-blue-400 hover:text-slate-200 font-bold text-[10px] lg:text-xs py-2.5 rounded-xl border border-blue-700 hover:border-blue-500 transition-all duration-300 flex items-center justify-center gap-2 group relative z-10 shadow-sm">
					<span>Buka Chart &amp; Detail AI</span>
					<i class="fa-solid fa-arrow-right text-xs group-hover:translate-x-1 transition-transform"></i>
				</button>
			</div>
		`;
	}).join('');

}

// Komentar: Memindai estimasi arus dana asing (Foreign Net Flow) secara real-time acak A-Z dan memperbarui tampilan.
async function loadForeignFlowData(forceRefresh = true) {
	initForeignFlowCustomDropdowns();

	const btn = document.getElementById('btnLoadForeignFlow')
		|| document.getElementById('btnScanForeignFlow')
		|| document.querySelector("#tabContent-foreign button[onclick*='loadForeignFlowData']");
	const container = document.getElementById('foreign-flow-list')
		|| document.getElementById('asing-flow-container');

	if (foreignFlowScanInProgress || (btn && btn.disabled)) return [];

	if (btn) {
		if (!btn.dataset.defaultHtml) btn.dataset.defaultHtml = btn.innerHTML;
		if (!btn.dataset.defaultClass) btn.dataset.defaultClass = btn.className;
	}
	const defaultBtnHtml = (btn && btn.dataset.defaultHtml)
		? btn.dataset.defaultHtml
		: `<i class="fa-solid fa-satellite-dish text-sm"></i> Pindai Flow Asing`;
	const defaultBtnClass = (btn && btn.dataset.defaultClass)
		? btn.dataset.defaultClass
		: "w-full sm:w-auto bg-blue-600 hover:bg-blue-500 text-slate-100 font-bold px-6 py-2.5 rounded-lg border border-blue-500 transition shadow-lg shadow-blue-700/20 flex items-center justify-center gap-2 shrink-0";

	if (typeof AudioFX !== 'undefined') AudioFX.playClick();
	if (typeof isVibrateMuted !== 'undefined' && !isVibrateMuted && 'vibrate' in navigator) {
		navigator.vibrate(100);
	}

	// Gunakan cache lokal jika pemindaian tidak dipaksa refresh (forceRefresh === false)
	if (forceRefresh === false) {
		try {
			const cachedRaw = localStorage.getItem(FOREIGN_FLOW_CACHE_KEY);
			if (cachedRaw) {
				const cached = JSON.parse(cachedRaw);
				if (
					cached &&
					(Date.now() - cached.timestamp) < FOREIGN_FLOW_CACHE_TTL &&
					Array.isArray(cached.data) &&
					cached.data.length > 0
				) {
					foreignFlowCacheItems = cached.data;
					window.foreignFlowData = cached.data;
					renderFilteredForeignFlow();
					return cached.data;
				}
			}
		} catch (err) {
			console.warn('[Asing Flow] Gagal membaca cache:', err);
		}
	}

	const sourceWatchlist = typeof getRegularStockTickers === 'function'
		? getRegularStockTickers()
		: (typeof uniqueRadarWatchlist !== 'undefined' && Array.isArray(uniqueRadarWatchlist)
			? uniqueRadarWatchlist.filter(t => !/-W\d*$/i.test(t))
			: []);

	const randomizedWatchlist = getRandomizedAZTickers(sourceWatchlist);
	const targetTickers = randomizedWatchlist.slice(0, 120);

	if (targetTickers.length === 0) {
		if (container) {
			container.innerHTML = `<div class="text-center py-8 text-slate-300 text-xs lg:text-sm md:col-span-2">Daftar watchlist emiten belum tersedia.</div>`;
		}
		return [];
	}

	foreignFlowScanInProgress = true;
	isForeignFlowLoading = true;

	if (btn) {
		btn.disabled = true;
		btn.className = "w-full sm:w-auto bg-slate-800 border border-slate-700 text-slate-200 font-bold px-6 py-2.5 rounded-lg flex items-center justify-center gap-2 shrink-0 cursor-not-allowed";
		btn.innerHTML = `<i class="fa-solid fa-circle-notch text-sm animate-spin text-blue-400"></i> Memindai Flow...`;
	}

	if (container) {
		container.innerHTML = `
			<div class="text-center py-10 text-slate-200 text-xs lg:text-sm md:col-span-2 bg-slate-900/60 rounded-xl border border-slate-800 flex flex-col items-center justify-center gap-2">
				<i class="fa-solid fa-circle-notch text-xl animate-spin text-blue-400"></i>
				<span>Memindai estimasi arus dana asing acak...</span>
			</div>
		`;
	}

	try {
		const collected = [];
		const BATCH_SIZE = 15;

		for (let i = 0; i < targetTickers.length; i += BATCH_SIZE) {
			const batch = targetTickers.slice(i, i + BATCH_SIZE);
			const batchResults = await Promise.allSettled(
				batch.map(async (ticker) => {
					const raw = await fetchRealtimeStockData(ticker, forceRefresh, true);
					const norm = normalizeStockPayload(raw, ticker);
					if (!norm || norm.price <= 0) return null;
					return calculateRealisticForeignFlow(norm);
				})
			);

			batchResults.forEach(res => {
				if (res.status === 'fulfilled' && res.value) {
					collected.push(res.value);
				}
			});

			if (collected.length > 0) {
				foreignFlowCacheItems = buildBalancedForeignFlowList(collected, FOREIGN_FLOW_TARGET_PER_SIDE);
				window.foreignFlowData = foreignFlowCacheItems;
				renderFilteredForeignFlow();
			}

			const activeBuyCount = collected.filter(item => item.volume > 0 && item.netFlowEstimate >= 0).length;
			const activeSellCount = collected.filter(item => item.volume > 0 && item.netFlowEstimate < 0).length;
			if (activeBuyCount >= FOREIGN_FLOW_TARGET_PER_SIDE && activeSellCount >= FOREIGN_FLOW_TARGET_PER_SIDE) {
				break;
			}
		}

		if (foreignFlowCacheItems.length === 0) {
			if (container) {
				container.innerHTML = `
					<div class="text-center py-8 text-rose-400 text-xs lg:text-sm md:col-span-2 bg-slate-900/60 rounded-xl border border-slate-800">
						Data transaksi pasar belum tersedia saat ini. Silakan coba pindai ulang beberapa saat lagi.
					</div>
				`;
			}
			return [];
		}

		try {
			localStorage.setItem(FOREIGN_FLOW_CACHE_KEY, JSON.stringify({
				timestamp: Date.now(),
				data: foreignFlowCacheItems
			}));
		} catch (e) {
			console.warn('[Asing Flow] Gagal menyimpan cache:', e);
		}

		if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();
		return foreignFlowCacheItems;
	} catch (error) {
		console.error('[Asing Flow] Gagal memuat data:', error);
		if (container) {
			container.innerHTML = `<div class="text-center py-8 text-rose-400 text-xs lg:text-sm md:col-span-2">Terjadi kesalahan saat memindai Asing Flow.</div>`;
		}
		return [];
	} finally {
		foreignFlowScanInProgress = false;
		isForeignFlowLoading = false;

		if (btn) {
			if (foreignFlowCooldownTimer) {
				clearInterval(foreignFlowCooldownTimer);
				foreignFlowCooldownTimer = null;
			}

			let remaining = 10;
			btn.disabled = true;
			btn.classList.add('cursor-not-allowed', 'opacity-75');
			btn.innerHTML = `<i class="fa-solid fa-circle-notch text-sm animate-spin text-blue-400"></i> Pending (${remaining}d)`;

			foreignFlowCooldownTimer = setInterval(() => {
				remaining -= 1;
				if (remaining > 0) {
					btn.innerHTML = `<i class="fa-solid fa-circle-notch text-sm animate-spin text-blue-400"></i> Pending (${remaining}d)`;
				} else {
					clearInterval(foreignFlowCooldownTimer);
					foreignFlowCooldownTimer = null;
					btn.disabled = false;
					btn.className = defaultBtnClass;
					btn.innerHTML = defaultBtnHtml;
				}
			}, 1000);
		}
	}
}

window.loadForeignFlowData = loadForeignFlowData;
window.setForeignFlowFilter = setForeignFlowFilter;
window.renderFilteredForeignFlow = renderFilteredForeignFlow;
window.toggleForeignFlowDropdown = toggleForeignFlowDropdown;
window.selectForeignFlowOption = selectForeignFlowOption;
window.initForeignFlowCustomDropdowns = initForeignFlowCustomDropdowns;

// ==========================================
// 17. VALUASI MATRIX & 52-WEEK RANGE SCREENER
// ==========================================
let valuationCacheItems = [];
let valuationStatusFilter = 'ALL';
const VALUATION_BTN_ACTIVE_CLASS = 'w-full sm:w-auto bg-blue-600 hover:bg-blue-500 text-slate-100 font-bold px-6 py-2.5 rounded-lg border border-blue-500 transition shadow-lg shadow-blue-700/20 flex items-center justify-center gap-2 shrink-0 cursor-pointer';
const VALUATION_BTN_LOADING_CLASS = 'w-full sm:w-auto bg-slate-800 border border-slate-700 text-slate-200 font-bold px-6 py-2.5 rounded-lg flex items-center justify-center gap-2 shrink-0 cursor-not-allowed opacity-75';
const VALUATION_BTN_DEFAULT_HTML = '<i class="fa-solid fa-filter text-sm"></i><span>Filter Valuasi Ideal</span>';
const VALUATION_FILTER_META = {
	'ALL': {
		label: 'Semua Kategori',
		desc: 'Tampilkan seluruh status valuasi',
		icon: 'fa-solid fa-layer-group',
		iconClass: 'text-blue-400',
		badgeClass: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
		activeRowClass: 'bg-blue-500/10 text-blue-300'
	},
	'UNDERVALUED': {
		label: 'Undervalued',
		desc: 'Zona diskon bawah rentang 52W',
		icon: 'fa-solid fa-arrow-trend-down',
		iconClass: 'text-emerald-400',
		badgeClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
		activeRowClass: 'bg-emerald-500/10 text-emerald-300'
	},
	'FAIR VALUE': {
		label: 'Fair Value',
		desc: 'Zona moderat tengah rentang 52W',
		icon: 'fa-solid fa-scale-balanced',
		iconClass: 'text-sky-400',
		badgeClass: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
		activeRowClass: 'bg-sky-500/10 text-sky-300'
	},
	'PREMIUM': {
		label: 'Premium',
		desc: 'Mendekati puncak atas 52W',
		icon: 'fa-solid fa-crown',
		iconClass: 'text-amber-400',
		badgeClass: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
		activeRowClass: 'bg-amber-500/10 text-amber-300'
	}
};

// Helper untuk menjalankan interval cooldown 15 detik dengan animasi loading pada tombol
function startFeatureButtonCooldown(btn, timerType, defaultHtml, accentColorClass = 'text-blue-400', seconds = 5) {
	if (!btn) return;

	if (timerType === 'foreign' && foreignFlowCooldownTimer) {
		clearInterval(foreignFlowCooldownTimer);
	}
	if (timerType === 'valuation' && valuationCooldownTimer) {
		clearInterval(valuationCooldownTimer);
	}

	let remaining = seconds;
	btn.disabled = true;
	btn.classList.add('cursor-not-allowed', 'opacity-75');
	btn.innerHTML = `<i class="fa-solid fa-circle-notch text-sm animate-spin text-blue-400"></i> Pending (${remaining}d)`;

	const intervalId = setInterval(() => {
		remaining--;
		if (remaining <= 0) {
			clearInterval(intervalId);
			if (timerType === 'foreign') foreignFlowCooldownTimer = null;
			if (timerType === 'valuation') valuationCooldownTimer = null;

			btn.disabled = false;
			btn.classList.remove('cursor-not-allowed', 'opacity-75');
			btn.innerHTML = defaultHtml;
		} else {
			btn.innerHTML = `<i class="fa-solid fa-circle-notch text-sm animate-spin text-blue-400"></i> Pending (${remaining}d)`;
		}
	}, 1000);

	if (timerType === 'foreign') foreignFlowCooldownTimer = intervalId;
	if (timerType === 'valuation') valuationCooldownTimer = intervalId;
}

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

// Komentar: Merender kartu Valuasi Matrix maksimal 75 saham dengan Custom Dropdown filter yang rapi.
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
	const activeCountText = countsMap[valuationStatusFilter] || `${totalShownAll}/75`;

	const dropdownOptionsHtml = Object.keys(VALUATION_FILTER_META).map(key => {
		const meta = VALUATION_FILTER_META[key];
		const isSelected = valuationStatusFilter === key;
		const rowClass = isSelected
			? `${meta.activeRowClass} font-bold`
			: 'text-slate-200 hover:bg-slate-800/80';

		return `
			<button type="button" onclick="selectValuationFilterOption('${key}', event)" class="w-full px-3.5 py-2.5 text-left transition flex items-center justify-between gap-3 cursor-pointer ${rowClass}">
				<div class="flex items-center gap-2.5 min-w-0">
					<i class="${meta.icon} text-sm ${meta.iconClass} shrink-0"></i>
					<div class="min-w-0">
						<div class="text-xs font-bold truncate">${meta.label}</div>
						<div class="text-[10px] text-slate-300 truncate">${meta.desc}</div>
					</div>
				</div>
				<div class="flex items-center gap-2 shrink-0">
					<span class="text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${meta.badgeClass}">${countsMap[key]}</span>
					<i class="fa-solid fa-check text-xs ${meta.iconClass} ${isSelected ? 'opacity-100' : 'opacity-0'}"></i>
				</div>
			</button>
		`;
	}).join('');

	const filterBarHtml = `
		<div class="col-span-full flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-950/60 px-4 py-3.5 rounded-xl border border-slate-800">
			<div class="flex items-center gap-2.5">
				<div class="w-8 h-8 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center text-blue-400 shrink-0 shadow-inner">
					<i class="fa-solid fa-sliders text-sm"></i>
				</div>
				<div>
					<span class="font-bold text-slate-200 text-xs lg:text-sm block leading-tight">Filter Matriks Valuasi</span>
					<span class="text-[10px] lg:text-[11px] text-slate-300 block mt-0.5">${displayItems.length} Emiten Ditampilkan • Maks. 75</span>
				</div>
			</div>

			<div id="valuationFilterDropdownWrapper" class="z-50 custom-dropdown-wrapper relative w-full sm:w-72">
				<button type="button" onclick="toggleValuationFilterDropdown(event)" class="w-full bg-slate-900/90 hover:bg-slate-800/90 border border-slate-700/80 hover:border-blue-500/50 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-200 flex items-center justify-between gap-2.5 transition cursor-pointer shadow-sm">
					<span class="flex items-center gap-2 min-w-0">
						<i class="${activeMeta.icon} text-sm ${activeMeta.iconClass} shrink-0"></i>
						<span class="truncate">${activeMeta.label}</span>
					</span>
					<span class="flex items-center gap-2 shrink-0">
						<span class="text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${activeMeta.badgeClass}">${activeCountText}</span>
						<i id="iconValuationFilterDropdown" class="fa-solid fa-chevron-down text-sm text-slate-300 transition-transform duration-200"></i>
					</span>
				</button>

				<div id="dropdownValuationFilter" class="hidden absolute right-0 mt-2 w-full bg-slate-900/95 backdrop-blur-xl border border-slate-700/80 rounded-xl shadow-2xl overflow-hidden z-40 py-1 divide-y divide-slate-800/60">
					${dropdownOptionsHtml}
				</div>
			</div>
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
		} else if (typeof AudioFX !== 'undefined') {
			AudioFX.playSuccess();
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
			btn.innerHTML = `<i class="fa-solid fa-circle-notch text-sm animate-spin text-blue-400"></i><span>Pending (${remaining}d)</span>`;

			valuationCooldownTimer = setInterval(() => {
				remaining -= 1;
				if (remaining > 0) {
					btn.innerHTML = `<i class="fa-solid fa-circle-notch text-sm animate-spin text-blue-400"></i><span>Pending (${remaining}d)</span>`;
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

		if (!checkAndUpdateLimit('peer', false)) {
			showToast("Limit harian Peer Komparasi Kamu telah habis (25x/hari).", "error");
			if (typeof AudioFX !== 'undefined') AudioFX.playAlert();
			return;
		}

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

// Komentar: Menjalankan proses Update backtest dropdown ui.
function updateBacktestDropdownUI(inputId, dropdownId, value, label) {
	const meta = getBacktestOptionMeta(inputId, value, label);
	const labelEl = document.getElementById(`${inputId}_Label`) || document.getElementById(`${inputId}Label`);
	const badgeEl = document.getElementById(`${inputId}_Badge`);
	const dropdownEl = document.getElementById(dropdownId);

	if (labelEl) {
		labelEl.innerHTML = `
			<i class="${meta.icon} w-4 text-center shrink-0"></i>
			<span class="truncate">${escapeHtml(String(label))}</span>
		`;
	}

	if (badgeEl) {
		badgeEl.innerText = meta.badge;
		badgeEl.className = `text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${meta.badgeClass}`;
	}

	if (dropdownEl) {
		dropdownEl.querySelectorAll('.bt-dropdown-option').forEach(optBtn => {
			const optVal = optBtn.getAttribute('data-bt-value');
			const optLabel = optBtn.getAttribute('data-bt-label') || optBtn.textContent.trim();
			const optMeta = getBacktestOptionMeta(inputId, optVal, optLabel);
			const isSelected = String(optVal) === String(value);
			const checkIcon = optBtn.querySelector('.bt-check-icon');

			optBtn.className = `bt-dropdown-option w-full px-3.5 py-2.5 text-left transition flex items-center justify-between gap-3 cursor-pointer ${isSelected ? `${optMeta.activeRowClass} font-bold` : 'text-slate-200 hover:bg-slate-800/80'}`;
			if (checkIcon) {
				checkIcon.classList.toggle('opacity-100', isSelected);
				checkIcon.classList.toggle('opacity-0', !isSelected);
			}
		});
	}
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

// Komentar: Menjalankan proses Start backtest cooldown.
function startBacktestCooldown(btn, defaultBtnHtml, seconds = 3) {
	if (backtestCooldownTimer) {
		clearInterval(backtestCooldownTimer);
		backtestCooldownTimer = null;
	}

	let remaining = seconds;
	isBacktestCooldown = true;

	if (btn) {
		btn.disabled = true;
		btn.classList.add('cursor-not-allowed', 'opacity-75');
		btn.innerHTML = `<i class="fa-solid fa-circle-notch text-sm animate-spin text-blue-400"></i> Pending (${remaining}d)`;
	}

	backtestCooldownTimer = setInterval(() => {
		remaining -= 1;
		if (remaining > 0) {
			if (btn) {
				btn.innerHTML = `<i class="fa-solid fa-circle-notch text-sm animate-spin text-blue-400"></i> Pending (${remaining}d)`;
			}
		} else {
			clearInterval(backtestCooldownTimer);
			backtestCooldownTimer = null;
			isBacktestCooldown = false;

			if (btn) {
				btn.disabled = false;
				btn.classList.remove('cursor-not-allowed', 'opacity-75');
				btn.innerHTML = defaultBtnHtml;
			}
		}
	}, 1000);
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
			startBacktestCooldown(btn, defaultBtnHtml, 3);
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

	if (btn && btn.disabled) return;

	if (btn && !btn.dataset.defaultHtml) {
		btn.dataset.defaultHtml = btn.innerHTML;
	}
	const defaultBtnHtml = (btn && btn.dataset.defaultHtml)
		? btn.dataset.defaultHtml
		: `<i class="fa-solid fa-play text-xs"></i> Jalankan Backtest`;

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

	if (btn) {
		btn.disabled = true;
		btn.classList.add('cursor-not-allowed', 'opacity-75');
		btn.innerHTML = `<i class="fa-solid fa-circle-notch text-sm animate-spin text-blue-400"></i> Menguji Historis...`;
	}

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

		const worstDrawdownNum = totalSignals > 0
			? Math.min(...matchedList.map(s => s.drawdownPct), -1.2)
			: -3.2;
		const maxDrawdown = `${worstDrawdownNum.toFixed(2)}%`;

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
							<i class="fa-solid fa-chart-line text-blue-400 text-[10px]"></i>
							<span>Cek Chart</span>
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
		if (btn) {
			btn.disabled = false;
			btn.classList.remove('cursor-not-allowed', 'opacity-75');
			btn.innerHTML = defaultBtnHtml;
		}
	}
}

// ==========================================
// 20. WARRANT TRACKER ENGINE (-W BEI)
// ==========================================
const IDX_WARRANT_PARENT_CANDIDATES = [
	"INET", "WIFI", "COIN", "FUTR", "CYBR", "VKTR", "STRK", "TOSK", "MPIX", "LMAX",
	"DOOH", "TRON", "NANO", "MSTI", "PACK", "MINA", "TYRE", "AWAN", "GRPM", "PPRI",
	"FOLK", "HBAT", "RELF", "BSBK", "CBPE", "PADA", "ZATA", "PDPP", "KOKA", "AEGS",
	"MUTU", "HUMI", "MAHA", "REAL", "DEWI", "KOTA", "ELTY", "JGLE", "CUAN", "BREN",
	"PTRO", "AMMN", "NCKL", "MBMA", "GOTO", "BUKA", "BELI", "EMTK", "SCMA", "MDIA",
	"VIVA", "KPIG", "BCAP", "BHIT", "BMTR", "MNCN", "IPTV", "MSIN", "BABP", "BANK",
	"BBHI", "ARTO", "AMAR", "AGRO", "BBYB", "BVIC", "BACA", "BKSW", "DNAR", "INPC",
	"MAYA", "MCOR", "NOBU", "PNBS", "SDRA", "BDMN", "BNGA", "NISP", "PNBN", "MEGA"
];

let isScanningWarrants = false;

async function fetchSingleQuoteFlexible(rawSymbol) {
	const cleanSym = String(rawSymbol || "").trim().toUpperCase().replace(/\.JK$/i, "");
	if (!cleanSym) return null;

	const yahooSym = `${cleanSym}.JK`;

	try {
		if (typeof WORKER_URL !== "undefined" && WORKER_URL) {
			const endpoints = [
				`${WORKER_URL}?ticker=${encodeURIComponent(yahooSym)}`,
				`${WORKER_URL}?symbol=${encodeURIComponent(yahooSym)}`
			];

			for (const url of endpoints) {
				try {
					const res = await fetch(url);
					if (!res.ok) continue;
					const json = await res.json();

					if (json && json.chart && Array.isArray(json.chart.result) && json.chart.result[0]) {
						const result = json.chart.result[0];
						const meta = result.meta || {};
						const quote = (result.indicators && result.indicators.quote && result.indicators.quote[0]) || {};
						const closes = Array.isArray(quote.close) ? quote.close.filter((v) => typeof v === "number" && v > 0) : [];
						const volumes = Array.isArray(quote.volume) ? quote.volume.filter((v) => typeof v === "number" && v >= 0) : [];

						const price = Number(meta.regularMarketPrice || closes[closes.length - 1] || 0);
						const prevClose = Number(meta.chartPreviousClose || meta.previousClose || (closes.length > 1 ? closes[closes.length - 2] : price) || price);
						const volume = Number(meta.regularMarketVolume || volumes[volumes.length - 1] || 0);

						if (price > 0) {
							const changePct = prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0;
							return {
								symbol: cleanSym,
								name: meta.shortName || meta.longName || cleanSym,
								price,
								prevClose,
								changePct,
								volume
							};
						}
					}

					if (json && typeof json.price === "number" && json.price > 0) {
						return {
							symbol: cleanSym,
							name: json.name || cleanSym,
							price: Number(json.price),
							prevClose: Number(json.prevClose || json.price),
							changePct: Number(json.changePercent || json.changePct || 0),
							volume: Number(json.volume || 0)
						};
					}
				} catch (errEndpoint) {}
			}
		}

		if (typeof fetchRealtimeStockData === "function") {
			const data = await fetchRealtimeStockData(cleanSym);
			if (data && Number(data.price || data.close || 0) > 0) {
				const price = Number(data.price || data.close);
				const prevClose = Number(data.prevClose || price);
				const changePct = typeof data.changePercent === "number"
					? data.changePercent
					: (prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0);
				return {
					symbol: cleanSym,
					name: data.name || cleanSym,
					price,
					prevClose,
					changePct,
					volume: Number(data.volume || 0)
				};
			}
		}
	} catch (e) {}

	return null;
}

function renderWarrantCards(items, container, isStillScanning = false) {
	if (!container) return;

	if (!items || items.length === 0) {
		if (!isStillScanning) {
			container.innerHTML = `
				<div class="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center text-xs text-slate-300 md:col-span-2 lg:text-sm">
					<i class="fa-solid fa-circle-exclamation mb-2 text-xl text-blue-400"></i>
					<p class="font-bold text-slate-200">Data waran aktif tidak ditemukan untuk kriteria tersebut.</p>
					<p class="mt-1 text-[11px] text-slate-400">Coba ketik kode saham induk yang memiliki waran aktif (contoh: <span class="font-bold text-blue-400">INET</span>, <span class="font-bold text-blue-400">COIN</span>, <span class="font-bold text-blue-400">WIFI</span>, atau <span class="font-bold text-blue-400">FUTR</span>).</p>
				</div>
			`;
		}
		return;
	}

	const formatNum = (n) => new Intl.NumberFormat("id-ID").format(Math.round(n || 0));
	const formatVol = (v) => {
		if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
		if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
		if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
		return formatNum(v);
	};

	container.innerHTML = items.map((item) => {
		const wPct = item.warrant.changePct || 0;
		const pPct = item.parent ? (item.parent.changePct || 0) : 0;
		const wColor = wPct > 0 ? "text-emerald-400" : wPct < 0 ? "text-rose-400" : "text-slate-300";
		const wBadge = wPct > 0 ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-400" : wPct < 0 ? "border-rose-500/30 bg-rose-500/15 text-rose-400" : "border-slate-700 bg-slate-800 text-slate-300";
		const pColor = pPct > 0 ? "text-emerald-400" : pPct < 0 ? "text-rose-400" : "text-slate-300";
		const ratioPct = item.parent && item.parent.price > 0
			? ((item.warrant.price / item.parent.price) * 100).toFixed(2)
			: "-";

		return `
			<div class="space-y-3 rounded-xl border border-slate-800 bg-slate-900/80 p-4 shadow-sm transition hover:border-blue-500/40">
				<div class="flex items-start justify-between gap-2 border-b border-slate-800/80 pb-2.5">
					<div>
						<div class="flex items-center gap-2">
							<span class="rounded-md border border-blue-500/30 bg-blue-500/15 px-2 py-0.5 text-xs font-extrabold text-blue-400">${item.warrant.symbol}</span>
							<span class="rounded border border-slate-700 bg-slate-800/90 px-2 py-0.5 text-[10px] font-bold text-slate-300">Induk: ${item.parentSymbol}</span>
						</div>
						<p class="mt-1 truncate text-[10px] text-slate-400">${item.warrant.name}</p>
					</div>
					<span class="rounded-lg border px-2.5 py-1 text-xs font-extrabold ${wBadge}">
						${wPct > 0 ? "+" : ""}${wPct.toFixed(2)}%
					</span>
				</div>

				<div class="grid grid-cols-3 gap-2 text-[11px]">
					<div class="rounded-lg border border-slate-800/80 bg-slate-950/60 p-2.5">
						<span class="block text-[9px] uppercase text-slate-400">Harga Waran</span>
						<span class="text-xs font-extrabold ${wColor}">Rp ${formatNum(item.warrant.price)}</span>
					</div>
					<div class="rounded-lg border border-slate-800/80 bg-slate-950/60 p-2.5">
						<span class="block text-[9px] uppercase text-slate-400">Harga Induk</span>
						<span class="text-xs font-extrabold ${pColor}">${item.parent ? `Rp ${formatNum(item.parent.price)}` : "-"}</span>
					</div>
					<div class="rounded-lg border border-slate-800/80 bg-slate-950/60 p-2.5">
						<span class="block text-[9px] uppercase text-slate-400">Rasio W/Induk</span>
						<span class="text-xs font-extrabold text-blue-400">${ratioPct !== "-" ? `${ratioPct}%` : "-"}</span>
					</div>
				</div>

				<div class="flex items-center justify-between pt-0.5 text-[10px] text-slate-300">
					<span>Vol Waran: <strong class="text-slate-100">${formatVol(item.warrant.volume)}</strong></span>
					<button type="button" class="flex items-center gap-1 rounded-lg border border-blue-500/30 bg-blue-500/15 px-2.5 py-1 font-bold text-blue-400 transition hover:bg-blue-600 hover:text-slate-100" onclick="selectWarrantParent('${item.parentSymbol}')">
						<i class="fa-solid fa-chart-line text-[10px]"></i>
						<span>Analisa ${item.parentSymbol}</span>
					</button>
				</div>
			</div>
		`;
	}).join("");
}

function selectWarrantParent(parentTicker) {
	AudioFX.playClick();
	const searchInput = document.getElementById("stockSearch");
	if (searchInput) {
		searchInput.value = parentTicker;
	}
	if (typeof searchStock === "function") {
		searchStock();
	}
	window.scrollTo({ top: 0, behavior: "smooth" });
}

async function loadWarrantData(customQuery = "") {
	if (isScanningWarrants) return;

	const container = document.getElementById("warrant-tracker-list");
	const btn = document.getElementById("btnScanWarrant");
	if (!container) return;

	AudioFX.playClick();
	isScanningWarrants = true;

	if (btn) {
		btn.disabled = true;
		btn.innerHTML = `<i class="fa-solid fa-circle-notch animate-spin text-sm"></i><span>Memindai Waran...</span>`;
	}

	const queryClean = String(customQuery || "").trim().toUpperCase().replace(/\.JK$/i, "");
	let warrantCandidates = [];

	if (queryClean) {
		const baseCode = queryClean.replace(/-W\d*$/i, "");
		if (queryClean.includes("-W")) {
			warrantCandidates = [queryClean, `${baseCode}-W`, `${baseCode}-W2`];
		} else {
			warrantCandidates = [`${baseCode}-W`, `${baseCode}-W2`, `${baseCode}-W3`];
		}
		warrantCandidates = [...new Set(warrantCandidates)];
	} else {
		const fromWatchlist = (typeof radarWatchlist !== "undefined" && Array.isArray(radarWatchlist))
			? radarWatchlist.filter((t) => /-W\d*$/i.test(String(t)))
			: [];

		let cachedWarrants = [];
		try {
			const saved = JSON.parse(localStorage.getItem("stockid_active_warrants_cache") || "[]");
			if (Array.isArray(saved)) cachedWarrants = saved;
		} catch (e) {}

		const derivedFromParents = IDX_WARRANT_PARENT_CANDIDATES.map((p) => `${p}-W`);
		warrantCandidates = [...new Set([...cachedWarrants, ...fromWatchlist, ...derivedFromParents])];
	}

	container.innerHTML = `
		<div class="flex flex-col items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 py-10 text-center text-xs text-slate-300 md:col-span-2 lg:text-sm">
			<i class="fa-solid fa-circle-notch animate-spin text-xl text-blue-400"></i>
			<span>Memindai <strong class="text-blue-400">${warrantCandidates.length}</strong> kandidat waran aktif BEI...</span>
		</div>
	`;

	const foundResults = [];
	const BATCH_SIZE = 8;

	try {
		for (let i = 0; i < warrantCandidates.length; i += BATCH_SIZE) {
			const batch = warrantCandidates.slice(i, i + BATCH_SIZE);
			const batchMatches = await Promise.all(
				batch.map(async (wSymbol) => {
					const wQuote = await fetchSingleQuoteFlexible(wSymbol);
					if (!wQuote || wQuote.price <= 0) return null;

					const parentSymbol = wQuote.symbol.replace(/-W\d*$/i, "");
					const pQuote = await fetchSingleQuoteFlexible(parentSymbol);
					return {
						warrant: wQuote,
						parentSymbol,
						parent: pQuote
					};
				})
			);

			const validBatch = batchMatches.filter(Boolean);
			if (validBatch.length > 0) {
				foundResults.push(...validBatch);
				foundResults.sort((a, b) => (b.warrant.volume || 0) - (a.warrant.volume || 0));
				renderWarrantCards(foundResults, container, true);
			}
		}

		if (!queryClean && foundResults.length > 0) {
			try {
				localStorage.setItem(
					"stockid_active_warrants_cache",
					JSON.stringify(foundResults.map((r) => r.warrant.symbol))
				);
			} catch (e) {}
		}

		renderWarrantCards(foundResults, container, false);
		if (foundResults.length > 0) {
			AudioFX.playSuccess();
		} else {
			AudioFX.playWarning();
		}
	} finally {
		isScanningWarrants = false;
		if (btn) {
			btn.disabled = false;
			btn.innerHTML = `<i class="fa-solid fa-arrows-rotate text-sm"></i><span>Muat Data Waran</span>`;
		}
	}
}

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

// Komentar: Mengalihkan mode tampilan jurnal antara bentuk tabel rincian atau papan Kanban.
function switchJournalView(view) {
	currentJournalView = view;
	const tv = document.getElementById('journalTableView');
	const kv = document.getElementById('journalKanbanView');
	const btnT = document.getElementById('journalBtnTable');
	const btnK = document.getElementById('journalBtnKanban');

	if (view === 'table') {
		tv.classList.remove('hidden');
		kv.classList.add('hidden');
		btnT.className = "px-3 py-1 text-[10px] font-bold rounded bg-emerald-500 text-slate-950 transition";
		btnK.className = "px-3 py-1 text-[10px] font-bold rounded text-slate-300 hover:text-slate-200 transition";
	} else {
		tv.classList.add('hidden');
		kv.classList.remove('hidden');
		btnK.className = "px-3 py-1 text-[10px] font-bold rounded bg-emerald-500 text-slate-950 transition";
		btnT.className = "px-3 py-1 text-[10px] font-bold rounded text-slate-300 hover:text-slate-200 transition";
		renderKanbanBoard();
	}
	AudioFX.playClick();
}

// Komentar: Membangun ulang struktur baris tabel untuk menampilkan riwayat jurnal.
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

	if (journal.length === 0) {
		body.innerHTML = `<tr><td colspan="8" class="p-6 text-center text-slate-300">Belum ada Trading Plan tersimpan. Gunakan tombol "Simpan ke Journal" di kalkulator Smart RRR.</td></tr>`;
		return;
	}
	
	if (currentJournalView === 'kanban') renderKanbanBoard();

	let rows = '';
	journal.forEach(item => {
		let statusBadge = '<span class="text-amber-400 bg-amber-500/10 border border-amber-500/30 px-2 py-0.5 rounded text-[10px]">OPEN</span>';
		if (item.status === 'WIN') statusBadge = '<span class="text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 rounded text-[10px]">WIN (TP)</span>';
		if (item.status === 'LOSS') statusBadge = '<span class="text-rose-400 bg-rose-500/10 border border-rose-500/30 px-2 py-0.5 rounded text-[10px]">LOSS (SL)</span>';

		rows += `
			<tr class="hover:bg-slate-800/40">
				<td class="p-3.5 text-slate-300">${item.date}</td>
				<td class="p-3.5 font-bold">
					<div class="flex items-center gap-2">
						<div class="w-5 h-5 rounded-md bg-slate-800 border border-slate-700/80 flex items-center justify-center overflow-hidden shrink-0 shadow-inner">
							<img 
								src="https://assets.stockbit.com/logos/companies/${item.ticker}.png" 
								alt="${item.ticker}" 
								class="w-full h-full object-contain drop-shadow-sm" 
								onerror="this.onerror=null; this.src='https://s3-symbol-logo.tradingview.com/idx/${item.ticker.toLowerCase()}.svg'; this.onerror=function(){this.outerHTML='<span class=\\'text-[8px] font-black text-slate-300 tracking-wider\\'>${item.ticker.substring(0,3)}</span>';};"
							>
						</div>
						<span class="text-slate-200">&dollar;${item.ticker}</span>
					</div>
				</td>
				<td class="p-3.5 text-amber-400">Rp ${item.entry.toLocaleString('id-ID')}</td>
				<td class="p-3.5 text-rose-400">Rp ${item.sl.toLocaleString('id-ID')}</td>
				<td class="p-3.5 text-emerald-400">Rp ${item.tp.toLocaleString('id-ID')}</td>
				<td class="p-3.5 text-sky-400">${item.rrr}</td>
				<td class="p-3.5">${statusBadge}</td>
				<td class="p-3.5 text-center space-x-1">
					<button onclick="updateJournalStatus(${item.id}, 'WIN')" class="text-[9px] bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500 hover:text-slate-950 font-bold px-2 py-1 rounded-md border border-emerald-500/30 transition">WIN</button>
					<button onclick="updateJournalStatus(${item.id}, 'LOSS')" class="text-[9px] bg-rose-500/20 text-rose-400 hover:bg-rose-500 hover:text-slate-200 font-bold px-2 py-1 rounded-md border border-rose-500/30 transition">LOSS</button>
					<button onclick="deleteJournalItem(${item.id})" class="text-[9px] bg-slate-800 text-slate-300 hover:text-rose-400 px-2 py-1 rounded-md transition">✕</button>
				</td>
			</tr>
		`;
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
		const cardHTML = `
			<div draggable="true" ondragstart="dragJournalCard(event, ${item.id})" class="bg-slate-900 border border-slate-800 p-3 rounded-xl cursor-grab active:cursor-grabbing hover:border-slate-700 transition space-y-2 shadow-sm">
				<div class="flex items-center justify-between">
					<div class="flex items-center gap-2">
						<div class="w-5 h-5 rounded-md bg-slate-800 border border-slate-700/80 flex items-center justify-center overflow-hidden shrink-0 shadow-inner">
							<img 
								src="https://assets.stockbit.com/logos/companies/${item.ticker}.png" 
								alt="${item.ticker}" 
								class="w-full h-full object-contain drop-shadow-sm" 
								onerror="this.onerror=null; this.src='https://s3-symbol-logo.tradingview.com/idx/${item.ticker.toLowerCase()}.svg'; this.onerror=function(){this.outerHTML='<span class=\\'text-[8px] font-black text-slate-300 tracking-wider\\'>${item.ticker.substring(0,3)}</span>';};"
							>
						</div>
						<span class="font-bold text-slate-200 text-xs">&dollar;${item.ticker}</span>
					</div>
					<span class="text-[9px] text-slate-300">${item.date}</span>
				</div>
				<div class="grid grid-cols-3 gap-1 text-[10px] text-slate-200 bg-slate-950/10 p-2 rounded border border-slate-900 text-center">
					<div class="text-amber-400"><span class="text-[7px] text-amber-400 block">ENTRY</span>Rp ${item.entry.toLocaleString('id-ID')}</div>
					<div class="text-rose-400"><span class="text-[7px] text-rose-400 block">SL</span>Rp ${item.sl.toLocaleString('id-ID')}</div>
					<div class="text-emerald-400"><span class="text-[7px] text-emerald-400 block">TP</span>Rp ${item.tp.toLocaleString('id-ID')}</div>
				</div>
				<div class="flex items-center justify-between pt-1">
					<span class="text-[9px] text-sky-400 font-bold">RRR: ${item.rrr}</span>
					<div class="flex items-center gap-1">
						${item.status !== 'OPEN' ? `<button onclick="updateJournalStatus(${item.id}, 'OPEN')" class="text-[8px] bg-slate-800 hover:bg-slate-700 text-slate-200 px-1.5 py-0.5 rounded font-bold transition">Open</button>` : ''}
						${item.status !== 'WIN' ? `<button onclick="updateJournalStatus(${item.id}, 'WIN')" class="text-[8px] bg-emerald-500/20 hover:bg-emerald-500 hover:text-slate-950 text-emerald-400 px-1.5 py-0.5 rounded font-bold transition">WIN</button>` : ''}
						${item.status !== 'LOSS' ? `<button onclick="updateJournalStatus(${item.id}, 'LOSS')" class="text-[8px] bg-rose-500/20 hover:bg-rose-500 hover:text-slate-200 text-rose-400 px-1.5 py-0.5 rounded font-bold transition">LOSS</button>` : ''}
						<button onclick="deleteJournalItem(${item.id})" class="text-[8px] text-slate-500 hover:text-rose-400 px-1 py-0.5 transition" title="Hapus">✕</button>
					</div>
				</div>
			</div>
		`;

		if (item.status === 'WIN') { htmlWin += cardHTML; countWin++; } 
		else if (item.status === 'LOSS') { htmlLoss += cardHTML; countLoss++; } 
		else { htmlOpen += cardHTML; countOpen++; }
	});

	colOpen.innerHTML = htmlOpen || `<div class="text-center text-slate-500 text-[10px] py-16 italic">Tidak ada plan open.</div>`;
	colWin.innerHTML = htmlWin || `<div class="text-center text-slate-500 text-[10px] py-16 italic">Belum ada take profit.</div>`;
	colLoss.innerHTML = htmlLoss || `<div class="text-center text-slate-500 text-[10px] py-16 italic">Belum ada stop loss.</div>`;

	document.getElementById('kanbanCountOpen').innerText = countOpen;
	document.getElementById('kanbanCountWin').innerText = countWin;
	document.getElementById('kanbanCountLoss').innerText = countLoss;
}

// ==========================================
// 22. SMART RRR & KALKULATOR TRADING (AVERAGING, TRAILING STOP, DIVIDEN)
// ==========================================
// Komentar: Menyinkronkan nilai Smart RRR dengan proyeksi AI Signal secara presisi.
function autoFillRRRFromAI() {
	if (!globalStockData || !globalStockData.price) {
		if (typeof AudioFX !== 'undefined') AudioFX.playAlert();
		showToast("Data saham belum tersedia. Silakan cari saham terlebih dahulu!", "warning");
		return;
	}

	const basePrice = globalStockData.price;
	const fibo = getDynamicFiboLevels(globalStockData.high20, globalStockData.low20, basePrice);
	
	const entryLow = roundToBEITick(fibo.entryLow * 0.97, 'floor');
	let sl = roundToBEITick(fibo.sl * 0.96, 'floor');
	const res1 = fibo.res1;
	let tp1 = roundToBEITick(res1 * 1.02, 'ceil');

	if (sl >= entryLow) {
		sl = roundToBEITick(entryLow * 0.95, 'floor');
	}
	if (tp1 <= entryLow) {
		tp1 = roundToBEITick(entryLow * 1.05, 'ceil');
	}

	document.getElementById('rrrEntry').value = entryLow;
	document.getElementById('rrrSL').value = sl;
	document.getElementById('rrrTP').value = tp1;
	
	calculateSmartRRR();
	
	if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();
	showToast(`Berhasil menyinkronkan sinyal AI untuk saham $${globalStockData.ticker}!`, "success");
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
const SMART_ALERT_STORAGE_KEY = 'stockid_price_alerts';
const TELE_TOKEN_STORAGE_KEY = 'stockid_tele_token';
const TELE_CHAT_STORAGE_KEY = 'stockid_tele_chat_id';
const TELE_SNOOZE_STORAGE_KEY = 'stockid_tele_snooze_until';

let smartAlertMonitorTimer = null;
let isSmartAlertChecking = false;
let editAlertModalCloseTimer = null;

// Komentar: Menghasilkan elemen logo emiten dengan fallback otomatis (Stockbit -> TradingView SVG -> Inisial Kode).
function getSmartAlertLogoHTML(ticker, sizeClass = 'w-8 h-8') {
	const cleanTicker = typeof normalizeTickerSymbol === 'function'
		? normalizeTickerSymbol(ticker)
		: String(ticker || '').trim().toUpperCase();
	const logoTicker = typeof getParentTicker === 'function'
		? getParentTicker(cleanTicker)
		: cleanTicker.replace(/-W\d*$/, '');
	const fallbackText = (logoTicker || cleanTicker || 'IDX').substring(0, 3);

	return `
		<div class="${sizeClass} flex shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-700/80 bg-slate-800 p-1 shadow-inner">
			<img
				src="https://assets.stockbit.com/logos/companies/${logoTicker}.png"
				alt="${cleanTicker}"
				class="h-full w-full object-contain drop-shadow-sm"
				onerror="this.onerror=null; this.src='https://s3-symbol-logo.tradingview.com/idx/${logoTicker.toLowerCase()}.svg'; this.onerror=function(){this.outerHTML='<span class=\\'text-[9px] font-black tracking-wider text-slate-300\\'>${fallbackText}</span>';};"
			>
		</div>
	`;
}

// Komentar: Membaca dan menormalisasi daftar Smart Alert tersimpan dari LocalStorage (termasuk status Hit per level).
function getStoredPriceAlerts() {
	try {
		const raw = localStorage.getItem(SMART_ALERT_STORAGE_KEY);
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];

		return parsed
			.map((item) => {
				const cleanTicker = typeof normalizeTickerSymbol === 'function'
					? normalizeTickerSymbol(item.ticker)
					: String(item.ticker || '').trim().toUpperCase();
				if (!cleanTicker) return null;

				const rawHits = item.hits || item.hit || item.triggered || {};
				const rawHitTimes = item.hitTimes || {};

				return {
					ticker: cleanTicker,
					entry: Number(item.entry) || 0,
					resistance: Number(item.resistance) || 0,
					tp: Number(item.tp) || 0,
					sl: Number(item.sl) || 0,
					refPrice: Number(item.refPrice) || 0,
					lastPrice: Number(item.lastPrice) || 0,
					createdAt: item.createdAt || '',
					updatedAt: item.updatedAt || '',
					hits: {
						entry: Boolean(rawHits.entry),
						resistance: Boolean(rawHits.resistance),
						tp: Boolean(rawHits.tp),
						sl: Boolean(rawHits.sl)
					},
					hitTimes: {
						entry: rawHitTimes.entry || null,
						resistance: rawHitTimes.resistance || null,
						tp: rawHitTimes.tp || null,
						sl: rawHitTimes.sl || null
					}
				};
			})
			.filter(Boolean);
	} catch (err) {
		return [];
	}
}

// Komentar: Menyimpan daftar Smart Alert ke LocalStorage.
function saveStoredPriceAlerts(alerts) {
	try {
		localStorage.setItem(SMART_ALERT_STORAGE_KEY, JSON.stringify(alerts));
	} catch (err) {
		console.warn('Gagal menyimpan Smart Alert:', err);
	}
}

// Komentar: Mengekstrak level harga Entry, Resistance, TP, dan SL dari AI Signal untuk saham aktif.
function extractSmartAlertLevelsFromUI(ticker) {
	const cleanTicker = typeof normalizeTickerSymbol === 'function'
		? normalizeTickerSymbol(ticker)
		: String(ticker || 'MDIA').trim().toUpperCase();

	const cached = (globalStockData && globalStockData.ticker === cleanTicker)
		? globalStockData
		: (typeof getCachedStockData === 'function' ? getCachedStockData(cleanTicker) : null);

	if (cached && cached.price > 0 && typeof getDynamicFiboLevels === 'function') {
		const price = typeof roundToBEITick === 'function' ? roundToBEITick(cached.price) : cached.price;
		const fibo = getDynamicFiboLevels(cached.high20, cached.low20, price);
		const entry = typeof roundToBEITick === 'function' ? roundToBEITick(fibo.entryHigh * 0.99, 'floor') : Math.round(fibo.entryHigh * 0.99);
		const resistance = fibo.res1;
		const tp = typeof roundToBEITick === 'function' ? roundToBEITick(fibo.res2 * 1.02, 'ceil') : Math.round(fibo.res2 * 1.02);
		const sl = typeof roundToBEITick === 'function' ? roundToBEITick(fibo.sl * 0.96, 'floor') : Math.round(fibo.sl * 0.96);

		return { entry, resistance, tp, sl, refPrice: price };
	}

	const parseNumbers = (elId) => {
		const txt = document.getElementById(elId)?.innerText || '';
		const matches = txt.replace(/\./g, '').match(/\d+/g);
		return matches ? matches.map(Number) : [];
	};

	const supNums = parseNumbers('mapSupport1');
	const resNums = parseNumbers('mapResist1');
	const tpNums = parseNumbers('mapTP');
	const slNums = parseNumbers('mapSL');
	const curNums = parseNumbers('tpBarCurrent');

	return {
		entry: supNums.length > 0 ? supNums[supNums.length - 1] : 0,
		resistance: resNums.length > 0 ? resNums[0] : 0,
		tp: tpNums.length > 0 ? tpNums[tpNums.length - 1] : 0,
		sl: slNums.length > 0 ? slNums[0] : 0,
		refPrice: curNums.length > 0 ? curNums[0] : 0
	};
}

// Komentar: Membuka modal Konfigurasi Smart Alert dengan animasi transisi halus.
function openEditAlertModal(targetTicker = null) {
	const modal = document.getElementById('editAlertModal');
	const content = document.getElementById('editAlertModalContent');
	if (!modal) return;

	if (editAlertModalCloseTimer) {
		clearTimeout(editAlertModalCloseTimer);
		editAlertModalCloseTimer = null;
	}

	const rawTicker = targetTicker || currentTicker || document.getElementById('alertTickerLabel')?.innerText || 'MDIA';
	const cleanTicker = typeof normalizeTickerSymbol === 'function'
		? normalizeTickerSymbol(rawTicker)
		: String(rawTicker).trim().toUpperCase();

	const existingAlerts = getStoredPriceAlerts();
	const existing = existingAlerts.find(item => item.ticker === cleanTicker);
	const levels = existing
		? {
			entry: existing.entry,
			resistance: existing.resistance,
			tp: existing.tp,
			sl: existing.sl
		}
		: extractSmartAlertLevelsFromUI(cleanTicker);

	const logoContainer = document.getElementById('alertModalLogo');
	if (logoContainer) {
		logoContainer.outerHTML = getSmartAlertLogoHTML(cleanTicker, 'w-9 h-9').replace('<div ', '<div id="alertModalLogo" ');
	}

	const tickerInput = document.getElementById('alertModalTicker');
	const entryInput = document.getElementById('alertModalEntry');
	const resInput = document.getElementById('alertModalResistance');
	const tpInput = document.getElementById('alertModalTP');
	const slInput = document.getElementById('alertModalSL');

	if (tickerInput) tickerInput.value = cleanTicker;
	if (entryInput) entryInput.value = levels.entry || '';
	if (resInput) resInput.value = levels.resistance || '';
	if (tpInput) tpInput.value = levels.tp || '';
	if (slInput) slInput.value = levels.sl || '';

	modal.classList.remove('hidden');
	requestAnimationFrame(() => {
		requestAnimationFrame(() => {
			modal.classList.remove('opacity-0');
			modal.classList.add('opacity-100');
			if (content) {
				content.classList.remove('opacity-0', 'scale-95', 'translate-y-4');
				content.classList.add('opacity-100', 'scale-100', 'translate-y-0');
			}
		});
	});
}

// Komentar: Menutup modal Konfigurasi Smart Alert dengan animasi transisi keluar yang halus.
function closeEditAlertModal() {
	const modal = document.getElementById('editAlertModal');
	const content = document.getElementById('editAlertModalContent');
	if (!modal || modal.classList.contains('hidden')) return;

	modal.classList.remove('opacity-100');
	modal.classList.add('opacity-0');
	if (content) {
		content.classList.remove('opacity-100', 'scale-100', 'translate-y-0');
		content.classList.add('opacity-0', 'scale-95', 'translate-y-4');
	}

	if (editAlertModalCloseTimer) clearTimeout(editAlertModalCloseTimer);
	editAlertModalCloseTimer = setTimeout(() => {
		modal.classList.add('hidden');
		editAlertModalCloseTimer = null;
	}, 300);
}

// Komentar: Menyimpan konfigurasi target harga dari modal ke daftar Smart Alert dan langsung mengecek status Hit.
function saveFinalEditedAlert() {
	const ticker = typeof normalizeTickerSymbol === 'function'
		? normalizeTickerSymbol(document.getElementById('alertModalTicker')?.value)
		: String(document.getElementById('alertModalTicker')?.value || '').trim().toUpperCase();

	const entry = Number(document.getElementById('alertModalEntry')?.value) || 0;
	const resistance = Number(document.getElementById('alertModalResistance')?.value) || 0;
	const tp = Number(document.getElementById('alertModalTP')?.value) || 0;
	const sl = Number(document.getElementById('alertModalSL')?.value) || 0;

	if (!ticker) {
		if (typeof showToast === 'function') showToast('Kode saham tidak valid.', 'error');
		return;
	}

	if (entry <= 0 && resistance <= 0 && tp <= 0 && sl <= 0) {
		if (typeof showToast === 'function') showToast('Isi minimal satu target harga (Entry, Resistance, TP, atau SL).', 'warning');
		return;
	}

	const cached = (globalStockData && globalStockData.ticker === ticker)
		? globalStockData
		: (typeof getCachedStockData === 'function' ? getCachedStockData(ticker) : null);
	const currentMarketPrice = cached?.price || 0;

	const alerts = getStoredPriceAlerts();
	const existingIndex = alerts.findIndex(item => item.ticker === ticker);
	const existing = existingIndex >= 0 ? alerts[existingIndex] : null;
	const nowStr = new Date().toLocaleString('id-ID', {
		day: '2-digit',
		month: 'short',
		hour: '2-digit',
		minute: '2-digit'
	});

	const newAlert = {
		ticker,
		entry,
		resistance,
		tp,
		sl,
		refPrice: currentMarketPrice || existing?.refPrice || 0,
		lastPrice: currentMarketPrice || existing?.lastPrice || 0,
		createdAt: existing?.createdAt || nowStr,
		updatedAt: nowStr,
		hits: {
			entry: existing && existing.entry === entry ? existing.hits.entry : false,
			resistance: existing && existing.resistance === resistance ? existing.hits.resistance : false,
			tp: existing && existing.tp === tp ? existing.hits.tp : false,
			sl: existing && existing.sl === sl ? existing.hits.sl : false
		},
		hitTimes: {
			entry: existing && existing.entry === entry ? existing.hitTimes.entry : null,
			resistance: existing && existing.resistance === resistance ? existing.hitTimes.resistance : null,
			tp: existing && existing.tp === tp ? existing.hitTimes.tp : null,
			sl: existing && existing.sl === sl ? existing.hitTimes.sl : null
		}
	};

	if (existingIndex >= 0) {
		alerts[existingIndex] = newAlert;
	} else {
		alerts.unshift(newAlert);
	}

	saveStoredPriceAlerts(alerts);
	closeEditAlertModal();
	renderAllAlerts();

	if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();
	if (typeof showToast === 'function') {
		showToast(`Smart Alert $${ticker} berhasil disimpan ke daftar pantauan.`, 'success');
	}

	if (currentMarketPrice > 0) {
		checkPriceAlertsRealtime(ticker, currentMarketPrice);
	}
}

// Komentar: Mengevaluasi apakah harga terkini menyentuh level Entry, Resistance, TP, atau Stop Loss dan menandainya sebagai "Hit".
function evaluateSingleAlertHit(alert, currentPrice) {
	if (!alert || !currentPrice || currentPrice <= 0) {
		return { updatedAlert: alert, newlyHitKeys: [], anyChanged: false };
	}

	let anyChanged = alert.lastPrice !== currentPrice;
	alert.lastPrice = currentPrice;

	const newlyHitKeys = [];
	const timeStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

	// 1. Cek Target Entry (menyentuh area beli support atau breakout sesuai referensi awal)
	if (alert.entry > 0 && !alert.hits.entry) {
		const isEntryHit = (alert.refPrice > 0 && alert.refPrice < alert.entry)
			? currentPrice >= alert.entry
			: currentPrice <= alert.entry;
		if (isEntryHit) {
			alert.hits.entry = true;
			alert.hitTimes.entry = timeStr;
			newlyHitKeys.push('entry');
			anyChanged = true;
		}
	}

	// 2. Cek Resistance (harga menyentuh / menembus batas atas resistance)
	if (alert.resistance > 0 && !alert.hits.resistance) {
		if (currentPrice >= alert.resistance) {
			alert.hits.resistance = true;
			alert.hitTimes.resistance = timeStr;
			newlyHitKeys.push('resistance');
			anyChanged = true;
		}
	}

	// 3. Cek Take Profit (harga menyentuh / melampaui target TP)
	if (alert.tp > 0 && !alert.hits.tp) {
		if (currentPrice >= alert.tp) {
			alert.hits.tp = true;
			alert.hitTimes.tp = timeStr;
			newlyHitKeys.push('tp');
			anyChanged = true;
		}
	}

	// 4. Cek Stop Loss (harga menyentuh / turun di bawah batas SL)
	if (alert.sl > 0 && !alert.hits.sl) {
		if (currentPrice <= alert.sl) {
			alert.hits.sl = true;
			alert.hitTimes.sl = timeStr;
			newlyHitKeys.push('sl');
			anyChanged = true;
		}
	}

	return { updatedAlert: alert, newlyHitKeys, anyChanged };
}

// Komentar: Memeriksa seluruh alert tersimpan terhadap harga real-time terbaru untuk saham tertentu.
function checkPriceAlertsRealtime(ticker, currentPrice) {
	const cleanTicker = typeof normalizeTickerSymbol === 'function'
		? normalizeTickerSymbol(ticker)
		: String(ticker || '').trim().toUpperCase();
	if (!cleanTicker || !currentPrice || currentPrice <= 0) return;

	const alerts = getStoredPriceAlerts();
	if (alerts.length === 0) return;

	let hasStorageChange = false;

	alerts.forEach((alert, idx) => {
		if (alert.ticker !== cleanTicker) return;
		const { updatedAlert, newlyHitKeys, anyChanged } = evaluateSingleAlertHit(alert, currentPrice);
		alerts[idx] = updatedAlert;
		if (anyChanged) hasStorageChange = true;
		if (newlyHitKeys.length > 0) {
			dispatchSmartAlertNotification(updatedAlert, newlyHitKeys, currentPrice);
		}
	});

	if (hasStorageChange) {
		saveStoredPriceAlerts(alerts);
		renderAllAlerts();
	}
}

// Komentar: Mengirim notifikasi Toast, Audio, Push Browser, dan Telegram ketika level harga menyentuh status Hit.
function dispatchSmartAlertNotification(alert, newlyHitKeys, currentPrice) {
	const snoozeUntil = Number(localStorage.getItem('stockid_notif_snooze_until') || 0);
	if (snoozeUntil > Date.now()) return;

	const notifCategory = localStorage.getItem('stockid_notif_type') || 'both';
	if (notifCategory === 'whales') return;

	const labelMap = {
		entry: `Target Entry (Rp ${alert.entry.toLocaleString('id-ID')})`,
		resistance: `Resistance (Rp ${alert.resistance.toLocaleString('id-ID')})`,
		tp: `Take Profit (Rp ${alert.tp.toLocaleString('id-ID')})`,
		sl: `Stop Loss (Rp ${alert.sl.toLocaleString('id-ID')})`
	};

	const hitDescriptions = newlyHitKeys.map(k => `${labelMap[k]} [HIT]`).join(', ');
	const title = `SMART ALERT HIT: $${alert.ticker}`;
	const bodyMsg = `$${alert.ticker} menyentuh ${hitDescriptions} pada harga Rp ${Number(currentPrice).toLocaleString('id-ID')}.`;

	let toastType = 'info';
	if (newlyHitKeys.includes('sl')) {
		toastType = 'error';
		if (typeof AudioFX !== 'undefined') AudioFX.playLoss();
	} else if (newlyHitKeys.includes('tp')) {
		toastType = 'success';
		if (typeof AudioFX !== 'undefined') AudioFX.playCuan();
	} else {
		toastType = 'warning';
		if (typeof AudioFX !== 'undefined') AudioFX.playAlert();
	}

	if (typeof showToast === 'function') {
		showToast(`${title}\n${bodyMsg}`, toastType, 7000, () => {
			const searchInput = document.getElementById('stockSearch');
			if (searchInput) searchInput.value = alert.ticker;
			if (typeof searchStock === 'function') searchStock(true);
		});
	}

	// Browser Push Notification
	if ('Notification' in window && Notification.permission === 'granted') {
		try {
			if ('serviceWorker' in navigator) {
				navigator.serviceWorker.ready.then((reg) => {
					if (reg && reg.showNotification) {
						reg.showNotification(title, {
							body: bodyMsg,
							icon: 'stockid_gambar/stockidscreener.jpeg',
							badge: 'stockid_gambar/stockidscreener.jpeg',
							tag: `smart-alert-${alert.ticker}-${newlyHitKeys.join('-')}`
						});
					} else {
						new Notification(title, { body: bodyMsg, icon: 'stockid_gambar/stockidscreener.jpeg' });
					}
				}).catch(() => {
					new Notification(title, { body: bodyMsg, icon: 'stockid_gambar/stockidscreener.jpeg' });
				});
			} else {
				new Notification(title, { body: bodyMsg, icon: 'stockid_gambar/stockidscreener.jpeg' });
			}
		} catch (err) {}
	}

	// Telegram Webhook Notification
	const teleSnoozeUntil = Number(localStorage.getItem(TELE_SNOOZE_STORAGE_KEY) || 0);
	if (teleSnoozeUntil <= Date.now()) {
		const teleMsg = `🔔 <b>${title}</b>\n\nSaham: <b>$${alert.ticker}</b>\nHarga Terkini: <b>Rp ${Number(currentPrice).toLocaleString('id-ID')}</b>\nLevel Tercapai: <b>${hitDescriptions}</b>\n\n<i>Stock ID Screener #Andaimology</i>`;
		sendTelegramMessage(teleMsg, false);
	}
}

// Komentar: Merender seluruh daftar Smart Alert ke dalam tabel "Riwayat & Daftar Alert Semua Saham" lengkap dengan logo & tanda Hit.
function renderAllAlerts() {
	const container = document.getElementById('alertListContainer');
	const totalBadge = document.getElementById('alertTotalBadge');
	if (!container) return;

	const alerts = getStoredPriceAlerts();
	if (totalBadge) {
		totalBadge.innerText = `${alerts.length} Saham`;
	}

	if (alerts.length === 0) {
		container.innerHTML = `
			<tr>
				<td colspan="7" class="p-8 text-center text-xs text-slate-300">
					Belum ada alert harga yang dipasang pada saham manapun. Klik tombol <strong class="text-blue-400">"Tambahkan ke Alert"</strong> di atas.
				</td>
			</tr>
		`;
		return;
	}

	const renderPriceLevelCell = (priceVal, isHit, hitTime, colorClass, hitBadgeStyle = 'emerald') => {
		if (!priceVal || priceVal <= 0) {
			return `<span class="text-slate-500">-</span>`;
		}

		const formattedPrice = `Rp ${Number(priceVal).toLocaleString('id-ID')}`;
		if (isHit) {
			const badgeClasses = hitBadgeStyle === 'rose'
				? 'border-rose-500/50 bg-rose-500/20 text-rose-300 shadow-sm shadow-rose-500/10'
				: 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300 shadow-sm shadow-emerald-500/10';
			const iconClass = hitBadgeStyle === 'rose' ? 'fa-circle-exclamation' : 'fa-circle-check';
			const timeHint = hitTime ? ` title="Hit pada pukul ${hitTime} WIB"` : '';

			return `
				<div class="flex items-center gap-2"${timeHint}>
					<span class="font-bold ${colorClass}">${formattedPrice}</span>
					<span class="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${badgeClasses}">
						<i class="fa-solid ${iconClass} text-[9px]"></i>
						<span>Hit</span>
					</span>
				</div>
			`;
		}

		return `
			<div class="flex items-center gap-2">
				<span class="font-bold ${colorClass}">${formattedPrice}</span>
			</div>
		`;
	};

	container.innerHTML = alerts.map((alert) => {
		const isWaran = typeof isWarrantTicker === 'function' ? isWarrantTicker(alert.ticker) : alert.ticker.includes('-W');
		const activeTargets = [
			alert.entry > 0 ? alert.hits.entry : null,
			alert.resistance > 0 ? alert.hits.resistance : null,
			alert.tp > 0 ? alert.hits.tp : null,
			alert.sl > 0 ? alert.hits.sl : null
		].filter(v => v !== null);

		const hitCount = activeTargets.filter(Boolean).length;
		const totalTargets = activeTargets.length;

		let statusBadge = `
			<span class="inline-flex items-center gap-1.5 rounded-full border border-blue-500/30 bg-blue-500/10 px-2.5 py-0.5 text-[10px] font-bold text-blue-400">
				<span class="h-1.5 w-1.5 animate-pulse rounded-full bg-blue-400"></span>
				<span>Memantau</span>
			</span>
		`;

		if (alert.hits.sl) {
			statusBadge = `
				<span class="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-0.5 text-[10px] font-extrabold text-rose-400">
					<i class="fa-solid fa-shield-halved text-[9px]"></i>
					<span>SL Hit (${hitCount}/${totalTargets})</span>
				</span>
			`;
		} else if (alert.hits.tp) {
			statusBadge = `
				<span class="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-400">
					<i class="fa-solid fa-bullseye text-[9px]"></i>
					<span>TP Hit (${hitCount}/${totalTargets})</span>
				</span>
			`;
		} else if (hitCount > 0) {
			statusBadge = `
				<span class="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-extrabold text-amber-400">
					<i class="fa-solid fa-bolt text-[9px]"></i>
					<span>${hitCount}/${totalTargets} Hit</span>
				</span>
			`;
		}

		const lastPriceText = alert.lastPrice > 0
			? `Last: Rp ${Number(alert.lastPrice).toLocaleString('id-ID')}`
			: (alert.updatedAt ? `Update: ${alert.updatedAt}` : 'Menunggu harga');

		return `
			<tr class="transition-colors hover:bg-slate-800/50">
				<td class="p-3.5">
					<div class="flex items-center gap-2.5">
						${getSmartAlertLogoHTML(alert.ticker, 'w-8 h-8')}
						<div class="min-w-0">
							<div class="flex items-center gap-1.5">
								<button type="button" class="cursor-pointer text-xs font-extrabold tracking-wide text-slate-100 transition hover:text-emerald-400" title="Buka grafik $${alert.ticker}" onclick="selectAlertTicker('${alert.ticker}')">
									$${alert.ticker}
								</button>
								<span class="rounded border px-1.5 py-0.2 text-[9px] font-bold ${isWaran ? 'border-amber-500/30 bg-amber-500/10 text-amber-400' : 'border-slate-700 bg-slate-800/80 text-slate-300'}">
									${isWaran ? 'WARAN' : 'IDX'}
								</span>
							</div>
							<span class="block text-[10px] text-slate-400">${lastPriceText}</span>
						</div>
					</div>
				</td>
				<td class="p-3.5">${renderPriceLevelCell(alert.entry, alert.hits.entry, alert.hitTimes.entry, 'text-amber-400', 'emerald')}</td>
				<td class="p-3.5">${renderPriceLevelCell(alert.resistance, alert.hits.resistance, alert.hitTimes.resistance, 'text-blue-400', 'emerald')}</td>
				<td class="p-3.5">${renderPriceLevelCell(alert.tp, alert.hits.tp, alert.hitTimes.tp, 'text-emerald-400', 'emerald')}</td>
				<td class="p-3.5">${renderPriceLevelCell(alert.sl, alert.hits.sl, alert.hitTimes.sl, 'text-rose-400', 'rose')}</td>
				<td class="p-3.5">${statusBadge}</td>
				<td class="p-3.5">
					<div class="flex items-center justify-center gap-1.5">
						<button type="button" class="rounded-lg border border-blue-500/30 bg-blue-500/10 px-2.5 py-1.5 text-[10px] font-bold text-blue-400 transition hover:bg-blue-600 hover:text-slate-100" title="Edit Target Harga" onclick="openEditAlertModal('${alert.ticker}')">
							<i class="fa-solid fa-pen-to-square"></i>
						</button>
						${hitCount > 0 ? `
						<button type="button" class="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[10px] font-bold text-amber-400 transition hover:bg-amber-500 hover:text-slate-950" title="Reset Status Hit" onclick="resetAlertHitStatus('${alert.ticker}')">
							<i class="fa-solid fa-rotate-left"></i>
						</button>
						` : ''}
						<button type="button" class="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[10px] font-bold text-rose-400 transition hover:bg-rose-500 hover:text-slate-100" title="Hapus Alert" onclick="removePriceAlert('${alert.ticker}')">
							<i class="fa-solid fa-trash"></i>
						</button>
					</div>
				</td>
			</tr>
		`;
	}).join('');
}

// Komentar: Memuat emiten dari baris tabel Smart Alert ke kolom pencarian dan grafik utama.
function selectAlertTicker(ticker) {
	const cleanTicker = typeof normalizeTickerSymbol === 'function'
		? normalizeTickerSymbol(ticker)
		: String(ticker || '').trim().toUpperCase();
	if (!cleanTicker) return;

	const searchInput = document.getElementById('stockSearch');
	if (searchInput) searchInput.value = cleanTicker;
	if (typeof searchStock === 'function') {
		searchStock(true);
		window.scrollTo({ top: 0, behavior: 'smooth' });
	}
}

// Komentar: Mengatur ulang status "Hit" pada emiten tertentu agar dapat dipantau kembali.
function resetAlertHitStatus(ticker) {
	const cleanTicker = typeof normalizeTickerSymbol === 'function'
		? normalizeTickerSymbol(ticker)
		: String(ticker || '').trim().toUpperCase();
	const alerts = getStoredPriceAlerts();
	const idx = alerts.findIndex(item => item.ticker === cleanTicker);
	if (idx === -1) return;

	alerts[idx].hits = { entry: false, resistance: false, tp: false, sl: false };
	alerts[idx].hitTimes = { entry: null, resistance: null, tp: null, sl: null };
	saveStoredPriceAlerts(alerts);
	renderAllAlerts();

	if (typeof showToast === 'function') {
		showToast(`Status Hit untuk $${cleanTicker} berhasil di-reset.`, 'info');
	}
}

// Komentar: Menghapus satu item alert saham dari daftar pantauan.
function removePriceAlert(ticker) {
	const cleanTicker = typeof normalizeTickerSymbol === 'function'
		? normalizeTickerSymbol(ticker)
		: String(ticker || '').trim().toUpperCase();
	const filtered = getStoredPriceAlerts().filter(item => item.ticker !== cleanTicker);
	saveStoredPriceAlerts(filtered);
	renderAllAlerts();

	if (typeof showToast === 'function') {
		showToast(`Alert untuk $${cleanTicker} telah dihapus.`, 'info');
	}
}

// Komentar: Menghapus seluruh daftar alert setelah konfirmasi pengguna.
async function clearAllAlerts() {
	const alerts = getStoredPriceAlerts();
	if (alerts.length === 0) return;

	const confirmed = typeof showConfirm === 'function'
		? await showConfirm('Apakah Kamu yakin ingin menghapus seluruh daftar Smart Alert?')
		: confirm('Apakah Kamu yakin ingin menghapus seluruh daftar Smart Alert?');

	if (!confirmed) return;

	localStorage.removeItem(SMART_ALERT_STORAGE_KEY);
	renderAllAlerts();
	if (typeof showToast === 'function') {
		showToast('Seluruh riwayat & daftar Smart Alert telah dibersihkan.', 'success');
	}
}

// Komentar: Meminta izin notifikasi push dari browser pengguna dan memperbarui tampilan tombol status.
async function requestNotificationPermission() {
	if (!('Notification' in window)) {
		if (typeof showToast === 'function') {
			showToast('Browser Kamu tidak mendukung Push Notification.', 'error');
		}
		return;
	}

	if (Notification.permission === 'granted') {
		updateNotificationButtonUI();
		if (typeof showToast === 'function') {
			showToast('Notifikasi Browser sudah aktif!', 'success');
		}
		return;
	}

	try {
		const permission = await Notification.requestPermission();
		updateNotificationButtonUI();
		if (permission === 'granted') {
			if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();
			if (typeof showToast === 'function') {
				showToast('Notifikasi Browser berhasil diaktifkan.', 'success');
			}
		} else {
			if (typeof showToast === 'function') {
				showToast('Izin notifikasi browser ditolak oleh pengguna.', 'warning');
			}
		}
	} catch (err) {
		console.warn('Gagal meminta izin notifikasi:', err);
	}
}

// Komentar: Menyesuaikan warna dan label tombol status izin notifikasi browser.
function updateNotificationButtonUI() {
	const btn = document.getElementById('btnToggleNotification');
	if (!btn || !('Notification' in window)) return;

	if (Notification.permission === 'granted') {
		btn.className = 'flex w-full items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/20 px-4 py-2.5 text-xs font-bold text-emerald-400 transition sm:w-auto';
		btn.innerHTML = `<i class="fa-solid fa-bell text-xs"></i><span>Notifikasi Browser Aktif</span>`;
	} else if (Notification.permission === 'denied') {
		btn.className = 'flex w-full items-center justify-center gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-4 py-2.5 text-xs font-bold text-rose-400 transition sm:w-auto';
		btn.innerHTML = `<i class="fa-solid fa-ban text-xs"></i><span>Notifikasi Diblokir Browser</span>`;
	} else {
		btn.className = 'flex w-full items-center justify-center gap-2 rounded-lg border border-blue-500 bg-blue-600 px-4 py-2.5 text-xs font-bold text-slate-100 shadow-lg shadow-blue-700/20 transition hover:bg-blue-500 sm:w-auto';
		btn.innerHTML = `<i class="fa-solid fa-bell-slash text-xs"></i><span>Aktifkan Notifikasi Browser</span>`;
	}
}

// Komentar: Menyimpan kredensial Bot Telegram (Token & Chat ID) lalu mengirimkan pesan uji koneksi.
async function saveTelegramConfig() {
	const token = (document.getElementById('inputTeleToken')?.value || '').trim();
	const chatId = (document.getElementById('inputTeleChat')?.value || '').trim();

	if (!token || !chatId) {
		if (typeof showToast === 'function') {
			showToast('Harap isi Telegram Bot Token dan Chat ID terlebih dahulu.', 'warning');
		}
		return;
	}

	localStorage.setItem(TELE_TOKEN_STORAGE_KEY, token);
	localStorage.setItem(TELE_CHAT_STORAGE_KEY, chatId);

	const testMsg = `✅ <b>Koneksi Berhasil!</b>\n\nBot Telegram telah terhubung dengan <b>Stock ID Screener (#Andaimology)</b>. Notifikasi Smart Alert akan dikirim otomatis ke chat ini.`;
	const sent = await sendTelegramMessage(testMsg, true);

	if (sent) {
		if (typeof AudioFX !== 'undefined') AudioFX.playSuccess();
		if (typeof showToast === 'function') {
			showToast('Konfigurasi Telegram tersimpan & pesan tes berhasil dikirim!', 'success');
		}
	} else {
		if (typeof AudioFX !== 'undefined') AudioFX.playError();
		if (typeof showToast === 'function') {
			showToast('Gagal mengirim pesan tes. Periksa kembali Bot Token dan Chat ID.', 'error');
		}
	}
}

// Komentar: Mengirimkan pesan HTML ke API Bot Telegram pengguna.
async function sendTelegramMessage(messageText, forceTest = false) {
	const token = localStorage.getItem(TELE_TOKEN_STORAGE_KEY) || '';
	const chatId = localStorage.getItem(TELE_CHAT_STORAGE_KEY) || '';
	if (!token || !chatId) return false;

	if (!forceTest) {
		const snoozeUntil = Number(localStorage.getItem(TELE_SNOOZE_STORAGE_KEY) || 0);
		if (snoozeUntil > Date.now()) return false;
	}

	try {
		const url = `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`;
		const response = await fetch(url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				chat_id: chatId,
				text: messageText,
				parse_mode: 'HTML',
				disable_web_page_preview: true
			})
		});
		const data = await response.json();
		return Boolean(data && data.ok);
	} catch (err) {
		return false;
	}
}

// Komentar: Mengaktifkan atau membatalkan mode tunda (snooze) notifikasi Telegram selama 1 jam.
function toggleTelegramSnooze() {
	const snoozeUntil = Number(localStorage.getItem(TELE_SNOOZE_STORAGE_KEY) || 0);
	if (snoozeUntil > Date.now()) {
		localStorage.removeItem(TELE_SNOOZE_STORAGE_KEY);
		updateTelegramSnoozeUI();
		if (typeof showToast === 'function') {
			showToast('Notifikasi Telegram diaktifkan kembali.', 'info');
		}
	} else {
		const oneHourLater = Date.now() + (60 * 60 * 1000);
		localStorage.setItem(TELE_SNOOZE_STORAGE_KEY, String(oneHourLater));
		updateTelegramSnoozeUI();
		if (typeof showToast === 'function') {
			showToast('Notifikasi Telegram ditunda selama 1 jam.', 'warning');
		}
	}
}

// Komentar: Memperbarui tampilan tombol Snooze Telegram sesuai status waktu tunda aktif.
function updateTelegramSnoozeUI() {
	const btn = document.getElementById('btnSnoozeTelegram');
	if (!btn) return;

	const snoozeUntil = Number(localStorage.getItem(TELE_SNOOZE_STORAGE_KEY) || 0);
	if (snoozeUntil > Date.now()) {
		const resumeTime = new Date(snoozeUntil).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
		btn.className = 'flex w-full items-center justify-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/15 px-4 py-2.5 text-xs font-bold text-amber-400 transition hover:bg-amber-500/25 sm:w-auto';
		btn.innerHTML = `<i class="fa-solid fa-clock text-xs text-amber-400"></i><span>Snooze s/d ${resumeTime}</span>`;
	} else {
		btn.className = 'flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-4 py-2.5 text-xs font-bold text-blue-400 transition hover:border-blue-500/40 hover:bg-slate-800 sm:w-auto';
		btn.innerHTML = `<i class="fa-solid fa-bell-slash text-xs text-blue-400"></i><span>Tunda Notif 1 Jam</span>`;
	}
}

// Komentar: Memantau harga seluruh saham dalam daftar Smart Alert secara berkala di latar belakang.
async function runSmartAlertBackgroundCheck() {
	if (isSmartAlertChecking) return;
	const alerts = getStoredPriceAlerts();
	if (alerts.length === 0) return;

	const tickers = [...new Set(alerts.map(a => a.ticker))];
	isSmartAlertChecking = true;

	try {
		if (typeof fetchBatchRealtimeStockData === 'function') {
			const batchResults = await fetchBatchRealtimeStockData(tickers, true, true);
			batchResults.forEach((stock) => {
				if (stock && stock.ticker && stock.price > 0) {
					checkPriceAlertsRealtime(stock.ticker, stock.price);
				}
			});
		} else if (typeof fetchRealtimeStockData === 'function') {
			for (const t of tickers) {
				const stock = await fetchRealtimeStockData(t, true, true);
				if (stock && stock.price > 0) {
					checkPriceAlertsRealtime(t, stock.price);
				}
			}
		}
	} catch (err) {
		console.warn('Smart Alert background monitor error:', err);
	} finally {
		isSmartAlertChecking = false;
	}
}

// Komentar: Menginisialisasi konfigurasi Smart Alert, UI tabel, shortcut Escape modal, dan interval pemantauan.
function initSmartAlertSystem() {
	const savedToken = localStorage.getItem(TELE_TOKEN_STORAGE_KEY) || '';
	const savedChat = localStorage.getItem(TELE_CHAT_STORAGE_KEY) || '';

	const tokenInput = document.getElementById('inputTeleToken');
	const chatInput = document.getElementById('inputTeleChat');
	if (tokenInput && savedToken) tokenInput.value = savedToken;
	if (chatInput && savedChat) chatInput.value = savedChat;

	updateNotificationButtonUI();
	updateTelegramSnoozeUI();
	renderAllAlerts();

	if (!smartAlertMonitorTimer) {
		smartAlertMonitorTimer = setInterval(runSmartAlertBackgroundCheck, 60 * 1000);
	}
}

document.addEventListener('keydown', function(e) {
	if (e.key === 'Escape') {
		const modal = document.getElementById('editAlertModal');
		if (modal && !modal.classList.contains('hidden')) {
			closeEditAlertModal();
		}
	}
});

if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', initSmartAlertSystem);
} else {
	initSmartAlertSystem();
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
		const data = await fetchRealtimeStockData(item.ticker, true);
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
// Komentar: Memulai proses pencarian data portofolio institusi global dari server SEC.
async function handleInsiderSearch() {
	const selectEl = document.getElementById('insiderSearchInput');
	const cikNumber = selectEl?.value;
	if (!cikNumber) {
		showToast("Silakan pilih salah satu institusi dari daftar dropdown terlebih dahulu.", "warning");
		if (typeof AudioFX !== 'undefined') AudioFX.playAlert();
		return;
	}

	const institutionName = selectEl.options[selectEl.selectedIndex].text.replace(/\s\(.*?\)/, '');
	const resultContainer = document.getElementById('insiderResultContainer');
	const statusMessage = document.getElementById('insiderStatusMessage');
	const tableBody = document.getElementById('insiderTableBody');

	resultContainer.classList.add('hidden');
	statusMessage.classList.remove('hidden');
	statusMessage.innerHTML = `<div class="flex flex-col items-center justify-center gap-2 animate-pulse"><i class="fa-solid fa-circle-notch text-xl animate-spin text-indigo-400"></i> Menghubungkan ke SEC EDGAR via Worker untuk <b>${institutionName}</b>...</div>`;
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

		statusMessage.innerHTML = `<div class="flex flex-col items-center justify-center gap-2 animate-pulse"><i class="fa-solid fa-circle-notch text-xl animate-spin text-indigo-400"></i> Memindai dokumen Arsip 13F (${reportDate})...</div>`;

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

		statusMessage.innerHTML = `<div class="flex flex-col items-center justify-center gap-2 animate-pulse"><i class="fa-solid fa-circle-notch text-xl animate-spin text-indigo-400"></i> Mengekstrak struktur XML...</div>`;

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
					<span class="bg-indigo-500/20 text-indigo-400 text-[10px] font-bold px-2.5 py-1 rounded border border-indigo-500/30">${item.tickcusip || '-'}</span>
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

// Komentar: Menjalankan proses Load live macro.
async function loadLiveMacro() {
	const container = document.getElementById('macro-container');
	if (!container) return;

	container.innerHTML = `
		<div class="col-span-full flex justify-center items-center py-6 text-cyan-400 text-xs animate-pulse">
			<i class="fa-solid fa-circle-notch text-sm animate-spin mr-2"></i> Menghubungkan ke Worker Live Macro...
		</div>`;

	const WORKER_URL = 'https://stockid-api.accespy-mail.workers.dev';
	
	const symbols = [
		{ id: 'IDR=X', name: 'USD/IDR', icon: 'fa-solid fa-money-bill-wave', prefix: 'Rp ', suffix: '' },
		{ id: 'EURIDR=X', name: 'EUR/IDR', icon: 'fa-solid fa-euro-sign', prefix: 'Rp ', suffix: '' },
		{ id: 'GC=F', name: 'Gold (Emas)', icon: 'fa-solid fa-coins', prefix: '$', suffix: '' },
		{ id: 'SI=F', name: 'Silver (Perak)', icon: 'fa-solid fa-coins', prefix: '$', suffix: '' },
		{ id: 'HG=F', name: 'Copper (Tembaga)', icon: 'fa-solid fa-microchip', prefix: '$', suffix: '' },
		{ id: 'CL=F', name: 'WTI Crude Oil', icon: 'fa-solid fa-droplet', prefix: '$', suffix: '' },
		{ id: 'NG=F', name: 'Natural Gas', icon: 'fa-solid fa-fire-flame-curved', prefix: '$', suffix: '' },
		{ id: 'BTC-USD', name: 'Bitcoin (BTC)', icon: 'fa-brands fa-bitcoin', prefix: '$', suffix: '' }
	];

	let htmlContent = '';

	try {
		const promises = symbols.map(async (sym) => {
			try {
				const res = await fetch(`${WORKER_URL}?symbol=${sym.id}`, { signal: AbortSignal.timeout(6000) });
				const json = await res.json();
				const result = json?.chart?.result?.[0];
				
				if (!result) return null;
				
				const quote = result.indicators?.quote?.[0];
				const prices = quote?.close?.filter(p => p !== null && p !== undefined) || [];
				
				if (prices.length < 2) return null;
				
				const currentPrice = result.meta?.regularMarketPrice || prices[prices.length - 1];
				const previousClose = result.meta?.chartPreviousClose || prices[prices.length - 2];
				const changePct = ((currentPrice - previousClose) / previousClose) * 100;

				return { ...sym, price: currentPrice, changePct };
			} catch(e) {
				return null;
			}
		});

		const results = await Promise.all(promises);
		
		let successCount = 0;
		results.forEach(data => {
			if (!data) return;
			successCount++;
			
			const isUp = data.changePct > 0;
			const isDown = data.changePct < 0;
			const colorClass = isUp ? 'text-emerald-400' : (isDown ? 'text-rose-400' : 'text-slate-300');
			const bgClass = isUp ? 'bg-emerald-500/5 border-emerald-500/20' : (isDown ? 'bg-rose-500/5 border-rose-500/20' : 'bg-slate-800/50 border-slate-700');
			const sign = isUp ? '+' : '';

			let formattedPrice = data.price;
			if (data.id === 'IDR=X' || data.id === 'EURIDR=X') {
				formattedPrice = data.price.toLocaleString('id-ID', { maximumFractionDigits: 0 });
			} else {
				formattedPrice = data.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
			}

			htmlContent += `
				<div class="p-3 rounded-xl border ${bgClass} flex flex-col justify-between hover:bg-slate-800/80 transition-colors shadow-sm">
					<div class="flex items-start justify-between mb-2">
						<div class="flex items-center gap-2">
							<div class="p-1.5 rounded-lg bg-slate-900 border border-slate-700/50 shadow-inner">
								<i class="${data.icon} text-xs text-slate-300"></i>
							</div>
							<span class="text-[10px] lg:text-[11px] text-slate-300 font-bold whitespace-nowrap">${data.name}</span>
						</div>
					</div>
					<div>
						<div class="text-sm lg:text-base font-bold text-slate-200 mb-0.5 tracking-tight">
							${data.prefix}${formattedPrice}${data.suffix}
						</div>
						<div class="text-[10px] lg:text-[11px] font-bold ${colorClass}">
							${sign}${data.changePct.toFixed(2)}%
						</div>
					</div>
				</div>
			`;
		});

		if (successCount === 0) throw new Error("API Timeout / Tidak ada data respons dari Worker.");
		container.innerHTML = htmlContent;

	} catch (error) {
		container.innerHTML = `
			<div class="col-span-full bg-rose-500/10 p-3 rounded-lg border border-rose-500/30 flex items-center justify-center gap-2 text-rose-400 text-xs">
				<i class="fa-solid fa-plug-circle-xmark text-sm"></i> Gagal menghubungkan ke Worker Macro. Silakan klik Segarkan.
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

// Komentar: Mengecek apakah waktu saat ini berada pada jam bursa aktif (09:00 - 16:00 WIB) untuk siklus cache 5 menit.
function isWhaleIntradayCacheActive() {
	const now = new Date();
	const wibDate = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
	const day = wibDate.getDay();
	if (day === 0 || day === 6) return false;
	const hours = wibDate.getHours();
	return hours >= 9 && hours < 16;
}

// Komentar: Menghasilkan kunci tanggal sesi bursa WIB untuk penyimpanan data worker setelah jam 16.00.
function getWhaleClosingSessionKey() {
	const now = new Date();
	const wibDate = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
	if (wibDate.getHours() < 9) {
		wibDate.setDate(wibDate.getDate() - 1);
	}
	const year = wibDate.getFullYear();
	const month = String(wibDate.getMonth() + 1).padStart(2, '0');
	const day = String(wibDate.getDate()).padStart(2, '0');
	return `${year}-${month}-${day}`;
}

// Komentar: Mengambil data saham dari cache Whale Radar sesuai aturan jam 09.00-16.00 (5 menit) atau data worker setelah jam 16.00.
function getWhaleWorkerCache() {
	const CACHE_KEY = 'stockid_whale_worker_cache';
	const FIVE_MINUTES = 5 * 60 * 1000;
	const raw = localStorage.getItem(CACHE_KEY);
	if (!raw) return null;

	try {
		const parsed = JSON.parse(raw);
		if (!parsed || !Array.isArray(parsed.stocks) || parsed.stocks.length === 0) return null;

		if (isWhaleIntradayCacheActive()) {
			if (parsed.mode === 'intraday' && (Date.now() - parsed.timestamp) < FIVE_MINUTES) {
				return parsed;
			}
			return null;
		} else {
			const sessionKey = getWhaleClosingSessionKey();
			if (parsed.mode === 'closing' && parsed.sessionKey === sessionKey) {
				return parsed;
			}
			return null;
		}
	} catch (e) {
		localStorage.removeItem(CACHE_KEY);
		return null;
	}
}

// Komentar: Menyimpan hasil data saham dari worker ke dalam cache Whale Radar.
function setWhaleWorkerCache(stocks, isComplete = false) {
	if (!Array.isArray(stocks) || stocks.length === 0) return;
	const CACHE_KEY = 'stockid_whale_worker_cache';
	const isIntraday = isWhaleIntradayCacheActive();
	const payload = {
		timestamp: Date.now(),
		mode: isIntraday ? 'intraday' : 'closing',
		sessionKey: isIntraday ? null : getWhaleClosingSessionKey(),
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

	if (!checkAndUpdateLimit('whaleRadar', false)) {
		showToast("Limit harian Whale Detector Kamu telah habis (20x/hari).", "error");
		if (typeof AudioFX !== 'undefined') AudioFX.playAlert();
		return;
	}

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
				tierClass: "bg-fuchsia-500/20 border-fuchsia-500/40 text-fuchsia-400 shadow-[0_0_10px_rgba(217,70,239,0.2)]"
			};
		} else if (vol > 4 && valuasi > 7000000000 && price > ma10) {
			return {
				tier: 2,
				tierName: "PAUS AKUM (ACCUMULATION WHALE)",
				tierClass: "bg-purple-500/20 border-purple-500/40 text-purple-400 shadow-[0_0_10px_rgba(217,70,239,0.2)]"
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
		const isIntraday = isWhaleIntradayCacheActive();
		const whaleCache = getWhaleWorkerCache();
		const stockPoolMap = new Map();

		if (whaleCache && Array.isArray(whaleCache.stocks)) {
			whaleCache.stocks.forEach(item => {
				if (item && item.ticker && item.price) {
					stockPoolMap.set(item.ticker, item);
				}
			});
		}

		if (isIntraday) {
			for (const ticker of scanList) {
				if (!stockPoolMap.has(ticker)) {
					const cachedItem = getCachedStockData(ticker);
					if (cachedItem && cachedItem.price) {
						stockPoolMap.set(ticker, cachedItem);
					}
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

		const needWorkerFetch = isIntraday
			? (!whaleCache || (!whaleCache.isComplete && foundWhales.length < 10))
			: (!whaleCache || (!whaleCache.isComplete && foundWhales.length < 10));

		if (needWorkerFetch) {
			const remainingWatchlist = scanList.filter(t => !stockPoolMap.has(t));
			const BATCH_SIZE = 25;
			let scannedCount = stockPoolMap.size;
			let isAllScanned = remainingWatchlist.length === 0;

			for (let i = 0; i < remainingWatchlist.length; i += BATCH_SIZE) {
				const batch = remainingWatchlist.slice(i, i + BATCH_SIZE);
				const fetchedData = await Promise.all(
					batch.map(ticker => fetchRealtimeStockData(ticker, isIntraday && !whaleCache, true))
				);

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

				html += `
					<div class="bg-slate-950/40 p-5 rounded-2xl border border-slate-700/50 hover:border-fuchsia-500/50 transition-all duration-300 relative group shadow-lg flex flex-col justify-between overflow-hidden">
						<div class="absolute -top-20 -right-20 w-40 h-40 bg-fuchsia-500/10 rounded-full blur-3xl group-hover:bg-fuchsia-500/20 transition-colors pointer-events-none"></div>
						<div class="absolute top-0 right-0 px-3 py-1.5 border-b border-l border-slate-700/60 rounded-bl-xl rounded-tr-2xl text-[9px] lg:text-[10px] font-extrabold uppercase tracking-wider ${item.whaleTierClass} shadow-sm backdrop-blur-sm z-10">
							${item.whaleTierName}
						</div>
						
						<div class="flex items-start justify-between border-b border-slate-700/60 pb-4 mb-4 mt-1 relative z-10">
							<div class="flex items-center gap-3.5">
								<div class="w-12 h-12 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center overflow-hidden shadow-inner relative shrink-0 p-1">
									<img src="https://assets.stockbit.com/logos/companies/${item.ticker}.png" alt="${item.ticker}" class="w-full h-full object-contain drop-shadow-sm" onerror="this.onerror=null; this.src='https://s3-symbol-logo.tradingview.com/idx/${item.ticker.toLowerCase()}.svg'; this.onerror=function(){this.outerHTML='<span class=\\'text-[12px] font-black text-slate-300 tracking-wider\\'>${item.ticker.substring(0,3)}</span>';};">
								</div>
								<div class="flex flex-col">
									<div class="flex items-center gap-2.5">
										<span class="font-black text-slate-200 text-lg lg:text-xl tracking-tight leading-none">${item.ticker}</span>
										<span class="text-[10px] lg:text-[11px] ${item.changePct >= 0 ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30' : 'text-rose-400 bg-rose-500/10 border-rose-500/30'} px-2 py-0.5 rounded-md border font-bold shadow-sm">
											${item.changePct >= 0 ? '+' : ''}${item.changePct}%
										</span>
									</div>
									<div class="flex items-center gap-2 mt-1.5 text-[10px] lg:text-xs">
										<span class="text-slate-300">Harga: <strong class="text-blue-400">Rp ${price.toLocaleString('id-ID')}</strong></span>
										<span class="w-1 h-1 rounded-full bg-slate-600 shrink-0"></span>
										<span class="text-slate-300">Vol: <strong class="text-fuchsia-400">${item.volRatio}x</strong></span>
									</div>
								</div>
							</div>
						</div>
						
						<div class="grid grid-cols-2 gap-3 text-[10px] lg:text-xs relative z-10">
							<div class="bg-slate-900/60 p-3 rounded-xl border border-slate-700/50 flex flex-col justify-center">
								<span class="text-slate-300 font-medium uppercase tracking-wider text-[9px] mb-1 flex items-center gap-1.5"><i class="fa-solid fa-crosshairs text-[11px] text-amber-400"></i> Entry Agresif</span>
								<span class="font-bold text-amber-400 text-xs truncate">Rp ${entryAman.toLocaleString('id-ID')} - ${entryAgresif.toLocaleString('id-ID')}</span>
							</div>
							<div class="bg-slate-900/60 p-3 rounded-xl border border-slate-700/50 flex flex-col justify-center">
								<span class="text-slate-300 font-medium uppercase tracking-wider text-[9px] mb-1 flex items-center gap-1.5"><i class="fa-solid fa-chart-simple text-[11px] text-blue-400"></i> AVG Bandar</span>
								<span class="font-bold text-blue-400 text-xs truncate">Rp ${(item.bandarAvgPrice || item.ma20).toLocaleString('id-ID')}</span>
							</div>
							<div class="bg-slate-900/60 p-3 rounded-xl border border-slate-700/50 flex flex-col justify-center">
								<span class="text-slate-300 font-medium uppercase tracking-wider text-[9px] mb-1 flex items-center gap-1.5"><i class="fa-solid fa-wave-square text-[11px] text-fuchsia-400"></i> Total Volume (Lot)</span>
								<span class="font-bold text-fuchsia-400 text-xs truncate">${(item.currentLot || 0).toLocaleString('id-ID')} Lot</span>
							</div>
							<div class="bg-slate-900/60 p-3 rounded-xl border border-slate-700/50 flex flex-col justify-center">
								<span class="text-slate-300 font-medium uppercase tracking-wider text-[9px] mb-1 flex items-center gap-1.5"><i class="fa-solid fa-coins text-[11px] text-violet-400"></i> Total Valuasi</span>
								<span class="font-bold text-violet-400 text-xs truncate">${formatValuationIDR(item.currentValuation)}</span>
							</div>
						</div>
						
						<button onclick="selectTickerFromRadar('${item.ticker}'); toggleWhaleModal();" class="mt-4 w-full bg-slate-800/80 hover:bg-fuchsia-600 text-slate-200 hover:text-slate-200 font-bold text-[10px] lg:text-xs py-3 rounded-xl border border-slate-700 hover:border-fuchsia-500 transition-all duration-300 flex items-center justify-center gap-2 group relative z-10 shadow-sm">
							<span>Buka Chart & Detail AI</span>
							<i class="fa-solid fa-arrow-right text-xs group-hover:translate-x-1 transition-transform"></i>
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
			btn.innerHTML = `<i class="fa-solid fa-circle-notch text-sm animate-spin text-amber-400"></i> Pending (${cooldown}s)`;
			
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
	const FIVE_MINUTES = 5 * 60 * 1000;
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
			const isVolStepUp = Number((vol - lastAlert.volRatio).toFixed(2)) >= 0.5;
			const isValStepUp = lastAlert.valuation > 0
				? Number(((valuasi - lastAlert.valuation) / lastAlert.valuation).toFixed(2)) >= 0.5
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
/*if ('serviceWorker' in navigator) {
navigator.serviceWorker.addEventListener('message', (event) => {
	if (event.data && event.data.type === 'OPEN_TICKER' && event.data.ticker) {
		const searchInput = document.getElementById('stockSearch');
		if (searchInput && typeof searchStock === 'function') {
			searchInput.value = event.data.ticker;
			searchStock();
		}
	}
});
}*/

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

// Komentar: Mengganti tampilan tab antarmuka aplikasi sesuai pilihan pengguna.
function switchTab(tabName) {
	const tabs = ['ai','bigmoney','custom','bsjp','peer','news','fundamental','paper','rrr','journal','alert','corporate','insider','heatmap','setting','foreign','backtest','valuation','warrant'];
	tabs.forEach(tab => {
		const btn = document.getElementById(`tabBtn-${tab}`);
		const content = document.getElementById(`tabContent-${tab}`);
		if (tab === tabName) {
			if(btn) btn.className = "flex-1 py-2 lg:py-2.5 text-xs lg:text-sm font-bold rounded-lg text-emerald-400 bg-slate-800 border border-slate-700 flex items-center justify-center gap-1.5 whitespace-nowrap px-3 lg:px-4 transition relative";
			if (content) content.classList.remove('hidden');
		} else {
			if(btn) btn.className = "flex-1 py-2 lg:py-2.5 text-xs lg:text-sm font-bold rounded-lg text-slate-200 hover:text-slate-200 flex items-center justify-center gap-1.5 whitespace-nowrap px-3 lg:px-4 transition relative";
			if (content) content.classList.add('hidden');
		}
	});

	// Re-apply badge setelah perpindahan tab
	updateDashboardLimitsUI();

	if (tabName === 'journal') renderJournalTable();
	if (tabName === 'alert') renderAllAlerts();
	if (tabName === 'paper') renderPaperTradingUI();
	// 2 & 3. Di dalam switchTab(tabName)
	if (tabName === 'heatmap') {
		renderSectorHeatmap();
		loadLiveMacro();
	}
	if (tabName === 'fundamental') {
		fetchRealtimeFundamentals(currentTicker);
	}
	//if (tabName === 'foreign') loadForeignFlowData();
	//if (tabName === 'valuation') runValuationScreener();
	//if (tabName === 'warrant') loadWarrantData();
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

	const savedFontSize = localStorage.getItem('stockid_font_size') || '14';
	applyFontSize(savedFontSize);
	const fontInput = document.getElementById('settingFontSize');
	if (fontInput) fontInput.value = savedFontSize;

	const savedFontStyle = localStorage.getItem('stockid_font_style') || 'Chakra Petch';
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
	'Outfit': '"Outfit", sans-serif',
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
	const selectedFont = VALID_APP_FONTS[fontName] ? fontName : 'Chakra Petch';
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
	const savedFont = localStorage.getItem('stockid_font_style') || 'Chakra Petch';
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
	const FIVE_MINUTES = 5 * 60 * 1000;
	// Komentar: Fungsi untuk Menjalankan background mengambil data.
	const runBackgroundFetch = () => {
		if (window.Worker) {
			const bgWorker = new Worker('data-worker.js');
			bgWorker.onmessage = function(e) {
				const { status, ticker, rawData } = e.data;
				if (status === 'success' && rawData) {
					const parsedData = parseYahooDataGlobal(rawData, ticker);
					if (parsedData) {
						setCachedStockData(ticker, parsedData);
						checkPriceAlertsRealtime(ticker, parsedData.price); 
						checkWhaleAlertRealtime(ticker, parsedData);
						checkPaperTradeAutoSellRealtime(ticker, parsedData.price);
					}
				} else if (status === 'done') {
					bgWorker.terminate();
				}
			};

			let activeTickers = new Set();
			if (typeof currentTicker !== 'undefined') activeTickers.add(currentTicker);
			for (let i = 0; i < localStorage.length; i++) {
				const key = localStorage.key(i);
				if (key && key.startsWith('alerts_')) {
					const t = key.replace('alerts_', '');
					try {
						const alerts = JSON.parse(localStorage.getItem(key));
						if (alerts.some(a => typeof a === 'object' ? a.active && !a.triggered : true)) activeTickers.add(t);
					} catch(err) {}
				}
			}
			if (typeof uniqueRadarWatchlist !== 'undefined' && Array.isArray(uniqueRadarWatchlist)) {
				uniqueRadarWatchlist.forEach(t => activeTickers.add(t));
			}
			bgWorker.postMessage({ tickers: Array.from(activeTickers) });
		}
	};
	runBackgroundFetch();
	setInterval(runBackgroundFetch, FIVE_MINUTES);
}

// ANTI LAG
/*function processScreenerAntiLag(stockList, processFn, onComplete) {
const BATCH_SIZE = 20; 
const MAX_BATCH_LIMIT = 3; // Maksimal 60 saham diproses per loop
let currentIndex = 0;
let batchCount = 0;

// Komentar: Fungsi untuk Process next batch.
function processNextBatch() {
	if (currentIndex >= stockList.length || batchCount >= MAX_BATCH_LIMIT) {
		if (typeof onComplete === 'function') onComplete();
		return;
	}

	const end = Math.min(currentIndex + BATCH_SIZE, stockList.length);
	for (let i = currentIndex; i < end; i++) {
		processFn(stockList[i]); // Panggil fungsi utama di sini
	}

	currentIndex = end;
	batchCount++;
	
	// Jeda 50ms agar browser/CPU HP bisa bernapas dan UI tidak freeze
	setTimeout(processNextBatch, 50);
}

processNextBatch();
}*/

// 2. Urutan Inisialisasi Utama di bagian paling bawah app_11.js:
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

	setTxt('stockTitle', toTradingViewSymbol(currentTicker));
	setTxt('aiHeaderTicker', `[${currentTicker}] — KONDISI TEKNIKAL`);
	setTxt('newsTickerLabel', currentTicker);
	setTxt('fundTickerLabel', currentTicker);
	setTxt('rrrTickerLabel', currentTicker);
	setTxt('alertTickerLabel', currentTicker);
	setTxt('corpTickerLabel', currentTicker);
	setTxt('peerTickerLabel', currentTicker);

	checkVIPAuth();
	initVIPNavBadge();
	initTypographySettings();
	initSystemSettings();
	initTelegramConfig();
	initDividendCalculator();
	initSearchSuggestions();
	initForeignFlowCustomDropdowns();
	initBacktestCustomDropdowns();
	bindBacktestCooldownWrapper();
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
	fetchCorporateAction(currentTicker);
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

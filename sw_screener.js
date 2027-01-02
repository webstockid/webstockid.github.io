// ============================================================
// SERVICE WORKER - STOCK ID SCREENER (PWA, PUSH & APP BADGE)
// ============================================================

const CACHE_NAME = 'stockid-screener-v2.12';
const DEFAULT_URL = 'screener_ok.html';
const DEFAULT_ICON = 'stockid_gambar/192x192.png';
const FALLBACK_ICON = 'stockid_gambar/512x512.png';

// Daftar file inti agar aplikasi tetap bisa diinstal & dimuat cepat
const CORE_ASSETS = [
	'screener_ok.html',
	'manifest.json',
	'app.js',
	'pantau.js',
	'ticker.js',
	'stockid_gambar/192x192.png'
];

// 1. INSTALL: Menyimpan aset inti secara aman tanpa gagal jika ikon tambahan belum dibuat
self.addEventListener('install', (event) => {
	event.waitUntil(
		caches.open(CACHE_NAME).then(async (cache) => {
			// Cache aset wajib satu per satu agar tidak error jika salah satu file opsional belum ada
			await Promise.allSettled(
				CORE_ASSETS.map((url) => cache.add(url).catch(() => {}))
			);
			// Coba cache ikon PNG PWA jika sudah tersedia
			await cache.add(DEFAULT_ICON).catch(() => {});
		})
	);
	self.skipWaiting();
});

// 2. ACTIVATE: Membersihkan cache versi lama & langsung mengambil alih kontrol halaman
self.addEventListener('activate', (event) => {
	event.waitUntil(
		caches.keys().then((cacheNames) => {
			return Promise.all(
				cacheNames
					.filter((name) => name !== CACHE_NAME && name !== 'stockid-state')
					.map((oldName) => caches.delete(oldName))
			);
		}).then(() => self.clients.claim())
	);
});

// 3. FETCH: Network-First untuk data & script agar harga saham/radar selalu real-time
self.addEventListener('fetch', (event) => {
	const req = event.request;

	// Abaikan request selain GET (seperti POST ke API/Telegram/Worker)
	if (req.method !== 'GET') return;

	const url = new URL(req.url);

	// Strategi Cache-First khusus untuk aset gambar & efek suara lokal
	if (
		url.origin === location.origin &&
		(url.pathname.includes('/stockid_gambar/') || url.pathname.includes('/stockid_suara/'))
	) {
		event.respondWith(
			caches.match(req).then((cached) => {
				return cached || fetch(req).then((networkRes) => {
					const resClone = networkRes.clone();
					caches.open(CACHE_NAME).then((cache) => cache.put(req, resClone));
					return networkRes;
				});
			})
		);
		return;
	}

	// Strategi Network-First untuk HTML, JS (app.js, ticker.js), dan data pasar
	event.respondWith(
		fetch(req)
			.then((networkRes) => {
				if (url.origin === location.origin && networkRes.status === 200) {
					const resClone = networkRes.clone();
					caches.open(CACHE_NAME).then((cache) => cache.put(req, resClone));
				}
				return networkRes;
			})
			.catch(() => caches.match(req))
	);
});

// 4. PUSH EVENT: Menerima sinyal Whales / Lonjakan Volume saat browser/aplikasi ditutup total
const WORKER_URL = 'https://stockid.accespy-mail.workers.dev';

// ---- Pantauan Watchlist ----
const PANTAU_API = 'https://stockid.accespy-mail.workers.dev';

async function pantauCall(body = {}) {
	const subscription = await self.registration.pushManager.getSubscription();
	if (!subscription) return [];
	const res = await fetch(`${PANTAU_API}?push=pantau`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: subscription.endpoint, ...body }) });
	return res.ok ? (await res.json()).items : [];
}

// Angka hari ini dari candle 15 menit
function pantauStats(raw) {
	const result = raw.chart.result[0];
	const quote = result.indicators.quote[0];
	const days = [];
	result.timestamp.forEach((ts, i) => {
		const close = quote.close[i];
		if (!(close > 0)) return;
		const day = Math.floor((ts + 25200) / 86400);
		let last = days[days.length - 1];
		if (!last || last.day !== day) days.push(last = { day, volume: 0, value: 0 });
		const volume = quote.volume[i] || 0;
		last.close = close;
		last.volume += volume;
		last.value += ((quote.high[i] || close) + (quote.low[i] || close) + close) / 3 * volume;
	});
	const today = days.pop();
	const traded = days.filter(d => d.volume > 0);
	const average = traded.reduce((sum, d) => sum + d.volume, 0) / (traded.length || 1);
	const price = result.meta.regularMarketPrice || today.close;
	const prev = days.length ? days[days.length - 1].close : price;
	return { price, change: (price - prev) / prev * 100, value: today.value, volume: today.volume, ratio: average ? today.volume / average : 1 };
}

const short = (n) => new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

// Menampilkan/memperbarui satu notifikasi per saham. Mengembalikan jumlah yang tampil.
async function showPantau() {
	const items = await pantauCall();
	const active = items.filter(x => !(x.until > Date.now())).map(x => x.s);
	const shown = await self.registration.getNotifications();
	shown.filter(n => n.tag.startsWith('pantau-') && !active.includes(n.tag.slice(7))).forEach(n => n.close());
	if (active.length === 0) return 0;

	let results = {};
	try {
		results = (await (await fetch(`${PANTAU_API}?symbols=${active.map(s => `${s}.JK`).join(',')}`, { cache: 'no-store' })).json()).results || {};
	} catch (err) {
		// Data gagal diambil: notifikasi tetap ditampilkan dengan keterangan
	}
	const time = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
	await Promise.all(active.map(symbol => {
		let title = `${symbol}: data belum tersedia`;
		let body = `Dicek ${time}`;
		try {
			const x = pantauStats(results[`${symbol}.JK`]);
			title = `${symbol}  Rp ${x.price.toLocaleString('id-ID')}  ${x.change >= 0 ? '▲' : '▼'} ${Math.abs(x.change).toFixed(2)}%`;
			body = `Valuasi ${short(x.value)} · Vol ${short(x.volume / 100)} lot\nRasio volume ${x.ratio.toFixed(1)}x · ${time}`;
		} catch (err) {
			// Pakai teks bawaan di atas
		}
		return self.registration.showNotification(title, {
			body,
			icon: DEFAULT_ICON,
			badge: DEFAULT_ICON,
			tag: `pantau-${symbol}`,
			silent: true,
			renotify: false,
			requireInteraction: true,
			actions: [{ action: 'snooze', title: 'Tunda 1 jam' }, { action: 'remove', title: 'Hapus' }],
			data: { symbol }
		});
	}));
	return active.length;
}

self.addEventListener('message', (event) => {
	if (event.data?.type === 'PANTAU_REFRESH') event.waitUntil(showPantau());
});

// Pakai halaman yang sudah terbuka (tanpa memuat ulang); buka baru hanya bila tertutup
async function openPantauTicker(symbol) {
	const windows = await clients.matchAll({ type: 'window', includeUncontrolled: true });
	const client = windows.find(w => w.url.includes('screener'));
	if (!client) return clients.openWindow(`screener_ok.html?ticker=${symbol}`);
	// Fokus harus didahulukan selagi izin dari ketukan notifikasi masih berlaku
	await client.focus();
	client.postMessage({ type: 'OPEN_TICKER', ticker: symbol });
}

// Didaftarkan lebih dulu agar notifikasi pantauan tidak ikut diproses handler lain
self.addEventListener('notificationclick', (event) => {
	if (!event.notification.tag.startsWith('pantau-')) return;
	event.stopImmediatePropagation();
	event.notification.close();
	const { symbol } = event.notification.data;
	event.waitUntil(event.action
		? pantauCall({ action: event.action, symbol })
		: Promise.all([openPantauTicker(symbol), showPantau()]));
});

// Push tanpa isi dari server: ambil daftar Whale lalu tampilkan
async function showWhaleEvents(hasPantau) {
	let events = [];
	try {
		events = (await (await fetch(`${WORKER_URL}?push=events`, { cache: 'no-store' })).json()).events || [];
	} catch (err) {
		// Gagal mengambil: tetap tampilkan notif umum di bawah
	}
	// Hanya Whale yang belum pernah ditampilkan (push pantauan datang tiap 5 menit)
	const store = await caches.open('stockid-state');
	const lastShown = Number(await (await store.match('/whale-last'))?.text() || 0);
	events = events.filter(e => e.ts > lastShown);
	if (events.length) await store.put('/whale-last', new Response(String(events[0].ts)));
	const show = (title, body, ticker) => self.registration.showNotification(title, {
		body,
		icon: DEFAULT_ICON,
		badge: DEFAULT_ICON,
		tag: `stockid-alert-${ticker || 'whale'}`,
		data: { ticker, url: ticker ? `${DEFAULT_URL}?ticker=${ticker}` : DEFAULT_URL }
	});
	if (events.length === 0 && hasPantau) return;
	if (events.length === 0) return show('🐳 STOCK ID WHALE RADAR', 'Ada sinyal Whale baru. Buka aplikasi untuk melihat.', '');
	await Promise.all(events.map(e => show(
		`🐳 Whale: $${e.symbol}`,
		`Rp ${e.price.toLocaleString('id-ID')} (${e.chg.toFixed(2)}%), volume ${Math.round(e.vol * 100)}% dari rata-rata`,
		e.symbol
	)));
}

self.addEventListener('push', (event) => {
	if (!event.data) {
		event.waitUntil(showPantau().catch(() => 0).then(showWhaleEvents));
		return;
	}
	let payload = {
		title: '🐋 Whale & Volume Spike Detected!',
		body: 'Terdeteksi akumulasi bandar & lonjakan volume pada saham pantauan.',
		badgeCount: 1,
		ticker: '',
		url: DEFAULT_URL
	};

	if (event.data) {
		try {
			const parsed = event.data.json();
			payload = { ...payload, ...parsed };
		} catch (e) {
			payload.body = event.data.text();
		}
	}

	// Nyalakan bulatan notifikasi (App Badge) di ikon aplikasi layar utama
	const badgeTask = ('setAppBadge' in self.registration)
		? self.registration.setAppBadge(Number(payload.badgeCount) || 1).catch(() => {})
		: Promise.resolve();

	// Tampilkan notifikasi sistem perangkat
	const notifTask = self.registration.showNotification(payload.title, {
		body: payload.body,
		icon: DEFAULT_ICON,
		badge: DEFAULT_ICON,
		vibrate: [200, 100, 200, 100, 300],
		tag: payload.ticker ? `whale-${payload.ticker}` : 'stockid-whale-alert',
		renotify: true,
		requireInteraction: true,
		data: {
			url: payload.url || DEFAULT_URL,
			ticker: payload.ticker || ''
		}
	});

	event.waitUntil(Promise.all([badgeTask, notifTask]));
});

// 5. MESSAGE BRIDGE: Menerima perintah langsung dari app.js (saat tab aktif/minimize)
self.addEventListener('message', (event) => {
	const data = event.data;
	if (!data || !data.type) return;

	// Menyalakan bulatan notif di logo aplikasi dari app.js
	if (data.type === 'SET_BADGE') {
		if ('setAppBadge' in self.registration) {
			self.registration.setAppBadge(Number(data.count) || 1).catch(() => {});
		}
	}

	// Menghapus bulatan notif saat user kembali melihat aplikasi
	if (data.type === 'CLEAR_BADGE') {
		if ('clearAppBadge' in self.registration) {
			self.registration.clearAppBadge().catch(() => {});
		}
	}

	// Menampilkan notifikasi via SW (wajib untuk Android PWA agar notif tidak diblokir)
	if (data.type === 'SHOW_NOTIFICATION') {
		const count = Number(data.badgeCount) || 1;
		if ('setAppBadge' in self.registration) {
			self.registration.setAppBadge(count).catch(() => {});
		}

		self.registration.showNotification(data.title || 'Stock ID Screener Alert', {
			body: data.body || '',
			icon: DEFAULT_ICON,
			badge: DEFAULT_ICON,
			vibrate: [150, 80, 150],
			tag: data.tag || 'stockid-live-alert',
			renotify: true,
			data: {
				url: data.url || DEFAULT_URL,
				ticker: data.ticker || ''
			}
		});
	}
});

// 6. NOTIFICATION CLICK: Hapus bulatan notif & buka langsung ke aplikasi/emiten terkait
self.addEventListener('notificationclick', (event) => {
	event.notification.close();

	// Matikan bulatan notif di logo begitu notifikasi diketuk
	if ('clearAppBadge' in self.registration) {
		self.registration.clearAppBadge().catch(() => {});
	}

	const targetUrl = event.notification.data?.url || DEFAULT_URL;
	const targetTicker = event.notification.data?.ticker || '';

	event.waitUntil(
		clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
			// Jika jendela Stock ID Screener sudah terbuka, fokuskan & kirim kode sahamnya
			for (const client of windowClients) {
				if (client.url.includes('screener') && 'focus' in client) {
					if (targetTicker) {
						client.postMessage({ type: 'OPEN_TICKER', ticker: targetTicker });
					}
					return client.focus();
				}
			}
			// Jika aplikasi sedang tertutup, buka jendela baru
			if (clients.openWindow) {
				const openPath = targetTicker ? `${targetUrl}?ticker=${encodeURIComponent(targetTicker)}` : targetUrl;
				return clients.openWindow(openPath);
			}
		})
	);
});
// Pantauan Watchlist: maksimal 3 saham sebagai notifikasi di HP
(() => {
	const API = `${WORKER_URL}?push=pantau`;

	async function call(body = {}) {
		if (!('PushManager' in window)) throw new Error('Browser ini tidak mendukung notifikasi push.');
		if (await Notification.requestPermission() !== 'granted') throw new Error('Izin notifikasi ditolak.');
		await subscribeWebPush();
		const registration = await navigator.serviceWorker.ready;
		const subscription = await registration.pushManager.getSubscription();
		if (!subscription) throw new Error('Pendaftaran notifikasi gagal.');
		const res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint: subscription.endpoint, ...body }) });
		const data = await res.json();
		if (!res.ok) throw new Error(data.error);
		// Minta service worker memperbarui notifikasi sekarang juga
		if (body.action) registration.active.postMessage({ type: 'PANTAU_REFRESH' });
		return data.items;
	}

	const modal = document.createElement('div');
	modal.className = 'fixed inset-0 z-[100] hidden items-center justify-center bg-black/70 p-4';
	modal.setAttribute('role', 'dialog');
	modal.setAttribute('aria-modal', 'true');
	modal.setAttribute('aria-labelledby', 'pantauTitle');
	modal.innerHTML = `<div class="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-3xl border border-slate-700 bg-slate-900 text-slate-200 shadow-2xl">
		<header class="flex items-start justify-between gap-3 px-5 pt-5">
			<div>
				<h2 id="pantauTitle" class="text-lg font-bold leading-tight">Pantau watchlist</h2>
				<p class="mt-1 text-xs text-slate-400">Harga tiga saham pilihanmu di bilah notifikasi.</p>
			</div>
			<button type="button" data-close class="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-slate-800 focus-visible:ring-2 focus-visible:ring-emerald-400" aria-label="Tutup"><i class="fa-solid fa-xmark"></i></button>
		</header>
		<form class="m-5 flex gap-2 rounded-2xl border border-slate-700 bg-slate-950 p-1.5 focus-within:border-emerald-500">
			<input class="min-w-0 flex-1 bg-transparent px-3 text-base font-bold uppercase tracking-wide outline-none placeholder:text-xs placeholder:font-normal placeholder:normal-case placeholder:tracking-normal" maxlength="8" placeholder="Ketik kode saham, mis. BBCA" aria-label="Kode saham" autocomplete="off" required>
			<button class="rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-bold text-slate-950 active:scale-95 disabled:opacity-40">Pantau</button>
		</form>
		<ul class="space-y-2 px-5"></ul>
		<p class="px-5 py-4 text-xs text-slate-400" data-info role="status"></p>
	</div>`;
	document.body.append(modal);
	navigator.serviceWorker?.addEventListener('message', (event) => {
		if (event.data?.type !== 'OPEN_TICKER') return;
		modal.classList.add('hidden');
		modal.classList.remove('flex');
	});
	const list = modal.querySelector('ul');
	const info = modal.querySelector('[data-info]');
	const input = modal.querySelector('input');

	const compact = (n) => new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
	const textButton = (action, symbol, label, color) => `<button type="button" data-action="${action}" data-symbol="${symbol}" class="rounded-lg px-2 py-1.5 font-semibold ${color} hover:bg-slate-800 focus-visible:ring-2 focus-visible:ring-emerald-400">${label}</button>`;
	let current = [];

	function row({ s, until }) {
		const snoozed = until > Date.now();
		const quote = getCachedStockData(s);
		const up = (quote?.changePct || 0) >= 0;
		const tone = !quote ? 'border-l-slate-600' : up ? 'border-l-emerald-400' : 'border-l-rose-400';
		const price = quote
			? `<p class="text-xl font-bold tabular-nums">${quote.price.toLocaleString('id-ID')}</p><p class="text-xs font-semibold tabular-nums ${up ? 'text-emerald-400' : 'text-rose-400'}">${up ? '▲' : '▼'} ${Math.abs(quote.changePct).toFixed(2)}%</p>`
			: '<p class="text-xs text-slate-500">Memuat harga…</p>';
		const figure = (label, value) => `<div><dt class="text-[11px] text-slate-500">${label}</dt><dd class="text-sm font-semibold tabular-nums">${value}</dd></div>`;
		const status = snoozed ? `Ditunda sampai ${new Date(until).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}` : 'Notifikasi aktif';
		return `<li class="rounded-2xl border border-l-4 border-slate-800 ${tone} bg-slate-950/60 p-3">
			<div class="flex items-start justify-between gap-3">
				<div>
					<p class="text-xl font-bold tracking-wide">${s}</p>
					<p class="text-xs ${snoozed ? 'text-amber-400' : 'text-slate-400'}">${status}</p>
				</div>
				<div class="text-right">${price}</div>
			</div>
			${quote ? `<dl class="mt-3 grid grid-cols-3 gap-2">${figure('Valuasi', compact(quote.currentValuation))}${figure('Volume (lot)', compact(quote.currentVolume / 100))}${figure('Rasio volume', `${quote.volRatio.toFixed(1)}x`)}</dl>` : ''}
			<div class="mt-2 flex justify-end gap-1 text-xs">
				${textButton(snoozed ? 'resume' : 'snooze', s, snoozed ? 'Lanjutkan' : 'Tunda 1 jam', 'text-amber-400')}
				${textButton('remove', s, 'Hapus', 'text-rose-400')}
			</div>
		</li>`;
	}

	function draw() {
		const empty = '<li><button type="button" data-empty class="w-full rounded-2xl border border-dashed border-slate-700 py-4 text-xs text-slate-500 hover:border-emerald-500 hover:text-emerald-400 focus-visible:ring-2 focus-visible:ring-emerald-400">Slot kosong, ketuk untuk menambah saham</button></li>';
		list.innerHTML = current.map(row).join('') + empty.repeat(Math.max(0, 3 - current.length));
		info.textContent = current.length ? `${current.length} dari 3 slot terpakai. Notifikasi diperbarui sekitar tiap 5 menit saat jam bursa.` : 'Belum ada saham yang dipantau.';
		modal.querySelector('form button').disabled = current.length >= 3;
	}

	async function render(items) {
		current = items;
		draw();
		const missing = items.map(x => x.s).filter(symbol => !getCachedStockData(symbol));
		if (missing.length === 0) return;
		try {
			await fetchBatchRealtimeStockData(missing);
			draw();
		} catch (err) {
			console.warn('Harga pantauan gagal dimuat:', err);
		}
	}

	// Kirim perintah ke server lalu gambar ulang daftar; pesan gagal tampil di modal
	async function run(body) {
		info.textContent = 'Memproses…';
		try {
			render(await call(body));
			return true;
		} catch (err) {
			info.textContent = err.message;
		}
	}

	const toggle = (open) => {
		modal.classList.toggle('hidden', !open);
		modal.classList.toggle('flex', open);
		if (open) run();
	};

	modal.onclick = (e) => {
		if (e.target === modal || e.target.closest('[data-close]')) return toggle(false);
		if (e.target.closest('[data-empty]')) return input.focus();
		const button = e.target.closest('[data-action]');
		if (button) run({ action: button.dataset.action, symbol: button.dataset.symbol });
	};
	modal.querySelector('form').onsubmit = async (e) => {
		e.preventDefault();
		const symbol = input.value.trim().toUpperCase();
		if (!getAllCombinedTickers().includes(symbol)) {
			info.textContent = 'Kode saham tidak ada di daftar.';
			return;
		}
		if (await run({ action: 'add', symbol })) input.value = '';
	};

	document.addEventListener('keydown', (e) => {
		if (e.key === 'Escape') toggle(false);
	});

	// Tombol bulat melayang di sisi kanan, tengah layar
	const button = document.createElement('button');
	button.type = 'button';
	button.className = 'fixed right-3 top-1/2 z-50 grid h-12 w-12 -translate-y-1/2 place-items-center rounded-full bg-emerald-500 text-lg text-slate-950 shadow-lg shadow-black/40 transition active:scale-95';
	button.setAttribute('aria-label', 'Pantau Watchlist');
	button.title = 'Pantau Watchlist';
	button.innerHTML = '<i class="fa-solid fa-thumbtack"></i>';
	button.onclick = () => toggle(true);
	document.body.append(button);
})();

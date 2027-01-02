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
	modal.className = 'fixed inset-0 z-[100] hidden items-end justify-center bg-black/70 sm:items-center sm:p-4';
	modal.innerHTML = `<div class="w-full max-w-sm space-y-3 rounded-t-2xl border border-slate-700 bg-slate-900 p-4 text-slate-200 sm:rounded-2xl">
		<div class="flex items-center justify-between">
			<strong class="text-sm"><i class="fa-solid fa-thumbtack mr-2 text-emerald-400"></i>Pantau Watchlist</strong>
			<button type="button" data-close class="px-2" aria-label="Tutup"><i class="fa-solid fa-xmark"></i></button>
		</div>
		<form class="flex gap-2">
			<input class="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs uppercase outline-none focus:border-emerald-500" maxlength="8" placeholder="Kode saham, mis. BBCA" required>
			<button class="rounded-xl bg-emerald-500 px-3 py-2 text-xs font-bold text-slate-950">Pantau</button>
		</form>
		<ul class="space-y-2"></ul>
		<p class="text-[11px] text-slate-400" data-info></p>
	</div>`;
	document.body.append(modal);
	const list = modal.querySelector('ul');
	const info = modal.querySelector('[data-info]');
	const input = modal.querySelector('input');

	function render(items) {
		info.textContent = `${items.length}/3 saham. Diperbarui sekitar tiap 5 menit saat jam bursa.`;
		list.innerHTML = items.map(({ s, until }) => {
			const snoozed = until > Date.now();
			return `<li class="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs">
				<b>${s}</b>
				<span class="flex gap-3">
					<button type="button" data-action="${snoozed ? 'resume' : 'snooze'}" data-symbol="${s}" class="text-amber-400">${snoozed ? 'Lanjutkan' : 'Tunda 1 jam'}</button>
					<button type="button" data-action="remove" data-symbol="${s}" class="text-rose-400">Hapus</button>
				</span>
			</li>`;
		}).join('');
	}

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

	// Tombol di menu Navigasi, tepat di bawah Watchlist
	const anchor = document.querySelector('a[href$="/watchlist"]');
	const button = document.createElement('button');
	button.type = 'button';
	button.className = anchor ? `${anchor.className} w-full` : 'fixed bottom-24 left-3 z-50 rounded-full bg-slate-800 px-3 py-2 text-xs font-bold text-slate-200';
	button.innerHTML = '<span class="flex items-center gap-2.5"><i class="fa-solid fa-thumbtack w-4 text-center"></i><span>Pantau Watchlist</span></span>';
	button.onclick = () => toggle(true);
	if (anchor) anchor.after(button);
	else document.body.append(button);
})();

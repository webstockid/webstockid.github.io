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
	modal.innerHTML = `<div class="max-h-[85vh] w-full max-w-md space-y-4 overflow-y-auto rounded-3xl border border-slate-700 bg-slate-900 p-5 text-slate-200">
		<div class="flex items-center justify-between">
			<strong class="text-base"><i class="fa-solid fa-thumbtack mr-2 text-emerald-400"></i>Pantau Watchlist</strong>
			<button type="button" data-close class="px-2" aria-label="Tutup"><i class="fa-solid fa-xmark"></i></button>
		</div>
		<form class="flex gap-2">
			<input class="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm uppercase outline-none focus:border-emerald-500" maxlength="8" placeholder="Kode saham, mis. BBCA" required>
			<button class="rounded-xl bg-emerald-500 px-4 py-3 text-sm font-bold text-slate-950">Pantau</button>
		</form>
		<ul class="space-y-2"></ul>
		<p class="text-xs text-slate-400" data-info></p>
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

	function render(items) {
		info.textContent = `${items.length}/3 saham. Diperbarui sekitar tiap 5 menit saat jam bursa.`;
		list.innerHTML = items.map(({ s, until }) => {
			const snoozed = until > Date.now();
			return `<li class="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-sm">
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

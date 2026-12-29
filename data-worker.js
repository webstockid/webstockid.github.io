const WORKER_URL = 'https://stockid.accespy-mail.workers.dev';
const BATCH_SIZE = 15;			// Sesuai MAX_BATCH_SYMBOLS di Cloudflare Worker
const BATCH_DELAY_MS = 500;		// Maks 120 request/menit (batas server 150)
const TIMEOUT_MS = 15000;

// Detak pengingat dari worker: tidak mudah diperlambat saat tab di latar belakang
setInterval(() => self.postMessage({ status: 'tick' }), 30000);

self.addEventListener('message', async (e) => {
	const { tickers = [] } = e.data;
	for (let i = 0; i < tickers.length; i += BATCH_SIZE) {
		const batch = tickers.slice(i, i + BATCH_SIZE);
		const symbols = batch.map(t => `${t}.JK`).join(',');
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
		try {
			const res = await fetch(`${WORKER_URL}?symbols=${encodeURIComponent(symbols)}`, { signal: controller.signal });
			if (res.ok) {
				const { results = {}, times = {} } = await res.json();
				const items = batch
					.map(ticker => ({ ticker, rawData: results[`${ticker}.JK`] }))
					.filter(x => x.rawData && !x.rawData.error);
				items.forEach(x => { x.rawData.dataTime = times[`${x.ticker}.JK`]; });
				self.postMessage({ status: 'batch', items });
			}
		} catch (err) {
			// Batch gagal: dicoba lagi pada siklus berikutnya
		} finally {
			clearTimeout(timer);
		}
		await new Promise(r => setTimeout(r, BATCH_DELAY_MS));
	}
	self.postMessage({ status: 'done' });
});

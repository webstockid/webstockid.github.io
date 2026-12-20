self.addEventListener('message', async function(e) {
	const { tickers } = e.data;
	const WORKER_URL = 'https://stockid-api.accespy-mail.workers.dev';

	const BATCH_SIZE = 15;				// Sesuai batas MAX_BATCH_SYMBOLS di Cloudflare Worker
	const BATCH_DELAY_MS = 300;			// Jeda antar batch agar tidak membanjiri browser
	const REQUEST_TIMEOUT_MS = 6000;
	const SMALL_JOB_LIMIT = 30;			// Fallback darurat hanya untuk pekerjaan kecil (alert / saham aktif)

	// Komentar: Fetch dengan timeout; mengembalikan null jika gagal.
	const fetchWithTimeout = async (url) => {
		const controller = new AbortController();
		const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
		try {
			return await fetch(url, { signal: controller.signal });
		} catch (err) {
			return null;
		} finally {
			clearTimeout(timeoutId);
		}
	};

	// Komentar: Fallback darurat via AllOrigins jika Worker utama sedang bermasalah.
	const fetchEmergencyFallback = async (ticker) => {
		const yahooUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}.JK?interval=15m&range=5d`;
		const res = await fetchWithTimeout(`https://api.allorigins.win/get?url=${encodeURIComponent(yahooUrl)}`);
		if (!res || !res.ok) return null;
		try {
			const wrapper = await res.json();
			return JSON.parse(wrapper.contents);
		} catch (err) {
			return null;
		}
	};

	for (let i = 0; i < tickers.length; i += BATCH_SIZE) {
		const batch = tickers.slice(i, i + BATCH_SIZE);
		const symbols = batch.map(t => `${t}.JK`).join(',');

		let results = null;
		const res = await fetchWithTimeout(`${WORKER_URL}?symbols=${encodeURIComponent(symbols)}`);
		if (res && res.ok) {
			try {
				const payload = await res.json();
				results = payload && payload.results ? payload.results : null;
			} catch (err) {
				results = null;
			}
		}

		for (const ticker of batch) {
			const item = results ? results[`${ticker}.JK`] : null;
			if (item && !item.error) {
				self.postMessage({ status: 'success', ticker: ticker, rawData: item });
				continue;
			}

			if (tickers.length <= SMALL_JOB_LIMIT) {
				const fallbackData = await fetchEmergencyFallback(ticker);
				if (fallbackData) {
					self.postMessage({ status: 'success', ticker: ticker, rawData: fallbackData });
					continue;
				}
			}
			self.postMessage({ status: 'error', ticker: ticker, error: 'Data tidak tersedia' });
		}

		if (i + BATCH_SIZE < tickers.length) {
			await new Promise(resolve => setTimeout(resolve, BATCH_DELAY_MS));
		}
	}

	self.postMessage({ status: 'done' });
});
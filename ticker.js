// ==========================================
// 1. DAFTAR SAHAM REGULER (IDX WATCHLIST)
// ==========================================
const radarWatchlist = [
	"AALI", "ABBA", "ABMM", "ACES", "ACRO", "ACST", "ADCP", "ADES", "ADHI", "ADMF",
	"ADMR", "ADRO", "AGII", "AGRO", "AKPI", "AKRA", "ALDO", "ALII", "AMAG", "AMMN",
	"AMRT", "ANDA", "ANJT", "ANTM", "APLI", "APLN", "ARCI", "AREA", "ARNA", "ARTO",
	"ASBI", "ASDM", "ASGR", "ASII", "ASJT", "ASLC", "ASLI", "ASMI", "ASPR", "ASRI",
	"ASRM", "ASSA", "ATIC", "ATLA", "AUTO", "AVIA", "AWAN", "AXIO", "BABP", "BABY",
	"BACA", "BACH", "BAIK", "BAJA", "BALI", "BANK", "BAYU", "BBCA", "BBHI", "BBKP",
	"BBLD", "BBMD", "BBNI", "BBRI", "BBSI", "BBTN", "BBYB", "BCAP", "BDKR", "BDMN",
	"BELI", "BFIN", "BIPI", "BIRD", "BJBR", "BJTM", "BKSL", "BLES", "BLOG", "BMAS",
	"BMRI", "BMTR", "BNBA", "BNBR", "BNGA", "BNII", "BNLI", "BOAT", "BOBA", "BREN",
	"BRIS", "BRMS", "BRNA", "BRPT", "BRRC", "BSBK", "BSDE", "BSSR", "BTPN", "BUDI",
	"BUKA", "BUKK", "BULL", "BUMI", "BVIC", "BWPT", "BYAN", "CAMP", "CARE", "CARS",
	"CASA", "CASS", "CBDK", "CBRE", "CDIA", "CEKA", "CENT", "CFIN", "CGAS", "CHEK",
	"CHEM", "CHIP", "CINT", "CITA", "CLEO", "CLPI", "CMNP", "CMNT", "CMRY", "CNMA",
	"COAL", "COCO", "COIN", "CPIN", "CRSN", "CSAP", "CSRA", "CTBN", "CTRA", "CTTH",
	"CUAN", "CYBR", "DAAZ", "DART", "DATA", "DCII", "DEFI", "DEPO", "DEWA", "DFAM",
	"DGIK", "DGNS", "DGWG", "DIGI", "DILD", "DKHH", "DMAS", "DMND", "DNAR", "DNET",
	"DOID", "DOOH", "DOSS", "DPNS", "DPUM", "DRMA", "DSFI", "DSNG", "DSSA", "DUTI",
	"DVLA", "EAST", "ECII", "EKAD", "ELIT", "ELSA", "EMAS", "EMDE", "EMMI", "EMTK",
	"ENRG", "EPMT", "ERAA", "ERAL", "ESIP", "ESSA", "ESTA", "EURO", "EXCL", "FAPA",
	"FAST", "FASW", "FILM", "FISH", "FITT", "FLMC", "FMII", "FORE", "FORU", "FPNI",
	"FUTR", "GDST", "GDYR", "GEMA", "GEMS", "GGRM", "GIAA", "GJTL", "GMFI", "GOLF",
	"GOOD", "GOTO", "GRIA", "GRPM", "GTBO", "GTRA", "GTSI", "GULA", "GWSA", "GZCO",
	"HAIS", "HALO", "HATM", "HDFA", "HEAL", "HERO", "HEXA", "HGII", "HILL", "HITS",
	"HMSP", "HOKI", "HOMI", "HRTA", "HRUM", "HUMI", "HYGN", "IATA", "IBOS", "IBST",
	"ICBP", "ICON", "IDPR", "IFII", "IFSH", "IGAR", "IKAI", "IKBI", "IKPM", "IMAS",
	"IMJS", "IMPC", "INAF", "INAI", "INCF", "INCI", "INCO", "INDF", "INDO", "INDR",
	"INDS", "INDY", "INET", "INKP", "INPC", "INPP", "INRU", "INTP", "IOTF", "IPCC",
	"IPCM", "IPOL", "IPPE", "IPTV", "IRRA", "ISAT", "ISEA", "ISSP", "ITMA", "ITMG",
	"JARR", "JAST", "JECC", "JECX", "JELI", "JGPA", "JKON", "JMAS", "JPFA", "JRPT",
	"JSMR", "JSPT", "JTPE", "KAEF", "KAQI", "KBAG", "KBLI", "KBLM", "KBLV", "KDSI",
	"KEEN", "KEJU", "KIAS", "KICI", "KIJA", "KING", "KINO", "KKGI", "KLAS", "KLBF",
	"KMDS", "KMTR", "KOCI", "KOIN", "KOKA", "KONI", "KOPI", "KOTA", "KPIG", "KRAS",
	"KRYA", "KSIX", "LABS", "LAJU", "LEAD", "LIFE", "LINK", "LIVE", "LMAX", "LPCK",
	"LPGI", "LPIN", "LPKR", "LPLI", "LPPF", "LSIP", "LTLS", "LUCK", "MAHA", "MAIN",
	"MANG", "MAPA", "MAPB", "MAPI", "MARK", "MAXI", "MAYA", "MBAP", "MBMA", "MBSS",
	"MBTO", "MCAS", "MCOL", "MCOR", "MDIA", "MDKA", "MDKI", "MDLA", "MEDC", "MEGA",
	"MENN", "MERI", "MERK", "MGLV", "MHKI", "MICE", "MIDI", "MIKA", "MINA", "MINE",
	"MKPI", "MLBI", "MLIA", "MLPT", "MMIX", "MNCN", "MPMX", "MPPA", "MPXL", "MRAT",
	"MREI", "MSIN", "MSJA", "MSKY", "MSTI", "MTDL", "MTEL", "MTLA", "MTSM", "MUTU",
	"MYOH", "MYOR", "NAIK", "NANO", "NASI", "NCKL", "NELY", "NETV", "NFCX", "NICE",
	"NICK", "NICL", "NIKL", "NINE", "NISP", "NOBU", "NRCA", "NSSS", "NTBK", "OASA",
	"OBAT", "OBMD", "OILS", "OKAS", "OLIV", "OMRE", "OPMS", "PACK", "PADA", "PALM",
	"PAMG", "PANI", "PANR", "PANS", "PART", "PBID", "PBRX", "PBSA", "PCAR", "PDES",
	"PEGE", "PEHA", "PEVE", "PGAS", "PGEO", "PGJO", "PGUN", "PIPA", "PJAA", "PJHB",
	"PKPK", "PLIN", "PMMP", "PMUI", "PNBN", "PNBS", "PNIN", "PNLF", "PNSE", "POLU",
	"POOL", "PORT", "POWR", "PPGL", "PPRE", "PPRI", "PRAY", "PRDA", "PRDL", "PRIM",
	"PSAB", "PSAT", "PSDN", "PSGO", "PSSI", "PTBA", "PTDU", "PTIS", "PTMP", "PTPP",
	"PTPS", "PTPW", "PTRO", "PTSN", "PUDP", "PWON", "PYFA", "PZZA", "RAAM", "RAFI",
	"RAJA", "RALS", "RANS", "RATU", "RBMS", "RCCC", "RDTX", "REAL", "RELF", "RELI",
	"RGAS", "RICY", "RIGS", "RISE", "RLCO", "RMKE", "RMKO", "ROCK", "RODA", "RONY",
	"ROTI", "RSCH", "SAFE", "SAGE", "SAME", "SAMF", "SAPX", "SBMA", "SCCO", "SCMA",
	"SCNP", "SDPC", "SDRA", "SEMA", "SFAN", "SGER", "SGRO", "SHID", "SICO", "SIDO",
	"SILO", "SIMP", "SINK", "SIPD", "SKBM", "SKLT", "SKRN", "SLIS", "SMAR", "SMBR",
	"SMCB", "SMDM", "SMDR", "SMGA", "SMGR", "SMIL", "SMKL", "SMKM", "SMLE", "SMMA",
	"SMRA", "SMSM", "SNLK", "SOFA", "SOHO", "SOLA", "SONA", "SPMA", "SPTO", "SQMI",
	"SRSN", "SRTG", "SSIA", "SSMS", "SSTM", "STAA", "STAR", "STRK", "STTP", "SUPA",
	"SUPR", "SURE", "SURI", "SWAT", "SWID", "TALF", "TAPG", "TBIG", "TBLA", "TCID",
	"TCPI", "TEBE", "TECH", "TFCO", "TGRA", "TGUK", "TIFA", "TINS", "TIRA", "TKIM",
	"TLDN", "TLKM", "TMAS", "TMPO", "TNCA", "TOBA", "TOOL", "TOTO", "TOWR", "TPIA",
	"TPMA", "TRGU", "TRIM", "TRIN", "TRIS", "TRON", "TRST", "TRUE", "TRUK", "TSPC",
	"TUGU", "TYRE", "UANG", "UCID", "ULTJ", "UNIC", "UNTR", "UNVR", "URBN", "UVCR",
	"VAST", "VERN", "VISI", "VKTR", "VRNA", "VTNY", "WBSA", "WEGE", "WEHA", "WIDI",
	"WIFI", "WIIM", "WIKA", "WINE", "WINR", "WINS", "WIRG", "WMUU", "WOOD", "WSBP",
	"WTON", "YOII", "YPAS", "YULE", "YUPI", "ZATA", "ZBRA", "ZONE", "ZYRX"
];

// ==========================================
// 2. DAFTAR SAHAM WARAN BEI (-W / -W2)
// ==========================================
const warrantWatchlist = [
	"ACRO-W", "ADCP-W", "ALII-W", "ANDA-W", "AREA-W", "ASLI-W", "ATLA-W", "AWAN-W", "BABY-W", "BAIK-W",
	"BANK-W", "BBHI-W", "BBKP-W", "BCAP-W", "BDKR-W", "BIPI-W", "BLES-W", "BNBR-W", "BOAT-W", "BRMS-W",
	"BRNA-W", "BSBK-W", "BUMI-W", "CARE-W", "CBRE-W", "CGAS-W", "CHEM-W", "CHIP-W", "COAL-W", "COCO-W",
	"CRSN-W", "CSIS-W", "CUAN-W", "CYBR-W", "DATA-W", "DEWA-W", "DOOH-W", "DOSS-W", "DRMA-W", "ELIT-W",
	"ENRG-W", "ESIP-W", "ESTA-W", "EURO-W", "FUTR-W", "GOLF-W", "GOTO-W", "GRIA-W", "GRPM-W", "GTRA-W",
	"GTSI-W", "HAIS-W", "HALO-W", "HATM-W", "HILL-W", "HOMI-W", "HUMI-W", "HYGN-W", "IATA-W", "IBOS-W",
	"IKPM-W", "INET-W", "INET-W2", "IPPE-W", "JARR-W", "KBAG-W", "KING-W", "KLAS-W", "KOCI-W", "KOKA-W",
	"KOTA-W", "KPIG-W", "KRYA-W", "LABS-W", "LAJU-W", "LEAD-W", "LIVE-W", "LMAX-W", "MAHA-W", "MANG-W",
	"MAXI-W", "MENN-W", "MHKI-W", "MINA-W", "MMIX-W", "MPXL-W", "MSJA-W", "MSTI-W", "MUTU-W", "NANO-W",
	"NASI-W", "NETV-W", "NICE-W", "NICL-W", "NINE-W", "NSSS-W", "NTBK-W", "OASA-W", "OLIV-W", "PACK-W",
	"PADA-W", "PANI-W", "PEGE-W", "PEVE-W", "PIPA-W", "PMMP-W", "PNBS-W", "PPGL-W", "PPRI-W", "PTMP-W",
	"PTPS-W", "RAAM-W", "RAFI-W", "REAL-W", "RELF-W", "RGAS-W", "RMKO-W", "RONY-W", "RSCH-W", "SAGE-W",
	"SBMA-W", "SEMA-W", "SICO-W", "SLIS-W", "SMGA-W", "SMIL-W", "SMKM-W", "SMLE-W", "SOLA-W", "STRK-W",
	"SURI-W", "SWID-W", "TGUK-W", "TOOL-W", "TRGU-W", "TRIN-W", "TRON-W", "TRUE-W", "TYRE-W", "UVCR-W",
	"VAST-W", "VISI-W", "VKTR-W", "VTNY-W", "WIDI-W", "WIFI-W", "WINE-W", "WINR-W", "WIRG-W", "ZATA-W"
];

// ==========================================
// 3. NORMALISASI SIMBOL & HELPER SAHAM WARAN
// ==========================================
function normalizeTickerSymbol(ticker) {
	if (!ticker || typeof ticker !== 'string') return '';
	let clean = ticker.trim().toUpperCase().replace(/\.JK$/i, '').replace(/^IDX:/i, '');
	// Ubah format 5+ karakter tanpa strip (misal: BSBKW -> BSBK-W) sesuai standar BEI & Yahoo Finance
	if (/^[A-Z]{4}W\d*$/i.test(clean)) {
		clean = clean.replace(/^([A-Z]{4})(W\d*)$/i, '$1-$2');
	}
	return clean;
}

function isWarrantTicker(ticker) {
	const clean = normalizeTickerSymbol(ticker);
	return /^[A-Z]{4}-W\d*$/i.test(clean);
}

function getParentTicker(ticker) {
	const clean = normalizeTickerSymbol(ticker);
	return isWarrantTicker(clean) ? clean.replace(/-W\d*$/i, '') : clean;
}

function toYahooTickerSymbol(ticker) {
	const clean = normalizeTickerSymbol(ticker);
	return clean ? `${clean}.JK` : '';
}

function toTradingViewSymbol(ticker) {
	const clean = normalizeTickerSymbol(ticker);
	if (!clean) return '';
	// TradingView IDX menggunakan format tanpa strip untuk waran (contoh: IDX:BSBKW)
	return isWarrantTicker(clean) ? `IDX:${clean.replace(/-/g, '')}` : `IDX:${clean}`;
}

const uniqueRadarWatchlist = [
	...new Set(radarWatchlist.map(normalizeTickerSymbol).filter(Boolean))
];

const uniqueWarrantWatchlist = [
	...new Set(warrantWatchlist.map(normalizeTickerSymbol).filter(Boolean))
];

// Mengambil daftar waran aktif milik satu saham induk (contoh: "FREN" -> ["FREN-W", "FREN-W2"])
function getWarrantsByParent(parentTicker) {
	const parent = getParentTicker(parentTicker);
	if (!parent) return [];
	return uniqueWarrantWatchlist.filter(w => getParentTicker(w) === parent);
}

// Mengecek apakah saham induk memiliki seri waran yang terdaftar
function hasWarrant(ticker) {
	return getWarrantsByParent(ticker).length > 0;
}

// ==========================================
// 4. KONEKTOR WATCHLIST UNTUK APP.JS
// ==========================================
function getAllCombinedTickers() {
	const sources = [
		typeof uniqueRadarWatchlist !== 'undefined' ? uniqueRadarWatchlist : null,
		typeof radarWatchlist !== 'undefined' ? radarWatchlist : null,
		typeof uniqueWarrantWatchlist !== 'undefined' ? uniqueWarrantWatchlist : null,
		typeof warrantWatchlist !== 'undefined' ? warrantWatchlist : null,
		typeof waranWatchlist !== 'undefined' ? waranWatchlist : null,
		typeof uniqueWaranWatchlist !== 'undefined' ? uniqueWaranWatchlist : null,
		typeof watchlistWaran !== 'undefined' ? watchlistWaran : null,
		typeof warrantTickers !== 'undefined' ? warrantTickers : null,
		typeof warrantList !== 'undefined' ? warrantList : null,
		typeof daftarWaran !== 'undefined' ? daftarWaran : null,
		typeof daftarSahamWaran !== 'undefined' ? daftarSahamWaran : null,
		typeof sahamWaran !== 'undefined' ? sahamWaran : null,
		typeof idxWarrants !== 'undefined' ? idxWarrants : null,
		typeof allTickers !== 'undefined' ? allTickers : null
	];

	const merged = new Set();
	sources.forEach(list => {
		if (Array.isArray(list)) {
			list.forEach(item => {
				const norm = normalizeTickerSymbol(item);
				if (norm) merged.add(norm);
			});
		}
	});
	return Array.from(merged);
}

function getRegularStockTickers() {
	return getAllCombinedTickers().filter(t => !isWarrantTicker(t));
}

function getWarrantStockTickers() {
	return getAllCombinedTickers().filter(t => isWarrantTicker(t));
}
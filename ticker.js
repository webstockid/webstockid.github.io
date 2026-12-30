// ==========================================
// 1. DAFTAR SAHAM REGULER (IDX WATCHLIST)
// ==========================================
const radarWatchlist = [
	"AADI", "AALI", "ABBA", "ABMM", "ACES", "ACRO", "ACST", "ADCP", "ADES", "ADHI",
	"ADMF", "ADMR", "ADRO", "AGAR", "AGII", "AGRO", "AGRS", "AISA", "AKPI", "AKRA",
	"ALDO", "ALII", "AMAG", "AMAN", "AMAR", "AMIN", "AMMN", "AMOR", "AMRT", "ANDA",
	"ANDI", "ANJT", "ANTM", "APIC", "APLI", "APLN", "ARCI", "AREA", "ARKA", "ARKO",
	"ARMY", "ARNA", "ARTO", "ASBI", "ASDM", "ASGR", "ASHA", "ASII", "ASJT", "ASLC",
	"ASLI", "ASMI", "ASPI", "ASPR", "ASRI", "ASRM", "ASSA", "ATAP", "ATIC", "ATLA",
	"AUTO", "AVIA", "AWAN", "AXIO", "AYAM", "AYLS", "BABP", "BABY", "BACA", "BACH",
	"BAIK", "BAJA", "BALI", "BANK", "BAPI", "BATR", "BAUT", "BAYU", "BBCA", "BBHI",
	"BBKP", "BBLD", "BBMD", "BBNI", "BBRI", "BBSI", "BBSS", "BBTN", "BBYB", "BCAP",
	"BDKR", "BDMN", "BEBS", "BEEF", "BEER", "BELI", "BELL", "BESS", "BEST", "BFIN",
	"BGTG", "BHAT", "BHIT", "BIKE", "BINA", "BINO", "BIPI", "BIRD", "BISI", "BJBR",
	"BJTM", "BKSL", "BLES", "BLOG", "BLUE", "BMAS", "BMHS", "BMRI", "BMTR", "BNBA",
	"BNBR", "BNGA", "BNII", "BNLI", "BOAT", "BOBA", "BOGA", "BOLA", "BOLT", "BOSS",
	"BPII", "BPTR", "BREN", "BRIS", "BRMS", "BRNA", "BRPT", "BRRC", "BSBK", "BSDE",
	"BSIM", "BSML", "BSSR", "BTPN", "BTPS", "BUAH", "BUAT", "BUDI", "BUKA", "BUKK",
	"BULL", "BUMI", "BVIC", "BWPT", "BYAN", "CAKK", "CAMP", "CARE", "CARS", "CASA",
	"CASS", "CBDK", "CBMF", "CBPE", "CBRE", "CBUT", "CCSI", "CDIA", "CEKA", "CENT",
	"CFIN", "CGAS", "CHEK", "CHEM", "CHIP", "CINT", "CITA", "CITY", "CLAY", "CLEO",
	"CLPI", "CMNP", "CMNT", "CMRY", "CNMA", "COAL", "COCO", "COIN", "CPIN", "CPRI",
	"CRAB", "CRSN", "CSAP", "CSIS", "CSMI", "CSRA", "CTBN", "CTRA", "CTTH", "CUAN",
	"CYBR", "DAAZ", "DADA", "DART", "DATA", "DAYA", "DCII", "DEFI", "DEPO", "DEWA",
	"DEWI", "DFAM", "DGIK", "DGNS", "DGWG", "DIGI", "DILD", "DIVA", "DKFT", "DKHH",
	"DMAS", "DMMX", "DMND", "DNAR", "DNET", "DOID", "DOOH", "DOSS", "DPNS", "DPUM",
	"DRMA", "DSFI", "DSNG", "DSSA", "DUTI", "DVLA", "DWGL", "EAST", "ECII", "EKAD",
	"ELIT", "ELPI", "ELSA", "EMAS", "EMDE", "EMMI", "EMTK", "ENAK", "ENRG", "ENZO",
	"EPAC", "EPMT", "ERAA", "ERAL", "ESIP", "ESSA", "ESTA", "EURO", "EXCL", "FAPA",
	"FAST", "FASW", "FILM", "FIRE", "FISH", "FITT", "FLMC", "FMII", "FOLK", "FORE",
	"FORU", "FPNI", "FUJI", "FUTR", "FWCT", "GDST", "GDYR", "GEMA", "GEMS", "GGRM",
	"GGRP", "GHON", "GIAA", "GJTL", "GLVA", "GMFI", "GOLF", "GOOD", "GOTO", "GPSO",
	"GRIA", "GRPH", "GRPM", "GTBO", "GTRA", "GTSI", "GULA", "GUNA", "GWSA", "GZCO",
	"HAIS", "HALO", "HATM", "HDFA", "HDIT", "HEAL", "HELI", "HERO", "HEXA", "HGII",
	"HILL", "HITS", "HMSP", "HOKI", "HOMI", "HOPE", "HRME", "HRTA", "HRUM", "HUMI",
	"HYGN", "IATA", "IBOS", "IBST", "ICBP", "ICON", "IDPR", "IFII", "IFSH", "IGAR",
	"IKAI", "IKAN", "IKBI", "IKPM", "IMAS", "IMJS", "IMPC", "INAF", "INAI", "INCF",
	"INCI", "INCO", "INDF", "INDO", "INDR", "INDS", "INDY", "INET", "INKP", "INOV",
	"INPC", "INPP", "INRU", "INTP", "IOTF", "IPCC", "IPCM", "IPOL", "IPPE", "IPTV",
	"IRRA", "IRSX", "ISAT", "ISEA", "ISSP", "ITIC", "ITMA", "ITMG", "JARR", "JAST",
	"JATI", "JAYA", "JECC", "JECX", "JELI", "JGLE", "JGPA", "JKON", "JMAS", "JPFA",
	"JRPT", "JSMR", "JSPT", "JTPE", "KAEF", "KAQI", "KBAG", "KBLI", "KBLM", "KBLV",
	"KDSI", "KDTN", "KEEN", "KEJU", "KETR", "KIAS", "KICI", "KIJA", "KING", "KINO",
	"KIOS", "KJEN", "KKES", "KKGI", "KLAS", "KLBF", "KMDS", "KMTR", "KOCI", "KOIN",
	"KOKA", "KONI", "KOPI", "KOTA", "KPIG", "KRAS", "KRYA", "KSIX", "KUAS", "LABA",
	"LABS", "LAJU", "LAND", "LCKM", "LEAD", "LIFE", "LINK", "LIVE", "LMAX", "LPCK",
	"LPGI", "LPIN", "LPKR", "LPLI", "LPPF", "LSIP", "LTLS", "LUCK", "MAHA", "MAIN",
	"MANG", "MAPA", "MAPB", "MAPI", "MARK", "MASB", "MAXI", "MAYA", "MBAP", "MBMA",
	"MBSS", "MBTO", "MCAS", "MCOL", "MCOR", "MDIA", "MDIY", "MDKA", "MDKI", "MDLA",
	"MEDC", "MEDS", "MEGA", "MENN", "MERI", "MERK", "MGLV", "MGNA", "MGRO", "MHKI",
	"MICE", "MIDI", "MIKA", "MINA", "MINE", "MKAP", "MKNT", "MKPI", "MKTR", "MLBI",
	"MLIA", "MLPL", "MLPT", "MMIX", "MMLP", "MNCN", "MOLI", "MORA", "MPIX", "MPMX",
	"MPOW", "MPPA", "MPRO", "MPXL", "MRAT", "MREI", "MSIN", "MSJA", "MSKY", "MSTI",
	"MTDL", "MTEL", "MTLA", "MTMH", "MTPS", "MTSM", "MTWI", "MUTU", "MYOH", "MYOR",
	"NAIK", "NANO", "NASA", "NASI", "NATO", "NCKL", "NELY", "NEST", "NETV", "NFCX",
	"NICE", "NICK", "NICL", "NIKL", "NINE", "NISP", "NOBU", "NPGF", "NRCA", "NSSS",
	"NTBK", "NUSA", "NZIA", "OASA", "OBAT", "OBMD", "OILS", "OKAS", "OLIV", "OMED",
	"OMRE", "OPMS", "PACK", "PADA", "PALM", "PAMG", "PANI", "PANR", "PANS", "PART",
	"PBID", "PBRX", "PBSA", "PCAR", "PDES", "PDPP", "PEGE", "PEHA", "PEVE", "PGAS",
	"PGEO", "PGJO", "PGUN", "PIPA", "PJAA", "PJHB", "PKPK", "PLIN", "PMJS", "PMMP",
	"PMUI", "PNBN", "PNBS", "PNGO", "PNIN", "PNLF", "PNSE", "POLA", "POLI", "POLL",
	"POLU", "POOL", "PORT", "POSA", "POWR", "PPGL", "PPRE", "PPRI", "PPRO", "PRAY",
	"PRDA", "PRDL", "PRIM", "PSAB", "PSAT", "PSDN", "PSGO", "PSSI", "PTBA", "PTDU",
	"PTIS", "PTMP", "PTMR", "PTPP", "PTPS", "PTPW", "PTRO", "PTSN", "PUDP", "PURA",
	"PURI", "PWON", "PYFA", "PZZA", "RAAM", "RAFI", "RAJA", "RALS", "RANS", "RATU",
	"RBMS", "RCCC", "RDTX", "REAL", "RELF", "RELI", "RGAS", "RICY", "RIGS", "RISE",
	"RLCO", "RMKE", "RMKO", "ROCK", "RODA", "RONY", "ROTI", "RSCH", "RSGK", "SAFE",
	"SAGE", "SAME", "SAMF", "SAPX", "SATU", "SBMA", "SCCO", "SCMA", "SCNP", "SDPC",
	"SDRA", "SEMA", "SFAN", "SGER", "SGRO", "SHID", "SHIP", "SICO", "SIDO", "SILO",
	"SIMP", "SINI", "SINK", "SIPD", "SKBM", "SKLT", "SKRN", "SLIS", "SMAR", "SMBR",
	"SMCB", "SMDM", "SMDR", "SMGA", "SMGR", "SMIL", "SMKL", "SMKM", "SMLE", "SMMA",
	"SMRA", "SMSM", "SNLK", "SOCI", "SOFA", "SOHO", "SOLA", "SONA", "SOSS", "SOTS",
	"SPMA", "SPTO", "SQMI", "SRSN", "SRTG", "SSIA", "SSMS", "SSTM", "STAA", "STAR",
	"STRK", "STTP", "SUNI", "SUPA", "SUPR", "SURE", "SURI", "SWAT", "SWID", "TALF",
	"TAMA", "TAMU", "TAPG", "TARA", "TAYS", "TBIG", "TBLA", "TCID", "TCPI", "TEBE",
	"TECH", "TFAS", "TFCO", "TGRA", "TGUK", "TIFA", "TINS", "TIRA", "TKIM", "TLDN",
	"TLKM", "TMAS", "TMPO", "TNCA", "TOBA", "TOOL", "TOSK", "TOTL", "TOTO", "TOWR",
	"TPIA", "TPMA", "TRGU", "TRIM", "TRIN", "TRIS", "TRJA", "TRON", "TRST", "TRUE",
	"TRUK", "TSPC", "TUGU", "TYRE", "UANG", "UCID", "UFOE", "ULTJ", "UNIC", "UNIQ",
	"UNTD", "UNTR", "UNVR", "URBN", "UVCR", "VAST", "VERN", "VICI", "VICO", "VINS",
	"VISI", "VKTR", "VRNA", "VTNY", "WBSA", "WEGE", "WEHA", "WIDI", "WIFI", "WIIM",
	"WIKA", "WINE", "WINR", "WINS", "WIRG", "WMPP", "WMUU", "WOOD", "WOWS", "WSBP",
	"WTON", "YELO", "YOII", "YPAS", "YULE", "YUPI", "ZATA", "ZBRA", "ZONE", "ZYRX"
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
/** A national team's flag from its three-letter code (IOC / FIH style, as
 *  hockey and badminton feeds give it), as an image URL - or null when the
 *  code isn't a country we know. Images, not emoji: Windows shows emoji
 *  flags as two letters. */
const ISO = {
  AFG: 'af', ALB: 'al', ALG: 'dz', AND: 'ad', ANG: 'ao', ARG: 'ar', ARM: 'am', AUS: 'au', AUT: 'at', AZE: 'az',
  BAH: 'bs', BAN: 'bd', BAR: 'bb', BDI: 'bi', BEL: 'be', BLR: 'by', BOL: 'bo', BOT: 'bw', BRA: 'br', BRN: 'bh',
  BRU: 'bn', BUL: 'bg', CAM: 'kh', CAN: 'ca', CHI: 'cl', CHN: 'cn', CIV: 'ci', CMR: 'cm', COL: 'co', CRC: 'cr',
  CRO: 'hr', CUB: 'cu', CYP: 'cy', CZE: 'cz', DEN: 'dk', DOM: 'do', ECU: 'ec', EGY: 'eg', ESA: 'sv', ESP: 'es',
  EST: 'ee', ETH: 'et', FIJ: 'fj', FIN: 'fi', FRA: 'fr', GAB: 'ga', GBR: 'gb', GEO: 'ge', GER: 'de', GHA: 'gh',
  GRE: 'gr', GUA: 'gt', GUY: 'gy', HKG: 'hk', HON: 'hn', HUN: 'hu', INA: 'id', IND: 'in', IRI: 'ir', IRL: 'ie',
  IRQ: 'iq', ISL: 'is', ISR: 'il', ITA: 'it', JAM: 'jm', JOR: 'jo', JPN: 'jp', KAZ: 'kz', KEN: 'ke', KGZ: 'kg',
  KOR: 'kr', KSA: 'sa', KUW: 'kw', LAT: 'lv', LBN: 'lb', LTU: 'lt', LUX: 'lu', MAC: 'mo', MAD: 'mg', MAR: 'ma',
  MAS: 'my', MDA: 'md', MEX: 'mx', MGL: 'mn', MKD: 'mk', MLT: 'mt', MNE: 'me', MON: 'mc', MOZ: 'mz', MRI: 'mu',
  MYA: 'mm', NAM: 'na', NCA: 'ni', NED: 'nl', NEP: 'np', NGR: 'ng', NOR: 'no', NZL: 'nz', OMA: 'om', PAK: 'pk',
  PAN: 'pa', PAR: 'py', PER: 'pe', PHI: 'ph', PNG: 'pg', POL: 'pl', POR: 'pt', PRK: 'kp', PUR: 'pr', QAT: 'qa',
  ROU: 'ro', RSA: 'za', RUS: 'ru', RWA: 'rw', SAM: 'ws', SEN: 'sn', SGP: 'sg', SLO: 'si', SRB: 'rs', SRI: 'lk',
  SUI: 'ch', SVK: 'sk', SWE: 'se', SYR: 'sy', TAN: 'tz', THA: 'th', TJK: 'tj', TPE: 'tw', TTO: 'tt', TUN: 'tn',
  TUR: 'tr', UAE: 'ae', UGA: 'ug', UKR: 'ua', URU: 'uy', USA: 'us', UZB: 'uz', VAN: 'vu', VEN: 've', VIE: 'vn',
  ZAM: 'zm', ZIM: 'zw',
  // the home nations play hockey on their own
  ENG: 'gb-eng', SCO: 'gb-sct', WAL: 'gb-wls',
}
// When a feed gives only the name
const BY_NAME = { 'great britain': 'GBR', england: 'ENG', scotland: 'SCO', wales: 'WAL', netherlands: 'NED',
  belgium: 'BEL', germany: 'GER', spain: 'ESP', argentina: 'ARG', australia: 'AUS', india: 'IND', 'new zealand': 'NZL',
  ireland: 'IRL', france: 'FRA', china: 'CHN', japan: 'JPN', korea: 'KOR', 'south africa': 'RSA', pakistan: 'PAK',
  malaysia: 'MAS', canada: 'CAN', 'united states': 'USA', usa: 'USA', chile: 'CHI', italy: 'ITA', austria: 'AUT' }

export function flagUrl(code, name) {
  const c = (code || BY_NAME[(name || '').trim().toLowerCase()] || '').toUpperCase()
  const iso = ISO[c]
  return iso ? `https://flagcdn.com/w80/${iso}.png` : null
}

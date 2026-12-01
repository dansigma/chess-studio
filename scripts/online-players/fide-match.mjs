// Copied from src/lib/live/federation.ts so standalone Node scripts run without TS path aliases.
export const FIDE_TO_ISO = Object.freeze({
  AFG: "af",
  AHO: "cw",
  ALB: "al",
  ALG: "dz",
  AND: "ad",
  ANG: "ao",
  ANT: "ag",
  ARG: "ar",
  ARM: "am",
  ARU: "aw",
  AUS: "au",
  AUT: "at",
  AZE: "az",
  BAH: "bs",
  BAN: "bd",
  BAR: "bb",
  BDI: "bi",
  BEL: "be",
  BER: "bm",
  BHU: "bt",
  BIH: "ba",
  BIZ: "bz",
  BLR: "by",
  BOL: "bo",
  BOT: "bw",
  BRA: "br",
  BRN: "bh",
  BRU: "bn",
  BUL: "bg",
  BUR: "bf",
  CAF: "cf",
  CAM: "kh",
  CAN: "ca",
  CAY: "ky",
  CGO: "cg",
  CHA: "td",
  CHI: "cl",
  CHN: "cn",
  CIV: "ci",
  CMR: "cm",
  COD: "cd",
  COL: "co",
  COM: "km",
  CPV: "cv",
  CRC: "cr",
  CRO: "hr",
  CUB: "cu",
  CUR: "cw",
  CYP: "cy",
  CZE: "cz",
  DEN: "dk",
  DJI: "dj",
  DMA: "dm",
  DOM: "do",
  ECU: "ec",
  EGY: "eg",
  ENG: "gb-eng",
  ERI: "er",
  ESA: "sv",
  ESP: "es",
  EST: "ee",
  ETH: "et",
  FAI: "fo",
  FIJ: "fj",
  FIN: "fi",
  FRA: "fr",
  GAB: "ga",
  GAM: "gm",
  GCI: "gg",
  GEO: "ge",
  GEQ: "gq",
  GER: "de",
  GHA: "gh",
  GRE: "gr",
  GRL: "gl",
  GRN: "gd",
  GUA: "gt",
  GUI: "gn",
  GUM: "gu",
  GUY: "gy",
  HAI: "ht",
  HKG: "hk",
  HON: "hn",
  HUN: "hu",
  INA: "id",
  IND: "in",
  IOM: "im",
  IRI: "ir",
  IRL: "ie",
  IRQ: "iq",
  ISL: "is",
  ISR: "il",
  ISV: "vi",
  ITA: "it",
  IVB: "vg",
  JAM: "jm",
  JCI: "je",
  JOR: "jo",
  JPN: "jp",
  KAZ: "kz",
  KEN: "ke",
  KGZ: "kg",
  KIR: "ki",
  KOR: "kr",
  KOS: "xk",
  KSA: "sa",
  KUW: "kw",
  LAO: "la",
  LAT: "lv",
  LBA: "ly",
  LBN: "lb",
  LBR: "lr",
  LCA: "lc",
  LES: "ls",
  LIE: "li",
  LTU: "lt",
  LUX: "lu",
  MAC: "mo",
  MAD: "mg",
  MAR: "ma",
  MAS: "my",
  MAW: "mw",
  MDA: "md",
  MDV: "mv",
  MEX: "mx",
  MGL: "mn",
  MHL: "mh",
  MKD: "mk",
  MLI: "ml",
  MLT: "mt",
  MNC: "mc",
  MNE: "me",
  MOZ: "mz",
  MRI: "mu",
  MTN: "mr",
  MYA: "mm",
  NAM: "na",
  NCA: "ni",
  NCL: "nc",
  NED: "nl",
  NEP: "np",
  NGR: "ng",
  NIG: "ne",
  NOR: "no",
  NRU: "nr",
  NZL: "nz",
  OMA: "om",
  PAK: "pk",
  PAN: "pa",
  PAR: "py",
  PER: "pe",
  PHI: "ph",
  PLE: "ps",
  PLW: "pw",
  PNG: "pg",
  POL: "pl",
  POR: "pt",
  PUR: "pr",
  QAT: "qa",
  ROU: "ro",
  RSA: "za",
  RUS: "ru",
  RWA: "rw",
  SCO: "gb-sct",
  SEN: "sn",
  SEY: "sc",
  SGP: "sg",
  SKN: "kn",
  SLE: "sl",
  SLO: "si",
  SMR: "sm",
  SOL: "sb",
  SOM: "so",
  SRB: "rs",
  SRI: "lk",
  SSD: "ss",
  STP: "st",
  SUD: "sd",
  SUI: "ch",
  SUR: "sr",
  SVK: "sk",
  SWE: "se",
  SWZ: "sz",
  SYR: "sy",
  TAN: "tz",
  TGA: "to",
  THA: "th",
  TJK: "tj",
  TKM: "tm",
  TLS: "tl",
  TOG: "tg",
  TPE: "tw",
  TTO: "tt",
  TUN: "tn",
  TUR: "tr",
  UAE: "ae",
  UGA: "ug",
  UKR: "ua",
  URU: "uy",
  USA: "us",
  UZB: "uz",
  VAN: "vu",
  VEN: "ve",
  VIE: "vn",
  VIN: "vc",
  WLS: "gb-wls",
  YEM: "ye",
  ZAM: "zm",
  ZIM: "zw",
});

// Chess.com uses private-use codes for the UK home nations; FIDE has ENG/SCO/WLS.
const CHESSCOM_COUNTRY_ALIASES = Object.freeze({ XE: "GB-ENG", XS: "GB-SCT", XW: "GB-WLS" });

export function chesscomCountryToIso(country) {
  if (typeof country !== "string") return "";
  const code = country.trim().toUpperCase();
  return CHESSCOM_COUNTRY_ALIASES[code] ?? code;
}

export const FIDE_TITLES = new Set(["GM", "IM", "FM", "CM", "WGM", "WIM", "WFM", "WCM"]);
export const NATIONAL_TITLES = new Set(["NM", "WNM"]);
export const NATIONAL_TITLE_FEDERATIONS = ["BRA"];
const NATIONAL_TITLE_FEDERATION_SET = new Set(NATIONAL_TITLE_FEDERATIONS);

export function fideFedToIsoUpper(fed) {
  if (typeof fed !== "string") return null;
  const code = fed.trim().toUpperCase();
  if (!Object.hasOwn(FIDE_TO_ISO, code)) return null;
  return FIDE_TO_ISO[code].toUpperCase();
}

export function isoToFideFederations(isoCountry) {
  if (typeof isoCountry !== "string") return [];
  const target = isoCountry.trim().toUpperCase();
  const result = [];
  for (const [fed, iso] of Object.entries(FIDE_TO_ISO)) {
    if (iso.toUpperCase() === target) {
      result.push(fed);
    }
  }
  return result;
}

export function normalizeFideName(name) {
  if (typeof name !== "string") return "";
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/,/g, " ")
    .replace(/['\u2019.]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractNameWords(name) {
  const norm = normalizeFideName(name);
  return norm ? norm.split(" ").filter(Boolean) : [];
}

/**
 * Indexes FIDE players by normalized name word so `findCandidateFidePlayers`
 * can narrow 100k+ federation rows to a small bucket in O(1).
 */
export function buildFideWordIndex(fidePlayers) {
  const byWord = new Map();
  for (const player of fidePlayers) {
    const words = extractNameWords(player?.name);
    if (words.length === 0) continue;
    const uniqueWords = new Set(words);
    const entry = {
      ...player,
      _wordSet: uniqueWords,
    };
    for (const word of uniqueWords) {
      let bucket = byWord.get(word);
      if (!bucket) {
        bucket = [];
        byWord.set(word, bucket);
      }
      bucket.push(entry);
    }
  }
  return { byWord };
}

export function findCandidateFidePlayers(index, accountWords) {
  if (!index || !Array.isArray(accountWords) || accountWords.length === 0) {
    return [];
  }
  let smallest = null;
  for (const word of accountWords) {
    const bucket = index.byWord.get(word);
    if (!bucket || bucket.length === 0) {
      return [];
    }
    if (smallest === null || bucket.length < smallest.length) {
      smallest = bucket;
    }
  }
  return smallest ?? [];
}

/**
 * Pure matching function: determines whether a Chess.com account safely links
 * to a unique FIDE player from `fideCandidates`.
 */
export function matchAccount(account, fideCandidates) {
  if (!account || typeof account !== "object") {
    return { status: "ineligible", method: null, match: null, matches: [] };
  }
  if (account.source !== undefined && account.source !== "chesscom") {
    return { status: "ineligible", method: null, match: null, matches: [] };
  }
  if (account.status !== undefined && account.status !== "active") {
    return { status: "ineligible", method: null, match: null, matches: [] };
  }

  const title = typeof account.title === "string" ? account.title.trim().toUpperCase() : "";
  const country = chesscomCountryToIso(account.country);
  const accountWords = extractNameWords(account.name);

  if (!title || !country || accountWords.length === 0) {
    return { status: "ineligible", method: null, match: null, matches: [] };
  }

  let method = null;
  if (FIDE_TITLES.has(title)) {
    method = "titled-auto";
  } else if (NATIONAL_TITLES.has(title)) {
    const feds = isoToFideFederations(country);
    if (feds.some((fed) => NATIONAL_TITLE_FEDERATION_SET.has(fed))) {
      method = "national-auto";
    }
  }

  if (!method) {
    return { status: "ineligible", method: null, match: null, matches: [] };
  }

  const matches = [];
  for (const fide of fideCandidates ?? []) {
    if (!fide || typeof fide !== "object") continue;

    const fed = typeof fide.federation === "string" ? fide.federation.trim().toUpperCase() : "";
    if (!fed) continue;

    if (fideFedToIsoUpper(fed) !== country) {
      continue;
    }

    if (method === "titled-auto") {
      const fideTitle = typeof fide.title === "string" ? fide.title.trim().toUpperCase() : "";
      if (fideTitle !== title) {
        continue;
      }
    } else if (!NATIONAL_TITLE_FEDERATION_SET.has(fed)) {
      continue;
    }

    const fideWordSet = fide._wordSet ?? new Set(extractNameWords(fide.name));
    if (fideWordSet.size === 0) continue;

    let allPresent = true;
    for (const word of accountWords) {
      if (!fideWordSet.has(word)) {
        allPresent = false;
        break;
      }
    }
    if (allPresent && !matches.some((m) => m.fide_id === fide.fide_id)) {
      matches.push(fide);
    }
  }

  if (matches.length === 1) {
    return { status: "matched", method, match: matches[0], matches };
  }
  if (matches.length > 1) {
    return { status: "ambiguous", method, match: null, matches };
  }
  return { status: "unmatched", method, match: null, matches: [] };
}

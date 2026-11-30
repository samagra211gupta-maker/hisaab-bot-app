// =====================================================================
// numbers.ts: turn spoken / written number WORDS into digits (no AI).
//
//   "do hazaar"            -> 2000      "dhai sau"          -> 250
//   "saadhe teen hazaar"   -> 3500      "sawa sau"          -> 125
//   "paune do sau"         -> 175       "dedh lakh"         -> 150000
//   "do hazaar paanch sau" -> 2500      "ek lakh bees hazaar" -> 120000
//   "pachees", "पच्चीस"    -> 25        "दो हज़ार"          -> 2000
//   "two thousand five hundred" -> 2500
//
// Used for voice transcripts AND typed text, before all number rules, so the
// hard rules ("only numbers the user said", "every number used") work with
// spoken numbers too. Careful cases:
//   - "200 ka ek" / "ek ka rate": "ek" means "per piece", not the number 1
//   - "kar do", "de do", "दे दो": "do" is a verb ("give"/"do"), not 2
//   - "tera" (yours), "bara" (big), "saath" (with) are NOT treated as numbers
//   - a lone "ek"/"one" (=1) is marked "soft": it never triggers the
//     "Aapne 1 likha tha, kya hai?" question on its own
// =====================================================================

const UNITS: Record<string, number> = {};
function add(n: number, ...words: string[]) { for (const w of words) UNITS[w] = n; }

// ----- Hinglish (Roman) -----
add(1, "ek"); add(2, "do", "doh"); add(3, "teen"); add(4, "char", "chaar"); add(5, "paanch", "panch", "paach");
add(6, "chhe", "chhah", "chha", "chhey", "chheh"); add(7, "saat"); add(8, "aath", "aat"); add(9, "nau", "nao");
add(10, "das", "dus"); add(11, "gyarah", "gyara", "gyaarah"); add(12, "barah", "baarah", "baara");
add(13, "terah", "tehra"); add(14, "chaudah", "chaudha", "chodah"); add(15, "pandrah", "pandra", "pandhra");
add(16, "solah", "sola"); add(17, "satrah", "satra", "satara"); add(18, "atharah", "athara", "attharah", "atthara");
add(19, "unnis", "unees", "unnees"); add(20, "bees", "bis"); add(21, "ikkis", "ikkees"); add(22, "baais", "bais", "baees");
add(23, "teis", "teyis", "teees"); add(24, "chaubis", "chaubees", "chobis"); add(25, "pachchis", "pachees", "pachis", "pacchis", "pachchees");
add(26, "chhabbis", "chhabees", "chabbis"); add(27, "sattais", "sattaees", "sattaais"); add(28, "atthais", "athais", "attaais", "atthaees");
add(29, "untis", "untees", "unatis"); add(30, "tees", "tis"); add(31, "ikattis", "iktees", "ikatis"); add(32, "battis", "battees", "batis");
add(33, "taintis", "tetees", "tainteess"); add(34, "chauntis", "chautees", "chontis"); add(35, "paintis", "paitees", "pentis");
add(36, "chhattis", "chhattees", "chattis"); add(37, "saintis", "saitees"); add(38, "adtis", "artees", "adtees"); add(39, "untalis", "unchalis");
add(40, "chalis", "chaalis", "chalees"); add(41, "iktalis", "ikatalis"); add(42, "bayalis", "byalis"); add(43, "taitalis", "tetalis");
add(44, "chavalis", "chauvalis", "chawalis"); add(45, "paintalis", "paitalis", "pentalis"); add(46, "chhiyalis", "chiyalis");
add(47, "saintalis", "saitalis"); add(48, "artalis", "adtalis"); add(49, "unchas", "unanchas"); add(50, "pachas", "pachaas");
add(51, "ikyavan", "ikyaavan"); add(52, "bavan", "baavan"); add(53, "tirpan", "tirepan"); add(54, "chauvan", "chauwan");
add(55, "pachpan", "pachpann"); add(56, "chhappan", "chappan"); add(57, "sattavan", "sattaavan"); add(58, "atthavan", "athaavan");
add(59, "unsath", "unsaath"); add(61, "iksath", "iksaath"); add(62, "basath", "baasath"); add(63, "tirsath", "tirsaath");
add(64, "chausath", "chausaath"); add(65, "painsath", "pensath"); add(66, "chhiyasath", "chiyasath"); add(67, "sadsath", "sarsath");
add(68, "arsath", "adsath"); add(69, "unhattar"); add(70, "sattar", "sattarr"); add(71, "ikhattar", "ikahattar");
add(72, "bahattar", "bahatar"); add(73, "tihattar", "tihatar"); add(74, "chauhattar", "chuhattar"); add(75, "pachhattar", "pachattar");
add(76, "chhihattar", "chihattar"); add(77, "satattar", "sathattar"); add(78, "athattar", "athhattar"); add(79, "unasi", "unaasi");
add(80, "assi", "asi"); add(81, "ikyasi", "ikyaasi"); add(82, "bayasi", "byaasi"); add(83, "tirasi", "tiraasi"); add(84, "chaurasi", "chauraasi");
add(85, "pachasi", "pachaasi"); add(86, "chhiyasi", "chiyaasi"); add(87, "sattasi", "sattaasi"); add(88, "atthasi", "athaasi");
add(89, "navasi", "nawasi"); add(90, "nabbe", "nabbay"); add(91, "ikyanve", "ikyaanve"); add(92, "banve", "baanve");
add(93, "tiranve", "tiraanve"); add(94, "chauranve", "chauraanve"); add(95, "pachanve", "pachaanve"); add(96, "chhiyanve", "chiyaanve");
add(97, "sattanve", "sattaanve"); add(98, "atthanve", "athaanve"); add(99, "ninyanve", "ninyaanve", "nynanve");

// ----- Hindi (Devanagari) -----
add(1, "एक"); add(2, "दो"); add(3, "तीन"); add(4, "चार"); add(5, "पाँच", "पांच"); add(6, "छह", "छः", "छे"); add(7, "सात");
add(8, "आठ"); add(9, "नौ"); add(10, "दस"); add(11, "ग्यारह"); add(12, "बारह"); add(13, "तेरह"); add(14, "चौदह"); add(15, "पंद्रह", "पन्द्रह");
add(16, "सोलह"); add(17, "सत्रह"); add(18, "अठारह"); add(19, "उन्नीस"); add(20, "बीस"); add(21, "इक्कीस"); add(22, "बाईस");
add(23, "तेईस"); add(24, "चौबीस"); add(25, "पच्चीस"); add(26, "छब्बीस"); add(27, "सत्ताईस"); add(28, "अट्ठाईस", "अठाईस");
add(29, "उनतीस"); add(30, "तीस"); add(35, "पैंतीस"); add(40, "चालीस"); add(45, "पैंतालीस"); add(50, "पचास"); add(55, "पचपन");
add(60, "साठ"); add(65, "पैंसठ"); add(70, "सत्तर"); add(75, "पचहत्तर"); add(80, "अस्सी"); add(85, "पचासी"); add(90, "नब्बे"); add(99, "निन्यानवे");

// ----- English -----
["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
  "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"].forEach((w, i) => add(i + 1, w));
["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"].forEach((w, i) => add((i + 2) * 10, w));

const MULTIPLIERS: Record<string, number> = {
  sau: 100, so: 100, sao: 100, "सौ": 100, hundred: 100,
  hazaar: 1000, hazar: 1000, hajar: 1000, hajaar: 1000, hazaaar: 1000, hazzar: 1000, hazara: 1000,
  "हज़ार": 1000, "हजार": 1000, thousand: 1000,
  lakh: 100000, laakh: 100000, lac: 100000, lakhs: 100000, lakha: 100000, "लाख": 100000,
  crore: 10000000, karod: 10000000, "करोड़": 10000000, "करोड": 10000000,
};
// "dedh" = 1.5, "dhai" = 2.5 (used before a multiplier: dedh hazaar = 1500)
const HALVES: Record<string, number> = {
  dedh: 1.5, dhed: 1.5, derh: 1.5, dedth: 1.5, deydh: 1.5, "डेढ़": 1.5, "डेढ": 1.5,
  dhai: 2.5, dhaai: 2.5, dhaee: 2.5, dhayi: 2.5, dhaayi: 2.5, dhaii: 2.5, "ढाई": 2.5,
};
// "saadhe teen" = 3.5, "sawa do" = 2.25, "paune do" = 1.75
const MODIFIERS: Record<string, number> = {
  // Many spellings appear in voice transcripts: all of them mean "and a half"
  saadhe: 0.5, sadhe: 0.5, saade: 0.5, sade: 0.5, saarhe: 0.5, sarhe: 0.5, saadey: 0.5, sadhey: 0.5, saday: 0.5,
  saadhey: 0.5, saadhay: 0.5, "साढ़े": 0.5, "साढे": 0.5,
  sawa: 0.25, sava: 0.25, sawaa: 0.25, savaa: 0.25, "सवा": 0.25,
  paune: -0.25, pone: -0.25, pauney: -0.25, paone: -0.25, "पौने": -0.25,
};
const JOINERS = new Set(["aur", "and", "और"]);
// "200 ka ek": "ek" = per piece
const PER = new Set(["ka", "ke", "ki", "का", "के", "की"]);
// "kar do", "de do": "do" is a verb
const DO_VERBS = new Set(["kar", "karo", "de", "bhej", "likh", "bata", "rakh", "le", "dikha", "bol", "sun", "chala", "mila", "laga", "hata", "badal",
  "कर", "दे", "भेज", "लिख", "बता", "रख", "ले", "दिखा", "बोल", "सुन", "लगा", "हटा", "बदल"]);
// "saath" (with), "saat" before a multiplier only means 60/7; "saath" alone is "with"
const ONLY_BEFORE_MULTIPLIER: Record<string, number> = { saath: 60, sath: 60 };

const isNumWord = (w: string) => w in UNITS || w in MULTIPLIERS || w in HALVES || w in MODIFIERS;
const isDigits = (w: string) => /^\d[\d,]*(\.\d+)?$/.test(w);

export interface Converted {
  text: string;       // the text with number words replaced by digits
  soft: Set<number>;  // values that came only from a lone "ek"/"one" (=1)
}

/** Replace number words with digits ("do hazaar" -> "2000"). Other words are left as they are. */
export function wordsToDigits(input: string): Converted {
  const devanagariDigits = input.replace(/[०-९]/g, (d) => String("०१२३४५६७८९".indexOf(d)));
  const lead = devanagariDigits.match(/^[\s,.;:!?()\-/]*/u)![0];
  // A word, or a number with commas/decimals kept whole ("2.5", "2,000")
  const toks = [...devanagariDigits.slice(lead.length).matchAll(/(\d[\d,]*(?:\.\d+)?|[^\s,.;:!?()\-/]+)([\s,.;:!?()\-/]*)/gu)]
    .map((m) => ({ w: m[1], low: m[1].toLowerCase(), sep: m[2] }));
  const soft = new Set<number>();
  const out: string[] = [lead];

  let i = 0;
  while (i < toks.length) {
    const w = toks[i].low, prev = toks[i - 1]?.low ?? "", next = toks[i + 1]?.low ?? "";
    let starts = isNumWord(w) || (w in ONLY_BEFORE_MULTIPLIER && next in MULTIPLIERS) ||
      (isDigits(w) && next in MULTIPLIERS && next !== "so");
    // Words that look like numbers but aren't here
    if (w === "so") starts = false;                                                        // English "so"
    if ((w === "do" || w === "दो") && DO_VERBS.has(prev) && !(next in MULTIPLIERS)) starts = false;   // "kar do"
    if ((w === "ek" || w === "एक" || w === "one") && (PER.has(prev) || PER.has(next)) && !(next in MULTIPLIERS)) starts = false; // "200 ka ek"
    if (!starts) { out.push(toks[i].w + toks[i].sep); i++; continue; }

    // Collect the phrase: number words (and a digit before a multiplier), "aur"/"and" inside
    const phrase: string[] = [];
    let j = i;
    while (j < toks.length) {
      const t = toks[j].low, n = toks[j + 1]?.low ?? "";
      if (isNumWord(t) || (t in ONLY_BEFORE_MULTIPLIER && n in MULTIPLIERS) || (isDigits(t) && phrase.length === 0)) {
        phrase.push(t); j++; continue;
      }
      if (JOINERS.has(t) && phrase.length && (isNumWord(n) || isDigits(n))) { j++; continue; }
      break;
    }
    const value = parsePhrase(phrase);
    if (value == null) { out.push(toks[i].w + toks[i].sep); i++; continue; }
    if (phrase.length === 1 && ["ek", "एक", "one"].includes(phrase[0])) soft.add(1);
    out.push(String(value) + toks[j - 1].sep);
    i = j;
  }
  return { text: out.join(""), soft };
}

function parsePhrase(tokens: string[]): number | null {
  let total = 0, cur = 0, mod = 0, any = false;
  for (const t of tokens) {
    if (t in MODIFIERS) { mod = MODIFIERS[t]; continue; }
    if (t in HALVES) { cur += HALVES[t]; any = true; continue; }
    if (isDigits(t)) { cur += Number(t.replace(/,/g, "")); any = true; continue; }
    if (t in UNITS || t in ONLY_BEFORE_MULTIPLIER) {
      cur += (UNITS[t] ?? ONLY_BEFORE_MULTIPLIER[t]) + mod; mod = 0; any = true; continue;
    }
    if (t in MULTIPLIERS) {
      const m = MULTIPLIERS[t];
      const base = cur || 1 + mod;
      mod = 0; any = true;
      if (m === 100) cur = base * 100;
      else { total += base * m; cur = 0; }
    }
  }
  if (!any) return null;
  return Math.round((total + cur) * 100) / 100;
}

// Indian quantity words, read by CODE (never guessed by the AI), applied to the message before it is
// understood (the original stays in messages_log), so the result counts as a number the person said:
//   "1 दर्जन मग" -> "12 मग", "aadha dozen" -> 6, "2 jodi" -> 4, "1 gross" -> 144, "do sau" -> 200
const UNIT_WORDS: [RegExp, number][] = [
  [/^(?:dozens?|dozan|dazan|darjan|darjen|darzan|दर्जन|डज़न|डजन|दरजन)$/iu, 12],
  [/^(?:jodi|jodiyan|joda|pair|pairs|जोड़ी|जोडी|जोड़ा)$/iu, 2],
  [/^(?:gross|ग्रोस|ग्रॉस)$/iu, 144],
  [/^(?:sau|सौ)$/iu, 100],
];
const COUNT_WORDS: Record<string, number> = {
  ek: 1, एक: 1, do: 2, दो: 2, teen: 3, तीन: 3, char: 4, chaar: 4, चार: 4, paanch: 5, panch: 5, पांच: 5, पाँच: 5,
  chhe: 6, che: 6, छह: 6, saat: 7, सात: 7, aath: 8, आठ: 8, nau: 9, नौ: 9, das: 10, दस: 10,
  aadha: 0.5, aadhi: 0.5, adha: 0.5, half: 0.5, आधा: 0.5, आधी: 0.5, dedh: 1.5, derh: 1.5, डेढ़: 1.5, डेढ: 1.5, dhai: 2.5, dhaai: 2.5, ढाई: 2.5,
};
const UNIT_ALT = "dozens?|dozan|dazan|darjan|darjen|darzan|दर्जन|डज़न|डजन|दरजन|jodi|jodiyan|joda|pairs?|जोड़ी|जोडी|जोड़ा|gross|ग्रोस|ग्रॉस|sau|सौ";
export function expandUnits(input: string): string {
  const text = input.replace(/[०-९]/g, (d) => String("०१२३४५६७८९".indexOf(d)));
  if (!new RegExp(`(?:${UNIT_ALT})`, "iu").test(text)) return input;
  const words = Object.keys(COUNT_WORDS).join("|");
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:(\\d+(?:\\.\\d+)?|${words})\\s*)?(${UNIT_ALT})(?![\\p{L}\\p{N}])`, "giu");
  return text.replace(re, (m, n: string | undefined, unit: string, at: number) => {
    const size = UNIT_WORDS.find(([r]) => r.test(unit))![1];
    // "teen hazaar paanch sau" (3500), "saadhe teen sau" (350), "sawa sau" (125): "sau" is part of a bigger
    // spoken number. Leave it whole for wordsToDigits, which reads the full phrase (else "3000 500").
    if (size === 100) {
      const before = text.slice(0, at).trim().split(/\s+/).pop()?.toLowerCase() ?? "";
      if (before in MULTIPLIERS || before in MODIFIERS || before in HALVES || JOINERS.has(before)) return m;
    }
    // A bare "sau" / "pair" with no count: only "sau" and the dozen/jodi/gross words mean one unit
    const k = n == null ? 1 : /^\d/.test(n) ? Number(n) : COUNT_WORDS[n.toLowerCase()] ?? 1;
    // "100 sau" makes no sense: leave numbers before "sau" that are already large alone
    if (size === 100 && n != null && /^\d/.test(n) && Number(n) >= 100) return m;
    return String(Math.round(k * size));
  });
}
export const expandDozens = expandUnits;

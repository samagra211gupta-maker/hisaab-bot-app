// =====================================================================
// tests/intent_suite.ts: does the bot understand WHAT people want? 50+ realistic sentences per
// intent (Hindi, Hinglish, English, voice-style rambling, typos, short forms), real Gemini
// (the cheap model only: one call per sentence). Run sparingly:
//   ./tests/run-intent-suite.sh            (all, ~450 calls)
//   ./tests/run-intent-suite.sh delete     (one intent)
// =====================================================================
import { extractEntries, type Intent, type Item } from "../supabase/functions/whatsapp-webhook/extract.ts";

const v = (id: number, item_id: number, name: string, general = false) => ({ id, item_id, name, is_general: general, cost_price: null, stock_qty: 0, stock_set_at: null, active: true });
const ITEMS: Item[] = [
  { id: 1, name: "White Mug", category: "mug", variants: [v(11, 1, "General", true)] },
  { id: 2, name: "Magic Mug", category: "mug", aliases: ["magic cup"], variants: [v(12, 2, "General", true)] },
  { id: 3, name: "Bottle", category: "bottle", variants: [v(13, 3, "General", true), v(31, 3, "500ml"), v(32, 3, "1 litre")] },
  { id: 4, name: "Keychain", category: "keychain", variants: [v(14, 4, "General", true)] },
  { id: 5, name: "Thermos", category: "thermos", variants: [v(15, 5, "General", true)] },
  { id: 6, name: "Pen", category: "pen", variants: [v(16, 6, "General", true)] },
];

// ---------- The sentences ----------
const S: Record<Intent, string[]> = {
  sale: [
    "गुप्ता जी को 10 बॉटल बेची मैंने 200 रुपये के हिसाब से और 2,000 रुपये बिल में उन्होंने सिर्फ 1,000 रुपये मुझे अभी दिए हैं. 1,000 रुपये बाकी 30 तारीख को देंगे",
    "10 bottle 2000 poora paid", "25 white mug Sharma ji ko 5000, 2000 mila, baaki 30 tarikh", "5 keychain 250 cash",
    "aaj verma ji aaye the unhone 3 thermos liye 1200 ke total, paise abhi nahi diye kal denge",
    "sold 12 magic mugs to Rakesh at 180 each, he paid in full", "4 pen 60 rs", "ek thermos becha 450 ka upi se aaya",
    "दस बोतल दो हज़ार, पूरा पेमेंट", "pachees mug white Sharma ji 5k mein 2k advance", "20 keychain 500 paid 500 baaki",
    "haan toh bhai sunn, aaj subah ek customer aaya tha, usne bola 6 magic cup chahiye, maine 150 ka ek diya, total 900, cash de gaya",
    "Mehta ji 8 bottle 500 ml 1600 udhaar", "3 thermos 1400 poora paid", "botal 10 nag 2000 pura mila",
    "12 kychain 240 paid", "15 pens sold 225 total gpay", "2 white mug 300", "walk in customer 1 thermos 500 cash",
    "Sharma ji ne 50 keychain liye 13 ke rate pe, 650 total, 300 diya baaki agle hafte",
    "maine abhi 7 magic mug beche hain Ankit ko, 1050 rupaye, poore mil gaye", "10 bottle 1 litre 3500 paid",
    "जैन साहब को 4 थर्मस 1800 में, 1000 मिले बाकी 5 तारीख", "kal ki sale 6 bottle 1200 cash", "ek mug white 150 ka",
    "bhaiya ne 30 pen liye 15 ke hisab se pura payment", "teen thermos saadhe teen sau ke ek", "5 bottle Gupta ji udhaar 1000",
    "customer took 9 keychains for 180, paid online", "100 keychain bulk order 1300 advance 500 baaki 1 tarikh",
    "white mug 20 pcs @150 = 3000 paid", "sale: 2 magic mug 360", "do bottle chaar sau mein poora", "4 tharmas 2000 diye pure",
    "Rohit 6 mug 900 cash, white wale", "abhi abhi 8 pen beche 120 ke", "Neha ji ko 5 magic cup 750 upi",
    "11 bottle 2200 udhar Sharmaji", "3 keychain 39 paid", "sold 1 thermos 480 card payment", "25 pen 375 paid poora",
    "Singh ji 10 white mug 1500 mein 1000 diye", "ek bottle 500ml 220 ka becha", "mug 4 white 600 cash",
    "aaj ek shaadi wale aaye 40 keychain 520 ka order pura paise de gaye", "2 thermos 900 paytm", "7 bottle 1400",
    "Kumar ji ne 3 magic mug liye 540 baad mein denge", "10 keychain 130 poora paid", "6 pen 90 cash mila",
  ],
  delete_sale: [
    "शर्मा जी की 3 बॉटल 600 उधार हटा दो उन्होंने ऑर्डर कैंसिल कर दिया है", "Sharma ji wali sale delete kar do",
    "kal wali Verma ji ki 5 bottle ki entry hata do, unhone wapas kar di", "delete the sale of 3 thermos to Mehta ji",
    "galti se 10 keychain ki sale daal di thi, woh hata do", "Gupta ji ka order cancel ho gaya, uski sale mita do",
    "pichli sale delete karo galat thi", "remove the 1200 rupees sale, customer returned everything",
    "वो 4 थर्मस वाली सेल हटा दीजिए, ग्राहक ने लौटा दिए", "Ankit wali magic mug sale cancel karo", "sale hatao 5 pen wali",
    "bhai woh jo maine abhi 7 bottle ki sale bheji thi Rohit ki woh galat hai usko hata do poori",
    "aaj ki white mug wali entry delete kar do, dobara bhejunga", "cancel Neha ji's sale please", "3 bottle 600 wali sale nikal do",
    "Singh ji ne mugs return kar diye, 10 white mug wali sale hata do", "the 2 thermos sale was wrong, delete it",
    "jain sahab ki sale cancel, order hi nahi hua", "keychain wali 650 ki sale delete", "Kumar ji ki entry hatani hai",
    "woh 1500 wali sale galti se dubara ho gayi, ek hata do", "delete last sale", "मेहता जी की बिक्री रद्द कर दो",
    "Sharmaji ka 11 bottle udhaar wala order cancel ho gaya hai usko hata do", "6 pen wali sale nahi hui thi actually, hatao",
    "plz remove sale of 25 pens", "aaj subah wali thermos ki sale delete kar do customer ne mana kar diya",
    "Rakesh ki 12 magic mug wali sale wapas lo, return aa gaya", "Verma ji wali entry mita do", "sale delete: 9 keychain online wali",
    "1 thermos 500 wali sale galat thi hatao", "galat entry hai, 4 tharmas wali delete karo", "Ankit ka order cancel, sale hata do",
    "remove the duplicate sale of 8 pens", "Neha ji wapas kar gayi 5 magic cup, sale cancel karo",
    "woh Gupta ji wali 10 botal ki entry delete kar do please", "kal ki 6 bottle wali sale hatani hai", "Singh ji order cancel",
    "शर्मा जी वाली एंट्री डिलीट करो", "delete Mehta ji 8 bottle 500 ml sale", "sale cancel karni hai Kumar ji ki 540 wali",
    "maine jo 100 keychain ka bulk order dala tha woh cancel ho gaya hata do", "3 keychain 39 wali sale hatao galti se dali",
    "woh walk in wali thermos sale delete kar do", "cancel the 2200 udhaar sale of Sharmaji", "pen wali sale delete",
    "Rohit ki mug wali sale cancel ho gayi", "jo sale abhi save ki thi woh galat hai, hata do", "1 litre bottle wali sale hatao",
    "Jain sahab 4 thermos order cancelled, remove it",
  ],
  correct_sale: [
    "Verma ji wali sale mein 5 bottle the, 4 nahi", "Sharma ji ki sale mein amount 600 nahi 800 tha", "Gupta ji wali entry mein 2000 total tha 1800 nahi",
    "change the Mehta ji sale to 10 bottles instead of 8", "galti se 3 thermos likha tha, 4 the, Jain sahab wali sale theek karo",
    "Ankit wali sale mein payment poora mila tha, udhaar nahi", "Rohit ki sale ka rate 150 nahi 160 tha", "kal ki keychain sale mein 50 nahi 60 the",
    "Neha ji ne 750 nahi 700 diye the, sale badlo", "Singh ji wali sale mein 1000 nahi 1200 mile the", "शर्मा जी वाली सेल में 3 नहीं 4 बोतल थीं",
    "Kumar ji ki entry mein naam galat hai, Kumar nahi Kapoor ji the", "pichli sale mein quantity 6 karo", "update Sharma ji sale: paid 500",
    "bhai woh Verma ji wali sale me thoda galat ho gaya, 5 nahi 6 thermos the aur 2700 total tha", "magic mug wali sale ka rate 180 karo",
    "Gupta ji wali sale mein baaki 30 tarikh nahi 5 tarikh tak hai", "edit the last sale, it was 12 keychains", "Mehta ji ki sale 500 ml nahi 1 litre wali bottle thi",
    "jain sahab ne poore paise de diye the us sale mein, update karo", "change customer name in last sale to Rakesh", "Rohit wali sale 900 nahi 950 ki thi",
    "Ankit ki sale mein 7 magic mug nahi 8 the", "sale theek karo: Neha ji 5 nahi 6 magic cup", "Singh ji wali sale ka total 1600 karo",
    "woh jo Kumar ji ki 3 mug wali sale thi usme 540 nahi 600 tha", "Sharmaji wali bottle sale mein 11 nahi 12 bottle", "pichli entry mein rate 220 tha",
    "मेहता जी वाली सेल में 1600 नहीं 1800 था", "correct the thermos sale amount to 1500", "Gupta ji ki sale mein 1000 nahi 1200 diye the",
    "update Verma ji's sale, he paid 2000 not 1500", "kal wali 6 bottle sale mein 1200 nahi 1300 tha", "Rakesh ki sale mein quantity 15 kar do",
    "Neha ji wali sale udhaar nahi thi, poora paid tha", "bhai Sharma ji ki entry me date galat hai baaki 15 tarikh ko dega",
    "the keychain sale was 13 rupees each not 12", "Jain sahab wali 4 thermos sale mein 1800 nahi 2000", "Ankit ki entry mein amount badlo 1100",
    "Singh ji wali sale mein mug white nahi magic tha", "pichli sale ki quantity galat hai 9 thi", "Kumar ji ki sale mein 540 ki jagah 560",
    "Verma ji wali sale theek karni hai 6 bottle 1200", "Mehta ji ka paid amount 800 tha 600 nahi", "Rohit wali sale ka customer Rohan tha",
    "change Gupta ji sale due date to 10th", "sale correction: Sharma ji 3 bottle 700", "jo abhi save hui sale usme 4 nahi 5 pen the",
    "Neha ji wali entry mein 750 sahi nahi 780 karo", "Singh ji ki sale ka rate 160 kar do",
  ],
  payment_received: [
    "Sharma ji ne 3000 de diye purane hisaab ke", "Gupta ji se 1000 aa gaya", "received 2000 from Verma ji against his due",
    "मेहता जी ने 1600 जमा कर दिए", "Jain sahab ne baaki paise de diye", "Rohit ka 500 aaya upi pe", "Neha ji paid the remaining 250",
    "Singh ji 1000 de gaye aaj", "Kumar ji ne udhaar chuka diya 540", "Sharmaji ka pura baaki aa gaya", "Ankit se 300 mile purane",
    "bhai Verma ji aaye the aaj unhone jo pichla baaki tha usme se 1500 de diye baaki baad mein denge", "payment received 5000 Mehta ji",
    "Gupta ji ne cheque diya 2000 ka", "Rakesh ne 450 transfer kiye", "jain sahab se 800 aaye", "Sharma ji ki taraf se 600 mil gaye",
    "Kapoor ji paid 1200 cash", "Neha ji ka 100 baaki tha woh aa gaya", "Singh ji se pura hisaab clear", "Mehta ji 700 diye",
    "Verma ji ne gpay kiya 900", "गुप्ता जी से 2,000 रुपये आ गए", "Rohit cleared his dues 950", "Ankit ne kal ke 200 de diye",
    "Kumar ji 300 jama", "Sharma ji 3000 aa gaya", "received payment of 1500 from Jain sahab", "Gupta ji ka 500 aur aa gaya",
    "Neha ji ne online bhej diye 780", "bhai Mehta ji ka paisa aa gaya 1800 pura", "Verma ji ne 2000 cash diya due ka",
    "Singh ji paid 600 today", "Rakesh se 1000 aaye udhaar wale", "Kapoor ji ne 400 de diye", "Sharmaji 500 jama kar gaye",
    "Jain sahab se baaki 1000 mil gaya", "Ankit paid back 300", "Kumar ji ka udhaar wapas aaya 540", "Rohit ne 200 aur diye",
    "मेहता जी का बकाया आ गया", "Gupta ji ne 1000 ka paytm kiya", "Verma ji se 1500 vasool hue", "Neha ji 250 de gayi",
    "Singh ji ki payment aa gayi", "received 900 upi from Rakesh", "Sharma ji ka cheque aaya 3000", "Kapoor ji cleared 1200",
    "jain sahab ne aaj 800 diye purane", "Ankit se poora baaki mil gaya",
  ],
  stock_received: [
    "200 white mug aaye", "supplier se 100 bottle aa gaye", "received 50 thermos from Delhi", "aaj 500 keychain ka maal aaya",
    "माल आया: 100 मैजिक मग", "300 pen aa gaye", "naya stock aaya 40 thermos", "Ramesh traders se 150 bottle 500 ml aaye",
    "got 60 magic mugs today", "stock in: 200 keychain", "20 tharmas aaye aaj", "1000 pen ka parcel aa gaya",
    "bhai aaj supplier aaya tha, 100 white mug aur 50 magic mug de gaya", "100 bottle 1 litre received", "maal aa gaya 80 mug",
    "keychain 300 piece aaye", "50 thermos ka order aa gaya", "aaj transport se 200 bottle aayi", "received stock 120 pens",
    "200 सफेद मग आ गए", "new stock 30 magic cup", "kal 500 keychain aayenge nahi aaj aa gaye", "40 bottle aaye godown mein",
    "supplier ne 100 mug bheje", "60 thermos received from vendor", "aaj maal aaya 150 pen", "70 white mug restock",
    "100 bottle 500ml ka stock aaya", "250 keychain aaye Mumbai se", "maal: 20 thermos 30 bottle", "got delivery of 400 pens",
    "magic mug 50 aa gaye", "stock receive kiya 90 bottle", "आज 100 पेन आए", "200 mug aur aaye", "parcel aaya 60 keychain",
    "received 25 thermos today morning", "naye 100 bottle aa gaye", "white mug ka stock aaya 300", "50 magic mug stock in",
    "supplier se 500 pen", "aaj 80 thermos ka maal", "100 keychain aaye", "received 200 bottles", "40 mug aaye aaj",
    "माल आया 50 थर्मस", "stock aaya 150 keychain", "bottle 1 litre 60 aaye", "aaj 120 magic mug received", "300 white mug ka maal",
  ],
  expense: [
    "500 courier", "2000 ink liya", "paid 1500 rent", "बिजली का बिल 1200", "300 auto ka kiraya", "salary di Dhruv ko 8000",
    "packing material 650", "spent 400 on transport", "1000 ka printing paper", "chai paani 150", "electricity bill 2300 paid",
    "500 ka cello tape aur box", "courier wale ko 250 diye", "bhai aaj 700 ka thermocol liya packing ke liye", "marketing 2000 instagram ads",
    "shop rent 15000 diya", "300 petrol", "ink cartridge 1800", "transport 600 delhi parcel", "800 ka gum aur ribbon",
    "paid 5000 salary to helper", "बॉक्स 450 के लिए", "courier charges 350", "1200 ka raw material", "auto 120",
    "light bill 1900", "printing machine repair 2500", "400 tape rolls", "dhaba 200 staff khana", "wifi bill 700",
    "500 diye porter ko", "sublimation paper 3000", "paid 250 for delivery", "rent 12000 jama", "kharcha 600 packing",
    "flex banner 900", "मार्केटिंग पर 1500", "1000 ka kharcha transport", "bought ink for 2200", "courier 180",
    "salary 6000 Lovely", "cartons 750", "phone recharge 299", "maintenance 1500", "300 rs ka cleaning saman",
    "advertising 2500", "500 ka bubble wrap", "petrol 400 delivery", "kiraya 15000", "expense: 350 tea snacks",
  ],
  question: [
    "kitne bottle bache hain", "aaj ki sale kitni hui", "is mahine ka profit kitna hai", "how many white mugs left", "stock kitna hai",
    "बोतल कितनी बची हैं", "keychain ka stock batao", "Dhruv ki sales is mahine", "kis product mein sabse zyada profit", "magic mug kitne bache",
    "how much did we sell today", "thermos stock?", "kitne pen bache", "Sharma ji ka kitna baaki hai", "total udhaar kitna hai",
    "bhai zara batao ki abhi godown mein kitne white mug pade hain", "last week ki sale", "aaj kitna cash aaya", "which item sells most",
    "500 ml bottle kitni bachi", "is hafte kitni bottle biki", "stock report bhejo", "profit kitna hua aaj", "कितने थर्मस बचे",
    "show me pending dues", "Gupta ji ne kitna dena hai", "keychain kitne bik gaye is mahine", "total stock kitna hai sabka",
    "kya magic mug khatam ho gaye", "how many pens do we have", "aaj kitni sales hui Lovely ki", "is mahine ka kharcha kitna",
    "bottle 1 litre ka stock", "kitne mug bache hai white wale", "sabse zyada kya bik raha hai", "monthly report", "kaunsa item kam hai",
    "आज की बिक्री कितनी", "Verma ji ka hisaab kya hai", "stock check karna hai", "thermos kitne hain abhi", "kitni keychain bachi",
    "what's the profit this month", "kal ki sale kitni thi", "pen ka stock kitna", "kitna udhaar baaki hai market mein",
    "white mug ka stock bata do", "magic cup kitne pade hain", "kitne bottle 500 ml hain", "aaj ka total batao",
  ],
  setup: [
    "pen ka cost 13 hai", "bottle ka cost price 80 rakho", "naya item add karo steel bottle", "Dhruv ka number add karo",
    "white mug ki cost 38 kar do", "add new product photo frame", "magic mug ka purchase rate 50", "keychain cost 13 rupaye",
    "thermos ka cost 180 set karo", "नया आइटम जोड़ो: कप", "bottle ke variants 200ml 300ml 500ml banao", "Lovely ko accounts role do",
    "set reorder level for white mug at 50", "magic cup ko magic mug hi samjho", "naya product: sipper bottle", "cost price update pen 14",
    "warning level thermos 20 rakho", "add item coffee mug", "bottle 1 litre ki cost 120", "keychain ke designs add karne hain",
    "item ka naam badlo bottle ko water bottle", "new user Ramesh sales staff", "white mug ka stock 600 set karo", "pen opening stock 2000 hai",
    "thermos ka opening stock 300", "add variant 750ml for bottle", "magic mug cost 55 kar do", "remove item pen", "cost: bottle 80",
    "नया प्रोडक्ट जोड़ना है फोटो फ्रेम", "set cost of keychain 12", "bottle ka purchase price 85 hai ab", "naya item cushion",
    "variant add karo keychain ganesh design", "thermos ki cost 175", "add new item mobile cover", "white mug reorder at 100",
    "Dhruv ko owner mat banao, sales staff rakho", "new item: lamp", "magic mug ka alias magic cup", "cost update: thermos 190",
    "pen ka cost price 13 rupees", "bottle variants: 500ml, 1 litre", "add product name tag", "stock set karo keychain 1000",
    "mug white cost 40", "naya item laptop sleeve", "keychain ki warning 100 pe", "cost of thermos is 180", "naya item sticker",
  ],
  other: [
    "hi", "hello", "good morning", "kaise ho", "thanks bhai", "ok", "👍", "test", "namaste", "kya haal hai",
    "aaj dukan band hai", "baarish ho rahi hai", "kal milte hain", "bot kaise kaam karta hai", "who are you", "help",
    "मैं कल आऊंगा", "accha theek hai", "lunch break", "aaj bheed bahut hai", "chalo bye", "subah 10 baje khulega shop",
    "mera phone kharab hai", "Dhruv aaj chutti pe hai", "how are you", "nice", "hmm", "😂😂", "good night", "theek",
    "kal Diwali hai", "Sharma ji aaye the bas baat karne", "jaldi aao dukan", "bhai network nahi aa raha", "kya scene hai",
    "राम राम", "chai pi lo", "aaj thand hai", "ye message ignore karo", "galti se bhej diya", "please call me",
    "meeting at 5", "shop pe light nahi hai", "kal ka plan kya hai", "sab badhiya", "weekend pe kya karna", "aaj late aaunga",
    "bhai sun", "ruko", "done",
  ],
};

// ---------- Run ----------
const only = Deno.args.find((a) => !a.startsWith("--"))?.toLowerCase();
const gap = Number(Deno.env.get("TEST_GEMINI_GAP_MS") ?? 800);
const fails: string[] = [];
const score: Record<string, [number, number]> = {};
for (const [intent, sentences] of Object.entries(S) as [Intent, string[]][]) {
  if (only && !intent.includes(only)) continue;
  score[intent] = [0, sentences.length];
  for (const text of sentences) {
    const t0 = Date.now();
    let got: string;
    try {
      got = (await extractEntries([{ text }], { biz: { name: "Print Guru", description: "a small trading business in India selling printed mugs, magic mugs, bottles, keychains and thermos" }, userName: "Samagra", role: "owner", items: ITEMS })).intent;
    } catch (e) {
      got = `ERROR ${String(e).slice(0, 60)}`;
    }
    if (got === intent) score[intent][0]++;
    else fails.push(`${intent.padEnd(16)} got ${got.padEnd(16)} | ${text}`);
    const wait = gap - (Date.now() - t0);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }
  console.log(`${intent.padEnd(16)} ${score[intent][0]}/${score[intent][1]}`);
}
if (fails.length) console.log("\nNOT AS EXPECTED:\n" + fails.join("\n"));
const total = Object.values(score).reduce((a, [ok, n]) => [a[0] + ok, a[1] + n], [0, 0]);
console.log(`\nRESULT: ${total[0]}/${total[1]} sentences understood as expected`);

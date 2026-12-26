/**
 * Intent contract: constraints the user states in plain words ("under 300", "in 30 minutes", "no peanuts")
 * are extracted DETERMINISTICALLY and injected into every relevant tool call by the Genie runtime.
 * The model cannot forget a budget or an allergen the user mentioned, because it is not the model's job to carry it.
 */
import { canonAllergens } from '../catalog/allergens.js';

export interface Contract { budgetLimitInr?: number; maxEtaMinutes?: number; avoid: string[] }

const WORDS = ['peanuts', 'peanut', 'groundnut', 'tree nuts', 'tree nut', 'nuts', 'nut', 'cashew', 'almond', 'dairy', 'milk', 'lactose', 'gluten', 'wheat', 'soy', 'soya', 'eggs', 'egg', 'shellfish', 'prawns', 'prawn', 'shrimp', 'crab', 'seafood', 'sesame', 'fish'];
const NEG = '(?:\\bno|\\bwithout|allergic to|allergy to|allergic|\\bavoid(?:ing)?|free of|can\'?t have|cannot have|don\'?t (?:eat|want)|not eat)';

/** [spoken word, canonical allergen word] in Hinglish and Devanagari. */
const HINDI: Array<[string, string]> = [
  ['peanut', 'peanut'], ['moongphali', 'peanut'], ['mungfali', 'peanut'], ['मूंगफली', 'peanut'], ['मूँगफली', 'peanut'], ['पीनट', 'peanut'],
  ['doodh', 'dairy'], ['dairy', 'dairy'], ['दूध', 'dairy'], ['डेयरी', 'dairy'], ['डेरी', 'dairy'],
  ['gehu', 'gluten'], ['gluten', 'gluten'], ['गेहूं', 'gluten'], ['गेहूँ', 'gluten'], ['ग्लूटेन', 'gluten'],
  ['anda', 'egg'], ['egg', 'egg'], ['अंडा', 'egg'], ['अंडे', 'egg'], ['soya', 'soy'], ['सोया', 'soy'],
  ['kaju', 'tree nut'], ['badam', 'tree nut'], ['काजू', 'tree nut'], ['बादाम', 'tree nut'], ['मेवे', 'nuts'], ['jhinga', 'shellfish'], ['झींगा', 'shellfish'], ['झींगे', 'shellfish'],
];

/** "peanut mat dalna", "bina doodh", "मूंगफली नहीं", "अंडे से एलर्जी". Erring towards avoiding is the safe direction. */
function hindiAvoids(t: string): string[] {
  const after = '\\s*(?:(?:wala|वाला|वाली)\\s+)?(?:bilkul\\s+|बिल्कुल\\s+)?(?:nahi|nahin|mat\\b|ke bina|se allergy|नहीं|नही|मत|के बिना|से एलर्जी|की एलर्जी)';
  const before = '(?:\\bbina|बिना)\\s+';
  return HINDI.filter(([w]) => new RegExp(`${w}(?:s)?${after}|${before}${w}`).test(t)).map(([, a]) => a);
}

export function extractContract(text: string, prev: Contract = { avoid: [] }): Contract {
  const t = text.toLowerCase().replace(/[₹,]/g, (m) => (m === '₹' ? ' ₹' : ''));
  const out: Contract = { ...prev, avoid: [...prev.avoid] };

  const eta = /(?:\bin|\bwithin|\bunder|less than|\bby|arrives? in|delivered in|at most)\s+(\d{1,3})\s*(?:min|mins|minutes)\b/.exec(t);
  if (eta) out.maxEtaMinutes = Number(eta[1]);

  // money: "under 300", "below ₹300", "within rs 250", "budget of 400", "300 budget", "under 2k" — but not "under 30 minutes"
  const money = /(?:under|below|within|less than|upto|up to|at most|not more than|max(?:imum)?|budget(?: of| is)?|cap(?:ped)? (?:at|of))\s*(?:rs\.?|inr|₹)?\s*(\d+(?:\.\d+)?)\s*(k\b)?(?!\s*(?:min|mins|minutes|hour|hours|hr|km|people|persons|guests))/.exec(t)
    ?? /(?:rs\.?|inr|₹)\s*(\d+(?:\.\d+)?)\s*(k\b)?\s*(?:budget|max|limit)?/.exec(t);
  if (money && (!eta || money[0] !== eta[0])) {
    const v = Number(money[1]) * (money[2] ? 1000 : 1);
    if (v >= 20) out.budgetLimitInr = v;
  }

  // Hinglish and Hindi (voice input): "300 se kam", "300 रुपये तक", "30 minute mein", "30 मिनट में"
  const hiMoney = /(\d{2,6})\s*(?:rs|rupees?|rupaye|रुपये|रुपए|रुपया)?\s*(?:se kam|ke andar|tak\b|से कम|के अंदर|के भीतर|तक)/.exec(t);
  if (hiMoney && Number(hiMoney[1]) >= 20) out.budgetLimitInr = Number(hiMoney[1]);
  const hiEta = /(\d{1,3})\s*(?:min(?:ute)?s?|मिनट)\s*(?:mein|me\b|ke andar|tak\b|में|के अंदर|तक)/.exec(t);
  if (hiEta) out.maxEtaMinutes = Number(hiEta[1]);

  const found: string[] = [];
  for (const w of WORDS) {
    if (new RegExp(`${NEG}\\s+(?:[a-z]+,?\\s+(?:and |or )?){0,3}?${w}\\b`).test(t) || new RegExp(`\\b${w}[- ]free\\b`).test(t)) found.push(w);
  }
  found.push(...hindiAvoids(t));
  out.avoid = [...new Set([...out.avoid, ...canonAllergens(found)])];
  return out;
}

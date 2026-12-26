/**
 * Consent ledger. In Genie the model can NEVER release an order by itself:
 *  - place_order is blocked until the HUMAN has said yes to THIS preview, in a LATER turn than the one that showed it;
 *  - orders above ₹2,000 (or above the user's budget) need a SECOND yes in yet another turn;
 *  - any non-yes message, or any cart change, voids the pending preview.
 * Classification of "yes" is a strict allow-list matcher, not an LLM judgement.
 */
const YES = new Set(['y', 'yes', 'yep', 'yeah', 'yup', 'ya', 'yea', 'haan', 'han', 'ha', 'hanji', 'ji', 'ok', 'okay', 'k', 'sure', 'confirm', 'confirmed', 'proceed', 'place', 'go', 'do', 'kar', 'kardo', 'karo', 'done', 'absolutely', 'definitely', 'correct', 'right', 'good', 'fine', 'perfect', 'theek', 'thik',
  // Hindi speech recognition answers in Devanagari
  'हाँ', 'हां', 'हा', 'जी', 'ठीक', 'यस', 'ओके', 'करो', 'कर', 'दो', 'दीजिए']);
const FILLER = new Set(['please', 'plz', 'it', 'the', 'order', 'now', 'ahead', 'for', 'that', 'is', 'looks', 'sounds', 'thanks', 'thank', 'you', 'this', 'one', 'sir', 'bhai', 'do', 'kar', 'lets', "let's", 'its', "it's", 'that\'s', 'thats', 'ok', 'yes', 'hai', 'है', 'ऑर्डर', 'प्लीज', 'इसे', 'अब', 'कर', 'दो']);
const NEGATIVE = new Set(['no', 'not', 'nope', 'nah', "don't", 'dont', 'wait', 'hold', 'change', 'instead', 'but', 'also', 'add', 'remove', 'make', 'cancel', 'stop', 'actually', 'except', 'without', 'swap', 'replace', 'nahi', 'mat', 'less', 'more', 'only', 'नहीं', 'नही', 'मत', 'रुको', 'रुकिए', 'कैंसल', 'बदलो', 'लेकिन']);

export type Reply = 'yes' | 'no' | 'other';
export function classifyReply(text: string): Reply {
  // \p{M} keeps Hindi vowel signs, without which "हाँ" would be torn apart
  const toks = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}' ]/gu, ' ').split(/\s+/).filter(Boolean);
  if (!toks.length || toks.length > 6) return 'other';
  if (toks.some((t) => NEGATIVE.has(t))) return ['no', 'nope', 'nahi', 'cancel', 'stop', 'नहीं', 'नही', 'मत', 'रुको'].includes(toks[0]) ? 'no' : 'other';
  return toks.some((t) => YES.has(t)) && toks.every((t) => YES.has(t) || FILLER.has(t)) ? 'yes' : 'other';
}

export interface Pending {
  confirmationId: string; totalInr: number; previewTurn: number; expiresAt: string;
  required: 1 | 2; got: number; lastYesTurn: number | null; released: boolean;
  needsTotalEcho: boolean; needsBudgetAck: boolean; summary: unknown;
}

export interface GenieState {
  turn: number;
  contract: { budgetLimitInr?: number; maxEtaMinutes?: number; avoid: string[] };
  pending: Pending | null;
  askedClarification: boolean;
  lastDish?: string;
  orders: string[];
}
export const freshState = (): GenieState => ({ turn: 0, contract: { avoid: [] }, pending: null, askedClarification: false, orders: [] });

/** Apply a new user message to the ledger. Returns what changed so the runtime can tell the model + the UI. */
export function applyUserReply(state: GenieState, text: string, now = Date.now()): { reply: Reply; event: 'none' | 'first_yes' | 'released' | 'voided' | 'expired' | 'too_early' } {
  const reply = classifyReply(text);
  const p = state.pending;
  if (!p) return { reply, event: 'none' };
  if (new Date(p.expiresAt).getTime() < now) { state.pending = null; return { reply, event: 'expired' }; }
  if (reply !== 'yes') { state.pending = null; return { reply, event: 'voided' }; }
  if (p.previewTurn >= state.turn) return { reply, event: 'too_early' }; // a yes must come AFTER the preview was shown
  if (p.lastYesTurn === state.turn) return { reply, event: 'too_early' };
  p.got += 1; p.lastYesTurn = state.turn;
  if (p.got >= p.required) { p.released = true; return { reply, event: 'released' }; }
  return { reply, event: 'first_yes' };
}

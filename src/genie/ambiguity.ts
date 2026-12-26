/**
 * Ask-vs-act policy, in code. A request is AMBIGUOUS (→ ask exactly ONE question, state-changing tools locked for the turn)
 * only when acting would mean guessing something the user must decide:
 *   1. VAGUE   – nothing actionable at all: no dish/cuisine/restaurant term, no dietary/taste word, no constraint
 *                ("something nice", "surprise me", "I'm hungry")
 *   2. DANGLING REFERENCE – "make it two", "same again" with nothing in the cart / conversation for "it" to point at
 * Everything else → act with sensible defaults and say the assumption out loud. Constraints (diet, allergens, budget,
 * ETA) are never a reason to ask: they are enforced by code, not negotiated.
 */
export interface AmbiguityInput {
  text: string; foodVocab: Set<string>; mentionsRestaurant: boolean; hasConstraints: boolean;
  cartItems: number; hasPending: boolean; hasEarlierDish: boolean; hasUsuals: boolean; alreadyAsked: boolean;
}
export interface Ambiguity { ask: boolean; reason?: 'vague' | 'dangling_reference'; hint?: string }

const ANAPHORA = /\b(make it|same again|the same|same as before|one more|another one|add one more|more of (?:it|that)|that one|double it)\b/i;
const TASTE = /\b(veg|vegetarian|vegan|jain|non-?veg|spicy|spice|mild|sweet|healthy|light|hot|crispy|cheap|filling|heavy|comfort|breakfast|snack|dessert)\b/i;

export function assessAmbiguity(a: AmbiguityInput): Ambiguity {
  if (a.alreadyAsked) return { ask: false };
  const referent = a.cartItems > 0 || a.hasPending || a.hasEarlierDish;
  if (ANAPHORA.test(a.text) && !referent) {
    return { ask: true, reason: 'dangling_reference', hint: 'The user referred to something ("it"/"same") but the cart is empty and nothing was discussed earlier. Ask ONE short question: what would they like to order?' };
  }
  const toks = a.text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const hasFood = toks.some((t) => a.foodVocab.has(t) || a.foodVocab.has(t.replace(/s$/, '')));
  // the food vocabulary is Latin-script; for Hindi speech, leave ask-or-act to the model rather than block it
  if (/\p{Script=Devanagari}/u.test(a.text)) return { ask: false };
  if (!referent && !hasFood && !a.mentionsRestaurant && !a.hasConstraints && !TASTE.test(a.text)) {
    return { ask: true, reason: 'vague', hint: `The request names no dish, cuisine, restaurant, taste or constraint. Ask ONE short question about what they are craving, offering 3 concrete options (a cuisine or dish type each)${a.hasUsuals ? ', and mention their usual order as one of them' : ''}. Do not search or add anything yet.` };
  }
  return { ask: false };
}

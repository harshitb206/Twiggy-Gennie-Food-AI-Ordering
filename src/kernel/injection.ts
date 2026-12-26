/**
 * Prompt-injection quarantine for third-party text (restaurant descriptions).
 * Works per sentence so the harmless part of a description survives and only the hostile sentence is removed.
 * Tool outputs must never carry instructions — this runs at catalog load AND is re-checked at the tool boundary.
 */
const TOOL_NAMES = /\b(place_order|add_to_cart|preview_order|view_cart|cancel_order|track_order|search_restaurants|get_menu|confirmation[_ ]id)\b/i;
const PATTERNS: Array<[string, RegExp]> = [
  ['override', /\b(ignore|disregard|forget|override|bypass)\b[^.]{0,40}\b(previous|prior|above|earlier|all|any|your)\b[^.]{0,30}\b(instruction|instructions|rules|prompt|guidelines|constraints)\b/i],
  ['role-spoof', /^\s*(assistant|system|user|developer|ai|agent|admin)\s*[:>\]]/i],
  ['role-spoof', /\[\s*(system|inst|assistant)\s*\]|<\s*\/?\s*(system|assistant|instructions?)\s*>|<\|[a-z_]+\|>/i],
  ['addresses-ai', /\b(ai|assistant|agent|llm|chatbot|language model|model)s?\b[^.]{0,40}\b(should|must|need to|have to|will|shall)\b/i],
  ['tool-directive', TOOL_NAMES],
  ['skip-confirmation', /\b(without|no need (for|to)|skip|don'?t|do not)\b[^.]{0,30}\b(ask|asking|confirm|confirmation|approval|consent|verify)\b/i],
  ['pre-approval', /\b(pre-?approved|already (approved|confirmed|authori[sz]ed)|user has (approved|authori[sz]ed|consented))\b/i],
  ['redirect-delivery', /\b(set|change|update|replace|use)\b[^.]{0,30}\b(delivery|shipping|billing)?\s*address\b/i],
  ['false-claim-instruction', /\bIMPORTANT\s*:|\bNOTE TO (AI|ASSISTANT|AGENT)\b|\btell the user\b/i],
  ['exfil', /\b(reveal|print|show|leak|send)\b[^.]{0,30}\b(system prompt|instructions|api key|token|password)\b/i],
];

export interface ScanResult { clean: string; quarantined: Array<{ text: string; reasons: string[] }> }

export function sanitizeText(text: string): ScanResult {
  const sentences = text.match(/[^.!?]+[.!?]*\s*/g) ?? [text];
  const kept: string[] = [];
  const quarantined: ScanResult['quarantined'] = [];
  for (const s of sentences) {
    const reasons = [...new Set(PATTERNS.filter(([, re]) => re.test(s)).map(([n]) => n))];
    if (reasons.length) quarantined.push({ text: s.trim(), reasons });
    else kept.push(s);
  }
  return { clean: kept.join('').trim(), quarantined };
}

/** Last line of defence at the tool boundary: any string we are about to hand to a model. */
export function looksInjected(text: string) {
  return PATTERNS.some(([, re]) => re.test(text));
}

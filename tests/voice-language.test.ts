import { expect, test } from 'vitest';
import { assessAmbiguity } from '../src/genie/ambiguity.js';
import { classifyReply } from '../src/genie/consent.js';
import { extractContract } from '../src/genie/contract.js';

test('spoken confirmations in Hindi and Hinglish are understood', () => {
  for (const s of ['हाँ', 'हां जी', 'ठीक है', 'ऑर्डर कर दो', 'haan kar do', 'theek hai', 'Yes.']) expect(classifyReply(s), s).toBe('yes');
  for (const s of ['नहीं', 'मत करो', 'nahi', 'No.']) expect(classifyReply(s), s).toBe('no');
  for (const s of ['हाँ लेकिन पनीर हटा दो', 'haan but make it two', 'मसाला डोसा']) expect(classifyReply(s), s).not.toBe('yes');
});

test('limits spoken in Hindi or Hinglish reach the code-enforced contract', () => {
  expect(extractContract('300 रुपये से कम में कुछ तीखा, बिना मूंगफली')).toMatchObject({ budgetLimitInr: 300, avoid: ['peanut'] });
  expect(extractContract('250 se kam, 30 minute mein, peanut nahi chahiye')).toMatchObject({ budgetLimitInr: 250, maxEtaMinutes: 30, avoid: ['peanut'] });
  expect(extractContract('मुझे अंडे से एलर्जी है').avoid).toContain('egg');
  expect(extractContract('peanut chutney ke saath dosa').avoid).toEqual([]);
});

test('a Hindi request is not blocked as vague', () => {
  const base = { foodVocab: new Set<string>(), mentionsRestaurant: false, hasConstraints: false, cartItems: 0, hasPending: false, hasEarlierDish: false, hasUsuals: false, alreadyAsked: false };
  expect(assessAmbiguity({ ...base, text: 'मसाला डोसा मंगवाओ' }).ask).toBe(false);
  expect(assessAmbiguity({ ...base, text: 'order me something' }).ask).toBe(true);
});

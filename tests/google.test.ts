import { exportJWK, generateKeyPair, createLocalJWKSet, SignJWT } from 'jose';
import { beforeAll, expect, test } from 'vitest';
import { verifyGoogle } from '../src/services/google.js';
import { expectCode, setup } from './helpers.js';

let S: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { S = await setup(); }, 180_000);

test('only a token Google signed for this app, with a verified email, is accepted', async () => {
  const google = await generateKeyPair('RS256'), attacker = await generateKeyPair('RS256');
  const keys = createLocalJWKSet({ keys: [await exportJWK(google.publicKey)] });
  const sign = (claims: object, key = google.privateKey, aud = 'our-app') => new SignJWT({ email: 'a@x.dev', email_verified: true, ...claims })
    .setProtectedHeader({ alg: 'RS256' }).setIssuer('https://accounts.google.com').setAudience(aud).setExpirationTime('5m').sign(key);
  expect((await verifyGoogle(await sign({}), 'our-app', keys)).email).toBe('a@x.dev');
  for (const bad of [await sign({}, attacker.privateKey), await sign({}, google.privateKey, 'other-app'), await sign({ email_verified: false }), 'junk'])
    await expectCode(verifyGoogle(bad, 'our-app', keys), 'BAD_CREDENTIALS');
});

test('a new Google user must state a diet, and a password account is never taken over', async () => {
  const g = { email: `g${Date.now()}@x.dev`, name: 'G' };
  await expectCode(S.auth.googleLogin(g, {}), 'PROFILE_REQUIRED');
  const first = await S.auth.googleLogin(g, { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
  const again = await S.auth.googleLogin(g, {});
  expect(again.user.id).toBe(first.user.id);
  expect(again.user.allergens).toEqual(['peanut']);
  const email = `p${Date.now()}@x.dev`;
  await S.auth.signup({ email, password: 'longenough1', city: 'Bengaluru', diet: 'veg' });
  await expectCode(S.auth.googleLogin({ email }, {}), 'USE_PASSWORD');
});

test('changing the password needs the current one and signs out other browser sessions', async () => {
  const email = `c${Date.now()}@x.dev`;
  const first = await S.auth.signup({ email, password: 'old-password-1', city: 'Bengaluru', diet: 'veg' });
  const other = await S.auth.login(email, 'old-password-1');
  await expectCode(S.auth.changePassword(first.user, 'wrong-password', 'new-password-1'), 'WRONG_PASSWORD');
  await expectCode(S.auth.changePassword(first.user, 'old-password-1', 'short'), 'WEAK_PASSWORD');
  const { token } = await S.auth.changePassword(first.user, 'old-password-1', 'new-password-1');
  await expectCode(S.auth.authenticate(other.token), 'UNAUTHENTICATED');
  expect((await S.auth.authenticate(token)).email).toBe(email);
  await expectCode(S.auth.login(email, 'old-password-1'), 'BAD_CREDENTIALS');
});

test('a Google-verified owner can set a new password, which signs out old sessions', async () => {
  const email = 'forgot@x.dev';
  const old = await S.auth.signup({ email, password: 'old-password-1', city: 'Bengaluru', diet: 'veg' });
  await expectCode(S.auth.resetPassword({ email }, 'short'), 'WEAK_PASSWORD');
  await expectCode(S.auth.resetPassword({ email: 'nobody@x.dev' }, 'new-password-1'), 'NO_ACCOUNT');
  const fresh = await S.auth.resetPassword({ email: 'Forgot@X.dev' }, 'new-password-1');
  await expectCode(S.auth.authenticate(old.token), 'UNAUTHENTICATED');
  expect((await S.auth.authenticate(fresh.token)).email).toBe(email);
  await expectCode(S.auth.login(email, 'old-password-1'), 'BAD_CREDENTIALS');
  expect((await S.auth.login(email, 'new-password-1')).user.email).toBe(email);
  const viaGoogle = 'only-google@x.dev';
  await S.auth.googleLogin({ email: viaGoogle }, { diet: 'veg', city: 'Bengaluru' });
  await expectCode(S.auth.resetPassword({ email: viaGoogle }, 'new-password-1'), 'USE_GOOGLE');
});

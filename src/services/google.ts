import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { AppError } from '../util.js';

let googleKeys: JWTVerifyGetKey | undefined;

/** Verifies a "Sign in with Google" ID token: Google's signature, issued for OUR app, unexpired, email verified. */
export async function verifyGoogle(credential: unknown, clientId: string, keys?: JWTVerifyGetKey): Promise<{ email: string; name?: string }> {
  keys ??= googleKeys ??= createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
  try {
    const { payload } = await jwtVerify(String(credential ?? ''), keys, { issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: clientId, algorithms: ['RS256'] });
    if (payload.email_verified !== true || typeof payload.email !== 'string') throw new Error('email not verified');
    return { email: payload.email, name: typeof payload.name === 'string' ? payload.name : undefined };
  } catch {
    throw new AppError('BAD_CREDENTIALS', 'Google sign-in could not be verified', undefined, undefined, 401);
  }
}

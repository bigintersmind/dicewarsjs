import { betterAuth } from 'better-auth';
import { emailOTP } from 'better-auth/plugins/email-otp';
import { deleteUser } from './db.js';
import { nameKey } from './names.js';

export const CODE_MINUTES = 10;

const DAY = 60 * 60 * 24;

export function isGoogleEnabled(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

/**
 * The hooks keep out what the game doesn't use: the player's real name and photo from
 * Google, Google's tokens, and the address and browser behind each session.
 * @param {Object} env
 * @param {{origins: string[], sendCode: (email: string, code: string) => Promise<void>}} deps
 */
export function authOptions(env, { origins, sendCode }) {
  const withoutTokens = account => ({
    data: { ...account, accessToken: null, refreshToken: null, idToken: null },
  });
  return {
    appName: 'Dice Wars',
    database: env.DB,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BASE_URL,
    basePath: '/auth',
    trustedOrigins: origins,
    onAPIError: { errorURL: `${origins[0]}/?account=failed` },
    socialProviders: isGoogleEnabled(env)
      ? {
          google: {
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET,
            // The default also asks for the profile, which holds the real name and photo.
            disableDefaultScope: true,
            scope: ['openid', 'email'],
            prompt: 'select_account',
          },
        }
      : {},
    account: { updateAccountOnSignIn: false },
    // Safari keeps the cookie for only 7 days, because this API and the site have different IP
    // addresses. The game asks for the session on every visit, so renew it daily.
    session: { expiresIn: 90 * DAY, updateAge: DAY },
    user: {
      additionalFields: {
        // The display name, folded so that case and spacing can't tell two accounts apart.
        nameKey: { type: 'string', required: false, unique: true, input: false, returned: false },
      },
      deleteUser: {
        enabled: true,
        // Better Auth deletes table by table, so a failure could leave half an account.
        beforeDelete: user => deleteUser(env.DB, user.id),
      },
    },
    // The Worker has its own limits. This one counts per address, which isn't tracked here.
    rateLimit: { enabled: false },
    advanced: {
      cookiePrefix: 'dicewars',
      ipAddress: { disableIpTracking: true },
      // Each request makes a new instance, which would check the whole schema again.
      // tests/server/accountsWorker.test.js does that instead.
      database: { validateSchema: false },
    },
    telemetry: { enabled: false },
    databaseHooks: {
      user: {
        create: {
          // Google can report an address that its owner hasn't confirmed. That gets no account.
          before: async user =>
            user.emailVerified ? { data: { ...user, name: '', image: null } } : false,
        },
        update: {
          before: async user =>
            typeof user.name === 'string'
              ? { data: { ...user, nameKey: nameKey(user.name) } }
              : { data: user },
        },
      },
      session: {
        create: {
          before: async session => ({ data: { ...session, ipAddress: null, userAgent: null } }),
        },
      },
      account: { create: { before: async a => withoutTokens(a) } },
    },
    plugins: [
      emailOTP({
        expiresIn: CODE_MINUTES * 60,
        allowedAttempts: 3,
        // Keyed, because trying all million codes against a plain hash takes a second.
        storeOTP: { hash: code => keyedHash(env.BETTER_AUTH_SECRET, `code:${code}`) },
        sendVerificationOTP: ({ email, otp }) => sendCode(email, otp),
      }),
    ],
  };
}

export function createAuth(env, deps) {
  return betterAuth(authOptions(env, deps));
}

export async function keyedHash(secret, value) {
  const bytes = text => new TextEncoder().encode(text);
  const algorithm = { name: 'HMAC', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('raw', bytes(secret), algorithm, false, ['sign']);
  const digest = new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes(value)));
  return [...digest].map(b => b.toString(16).padStart(2, '0')).join('');
}

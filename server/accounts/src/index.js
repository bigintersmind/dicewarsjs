import { networkOf } from '../../network.js';
import { CODE_MINUTES, createAuth, isGoogleEnabled, keyedHash } from './auth.js';
import { chargeCode, isNameTaken, pruneExpired } from './db.js';
import { isBlockedName, isWebAddress, nameKey, normalizeName } from './names.js';

// This is the entry module, so export only handlers and functions. The Workers
// runtime refuses to start a Worker whose entry module exports a plain value.
export default { fetch: handleRequest, scheduled: handleScheduled };

const MAX_BODY_BYTES = 2048;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}$/;

/*
 * Better Auth has many more endpoints than the game needs, and most of its security
 * advisories concern those. Only the ones listed here can be reached. Each entry names the
 * Better Auth path, builds its request body from checked fields, and picks what the page
 * gets back, so a session token never reaches page scripts.
 */
const ROUTES = {
  'GET /auth/session': { path: '/auth/get-session', reply: body => ({ user: publicUser(body) }) },
  'GET /auth/callback/google': { path: '/auth/callback/google', redirect: true },
  'POST /auth/code': { path: '/auth/email-otp/send-verification-otp', prepare: prepareCode },
  'POST /auth/sign-in': {
    path: '/auth/sign-in/email-otp',
    prepare: ({ body }) => ({ email: readEmail(body), otp: readCode(body) }),
    reply: body => ({ user: publicUser(body) }),
  },
  'POST /auth/google': {
    path: '/auth/sign-in/social',
    prepare: ({ env, origin }) => {
      if (!isGoogleEnabled(env)) throw new Refusal(404, 'not_found', 'No such endpoint.');
      return {
        provider: 'google',
        callbackURL: `${origin}/?account=open`,
        errorCallbackURL: `${origin}/?account=failed`,
      };
    },
    reply: body => ({ url: body.url }),
  },
  'POST /auth/name': {
    path: '/auth/update-user',
    prepare: prepareName,
    recover: recoverName,
    reply: (_, { name }) => ({ name }),
  },
  'POST /auth/sign-out': { path: '/auth/sign-out' },
  'POST /auth/delete': {
    path: '/auth/delete-user',
    prepare: async context => {
      await currentUser(context);
      return {};
    },
  },
};

// Codes from Better Auth and the mail service, for the refusals a player can do something about.
const REFUSALS = {
  // Also the answer to a code that was used, replaced by a newer one or tried too often.
  INVALID_OTP: [
    400,
    'code_wrong',
    "That code isn't right, or it no longer works. Check it, or ask for a new one.",
  ],
  OTP_EXPIRED: [400, 'code_expired', 'That code has expired. Ask for a new one.'],
  TOO_MANY_ATTEMPTS: [400, 'code_expired', 'Too many wrong codes. Ask for a new one.'],
  INVALID_EMAIL: [400, 'email_invalid', 'Check the email address.'],
  // Mail to this address bounced or was reported as spam, so trying again won't help.
  E_RECIPIENT_SUPPRESSED: [
    400,
    'email_refused',
    "We can't send email to that address. Check it, or use another one.",
  ],
  SESSION_EXPIRED: [403, 'sign_in_again', 'Sign out and in again first.'],
};

class Refusal extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function handleRequest(request, env) {
  const url = new URL(request.url);
  const origins = env.ALLOWED_ORIGINS.split(',');
  const origin = request.headers.get('Origin');
  const cors = corsHeaders(origins, origin);
  const refuse = ({ status, code, message }) => json(cors, status, { error: code, message });

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Accept',
        'Access-Control-Max-Age': '86400',
      },
    });
  }

  const route = ROUTES[`${request.method} ${url.pathname}`];
  if (!route) return refuse(new Refusal(404, 'not_found', 'No such endpoint.'));

  try {
    if (!env.BETTER_AUTH_SECRET) throw new Error('BETTER_AUTH_SECRET is not set.');
    const isPost = request.method === 'POST';
    if (isPost && !origins.includes(origin)) {
      throw new Refusal(403, 'forbidden', 'Accounts do not accept requests from that page.');
    }
    if (isPost || route.redirect) await limitAddress(request, env);

    let sendError = null;
    const auth = createAuth(env, {
      origins,
      // Better Auth reports success even when this fails, so keep the failure for later.
      sendCode: (email, code) =>
        sendCode(env, email, code).catch(err => {
          // Log a refused address too: the code is the same when our own sender is refused.
          console.error('[accounts] code not sent:', err?.code ?? err);
          sendError =
            knownRefusal(err?.code) ??
            new Refusal(503, 'email_failed', "The code couldn't be sent. Try again later.");
        }),
    });
    const context = { auth, env, origin, request };
    let payload;
    if (isPost) {
      context.body = await readBody(request);
      payload = route.prepare ? await route.prepare(context) : {};
    }

    const response = await auth.handler(forward(request, url, route.path, payload));
    if (sendError) throw sendError;
    if (route.redirect) {
      if (response.status === 302) return response;
      throw await refusalFrom(response);
    }
    if (!response.ok) {
      await route.recover?.(context, payload);
      throw await refusalFrom(response);
    }
    const body = route.reply ? route.reply(await response.json(), payload) : { ok: true };
    if (route === ROUTES['GET /auth/session']) body.google = isGoogleEnabled(env);
    return withCookies(json(cors, 200, body), response);
  } catch (err) {
    const refused = err instanceof Refusal;
    // Better Auth's own errors have an empty stack.
    if (!refused) console.error('[accounts] request failed:', err?.stack || String(err));
    // Google has sent the whole page here, so go back to the game instead of showing JSON.
    if (route.redirect) return Response.redirect(`${origins[0]}/?account=failed`, 302);
    if (refused) return refuse(err);
    return refuse(
      new Refusal(503, 'unavailable', 'Accounts are temporarily unavailable. Try again later.')
    );
  }
}

/** Once a day. Don't catch a failure: it marks the cron run as failed. */
export async function handleScheduled(_controller, env) {
  const now = new Date();
  await pruneExpired(env.DB, now.toISOString(), utcDay(now));
}

function forward(request, url, path, payload) {
  const headers = new Headers();
  for (const name of ['Cookie', 'Origin', 'Referer']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (payload) headers.set('Content-Type', 'application/json');
  return new Request(new URL(`${path}${payload ? '' : url.search}`, url), {
    method: request.method,
    headers,
    body: payload && JSON.stringify(payload),
  });
}

async function limitAddress(request, env) {
  // The address is only a rate limit key here. It is never stored.
  const { success } = await env.LIMITER.limit({ key: clientAddress(request) });
  if (!success) {
    throw new Refusal(429, 'rate_limited', 'Too many tries. Wait a minute and try again.');
  }
}

async function readBody(request) {
  const invalid = new Refusal(400, 'invalid_body', "That request couldn't be read.");
  // A form on another site can't send JSON without asking first, so require it.
  if (!/^application\/json\b/i.test(request.headers.get('Content-Type') ?? '')) throw invalid;
  const declared = Number(request.headers.get('Content-Length'));
  if (!(declared > 0 && declared <= MAX_BODY_BYTES)) throw invalid;
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw invalid;
  try {
    return Object(JSON.parse(text));
  } catch {
    throw invalid;
  }
}

function readEmail(body) {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!EMAIL.test(email)) throw new Refusal(400, 'email_invalid', 'Check the email address.');
  return email;
}

function readCode(body) {
  const code = typeof body.code === 'string' ? body.code.replace(/\s/g, '') : '';
  if (!/^\d{6}$/.test(code)) throw new Refusal(400, 'code_wrong', "That code isn't right.");
  return code;
}

async function prepareCode({ body, env, request }) {
  const email = readEmail(body);
  const day = utcDay(new Date());
  // Keyed and dated, so the counters hold no address that could be read back or followed.
  const hash = value => keyedHash(env.BETTER_AUTH_SECRET, `${day}:${value}`);
  const charged = await chargeCode(env.DB, day, {
    // "ann+1@" and "ann+2@" are one mailbox, so they share its codes.
    emailHash: await hash(email.replace(/\+.*@/, '@')),
    addressHash: await hash(clientAddress(request)),
  });
  if (!charged) {
    throw new Refusal(429, 'too_many_codes', 'No more codes can be sent today. Try tomorrow.');
  }
  return { email, type: 'sign-in' };
}

/**
 * The signed-in player, who has to be the one that the page shows: another tab can have changed
 * the account since. Better Auth's own check comes later, and calls a player signed out when the
 * database can't answer. This one throws.
 */
async function currentUser({ auth, body, request }) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) throw new Refusal(401, 'signed_out', 'You are signed out. Sign in again.');
  if (body.email !== session.user.email) {
    throw new Refusal(
      409,
      'other_account',
      'Another account is signed in now, so nothing was changed. Close this and open it again.'
    );
  }
  return session.user;
}

async function prepareName(context) {
  const user = await currentUser(context);
  const name = normalizeName(context.body.name);
  if (name === null) {
    throw new Refusal(
      400,
      'name_rejected',
      'Pick a name of 1-16 letters, numbers, spaces, hyphens or underscores.'
    );
  }
  if (isBlockedName(name)) {
    throw new Refusal(400, 'name_blocked', 'That name is not available. Pick another.');
  }
  if (isWebAddress(name)) {
    throw new Refusal(400, 'name_url', "Names can't be web addresses. Pick another.");
  }
  context.userId = user.id;
  await recoverName(context, { name });
  return { name };
}

/** Also runs after a failed save: two players can pick the same free name at once. */
async function recoverName({ env, userId }, { name }) {
  if (await isNameTaken(env.DB, nameKey(name), userId)) {
    throw new Refusal(409, 'name_taken', 'Another player has that name. Pick another.');
  }
}

async function sendCode(env, email, code) {
  await env.EMAIL.send({
    to: email,
    from: { email: env.EMAIL_FROM, name: 'Dice Wars' },
    // Cloudflare logs subject lines for 31 days. Keep the code in the body.
    subject: 'Your Dice Wars sign-in code',
    text: `Your Dice Wars sign-in code is ${code}

Enter it in the game within ${CODE_MINUTES} minutes. Never share it with anyone.

If you didn't ask for a code, ignore this email. Nobody can sign in without it.
`,
  });
}

function publicUser(body) {
  return body?.user ? { name: body.user.name || null, email: body.user.email } : null;
}

function knownRefusal(code) {
  return Object.hasOwn(REFUSALS, code) ? new Refusal(...REFUSALS[code]) : null;
}

async function refusalFrom(response) {
  const body = await response.json().catch(() => null);
  return (
    knownRefusal(body?.code) ??
    new Error(`Better Auth answered ${response.status} ${body?.code ?? ''}`)
  );
}

function withCookies(reply, response) {
  for (const cookie of response.headers.getSetCookie()) reply.headers.append('Set-Cookie', cookie);
  return reply;
}

function corsHeaders(origins, origin) {
  if (!origins.includes(origin)) return { Vary: 'Origin' };
  return {
    Vary: 'Origin',
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
  };
}

function json(cors, status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...cors,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function clientAddress(request) {
  return networkOf(request.headers.get('CF-Connecting-IP') ?? 'unknown');
}

function utcDay(date) {
  return date.toISOString().slice(0, 10);
}

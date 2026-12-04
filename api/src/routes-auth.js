// Sign-up / sign-in routes. Accounts live in the SharePoint list "Потребители" (lib/accounts.js).
import { deleteAccount, externalSignIn, forgotPassword, login, mailEnabled, refreshSession, register, resetPassword, updateProfile, verifyEmail } from './lib/accounts.js';
import { requireUser, verifyMicrosoftToken } from './lib/auth.js';
import { HttpError, ValidationError } from './lib/errors.js';
import { clearCookie, finish, PROVIDERS, safeReturnUrl, startUrl } from './lib/oauth.js';
import { clientIp, rateLimit } from './lib/security.js';

const MIN = 60_000;
const json = (status, body) => ({ status, jsonBody: body, headers: { 'cache-control': 'no-store' } });

async function body(request) {
  try { return (await request.json()) || {}; } catch { throw new ValidationError('Невалидна заявка.'); }
}

function fail(context, err) {
  if (err instanceof HttpError) return json(err.status, { error: err.message });
  context.error(err);
  return json(500, { error: 'Възникна грешка. Опитайте отново по-късно.' });
}

/** POST route with a JSON body and per-IP rate limit. */
const post = (name, route, limit, action) => ({
  name, route, methods: ['POST'],
  handler: async (request, context) => {
    try {
      rateLimit(`${name}:${clientIp(request)}`, limit, 15 * MIN);
      return json(200, await action(await body(request)));
    } catch (err) {
      return fail(context, err);
    }
  },
});

export const authRoutes = [
  {
    name: 'authConfig', route: 'auth/config', methods: ['GET'],
    handler: async () => json(200, {
      email: true,
      emailVerification: mailEnabled(),
      google: PROVIDERS.google.enabled(),
      facebook: PROVIDERS.facebook.enabled(),
      microsoft: process.env.MS_CLIENT_ID || null,
    }),
  },

  post('authRegister', 'auth/register', 10, (b) => {
    if (b.website) throw new ValidationError('Невалидна заявка.'); // honeypot field, invisible to people
    return register(b);
  }),
  post('authLogin', 'auth/login', 30, login),
  post('authVerify', 'auth/verify', 20, verifyEmail),
  post('authForgot', 'auth/forgot', 5, forgotPassword),
  post('authReset', 'auth/reset', 10, resetPassword),
  post('authMicrosoft', 'auth/microsoft', 30, async (b) => externalSignIn(await verifyMicrosoftToken(b.accessToken))),

  {
    name: 'authMe', route: 'auth/me', methods: ['GET'],
    handler: async (request, context) => {
      try {
        const { itemId, ...user } = await requireUser(request);
        return json(200, { ...user, ...(await refreshSession(itemId)) });
      } catch (err) { return fail(context, err); }
    },
  },
  {
    name: 'authMeUpdate', route: 'auth/me', methods: ['PATCH'],
    handler: async (request, context) => {
      try { return json(200, await updateProfile(await requireUser(request), await body(request))); } catch (err) { return fail(context, err); }
    },
  },
  {
    name: 'authMeDelete', route: 'auth/me', methods: ['DELETE'],
    handler: async (request, context) => {
      try { return json(200, await deleteAccount(await requireUser(request))); } catch (err) { return fail(context, err); }
    },
  },

  {
    name: 'oauthStart', route: 'auth/{provider}/start', methods: ['GET'],
    handler: async (request, context) => {
      const { provider } = request.params;
      if (!PROVIDERS[provider]?.enabled()) return json(404, { error: 'Този начин за вход не е включен.' });
      try {
        rateLimit(`oauth:${clientIp(request)}`, 30, 15 * MIN);
        const { location, cookie } = await startUrl(provider, request.query.get('return'));
        return { status: 302, headers: { location, 'set-cookie': cookie, 'cache-control': 'no-store' } };
      } catch (err) {
        return fail(context, err);
      }
    },
  },
  {
    name: 'oauthCallback', route: 'auth/{provider}/callback', methods: ['GET'],
    handler: async (request, context) => {
      const { provider } = request.params;
      if (!PROVIDERS[provider]?.enabled()) return json(404, { error: 'Този начин за вход не е включен.' });
      let returnUrl = null;
      let fragment;
      try {
        const result = await finish(provider, request);
        returnUrl = result.returnUrl;
        if (result.error) {
          fragment = `login-error=${encodeURIComponent(result.error)}`;
        } else {
          const { token } = await externalSignIn({ provider, ...result.profile });
          fragment = `session=${token}`;
        }
      } catch (err) {
        if (!(err instanceof HttpError)) context.error(err);
        fragment = `login-error=${encodeURIComponent(err instanceof HttpError ? err.message : 'Входът не беше успешен. Опитайте отново.')}`;
      }
      return {
        status: 302,
        headers: { location: `${returnUrl || safeReturnUrl('')}#${fragment}`, 'set-cookie': clearCookie(), 'cache-control': 'no-store' },
      };
    },
  },
];

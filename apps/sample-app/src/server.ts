/**
 * Sample customer application: a server-rendered web app that signs users in with AuthaaS.
 * Shows the complete integration: login redirect, callback, app session, refresh, logout.
 * Sessions live in memory because this is a demo; use your normal session store.
 */
import {
  createAuthClient,
  type AuthClient,
  type AuthSession,
  type LoginTransaction,
} from '@authaas/sdk-node';
import express, { type Request, type Response } from 'express';
import { randomBytes } from 'node:crypto';

const env = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is required`);
  return v;
};

const origin = env('SAMPLE_APP_ORIGIN');
const port = Number(new URL(origin).port || 3002);
// Discovery runs on first use (and retries after a failure) so start-up order doesn't matter.
let client: Promise<AuthClient> | undefined;
const auth = () =>
  (client ??= createAuthClient({
    issuer: env('OIDC_ISSUER'),
    clientId: env('SAMPLE_APP_CLIENT_ID'),
    clientSecret: env('SAMPLE_APP_CLIENT_SECRET'),
    redirectUri: `${origin}/callback`,
    scope: 'openid profile email offline_access',
  }).catch((err: unknown) => {
    client = undefined;
    throw err;
  }));

interface AppSession {
  pending?: LoginTransaction;
  user?: AuthSession;
  name?: string;
  email?: string;
  refreshedAt?: Date;
}
const sessions = new Map<string, AppSession>();
const COOKIE = 'sample_sid';

function session(req: Request, res: Response): AppSession {
  const sid = req.headers.cookie?.match(new RegExp(`${COOKIE}=([\\w-]+)`))?.[1];
  if (sid && sessions.has(sid)) return sessions.get(sid)!;
  const id = randomBytes(24).toString('base64url');
  const fresh: AppSession = {};
  sessions.set(id, fresh);
  res.cookie(COOKIE, id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: origin.startsWith('https:'),
    path: '/',
  });
  return fresh;
}

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Sample App</title>
<style>body{font-family:system-ui,sans-serif;max-width:640px;margin:48px auto;padding:0 16px;line-height:1.5}
a.button,button{display:inline-block;padding:10px 16px;border-radius:8px;background:#2a55e5;color:#fff;text-decoration:none;border:0;font:inherit;cursor:pointer}
pre{background:#0001;padding:12px;border-radius:8px;overflow:auto}</style></head><body>
<h1>Sample App</h1>${body}</body></html>`;

const app = express();
app.disable('x-powered-by');

app.get('/', (req, res) => {
  const s = session(req, res);
  if (!s.user) {
    return res.send(
      page(
        `<p>You are signed out.</p><a class="button" href="/login" id="login">Sign in with AuthaaS</a>`,
      ),
    );
  }
  res.send(
    page(`<p id="welcome">Signed in${s.name ? ` as <strong>${esc(s.name)}</strong>` : ''}.</p>
<p>Email shared with this app: <span id="email">${s.email ? esc(s.email) : 'none'}</span></p>
<p>Your user id in this app (pairwise <code>sub</code>):</p><pre id="sub">${esc(s.user.sub)}</pre>
<p>ID token claims:</p><pre>${esc(JSON.stringify(s.user.claims, null, 2))}</pre>
${s.refreshedAt ? `<p id="refreshed">Tokens refreshed at ${esc(s.refreshedAt.toISOString())}</p>` : ''}
<form method="post" action="/refresh" style="display:inline"><button id="refresh">Refresh tokens</button></form>
<form method="post" action="/logout" style="display:inline"><button id="logout">Sign out</button></form>`),
  );
});

app.get('/login', async (req, res) => {
  const { url, transaction } = await (await auth()).startLogin();
  session(req, res).pending = transaction;
  res.redirect(url);
});

app.get('/callback', async (req, res) => {
  const s = session(req, res);
  const pending = s.pending;
  delete s.pending;
  if (!pending) return res.redirect('/');
  try {
    const client = await auth();
    s.user = await client.finishLogin(new URL(req.originalUrl, origin), pending);
    const profile = await client.fetchUserInfo(s.user);
    s.name = profile.name;
    s.email = profile.email;
    res.redirect('/');
  } catch (err) {
    res
      .status(400)
      // OAuth errors (e.g. access_denied when the user clicks Deny) carry a standard code.
      .send(
        page(
          `<p>Sign-in failed: ${esc((err as { error?: string }).error ?? (err as Error).message)}</p><a href="/">Back</a>`,
        ),
      );
  }
});

app.post('/refresh', async (req, res) => {
  const s = session(req, res);
  if (s.user?.refreshToken) {
    s.user = await (await auth()).refresh(s.user.refreshToken);
    s.refreshedAt = new Date();
  }
  res.redirect('/');
});

app.post('/logout', async (req, res) => {
  const s = session(req, res);
  const idToken = s.user?.idToken;
  delete s.user;
  res.redirect(idToken ? (await auth()).logoutUrl(idToken, `${origin}/`) : '/');
});

app.listen(port, () => process.stdout.write(`Sample app on ${origin}\n`));

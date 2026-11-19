/**
 * "Acme Notes": a sample customer product that signs users in with AuthaaS.
 * Shows the complete integration: login redirect, callback, app session, protected pages,
 * refresh-token rotation and logout. Sessions and notes live in memory because this is a
 * demo; use your normal session store and database.
 */
import {
  createAuthClient,
  type AuthClient,
  type AuthSession,
  type LoginTransaction,
} from '@authaas/sdk-node';
import express, { type NextFunction, type Request, type Response } from 'express';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  dashboardPage,
  errorPage,
  landingPage,
  profilePage,
  settingsPage,
  type Note,
  type ViewUser,
} from './views.js';

const env = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is required`);
  return v;
};

const origin = env('SAMPLE_APP_ORIGIN');
const portalOrigin = process.env.PORTAL_ORIGIN ?? 'http://localhost:3000';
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
  tokens?: AuthSession;
  user?: ViewUser;
  refreshedAt?: Date;
}
const sessions = new Map<string, AppSession>();
/** Notes per user, keyed by the pairwise `sub` AuthaaS gives this organization. */
const notes = new Map<string, Note[]>();
const COOKIE = 'acme_sid';

function newSessionId(res: Response) {
  const id = randomBytes(24).toString('base64url');
  res.cookie(COOKIE, id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: origin.startsWith('https:'),
    path: '/',
  });
  return id;
}

function session(req: Request, res: Response): AppSession {
  const sid = req.headers.cookie?.match(new RegExp(`${COOKIE}=([\\w-]+)`))?.[1];
  if (sid && sessions.has(sid)) return sessions.get(sid)!;
  const fresh: AppSession = {};
  sessions.set(newSessionId(res), fresh);
  return fresh;
}

const app = express();
app.disable('x-powered-by');
app.use(express.static(fileURLToPath(new URL('./public', import.meta.url)), { maxAge: '1h' }));
app.use(express.urlencoded({ extended: false, limit: '16kb' }));

// Same-origin POSTs only (defence in depth on top of SameSite=Lax cookies).
app.use((req: Request, res: Response, next: NextFunction) => {
  const o = req.get('origin');
  if (req.method === 'POST' && o && o !== origin) {
    return res
      .status(403)
      .send(errorPage('Request blocked', 'Cross-site requests are not allowed.'));
  }
  next();
});

const requireUser = (req: Request, res: Response, next: NextFunction) =>
  session(req, res).user ? next() : res.redirect('/login');

app.get('/', (req, res) => {
  res.send(landingPage(session(req, res).user));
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
    const tokens = await client.finishLogin(new URL(req.originalUrl, origin), pending);
    const profile = await client.fetchUserInfo(tokens);
    // New session id after sign-in (prevents session fixation).
    const signedIn: AppSession = {
      tokens,
      user: { sub: tokens.sub, name: profile.name, email: profile.email },
    };
    sessions.set(newSessionId(res), signedIn);
    res.redirect('/app');
  } catch (err) {
    // OAuth errors (e.g. access_denied when the user clicks Deny) carry a standard code.
    const code = (err as { error?: string }).error ?? (err as Error).message;
    res.status(400).send(errorPage('Sign-in failed', `Sign-in failed: ${code}`));
  }
});

app.get('/app', requireUser, (req, res) => {
  const user = session(req, res).user!;
  res.send(dashboardPage(user, notes.get(user.sub) ?? []));
});

app.post('/app/notes', requireUser, (req, res) => {
  const user = session(req, res).user!;
  const text = String(req.body?.text ?? '')
    .trim()
    .slice(0, 2000);
  if (text) {
    const list = notes.get(user.sub) ?? [];
    list.unshift({ id: randomBytes(8).toString('hex'), text, createdAt: new Date() });
    notes.set(user.sub, list);
  }
  res.redirect('/app');
});

app.post('/app/notes/:id/delete', requireUser, (req, res) => {
  const user = session(req, res).user!;
  notes.set(
    user.sub,
    (notes.get(user.sub) ?? []).filter((n) => n.id !== req.params.id),
  );
  res.redirect('/app');
});

app.get('/app/profile', requireUser, (req, res) => {
  const s = session(req, res);
  res.send(
    profilePage(s.user!, {
      expiresAt: s.tokens?.expiresAt,
      refreshedAt: s.refreshedAt,
      hasRefresh: Boolean(s.tokens?.refreshToken),
    }),
  );
});

app.post('/app/refresh', requireUser, async (req, res) => {
  const s = session(req, res);
  try {
    if (s.tokens?.refreshToken) {
      s.tokens = await (await auth()).refresh(s.tokens.refreshToken);
      s.refreshedAt = new Date();
    }
    res.redirect('/app/profile');
  } catch {
    // Access was removed in the AuthaaS account, or the token was reused: sign in again.
    delete s.user;
    delete s.tokens;
    res.redirect('/login');
  }
});

app.get('/app/settings', requireUser, (req, res) => {
  res.send(settingsPage(session(req, res).user!, portalOrigin));
});

app.post('/logout', async (req, res) => {
  const s = session(req, res);
  const idToken = s.tokens?.idToken;
  delete s.user;
  delete s.tokens;
  res.redirect(idToken ? (await auth()).logoutUrl(idToken, `${origin}/`) : '/');
});

app.use((req, res) => {
  res
    .status(404)
    .send(errorPage('Page not found', 'That page does not exist.', session(req, res).user));
});

app.listen(port, () => process.stdout.write(`Acme Notes on ${origin}\n`));

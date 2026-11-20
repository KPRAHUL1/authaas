/**
 * Ready-to-paste integration code for one application, matching the docs guides on the website
 * and the Node SDK (createAuthClient, startLogin, finishLogin). Never includes the client secret:
 * confidential apps read it from AUTHORA_CLIENT_SECRET.
 */

/** Applications that sign users in; an API only receives their access tokens. */
export type ClientType = 'WEB' | 'SPA' | 'NATIVE';
export type AppType = ClientType | 'API';
export type Framework = 'express' | 'nextjs' | 'spa' | 'native';

export interface SnippetInput {
  issuer: string;
  clientId: string;
  type: ClientType;
  redirectUri: string | undefined;
}

export interface CodeBlock {
  title: string;
  code: string;
}

export const FRAMEWORKS: {
  key: Framework;
  label: string;
  /** Path of the matching guide under the docs base URL. */
  guide: string;
  /** The application type the guide is written for. */
  forType: ClientType;
}[] = [
  { key: 'express', label: 'Node / Express', guide: '/guides/express/', forType: 'WEB' },
  { key: 'nextjs', label: 'Next.js', guide: '/guides/nextjs/', forType: 'WEB' },
  { key: 'spa', label: 'Single-page app', guide: '/guides/spa/', forType: 'SPA' },
  { key: 'native', label: 'Native', guide: '/guides/native/', forType: 'NATIVE' },
];

export const TYPE_LABELS: Record<AppType, string> = {
  WEB: 'Web app',
  SPA: 'Single-page app',
  NATIVE: 'Native / mobile app',
  API: 'API',
};

/** The framework tab to open first for an application type. */
export const defaultFramework = (type: ClientType): Framework =>
  type === 'SPA' ? 'spa' : type === 'NATIVE' ? 'native' : 'express';

/** Origin and callback path of an http(s) redirect URI, with the quickstart's defaults. */
function parts(redirectUri: string | undefined) {
  try {
    const url = new URL(redirectUri ?? '');
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      const port = url.port || (url.protocol === 'https:' ? '443' : '80');
      return { origin: url.origin, path: url.pathname, port };
    }
  } catch {
    // fall through
  }
  return { origin: 'http://localhost:8080', path: '/callback', port: '8080' };
}

export function snippets(fw: Framework, input: SnippetInput): CodeBlock[] {
  const { issuer, clientId } = input;
  const redirectUri = input.redirectUri ?? 'http://localhost:8080/callback';
  const secretLine =
    input.type === 'WEB' ? `\n  clientSecret: process.env.AUTHORA_CLIENT_SECRET,` : '';
  const env =
    (input.type === 'WEB' ? 'AUTHORA_CLIENT_SECRET=paste-the-secret-you-copied\n' : '') +
    'SESSION_SECRET=a-long-random-string';
  const { origin, path, port } = parts(input.redirectUri);

  switch (fw) {
    case 'express':
      return [
        { title: 'Terminal', code: 'npm install @authaas/sdk-node express express-session' },
        { title: '.env', code: env },
        {
          title: 'server.ts',
          code: `import express from 'express';
import session from 'express-session';
import { createAuthClient } from '@authaas/sdk-node';

const auth = await createAuthClient({
  issuer: '${issuer}',
  clientId: '${clientId}',${secretLine}
  redirectUri: '${redirectUri}',
});

const app = express();
app.use(session({ secret: process.env.SESSION_SECRET!, resave: false, saveUninitialized: false }));

// Send the user to hosted login. Keep the transaction (PKCE verifier, state, nonce) server-side.
app.get('/login', async (req, res) => {
  const { url, transaction } = await auth.startLogin();
  req.session.login = transaction;
  res.redirect(url);
});

// Authora redirects back here with a one-time code.
app.get('${path}', async (req, res) => {
  const transaction = req.session.login;
  delete req.session.login;
  if (!transaction) return res.redirect('/');
  const tokens = await auth.finishLogin(new URL(req.originalUrl, '${origin}'), transaction);
  req.session.user = { sub: tokens.sub, idToken: tokens.idToken };
  res.redirect('/');
});

app.get('/', (req, res) => {
  res.send(req.session.user ? \`Signed in as \${req.session.user.sub}\` : '<a href="/login">Sign in</a>');
});

app.listen(${port});`,
        },
      ];

    case 'nextjs':
      return [
        { title: 'Terminal', code: 'npm install @authaas/sdk-node jose' },
        { title: '.env.local', code: env },
        {
          title: 'lib/auth.ts',
          code: `import 'server-only';
import { createAuthClient, type AuthClient } from '@authaas/sdk-node';

// Discovery runs on first use and retries after a failure.
let client: Promise<AuthClient> | undefined;
export const auth = () =>
  (client ??= createAuthClient({
    issuer: '${issuer}',
    clientId: '${clientId}',${secretLine.replace('\n', '\n  ')}
    redirectUri: '${redirectUri}',
  }).catch((err) => {
    client = undefined;
    throw err;
  }));`,
        },
        {
          title: 'app/auth/login/route.ts',
          code: `import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { setCookie } from '@/lib/session'; // encrypted-cookie helpers from the Next.js guide

export async function GET() {
  const { url, transaction } = await (await auth()).startLogin();
  await setCookie('login', transaction, 600);
  redirect(url);
}`,
        },
        {
          title: `app${path === '/' ? '' : path}/route.ts`,
          code: `import type { LoginTransaction } from '@authaas/sdk-node';
import { redirect } from 'next/navigation';
import type { NextRequest } from 'next/server';
import { auth } from '@/lib/auth';
import { getCookie, setCookie } from '@/lib/session';

export async function GET(req: NextRequest) {
  const transaction = await getCookie<LoginTransaction>('login');
  if (!transaction) redirect('/');
  const url = new URL(req.nextUrl.pathname + req.nextUrl.search, '${origin}');
  const tokens = await (await auth()).finishLogin(url, transaction);
  await setCookie('session', { sub: tokens.sub, idToken: tokens.idToken }, 60 * 60 * 8);
  redirect('/');
}`,
        },
      ];

    case 'spa':
      return [
        { title: 'Terminal', code: 'npm install oauth4webapi' },
        {
          title: 'auth.ts',
          code: `import * as oauth from 'oauth4webapi';

const issuer = new URL('${issuer}');
const as = await oauth.processDiscoveryResponse(issuer, await oauth.discoveryRequest(issuer));
const client = { client_id: '${clientId}' };

// Sign in: keep verifier/state/nonce in sessionStorage for this tab only.
export async function signIn() {
  const verifier = oauth.generateRandomCodeVerifier();
  const state = oauth.generateRandomState();
  const nonce = oauth.generateRandomNonce();
  sessionStorage.setItem('login', JSON.stringify({ verifier, state, nonce }));
  const url = new URL(as.authorization_endpoint!);
  url.search = new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: '${redirectUri}',
    response_type: 'code',
    scope: 'openid profile',
    state,
    nonce,
    code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
    code_challenge_method: 'S256',
  }).toString();
  location.assign(url);
}`,
        },
      ];

    case 'native':
      return [
        { title: 'Terminal', code: 'npm install react-native-app-auth' },
        {
          title: 'auth.ts',
          code: `import { authorize } from 'react-native-app-auth';

// Opens hosted login in the system browser (never an embedded web view).
const result = await authorize({
  issuer: '${issuer}',
  clientId: '${clientId}',
  redirectUrl: '${redirectUri}',
  scopes: ['openid', 'profile', 'offline_access'],
  usePKCE: true,
});`,
        },
      ];
  }
}

/** Where an API finds the keys that sign its access tokens (oidc-provider's jwks_uri). */
export const jwksUrl = (issuer: string) => `${issuer}/jwks`;

/**
 * For an API resource: verify the JWT access tokens Authora issues for it, and have a client
 * app ask for one with `resource` (matching the protect-api guide).
 */
export const apiSnippets = (issuer: string, identifier: string): CodeBlock[] => [
  { title: 'Terminal', code: 'npm install jose' },
  {
    title: 'auth.ts (your API)',
    code: `import { createRemoteJWKSet, jwtVerify } from 'jose';

// Keys are cached and refreshed when Authora rotates them.
const jwks = createRemoteJWKSet(new URL('${jwksUrl(issuer)}'));

/** Returns the caller's claims, or throws if the token is not for this API. */
export async function verifyAccessToken(authorization: string | undefined) {
  const token = authorization?.match(/^Bearer (.+)$/)?.[1];
  if (!token) throw new Error('Missing bearer token');
  const { payload } = await jwtVerify(token, jwks, {
    issuer: '${issuer}',
    audience: '${identifier}',
    typ: 'at+jwt',
    algorithms: ['RS256'],
  });
  // sub: the same pairwise user id your apps see. client_id: the app that called you.
  return { sub: payload.sub!, clientId: payload.client_id as string, scope: payload.scope };
}`,
  },
  {
    title: 'Calling the API from your app (Node SDK)',
    code: `const auth = await createAuthClient({
  issuer: '${issuer}',
  clientId: 'your-app-client-id',
  clientSecret: process.env.AUTHORA_CLIENT_SECRET, // web apps only
  redirectUri: 'http://localhost:8080/callback',
  resource: '${identifier}', // the access token is now a JWT for this API
});

// After finishLogin(...), call your API (its URL; the identifier is only a name):
await fetch('https://your-api.example/orders', {
  headers: { authorization: \`Bearer \${session.accessToken}\` },
});

// Without the SDK, add resource=${encodeURIComponent(identifier)} to the authorization request.`,
  },
];

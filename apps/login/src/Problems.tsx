import { Card } from './App.js';
import { oidcProblem, safeHomeUrl, type Problem } from './errors.js';
import { ui } from './ui.js';

/** The app being signed in to, as the server described it. */
export interface AppInfo {
  name: string;
  homeUrl?: string;
}

const APP_KEY = 'authora:app';

/**
 * Remembers the app of this tab's sign-in, so that the page shown after the sign-in expires
 * (when the server no longer knows it) can still link back to it. Written only from our own
 * API's answer; read back through safeHomeUrl.
 */
export function rememberApp(app: AppInfo) {
  try {
    sessionStorage.setItem(APP_KEY, JSON.stringify({ name: app.name, homeUrl: app.homeUrl }));
  } catch {
    // Storage blocked: the expired page falls back to generic copy.
  }
}

export function rememberedApp(): AppInfo | undefined {
  try {
    const app = JSON.parse(sessionStorage.getItem(APP_KEY) ?? 'null') as Partial<AppInfo> | null;
    return typeof app?.name === 'string' ? { name: app.name, homeUrl: app.homeUrl } : undefined;
  } catch {
    return undefined;
  }
}

export function Reference({ id }: { id?: string }) {
  if (!id) return null;
  return (
    <p className={ui.hint}>
      Support reference: <span className={ui.reference}>{id}</span>
    </p>
  );
}

/** A page-level failure in the sign-in layout. Never shows internal detail. */
export function ProblemPage({
  problem,
  app,
  onRetry,
}: {
  problem: Problem;
  app?: AppInfo;
  onRetry?: () => void;
}) {
  const home = safeHomeUrl(app?.homeUrl);
  return (
    <Card title={problem.title}>
      <p className={ui.text} role="alert">
        {problem.message}
      </p>
      {problem.kind === 'expired' &&
        (home ? (
          <a className={`${ui.primary} text-center`} href={home}>
            Back to {app!.name}
          </a>
        ) : (
          <p className={ui.hint}>
            Go back to the app or website you were signing in to, and choose sign in again.
          </p>
        ))}
      {onRetry && (problem.kind === 'server' || problem.kind === 'rate_limited') && (
        <button className={ui.secondary} onClick={onRetry}>
          Try again
        </button>
      )}
      <Reference id={problem.requestId} />
    </Card>
  );
}

/** /error: OIDC errors the provider could not send back to the app. */
export function OidcErrorPage() {
  const query = new URLSearchParams(window.location.search);
  const problem = oidcProblem(query.get('code'), query.get('ref'));
  return <ProblemPage problem={problem} app={rememberedApp()} />;
}

export type HelpReason = 'no-webauthn' | 'not-supported' | 'trouble';

export const HELP_TITLES: Record<HelpReason, string> = {
  'no-webauthn': 'This browser can’t use passkeys',
  'not-supported': 'This device couldn’t use a passkey',
  trouble: 'Other ways to sign in',
};

const WHY: Record<HelpReason, string> = {
  'no-webauthn':
    'Signing in here uses passkeys, and this browser doesn’t support them. It may be out of date, or a browser built into another app, such as a mail or social app.',
  'not-supported':
    'Your browser or device couldn’t create or use the kind of passkey this sign-in needs: one unlocked with your fingerprint, face or screen lock.',
  trouble: 'If no passkey appeared, or it didn’t work, you have other options.',
};

/**
 * "Passkeys not supported" and "having trouble": why, what to do instead (another browser, a
 * phone through the browser's QR code, a security key) and the recovery path. Never a dead end.
 */
export function PasskeyHelp({
  reason,
  app,
  onRetry,
  onRecover,
}: {
  reason: HelpReason;
  app: AppInfo;
  /** Back to the sign-in screen; absent when the browser cannot run passkeys at all. */
  onRetry?: () => void;
  onRecover: () => void;
}) {
  const home = safeHomeUrl(app.homeUrl);
  const canRun = reason !== 'no-webauthn';
  return (
    <>
      <p className={ui.text}>{WHY[reason]}</p>
      <ol className={ui.steps}>
        {canRun && (
          <li>
            <strong>Use your phone.</strong> In the passkey prompt, choose to use a phone or tablet,
            then scan the QR code with the phone that has your passkey.
          </li>
        )}
        {canRun && (
          <li>
            <strong>Use a security key.</strong> Insert or tap it when the prompt asks.
          </li>
        )}
        <li>
          <strong>Switch browser.</strong> Open {app.name} in an up-to-date Chrome, Safari, Edge or
          Firefox and sign in again. In an app’s built-in browser, choose “Open in browser” first.
        </li>
      </ol>
      {onRetry ? (
        <button className={ui.primary} onClick={onRetry} autoFocus>
          Try again
        </button>
      ) : (
        home && (
          <a className={`${ui.primary} text-center`} href={home}>
            Back to {app.name}
          </a>
        )
      )}
      <p className={ui.hint}>
        Lost your passkey?{' '}
        {canRun
          ? 'Use a recovery code or your recovery email or phone.'
          : 'You can start recovery with your email or phone here and finish it in a browser that supports passkeys.'}
      </p>
      <button className={ui.secondary} onClick={onRecover}>
        Recover your account
      </button>
    </>
  );
}

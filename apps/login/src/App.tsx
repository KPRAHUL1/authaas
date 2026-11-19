import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  WebAuthnError,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { ui } from './ui.js';
import { ApiError, interactionApi, type InteractionApi, type InteractionDetails } from './api.js';

type Step =
  'loading' | 'home' | 'signup' | 'add-recovery' | 'recover' | 'consent' | 'done' | 'fatal';
type Redirect = { redirectTo: string };

const uid = window.location.pathname.match(/^\/interaction\/([^/]+)/)?.[1];

function message(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (
    err instanceof WebAuthnError ||
    (err instanceof DOMException && err.name === 'NotAllowedError')
  ) {
    return 'The passkey prompt was closed or timed out. Please try again.';
  }
  return 'Something went wrong. Please try again.';
}

export function App() {
  const api = useMemo(() => (uid ? interactionApi(uid) : null), []);
  const [step, setStep] = useState<Step>('loading');
  const [details, setDetails] = useState<InteractionDetails>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const go = (r: Redirect) => {
    setStep('done');
    window.location.assign(r.redirectTo);
  };

  /** Runs an action with a busy flag and a single, announced error message. */
  const run = (action: () => Promise<void>) => async () => {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!api) {
      setStep('fatal');
      return;
    }
    // Interactions are single-use: an effect run that was superseded must not act.
    let active = true;
    api
      .details()
      .then(async (d) => {
        if (!active) return;
        setDetails(d);
        if (d.prompt === 'consent') {
          // Already approved (or first-party): the server re-checks before granting.
          if (!d.consent?.required) return go(await api.post<Redirect>('/consent'));
          return setStep('consent');
        }
        setStep(d.signedUp ? 'add-recovery' : 'home');
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(message(err));
        setStep('fatal');
      });
    return () => {
      active = false;
    };
  }, [api]);

  if (!browserSupportsWebAuthn()) {
    return (
      <Card title="Passkeys are not supported">
        <p className={ui.text}>
          This browser cannot use passkeys. Please use an up-to-date version of Chrome, Safari, Edge
          or Firefox.
        </p>
      </Card>
    );
  }
  if (step === 'loading' || step === 'done') return <Card title="One moment…" />;
  if (step === 'fatal' || !api || !details) {
    return (
      <Card title="This sign-in link has expired">
        <p className={ui.text}>
          {error ?? 'Return to the application and start signing in again.'}
        </p>
      </Card>
    );
  }

  const appName = details.client.name;
  const props = { api, busy, run, go, error };

  return (
    <Card title={titles[step](appName)} subtitle={details.client.organization}>
      {step === 'home' && (
        <Home {...props} onSignup={() => setStep('signup')} onRecover={() => setStep('recover')} />
      )}
      {step === 'signup' && (
        <Signup
          {...props}
          onBack={() => setStep('home')}
          onCreated={() => setStep('add-recovery')}
        />
      )}
      {step === 'add-recovery' && <AddRecovery {...props} />}
      {step === 'recover' && <Recover {...props} onBack={() => setStep('home')} />}
      {step === 'consent' && (
        <Consent {...props} appName={appName} scopes={details.consent!.scopes} />
      )}
    </Card>
  );
}

const titles: Record<Exclude<Step, 'loading' | 'done' | 'fatal'>, (app: string) => string> = {
  home: (app) => `Sign in to ${app}`,
  signup: () => 'Create your account',
  'add-recovery': () => 'Add a recovery method',
  recover: () => 'Recover your account',
  consent: (app) => `${app} wants to access your account`,
};

function Consent({
  api,
  busy,
  error,
  run,
  go,
  appName,
  scopes,
}: StepProps & { appName: string; scopes: { scope: string; description: string }[] }) {
  const allow = run(async () => go(await api.post<Redirect>('/consent', { approve: true })));
  const deny = run(async () => go(await api.post<Redirect>('/abort')));
  return (
    <>
      <p className={ui.text}>
        <strong>{appName}</strong> will be able to:
      </p>
      <ul className={ui.scopes}>
        {scopes.map((s) => (
          <li key={s.scope}>{s.description}</li>
        ))}
      </ul>
      <button className={ui.primary} onClick={allow} disabled={busy} autoFocus>
        Allow
      </button>
      <button className={ui.secondary} onClick={deny} disabled={busy}>
        Deny
      </button>
      <ErrorText error={error} />
      <p className={ui.hint}>
        Only allow apps you trust. You can remove access at any time from your AuthaaS account.
      </p>
    </>
  );
}

interface StepProps {
  api: InteractionApi;
  busy: boolean;
  error?: string;
  run: (action: () => Promise<void>) => () => Promise<void>;
  go: (r: Redirect) => void;
}

function Home({
  api,
  busy,
  error,
  run,
  go,
  onSignup,
  onRecover,
}: StepProps & { onSignup: () => void; onRecover: () => void }) {
  const signIn = run(async () => {
    const optionsJSON = await api.post<PublicKeyCredentialRequestOptionsJSON>('/login/options');
    const credential = await startAuthentication({ optionsJSON });
    go(await api.post<Redirect>('/login/verify', { credential }));
  });
  const cancel = run(async () => go(await api.post<Redirect>('/abort')));
  return (
    <>
      <button className={ui.primary} onClick={signIn} disabled={busy} autoFocus>
        Sign in with a passkey
      </button>
      <ErrorText error={error} />
      <button className={ui.secondary} onClick={onSignup} disabled={busy}>
        Create an account
      </button>
      <div className={ui.links}>
        <button className={ui.link} onClick={onRecover} disabled={busy}>
          Lost your passkey?
        </button>
        <button className={ui.link} onClick={cancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </>
  );
}

function Signup({
  api,
  busy,
  error,
  run,
  onBack,
  onCreated,
}: StepProps & { onBack: () => void; onCreated: () => void }) {
  const [displayName, setDisplayName] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const optionsJSON = await api.post<PublicKeyCredentialCreationOptionsJSON>(
        '/signup/options',
        {
          displayName: displayName.trim() || undefined,
        },
      );
      const credential = await startRegistration({ optionsJSON });
      await api.post('/signup/verify', { credential });
      onCreated();
    })();
  };
  return (
    <form className={ui.form} onSubmit={submit}>
      <p className={ui.text}>
        No password needed. Your device unlocks your account with your fingerprint, face or screen
        lock.
      </p>
      <label className={ui.label}>
        Name <span className={ui.hint}>(optional)</span>
        <input
          className={ui.input}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          maxLength={64}
          autoComplete="name"
          autoFocus
        />
      </label>
      <button className={ui.primary} type="submit" disabled={busy}>
        Create a passkey
      </button>
      <ErrorText error={error} />
      <div className={ui.links}>
        <button type="button" className={ui.link} onClick={onBack}>
          Back
        </button>
      </div>
    </form>
  );
}

/** Two-phase email/phone verification shared by sign-up and recovery. */
function ContactForm({
  busy,
  error,
  onSend,
  onVerify,
  submitLabel,
}: {
  busy: boolean;
  error?: string;
  submitLabel: string;
  onSend: (target: { type: 'EMAIL' | 'PHONE'; value: string }) => Promise<boolean>;
  onVerify: (code: string) => void;
}) {
  const [type, setType] = useState<'EMAIL' | 'PHONE'>('EMAIL');
  const [value, setValue] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);

  if (!sent) {
    return (
      <form
        className={ui.form}
        onSubmit={async (e) => {
          e.preventDefault();
          setSent(await onSend({ type, value: value.trim() }));
        }}
      >
        <div className={ui.tabs} role="radiogroup" aria-label="Recovery method">
          {(['EMAIL', 'PHONE'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={type === t}
              className={type === t ? ui.tabActive : ui.tab}
              onClick={() => setType(t)}
            >
              {t === 'EMAIL' ? 'Email' : 'Phone'}
            </button>
          ))}
        </div>
        <label className={ui.label}>
          {type === 'EMAIL'
            ? 'Email address'
            : 'Phone number (with country code, e.g. +14155550123)'}
          <input
            className={ui.input}
            type={type === 'EMAIL' ? 'email' : 'tel'}
            autoComplete={type === 'EMAIL' ? 'email' : 'tel'}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            required
            autoFocus
          />
        </label>
        <button className={ui.primary} type="submit" disabled={busy || !value.trim()}>
          Send code
        </button>
        <ErrorText error={error} />
      </form>
    );
  }
  return (
    <form
      className={ui.form}
      onSubmit={(e) => {
        e.preventDefault();
        onVerify(code);
      }}
    >
      <p className={ui.text}>
        If <strong>{value}</strong> can receive messages, we sent it a 6-digit code.
      </p>
      <label className={ui.label}>
        Code
        <input
          className={ui.input}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          required
          autoFocus
        />
      </label>
      <button className={ui.primary} type="submit" disabled={busy || code.length !== 6}>
        {submitLabel}
      </button>
      <ErrorText error={error} />
      <div className={ui.links}>
        <button
          type="button"
          className={ui.link}
          onClick={() => {
            setSent(false);
            setCode('');
          }}
        >
          Use a different address
        </button>
      </div>
    </form>
  );
}

function AddRecovery({ api, busy, error, run, go }: StepProps) {
  const [added, setAdded] = useState<string[]>([]);
  const [adding, setAdding] = useState(true);
  const finish = run(async () => go(await api.post<Redirect>('/signup/finish')));
  const send = async (target: { type: 'EMAIL' | 'PHONE'; value: string }) => {
    let ok = false;
    await run(async () => {
      await api.post('/contacts/start', target);
      ok = true;
    })();
    return ok;
  };
  const verify = (code: string) =>
    void run(async () => {
      const c = await api.post<{ value: string }>('/contacts/verify', { code });
      setAdded((a) => [...a, c.value]);
      setAdding(false);
    })();

  return (
    <>
      <p className={ui.text}>
        Your passkey is ready. Add an email or phone so you can get back in if you lose your device.
      </p>
      {added.length > 0 && (
        <ul className={ui.added}>
          {added.map((a) => (
            <li key={a}>✓ {a}</li>
          ))}
        </ul>
      )}
      {adding ? (
        <ContactForm
          busy={busy}
          error={error}
          onSend={send}
          onVerify={verify}
          submitLabel="Verify"
        />
      ) : (
        <button className={ui.secondary} onClick={() => setAdding(true)} disabled={busy}>
          Add another
        </button>
      )}
      <button className={added.length ? ui.primary : ui.secondary} onClick={finish} disabled={busy}>
        {added.length ? 'Continue' : 'Skip for now'}
      </button>
      {!added.length && (
        <p className={ui.hint}>
          Without a recovery method, losing all your passkeys means losing your account.
        </p>
      )}
    </>
  );
}

function Recover({ api, busy, error, run, go, onBack }: StepProps & { onBack: () => void }) {
  const send = async (target: { type: 'EMAIL' | 'PHONE'; value: string }) => {
    let ok = false;
    await run(async () => {
      await api.post('/recovery/start', target);
      ok = true;
    })();
    return ok;
  };
  const verify = (code: string) =>
    void run(async () => {
      const optionsJSON = await api.post<PublicKeyCredentialCreationOptionsJSON>(
        '/recovery/verify',
        { code },
      );
      const credential = await startRegistration({ optionsJSON });
      go(await api.post<Redirect>('/recovery/passkey', { credential }));
    })();
  return (
    <>
      <p className={ui.text}>
        Enter a verified recovery email or phone. After you confirm the code, you will create a new
        passkey.
      </p>
      <ContactForm
        busy={busy}
        error={error}
        onSend={send}
        onVerify={verify}
        submitLabel="Verify and create passkey"
      />
      <div className={ui.links}>
        <button className={ui.link} onClick={onBack}>
          Back to sign in
        </button>
      </div>
    </>
  );
}

function ErrorText({ error }: { error?: string }) {
  return (
    <p className={ui.error} role="alert" aria-live="assertive">
      {error}
    </p>
  );
}

function Card({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children?: ReactNode;
}) {
  return (
    <div className={ui.page}>
      {/* Engineering-paper grid and a soft cobalt glow behind the card. */}
      <div
        aria-hidden
        className="absolute inset-0 bg-[linear-gradient(to_right,rgb(11_13_18/0.045)_1px,transparent_1px),linear-gradient(to_bottom,rgb(11_13_18/0.045)_1px,transparent_1px)] bg-[size:44px_44px] [mask-image:radial-gradient(ellipse_60%_55%_at_50%_45%,black_30%,transparent_100%)]"
      />
      <div
        aria-hidden
        className="absolute top-1/2 left-1/2 h-[34rem] w-[34rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(31_75_255/0.12),transparent)]"
      />
      <main className={ui.card}>
        <div
          className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-ink"
          aria-hidden
        >
          <svg
            viewBox="0 0 24 24"
            className="h-5 w-5"
            fill="none"
            stroke="white"
            strokeWidth="2.2"
            strokeLinecap="round"
          >
            <circle cx="12" cy="10" r="3.2" />
            <path d="M12 13.2V19M9.5 16.5h5" />
          </svg>
        </div>
        {/* Re-keyed per step so each step slides in. */}
        <div key={title} className="animate-step flex flex-col gap-3">
          <header className="mb-2">
            <h1 className={ui.title}>{title}</h1>
            {subtitle && <p className={ui.subtitle}>by {subtitle}</p>}
          </header>
          {children}
        </div>
        <footer className={ui.footer}>
          <svg
            viewBox="0 0 24 24"
            className="h-3.5 w-3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden
          >
            <rect x="5" y="11" width="14" height="9" rx="2" />
            <path d="M8 11V8a4 4 0 0 1 8 0v3" />
          </svg>
          Secured by AuthaaS · {window.location.host}
        </footer>
      </main>
    </div>
  );
}

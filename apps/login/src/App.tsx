import {
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  platformAuthenticatorIsAvailable,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import { ui } from './ui.js';
import { interactionApi, type InteractionApi, type InteractionDetails } from './api.js';
import { loadProblem, outcome, problem as problemOf, type Problem } from './errors.js';
import {
  HELP_TITLES,
  PasskeyHelp,
  ProblemPage,
  rememberApp,
  rememberedApp,
  type HelpReason,
} from './Problems.js';

type Step =
  | 'loading'
  | 'home'
  | 'risk-step-up'
  | 'blocked'
  | 'signup'
  | 'add-recovery'
  | 'recover'
  | 'consent'
  | 'help'
  | 'done';
type Redirect = { redirectTo: string };
type LoginVerifyResult =
  Redirect | { stepUpRequired: true; channel: 'EMAIL' | 'PHONE'; maskedTarget: string };

const uid = window.location.pathname.match(/^\/interaction\/([^/]+)/)?.[1];
/** No WebAuthn at all: sign-in and sign-up cannot work here, recovery can only start. */
const webauthn = browserSupportsWebAuthn();
/** A fresh autofill challenge before the server's 5-minute one expires. */
const AUTOFILL_REFRESH_MS = 4 * 60 * 1000;

export function App() {
  const api = useMemo(() => (uid ? interactionApi(uid) : null), []);
  const [step, setStep] = useState<Step>('loading');
  const [details, setDetails] = useState<InteractionDetails>();
  const [error, setError] = useState<string>();
  const [problem, setProblem] = useState<Problem>();
  const [help, setHelp] = useState<HelpReason>(webauthn ? 'trouble' : 'no-webauthn');
  const [busy, setBusy] = useState(false);
  /** Passkey autofill (conditional mediation), and whether this device has a built-in authenticator. */
  const [autofill, setAutofill] = useState(false);
  const [platform, setPlatform] = useState<boolean>();
  const [riskChallenge, setRiskChallenge] = useState<{
    channel: 'EMAIL' | 'PHONE';
    maskedTarget: string;
  }>();

  const go = useCallback((r: Redirect) => {
    setStep('done');
    window.location.assign(r.redirectTo);
  }, []);

  const handleLoginResult = useCallback(
    (result: LoginVerifyResult) => {
      if ('stepUpRequired' in result && result.stepUpRequired) {
        setRiskChallenge({ channel: result.channel, maskedTarget: result.maskedTarget });
        setError(undefined);
        setStep('risk-step-up');
        return;
      }
      go(result as Redirect);
    },
    [go],
  );

  /** Shows a failure where it belongs: on the form, as a page, or as passkey help. */
  const fail = useCallback((err: unknown) => {
    const o = outcome(err);
    if (o.show === 'page') setProblem(o.problem);
    else if (o.show === 'help') {
      setHelp('not-supported');
      setStep('help');
    } else if (o.show === 'inline') {
      setError(o.requestId ? `${o.message} Support reference: ${o.requestId}` : o.message);
    }
  }, []);

  /** Runs an action with a busy flag and a single, announced error message. */
  const run = useCallback(
    (action: () => Promise<void>) => async () => {
      setBusy(true);
      setError(undefined);
      try {
        await action();
      } catch (err) {
        fail(err);
      } finally {
        setBusy(false);
      }
    },
    [fail],
  );

  useEffect(() => {
    if (!webauthn) return;
    browserSupportsWebAuthnAutofill().then(setAutofill, () => setAutofill(false));
    platformAuthenticatorIsAvailable().then(setPlatform, () => setPlatform(false));
  }, []);

  useEffect(() => {
    if (!api) return;
    // Interactions are single-use: an effect run that was superseded must not act.
    let active = true;
    api
      .details()
      .then(async (d) => {
        if (!active) return;
        setDetails(d);
        rememberApp(d.client);
        if (d.prompt === 'consent') {
          // Already approved (or first-party): the server re-checks before granting.
          if (!d.consent?.required) return go(await api.post<Redirect>('/consent'));
          return setStep('consent');
        }
        setStep(d.signedUp ? 'add-recovery' : d.blocked ? 'blocked' : webauthn ? 'home' : 'help');
      })
      .catch((err: unknown) => {
        if (active) setProblem(loadProblem(err));
      });
    return () => {
      active = false;
    };
  }, [api, go]);

  if (!api) return <ProblemPage problem={problemOf('not_found')} />;
  if (problem) {
    return (
      <ProblemPage
        problem={problem}
        app={details?.client ?? rememberedApp()}
        onRetry={() => window.location.reload()}
      />
    );
  }
  if (step === 'loading' || step === 'done' || !details) return <Card title="One moment…" />;

  const app = details.client;
  const props = { api, busy, run, go, error };
  const home = () => {
    setError(undefined);
    setStep(webauthn ? 'home' : 'help');
  };
  const recover = () => {
    setError(undefined);
    setStep('recover');
  };

  return (
    <Card
      title={step === 'help' ? HELP_TITLES[help] : titles[step](app.name)}
      subtitle={app.organization}
    >
      {step === 'blocked' && (
        <Blocked
          {...props}
          organization={app.organization ?? 'This organization'}
          onOtherAccount={() => setStep('home')}
        />
      )}
      {step === 'home' && (
        <Home
          {...props}
          onVerify={handleLoginResult}
          fail={fail}
          autofill={autofill}
          platform={platform}
          onSignup={() => setStep('signup')}
          onRecover={recover}
          onHelp={() => {
            setError(undefined);
            setHelp('trouble');
            setStep('help');
          }}
        />
      )}
      {step === 'risk-step-up' && riskChallenge && (
        <RiskStepUp {...props} challenge={riskChallenge} onCancel={home} />
      )}
      {step === 'help' && (
        <PasskeyHelp
          reason={help}
          app={app}
          onRetry={webauthn ? home : undefined}
          onRecover={recover}
        />
      )}
      {step === 'signup' && (
        <Signup {...props} onBack={home} onCreated={() => setStep('add-recovery')} />
      )}
      {step === 'add-recovery' && <AddRecovery {...props} />}
      {step === 'recover' && <Recover {...props} canEnroll={webauthn} onBack={home} />}
      {step === 'consent' && (
        <Consent {...props} appName={app.name} scopes={details.consent!.scopes} />
      )}
    </Card>
  );
}

const titles: Record<Exclude<Step, 'loading' | 'done' | 'help'>, (app: string) => string> = {
  home: (app) => `Sign in to ${app}`,
  'risk-step-up': () => 'Confirm your sign-in',
  blocked: () => 'Access blocked',
  signup: () => 'Create your account',
  'add-recovery': () => 'Add a recovery method',
  recover: () => 'Recover your account',
  consent: (app) => `${app} wants to access your account`,
};

function RiskStepUp({
  api,
  busy,
  error,
  run,
  go,
  challenge,
  onCancel,
}: StepProps & {
  challenge: { channel: 'EMAIL' | 'PHONE'; maskedTarget: string };
  onCancel: () => void;
}) {
  const [code, setCode] = useState('');
  const verify = run(async () =>
    go(await api.post<Redirect>('/login/risk-verify', { code: code.trim() })),
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void verify();
  };
  return (
    <form className={ui.form} onSubmit={submit}>
      <p className={ui.text}>
        We noticed unusual sign-in activity. Enter the 6-digit code sent to{' '}
        <strong>{challenge.maskedTarget}</strong> ({challenge.channel.toLowerCase()}).
      </p>
      <label className={ui.label}>
        Verification code
        <input
          className={ui.input}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          disabled={busy}
          autoFocus
        />
      </label>
      <button className={ui.primary} type="submit" disabled={busy || !/^\d{6}$/.test(code.trim())}>
        Confirm sign-in
      </button>
      <button className={ui.secondary} type="button" onClick={onCancel} disabled={busy}>
        Back
      </button>
      <ErrorText error={error} />
    </form>
  );
}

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
        Only allow apps you trust. You can remove access at any time from your Authora account.
      </p>
    </>
  );
}

/** The app's organization blocked this account (ADR 0010); other apps are not affected. */
function Blocked({
  api,
  busy,
  error,
  run,
  go,
  organization,
  onOtherAccount,
}: StepProps & { organization: string; onOtherAccount: () => void }) {
  const back = run(async () => go(await api.post<Redirect>('/abort')));
  return (
    <>
      <p className={ui.text} role="alert">
        {organization} has blocked your access to its applications. Your Authora account and the
        other apps you use are not affected. Contact {organization} if you think this is a mistake.
      </p>
      <button className={ui.primary} onClick={back} disabled={busy} autoFocus>
        Return to the application
      </button>
      <button className={ui.secondary} onClick={onOtherAccount} disabled={busy}>
        Use a different account
      </button>
      <ErrorText error={error} />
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

/**
 * Sign-in. Where the browser supports it, a passkey request with conditional mediation stays
 * open in the background so the browser lists the user's passkeys in the autofill dropdown of
 * the passkey field. "Continue with a passkey" aborts it before opening the browser's prompt,
 * and it is reopened when that prompt fails, so only one request is ever live. The server
 * keeps one single-use challenge per kind of request (`mediation: 'conditional'`), so neither
 * overwrites the other's.
 */
function Home({
  api,
  busy,
  error,
  run,
  go,
  onVerify,
  fail,
  autofill,
  platform,
  onSignup,
  onRecover,
  onHelp,
}: StepProps & {
  onVerify: (result: LoginVerifyResult) => void;
  fail: (err: unknown) => void;
  autofill: boolean;
  platform?: boolean;
  onSignup: () => void;
  onRecover: () => void;
  onHelp: () => void;
}) {
  /** The explicit prompt is open (or about to be): the autofill request must not start. */
  const explicit = useRef(false);
  /** Bumped to reopen the autofill request. */
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!autofill) return;
    let active = true;
    const refresh = setTimeout(() => setRound((r) => r + 1), AUTOFILL_REFRESH_MS);
    (async () => {
      const optionsJSON = await api.post<PublicKeyCredentialRequestOptionsJSON>('/login/options', {
        mediation: 'conditional',
      });
      if (!active || explicit.current) return;
      const credential = await startAuthentication({ optionsJSON, useBrowserAutofill: true });
      if (!active) return;
      clearTimeout(refresh);
      await run(async () =>
        onVerify(
          await api.post<LoginVerifyResult>('/login/verify', {
            credential,
            mediation: 'conditional',
          }),
        ),
      )();
      // Still here: verification failed and the message is shown. Offer autofill again.
      if (active) setRound((r) => r + 1);
    })().catch((err: unknown) => {
      // A background request: interrupt the user only if the whole sign-in has ended.
      if (active && outcome(err).show === 'page') fail(err);
    });
    return () => {
      active = false;
      clearTimeout(refresh);
      WebAuthnAbortService.cancelCeremony();
    };
  }, [api, autofill, round, run, onVerify, fail]);

  const signIn = run(async () => {
    explicit.current = true;
    // Closes the autofill request now, before the prompt's challenge is fetched.
    WebAuthnAbortService.cancelCeremony();
    try {
      const optionsJSON = await api.post<PublicKeyCredentialRequestOptionsJSON>('/login/options');
      const credential = await startAuthentication({ optionsJSON });
      onVerify(await api.post<LoginVerifyResult>('/login/verify', { credential }));
    } catch (err) {
      explicit.current = false;
      setRound((r) => r + 1);
      throw err;
    }
  });
  const cancel = run(async () => go(await api.post<Redirect>('/abort')));
  return (
    <>
      {autofill && (
        <form
          className={ui.form}
          onSubmit={(e) => {
            e.preventDefault();
            void signIn();
          }}
        >
          <label className={ui.label}>
            Passkey
            <input
              className={ui.input}
              name="username"
              autoComplete="username webauthn"
              placeholder="Choose a saved passkey"
              spellCheck={false}
              disabled={busy}
              autoFocus
            />
          </label>
        </form>
      )}
      <button className={ui.primary} onClick={signIn} disabled={busy} autoFocus={!autofill}>
        Continue with a passkey
      </button>
      {platform === false && (
        <p className={ui.hint}>
          No passkey on this device? Use the one on your phone: the browser shows a QR code to scan.
          A security key works too.
        </p>
      )}
      <ErrorText error={error} />
      {error && (
        <button className={ui.link} onClick={onHelp} disabled={busy}>
          Other ways to sign in
        </button>
      )}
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

type RecoveryResult =
  | { status: 'pending'; availableAt: string }
  | { status: 'ready'; options: PublicKeyCredentialCreationOptionsJSON };

/**
 * Recovery code: immediate. Email/phone: the first confirmed code starts a 24-hour wait;
 * confirming again after it ends lets the user continue. Either way the user must then
 * create a new passkey before signing in. Without WebAuthn (`canEnroll` false) only the
 * email/phone wait can start here; recovery codes are not offered, as using one would spend it.
 */
function Recover({
  api,
  busy,
  error,
  run,
  go,
  canEnroll,
  onBack,
}: StepProps & { canEnroll: boolean; onBack: () => void }) {
  const [mode, setMode] = useState<'contact' | 'code'>('contact');
  const [code, setCode] = useState('');
  const [pendingUntil, setPendingUntil] = useState<string>();
  const [granted, setGranted] = useState(false);
  const [needsBrowser, setNeedsBrowser] = useState(false);

  const enroll = async (optionsJSON: PublicKeyCredentialCreationOptionsJSON) => {
    setGranted(true);
    const credential = await startRegistration({ optionsJSON });
    go(await api.post<Redirect>('/recovery/passkey', { credential }));
  };
  const handle = async (r: RecoveryResult) => {
    if (r.status === 'pending') setPendingUntil(r.availableAt);
    else if (!canEnroll) setNeedsBrowser(true);
    else await enroll(r.options);
  };
  const send = async (target: { type: 'EMAIL' | 'PHONE'; value: string }) => {
    let ok = false;
    await run(async () => {
      await api.post('/recovery/start', target);
      ok = true;
    })();
    return ok;
  };
  const verify = (otp: string) =>
    void run(async () =>
      handle(await api.post<RecoveryResult>('/recovery/verify', { code: otp })),
    )();
  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => handle(await api.post<RecoveryResult>('/recovery/code', { code })))();
  };
  const retry = run(async () =>
    enroll(await api.post<PublicKeyCredentialCreationOptionsJSON>('/recovery/options')),
  );

  if (pendingUntil) {
    return (
      <>
        <p className={ui.text} role="status">
          <strong>Recovery requested.</strong> To protect you, you can finish recovering your
          account after <strong>{new Date(pendingUntil).toLocaleString()}</strong>. Come back then
          and confirm a new code.
        </p>
        <p className={ui.hint}>
          We told every email and phone on the account, so the owner can cancel if this wasn&rsquo;t
          them. Signing in with a passkey or a recovery code also cancels it.
        </p>
        <button className={ui.secondary} onClick={onBack}>
          Back to sign in
        </button>
      </>
    );
  }
  if (needsBrowser) {
    return (
      <>
        <p className={ui.text} role="status">
          <strong>You&rsquo;re verified,</strong> but this browser can&rsquo;t create the new
          passkey that finishes recovery. Open the app in an up-to-date Chrome, Safari, Edge or
          Firefox, choose &ldquo;Lost your passkey?&rdquo; and confirm a new code there. Your
          recovery stays ready.
        </p>
        <button className={ui.secondary} onClick={onBack}>
          Back
        </button>
      </>
    );
  }
  if (granted) {
    return (
      <>
        <p className={ui.text}>
          You&rsquo;re verified. Create a new passkey on this device to finish. You will be signed
          out everywhere else.
        </p>
        <button className={ui.primary} onClick={retry} disabled={busy} autoFocus>
          Create a passkey
        </button>
        <ErrorText error={error} />
      </>
    );
  }
  return (
    <>
      {mode === 'contact' ? (
        <>
          <p className={ui.text}>
            Enter a verified recovery email or phone. For your security, recovery this way takes 24
            hours.
          </p>
          <ContactForm
            busy={busy}
            error={error}
            onSend={send}
            onVerify={verify}
            submitLabel="Verify"
          />
        </>
      ) : (
        <form className={ui.form} onSubmit={submitCode}>
          <p className={ui.text}>Enter one of the recovery codes you saved. Each works once.</p>
          <label className={ui.label}>
            Recovery code
            <input
              className={ui.input}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="XXXX-XXXX-XXXX-XXXX"
              autoComplete="off"
              spellCheck={false}
              required
              autoFocus
            />
          </label>
          <button className={ui.primary} type="submit" disabled={busy || !code.trim()}>
            Continue
          </button>
          <ErrorText error={error} />
        </form>
      )}
      {!canEnroll && (
        <p className={ui.hint}>
          Have recovery codes? Use one in a browser that supports passkeys: you create a new passkey
          right after.
        </p>
      )}
      <div className={ui.links}>
        {canEnroll && (
          <button className={ui.link} onClick={() => setMode(mode === 'code' ? 'contact' : 'code')}>
            {mode === 'code' ? 'Use email or phone instead' : 'Use a recovery code'}
          </button>
        )}
        <button className={ui.link} onClick={onBack}>
          {canEnroll ? 'Back to sign in' : 'Back'}
        </button>
      </div>
    </>
  );
}

export function ErrorText({ error }: { error?: string }) {
  return (
    <p className={ui.error} role="alert" aria-live="assertive">
      {error}
    </p>
  );
}

export function Card({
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
        {/* Animated brand mark (CSS animation lives inside the SVG). */}
        <img
          src="/brand/logo.webp"
          srcSet="/brand/logo.webp 1x, /brand/logo@2x.webp 2x"
          alt="Authora: Passwordless. Effortless. Secure."
          width={640}
          height={179}
          className="mb-3 h-11 w-auto self-start"
        />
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
          Secured by Authora · {window.location.host}
        </footer>
      </main>
    </div>
  );
}

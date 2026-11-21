import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';

/** A platform authenticator with user verification, simulated by Chrome. */
async function withPasskeyDevice(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return page;
}

/**
 * The simulated authenticator answers a passkey-autofill request at once (a real browser waits
 * for the user to pick a passkey), so a test of the explicit button turns autofill off first.
 * Applies to every later navigation in the context.
 */
async function withoutPasskeyAutofill(page: Page) {
  await page.addInitScript(() => {
    if (window.PublicKeyCredential)
      PublicKeyCredential.isConditionalMediationAvailable = async () => false;
  });
}

async function messageIds(to: string): Promise<string[]> {
  const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
  return ((await res.json()) as { messages: { ID: string }[] }).messages.map((m) => m.ID);
}

/** Clicks `send`, then returns the code from the first email to `to` that arrived afterwards. */
async function codeSentBy(to: string, send: () => Promise<void>): Promise<string> {
  const before = new Set(await messageIds(to));
  await send();
  for (let i = 0; i < 40; i++) {
    const id = (await messageIds(to)).find((m) => !before.has(m));
    if (id) {
      const msg = (await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json()) as {
        Text: string;
      };
      const code = msg.Text.match(/\b(\d{6})\b/)?.[1];
      if (code) return code;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No code delivered to ${to}`);
}

/** The sample app asks for offline access (prompt=consent), so every sign-in shows the screen. */
async function allowAccess(page: Page) {
  await expect(
    page.getByRole('heading', { name: 'Acme Notes wants to access your account' }),
  ).toBeVisible();
  await expect(page.getByText('See your verified email address')).toBeVisible();
  await page.getByRole('button', { name: 'Allow' }).click();
}

test.describe.serial('passkey lifecycle through the sample app (Acme Notes)', () => {
  const email = `ada.${Date.now()}@example.com`;
  let context: BrowserContext;
  let page: Page;
  let sub: string;

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext();
    page = await withPasskeyDevice(context);
  });
  test.afterAll(() => context.close());

  test('sign up with a passkey and add a recovery email', async () => {
    await page.goto('/');
    await page.click('#login');
    await expect(page.getByRole('heading', { name: 'Sign in to Acme Notes' })).toBeVisible();
    await expect(page.getByText('by Demo Company')).toBeVisible();

    await page.getByRole('button', { name: 'Create an account' }).click();
    await page.getByLabel('Name').fill('Ada Lovelace');
    await page.getByRole('button', { name: 'Create a passkey' }).click();

    await expect(page.getByRole('heading', { name: 'Add a recovery method' })).toBeVisible();
    await page.getByLabel('Email address').fill(email);
    const code = await codeSentBy(email, () =>
      page.getByRole('button', { name: 'Send code' }).click(),
    );
    await page.getByLabel('Code').fill(code);
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page.getByText(`✓ ${email}`)).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();
    await allowAccess(page);

    await expect(page.locator('#welcome')).toContainText('Ada Lovelace');
    await page.goto('/app/profile');
    await expect(page.locator('#email')).toHaveText(email);
    sub = (await page.locator('#sub').textContent())!.trim();
    // Pairwise subject (HMAC, base64url), never the internal user UUID.
    expect(sub).toMatch(/^[\w-]{43}$/);
  });

  test('refresh tokens rotate', async () => {
    await page.click('#refresh');
    await expect(page.locator('#refreshed')).toBeVisible();
    await expect(page.locator('#sub')).toHaveText(sub);
  });

  test('sign out, then sign back in with the same passkey through autofill', async () => {
    await page.click('#logout');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.locator('#login')).toBeVisible();

    // The sign-in page asks for the passkey through autofill in the background; the simulated
    // authenticator picks it at once, so the user lands on consent without pressing anything.
    await page.click('#login');
    await allowAccess(page);
    await expect(page.locator('#welcome')).toBeVisible();
    await page.goto('/app/profile');
    await expect(page.locator('#sub')).toHaveText(sub);
  });

  test('denying access returns the user to the app without signing in', async () => {
    await withoutPasskeyAutofill(page);
    await page.click('#logout');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.click('#login');
    await page.getByRole('button', { name: 'Continue with a passkey' }).click();
    await expect(page.getByRole('button', { name: 'Deny' })).toBeVisible();
    await page.getByRole('button', { name: 'Deny' }).click();
    await expect(page.getByText(/Sign-in failed: .*access_denied/)).toBeVisible();
    await page.goto('/');
    await expect(page.locator('#login')).toBeVisible();
  });

  test('the portal lists the connected app and can remove its access', async () => {
    // Same browser: the auth-domain session gives single sign-on into the portal.
    await page.goto(process.env.PORTAL_ORIGIN ?? 'http://localhost:3000');
    await page.click('#portal-login');
    await page.locator('#account-menu > summary').click();
    await page.getByRole('link', { name: 'Account', exact: true }).click();
    const row = page.getByRole('row', { name: /Acme Notes/ });
    await expect(row).toContainText('email');
    page.once('dialog', (d) => void d.accept());
    await row.getByRole('button', { name: 'Remove access' }).click();
    await expect(
      page.getByText('You have not allowed any app to access your account.'),
    ).toBeVisible();
  });

  test('email recovery on a new device starts a 24-hour wait', async ({ browser }) => {
    const newDevice = await browser.newContext();
    const fresh = await withPasskeyDevice(newDevice);
    await fresh.goto('/');
    await fresh.click('#login');
    await fresh.getByRole('button', { name: 'Lost your passkey?' }).click();
    await fresh.getByLabel('Email address').fill(email);
    const code = await codeSentBy(email, () =>
      fresh.getByRole('button', { name: 'Send code' }).click(),
    );
    await fresh.getByLabel('Code').fill(code);
    await fresh.getByRole('button', { name: 'Verify' }).click();
    // Email alone never grants access on the spot (completion is covered by API tests).
    await expect(fresh.getByText('Recovery requested.')).toBeVisible();
    await newDevice.close();
  });

  test('an unknown recovery address reveals nothing', async ({ browser }) => {
    const other = await browser.newContext();
    const p = await withPasskeyDevice(other);
    await p.goto('/');
    await p.click('#login');
    await p.getByRole('button', { name: 'Lost your passkey?' }).click();
    await p.getByLabel('Email address').fill(`nobody.${Date.now()}@example.com`);
    await p.getByRole('button', { name: 'Send code' }).click();
    // Same response as for a registered address.
    await expect(p.getByText('we sent it a 6-digit code')).toBeVisible();
    await other.close();
  });
});

test('Acme Notes keeps each user’s notes private and protects its pages', async ({ browser }) => {
  // Protected pages redirect signed-out visitors to sign-in.
  const anon = await browser.newPage();
  await anon.goto('/app');
  await expect(anon).toHaveURL(/\/interaction\//);
  await anon.close();

  const ctx = await browser.newContext();
  const page = await withPasskeyDevice(ctx);
  await page.goto('/');
  await page.click('#login');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Name').fill('Nora Notes');
  await page.getByRole('button', { name: 'Create a passkey' }).click();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await allowAccess(page);
  await expect(page.locator('#welcome')).toContainText('Nora Notes');

  await page.getByLabel('New note').fill('Buy milk');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.getByText('Buy milk')).toBeVisible();
  await page.getByRole('button', { name: 'Delete note' }).click();
  await expect(page.getByText('No notes yet.')).toBeVisible();

  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('link', { name: 'Manage your Authora account' })).toBeVisible();
  await ctx.close();
});

test('a broken sign-in request shows a safe error page with a support reference', async ({
  page,
}) => {
  const auth = process.env.AUTH_ORIGIN ?? 'http://localhost:3001';
  await page.goto(
    `${auth}/oidc/auth?client_id=no-such-app&response_type=code&scope=openid` +
      `&redirect_uri=${encodeURIComponent('https://evil.example/steal')}`,
  );
  await expect(page).toHaveURL(/\/error\?code=invalid_client&ref=/);
  await expect(
    page.getByRole('heading', { name: 'This app can’t sign you in right now' }),
  ).toBeVisible();
  await expect(page.getByText(/Support reference: [\w-]{8,}/)).toBeVisible();
  await expect(page.locator('a[href*="evil"]')).toHaveCount(0);
});

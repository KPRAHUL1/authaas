import { expect, test, type Page } from '@playwright/test';
import { mailSentBy, otpFrom } from './mail.js';

const PORTAL = process.env.PORTAL_ORIGIN ?? 'http://localhost:3000';

async function withPasskeyDevice(page: Page) {
  const cdp = await page.context().newCDPSession(page);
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
}

test('developer signs up, creates an organization and registers an application', async ({
  page,
}) => {
  await withPasskeyDevice(page);
  await page.goto(PORTAL);
  await page.click('#portal-login');

  await expect(
    page.getByRole('heading', { name: 'Sign in to Authora Developer Portal' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Name').fill('Grace Hopper');
  await page.getByRole('button', { name: 'Create a passkey' }).click();
  await page.getByRole('button', { name: 'Skip for now' }).click();

  // First run: no organizations yet, so the portal opens the setup wizard.
  await expect(page.getByRole('heading', { name: 'Create your organization' })).toBeVisible();
  await expect(page.locator('#account-menu')).toContainText('Grace Hopper');

  await page.getByLabel('Organization name').fill('Acme Inc');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'What are you building?' })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('step')).toBe('type');

  await page.getByRole('link', { name: /^Web app/ }).click();
  await page.getByLabel('App name').fill('Acme Web');

  // Policy is enforced server-side: http is not allowed outside localhost.
  await page.getByLabel('Redirect URL').fill('http://acme.example/callback');
  await page.getByRole('button', { name: 'Create application' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'http is only allowed for localhost' }),
  ).toBeVisible();

  await page.getByLabel('Redirect URL').fill('https://acme.example/callback');
  await page.getByRole('button', { name: 'Create application' }).click();
  await expect(page.locator('#new-client-id')).toHaveText(/^app_[\w-]+$/);
  await expect(page.locator('#new-client-secret')).toHaveText(/^[\w-]{43}$/);
  await expect(page.getByText('Copy the client secret now.')).toBeVisible();
  await expect(page.getByText('clientSecret: process.env.AUTHORA_CLIENT_SECRET')).toBeVisible();

  // Refreshing the last step keeps the step but never shows the secret again.
  await page.reload();
  await expect(page.locator('#new-client-id')).toBeVisible();
  await expect(page.locator('#new-client-secret')).toHaveCount(0);

  await page.getByRole('link', { name: 'Open the app’s getting-started page' }).click();
  await expect(page.getByRole('heading', { name: 'Acme Web' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Getting started' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  const clientId = await page.locator('#app-client-id').innerText();
  await expect(page.getByText(`clientId: '${clientId}'`)).toBeVisible();

  const nav = page.getByRole('navigation', { name: 'Organization' });
  await nav.getByRole('link', { name: 'Overview' }).click();
  const checklist = page.locator('#setup-checklist');
  await expect(checklist).toContainText('App registered (done)');
  await expect(checklist).toContainText('First sign-in received (to do)');

  await nav.getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByText('application.created')).toBeVisible();

  // The owner sees the organization's settings, including export and delete.
  await nav.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('link', { name: 'Download JSON' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete organization' })).toBeDisabled();

  await page.locator('#account-menu > summary').click();
  await page.getByRole('link', { name: 'Account', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Passkeys' })).toBeVisible();
  await expect(page.getByText('No recovery method')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Active sessions & devices' })).toBeVisible();
  await expect(page.getByText('this browser')).toBeVisible();
});

test('an owner invites a teammate, who joins as a read-only member', async ({ browser }) => {
  const ownerPage = await browser.newPage();
  await withPasskeyDevice(ownerPage);
  await ownerPage.goto(PORTAL);
  await ownerPage.click('#portal-login');
  await ownerPage.getByRole('button', { name: 'Create an account' }).click();
  await ownerPage.getByLabel('Name').fill('Olivia Owner');
  await ownerPage.getByRole('button', { name: 'Create a passkey' }).click();
  await ownerPage.getByRole('button', { name: 'Skip for now' }).click();
  await ownerPage.getByLabel('Organization name').fill('Team Co');
  await ownerPage.getByRole('button', { name: 'Continue' }).click();
  await ownerPage.getByRole('link', { name: /^Skip for now/ }).click();
  await ownerPage
    .getByRole('navigation', { name: 'Organization' })
    .getByRole('link', { name: 'Team' })
    .click();

  const bobEmail = `bob.${Date.now()}@example.com`;
  await ownerPage.getByLabel('Email').fill(bobEmail);
  await ownerPage.getByLabel('Role').selectOption('MEMBER');
  const invite = await mailSentBy(bobEmail, () =>
    ownerPage.getByRole('button', { name: 'Send invitation' }).click(),
  );
  const link = invite.match(/https?:\/\/\S+\/invitations\/accept\?token=[\w-]+/)![0];
  await expect(ownerPage.getByRole('cell', { name: bobEmail })).toBeVisible();

  // Bob: new browser, not signed in. The link survives the detour through sign-up.
  const bobContext = await browser.newContext();
  const bob = await bobContext.newPage();
  await withPasskeyDevice(bob);
  await bob.goto(link);
  await bob.getByRole('button', { name: 'Create an account' }).click();
  await bob.getByLabel('Name').fill('Bob Builder');
  await bob.getByRole('button', { name: 'Create a passkey' }).click();
  await bob.getByLabel('Email address').fill(bobEmail);
  const code = otpFrom(
    await mailSentBy(bobEmail, () => bob.getByRole('button', { name: 'Send code' }).click()),
  );
  await bob.getByLabel('Code').fill(code);
  await bob.getByRole('button', { name: 'Verify' }).click();
  await bob.getByRole('button', { name: 'Continue' }).click();

  await expect(bob.getByRole('heading', { name: 'Join an organization' })).toBeVisible();
  await bob.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(bob.getByRole('heading', { name: /Team Co/ })).toBeVisible();
  await expect(bob.getByText('You have read-only access.')).toBeVisible();
  await bob
    .getByRole('navigation', { name: 'Organization' })
    .getByRole('link', { name: 'Applications' })
    .click();
  await expect(bob.getByRole('link', { name: 'Register an application' })).toHaveCount(0);

  // The same link cannot be used again.
  await bob.goto(link);
  await bob.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(
    bob.getByRole('alert').filter({ hasText: 'invalid, expired or already used' }),
  ).toBeVisible();

  // Owner sees Bob as a member and can promote him after a fresh passkey check (step-up):
  // the auth domain verifies the passkey and sends the browser back to the members page.
  await ownerPage.reload();
  await ownerPage.getByRole('button', { name: 'Confirm it’s you' }).click();
  await expect(ownerPage.getByText(/^Requested .+\. If you did not just ask/)).toBeVisible();
  await ownerPage.getByRole('button', { name: 'Verify with a passkey' }).click();
  await expect(ownerPage.getByText(/^Verified until/)).toBeVisible();
  expect(new URL(ownerPage.url()).pathname).toMatch(/^\/orgs\/[\w-]+\/members$/);
  const row = ownerPage.getByRole('row', { name: /Bob Builder/ });
  await row.getByLabel('Role for Bob Builder').selectOption('ADMIN');
  await expect(row.getByLabel('Role for Bob Builder')).toHaveValue('ADMIN');
  await bob.goto(`${PORTAL}/`);
  await bob.getByRole('link', { name: 'Team Co' }).click();
  await bob
    .getByRole('navigation', { name: 'Organization' })
    .getByRole('link', { name: 'Applications' })
    .click();
  await expect(bob.getByRole('link', { name: 'Register an application' })).toBeVisible();
  await bobContext.close();
});

test('an admin registers an API and runs Try sign-in for a web app', async ({ page }) => {
  // The longest journey (sign-up, wizard, step-up, hosted sign-in): give it room on a cold stack.
  test.slow();
  await withPasskeyDevice(page);
  await page.goto(PORTAL);
  await page.click('#portal-login');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Name').fill('Ada Lovelace');
  await page.getByRole('button', { name: 'Create a passkey' }).click();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.getByLabel('Organization name').fill('Engines Ltd');
  await page.getByRole('button', { name: 'Continue' }).click();

  // An API: name and identifier; the done step shows how to verify its tokens.
  await page.getByRole('link', { name: /^API/ }).click();
  await page.getByLabel('API name').fill('Orders API');
  // An https identifier needs a verified domain (DNS); a URN in the organization's namespace
  // does not. The form shows that namespace.
  const identifier = `${await page.locator('#urn-prefix').textContent()}orders-${Date.now()}`;
  await page.getByLabel('Identifier').fill(identifier);
  await page.getByRole('button', { name: 'Create API' }).click();
  await expect(page.getByRole('heading', { name: 'Your API is registered' })).toBeVisible();
  await expect(page.locator('#api-identifier')).toHaveText(identifier);
  await expect(page.getByText(`audience: '${identifier}'`)).toBeVisible();
  await expect(page.getByText(`resource: '${identifier}'`)).toBeVisible();

  // A web app, then Try sign-in: enabling it changes redirect URIs, so it needs step-up.
  await page.getByRole('link', { name: 'Register the app that calls it' }).click();
  await page.getByRole('link', { name: /^Web app/ }).click();
  await page.getByLabel('App name').fill('Engines Web');
  await page.getByLabel('Redirect URL').fill('https://engines.example/callback');
  await page.getByRole('button', { name: 'Create application' }).click();
  await page.getByRole('link', { name: 'Open the app’s getting-started page' }).click();
  await expect(page.getByText('turn on Try sign-in under')).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Application' })
    .getByRole('link', { name: 'Settings', exact: true })
    .click();
  await page.getByRole('button', { name: 'Confirm it’s you' }).click();
  await page.getByRole('button', { name: 'Verify with a passkey' }).click();
  await expect(page.getByText(/^Verified until/)).toBeVisible();
  await page.getByRole('button', { name: 'Enable Try sign-in' }).click();
  await expect(page.getByRole('button', { name: 'Disable Try sign-in' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Redirect URIs', exact: true })).toHaveValue(
    /\/try\/callback$/m,
  );

  await page.getByRole('link', { name: 'Getting started' }).click();
  await page.getByRole('button', { name: 'Try sign-in' }).click();
  // The real hosted login: already signed in, so only the consent screen is left.
  await page.getByRole('button', { name: 'Allow' }).click();
  await expect(page.getByRole('heading', { name: 'Signed in ✓' })).toBeVisible();
  await expect(page.locator('#try-claims')).toContainText('sub');
  expect(new URL(page.url()).pathname).toMatch(/^\/orgs\/[\w-]+\/apps\/[\w-]+\/try$/);
});

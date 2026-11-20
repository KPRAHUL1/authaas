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

  await expect(page.getByRole('heading', { name: 'Organizations' })).toBeVisible();
  await expect(page.getByText('Sign out (Grace Hopper)')).toBeVisible();

  await page.getByLabel('New organization').fill('Acme Inc');
  await page.getByRole('button', { name: 'Create organization' }).click();
  await expect(page.getByRole('heading', { name: 'Acme Inc' })).toBeVisible();

  await page.getByLabel('Name', { exact: true }).fill('Acme Web');
  await page.getByLabel(/Redirect URIs/).fill('https://acme.example/callback');
  await page.getByRole('button', { name: 'Create application' }).click();
  await expect(page.locator('#new-client-id')).toHaveText(/^app_[\w-]+$/);
  await expect(page.locator('#new-client-secret')).toHaveText(/^[\w-]{43}$/);

  // Policy is enforced server-side: http is not allowed outside localhost.
  await page.getByLabel('Name', { exact: true }).fill('Bad App');
  await page.getByLabel(/Redirect URIs/).fill('http://acme.example/callback');
  await page.getByRole('button', { name: 'Create application' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'http is only allowed for localhost' }),
  ).toBeVisible();

  await page.reload();
  await page.getByRole('link', { name: 'Acme Web' }).click();
  await expect(page.getByRole('heading', { name: 'Integration' })).toBeVisible();

  await page.getByRole('link', { name: 'Applications' }).first().click();
  await page.getByRole('link', { name: 'Audit log' }).click();
  await expect(page.getByText('application.created')).toBeVisible();

  await page.getByRole('link', { name: 'Account' }).click();
  await expect(page.getByRole('heading', { name: 'Passkeys' })).toBeVisible();
  await expect(page.getByText('No recovery method')).toBeVisible();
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
  await ownerPage.getByLabel('New organization').fill('Team Co');
  await ownerPage.getByRole('button', { name: 'Create organization' }).click();
  await ownerPage.getByRole('link', { name: 'Members' }).click();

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
  await expect(bob.getByRole('button', { name: 'Create application' })).toHaveCount(0);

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
  await expect(bob.getByRole('button', { name: 'Create application' })).toBeVisible();
  await bobContext.close();
});

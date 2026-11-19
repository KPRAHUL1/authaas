import { expect, test, type Page } from '@playwright/test';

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
    page.getByRole('heading', { name: 'Sign in to AuthaaS Developer Portal' }),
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

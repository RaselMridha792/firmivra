import { type Locator, expect, test } from '@playwright/test';

// Settings > Security & Access (/settings/security), in mock mode (playwright.mock.config.ts),
// signed in as the Owner. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const url = `http://app.localhost:${port}/settings/security`;

/** The value of one label and value row of a card. */
const fact = (card: Locator, label: string) =>
  card
    .locator('dl > div')
    .filter({ has: card.page().getByText(label, { exact: true }) })
    .locator('dd');

test('shows the sign-in rules, two-factor status and alerts', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(url);
  await expect(page).toHaveTitle('Security & access');
  const mfa = page.getByTestId('mfa-policy');
  await expect(fact(mfa, 'Active staff accounts')).toHaveText(/^\d+$/, { timeout: 60_000 });
  await expect(mfa).toContainText('Required');
  await expect(page.getByTestId('security-alerts')).toContainText('to review');
  await expect(page.getByRole('link', { name: 'Open Integrations' })).toHaveAttribute(
    'href',
    '/integrations',
  );
});

// Octavia's review (Oct 20): the MFA card loads the firm's accounts (it said "Could not load this
// right now"), and says how many of them have two-factor sign-in set up, and who has not.
test('the MFA card loads the firm accounts and who has 2FA set up', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(url);
  const mfa = page.getByTestId('mfa-policy');
  await expect(fact(mfa, 'Active staff accounts')).toHaveText(/^\d+$/, { timeout: 60_000 });
  await expect(fact(mfa, 'Invited, not signed in yet')).toHaveText(/^\d+$/);
  await expect(fact(mfa, 'Method')).toHaveText('Authenticator app');
  await expect(fact(mfa, 'Staff with 2FA set up')).toHaveText('6 of 8 active staff');
  const missing = mfa.getByTestId('mfa-not-set-up');
  await expect(missing.getByRole('link')).toHaveText(['Rosa Delgado', 'Theo Grant']);
  await expect(missing.getByRole('link', { name: 'Theo Grant' })).toHaveAttribute(
    'href',
    /^\/team\/[0-9a-f-]{36}\/security\/login$/,
  );
  await expect(mfa).not.toContainText('Could not check');
  await expect(mfa).not.toContainText('Could not load');
  await expect(mfa.getByTestId('mfa-error')).toHaveCount(0);
  // SEC-6 (SM14 part C): the Owner, or an Admin the Owner made a security administrator (a flag on
  // the Admin's membership, not a role), changes the requirement here; sign-in still asks for a code.
  await expect(mfa.getByTestId('mfa-policy-control')).toContainText('Required');
  await expect(mfa.getByTestId('mfa-enforced')).toHaveText(
    "Firmivra's sign-in still asks every staff login for a code.",
  );
  await expect(mfa).not.toContainText('There is no setting to change it yet');
  await expect(mfa.getByRole('link', { name: 'Review Users' })).toHaveAttribute(
    'href',
    '/settings/users',
  );
});

// SEC-P1: when the sign-in service does not answer, the card says so, with Retry, never a number.
test('says when 2FA could not be checked, and Retry checks again', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('fv-mock-fail-set')) {
      sessionStorage.setItem('fv-mock-fail-set', '1');
      sessionStorage.setItem('fv-mock-fail', 'users.mfaEnrollment');
    }
  });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(url);
  const mfa = page.getByTestId('mfa-policy');
  const row = fact(mfa, 'Staff with 2FA set up');
  await expect(row).toContainText('Could not check right now', { timeout: 60_000 });
  await expect(row).not.toContainText(/\d/);
  await expect(mfa.getByTestId('mfa-not-set-up')).toHaveCount(0);
  // The other counts are there.
  await expect(fact(mfa, 'Active staff accounts')).toHaveText('8');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.evaluate(() => sessionStorage.removeItem('fv-mock-fail'));
  const retry = row.getByRole('button', { name: 'Retry the two-factor check' });
  await retry.focus();
  await page.keyboard.press('Enter');
  await expect(row).toHaveText('6 of 8 active staff');
});

// SEC-P1: the member's own page says the same, and so does a check that got no answer.
test("the member's security page shows their real 2FA state", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const open = async (n: number) => {
    const id = `0199c0a0-0a00-7000-8000-${String(n).padStart(12, '0')}`;
    await page.goto(`http://app.localhost:${port}/team/${id}/security/login`);
    return page.getByTestId('login-authentication');
  };
  // Hana Kim, Theo Grant, Iris Novak (no answer for her) and Victor Lane (deactivated).
  await expect(await open(6)).toContainText('Enabled', { timeout: 60_000 });
  await expect(await open(7)).toContainText('Not set up yet', { timeout: 60_000 });
  const none = await open(9);
  await expect(none).toContainText('Could not check right now', { timeout: 60_000 });
  await expect(none.getByRole('button', { name: 'Retry the two-factor check' })).toBeEnabled();
  await expect(await open(11)).toContainText('Not checked', { timeout: 60_000 });
});

// Her password, lockout and session rules, as the sign-in service applies them.
test('states the password, lockout and session rules', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(url);

  const password = page.getByTestId('password-policy');
  await expect(fact(password, 'Minimum length')).toHaveText('15 characters', { timeout: 60_000 });
  // Rasel (Oct 21): spaces inside the password; Cognito refuses one at the start or end, and that
  // refusal stays (nothing trims). The lockout counts per account, on top of the network limit.
  await expect(fact(password, 'Spaces and symbols')).toHaveText(
    'Allowed; spaces inside the password, not at the start or end',
  );
  await expect(fact(password, 'Character mix')).toHaveText('Not required');
  await expect(fact(password, 'Compromised-password check')).toHaveText('On');
  await expect(fact(password, 'Lockout')).toHaveText(
    '5 failures on one account in 15 minutes lock it for 15 minutes',
  );
  await expect(password.locator('dl')).not.toContainText('12 characters');
  // SEC-2: the 15-character policy is in force, so the "not in force yet" note is gone.
  await expect(password.getByTestId('password-not-in-force')).toHaveCount(0);

  const sessions = page.getByTestId('session-rules');
  await expect(fact(sessions, 'Longest sign-in')).toHaveText('8 hours, then sign in again');
  await expect(fact(sessions, 'Sign-out when idle')).toHaveText(
    'After 15 minutes, with a warning 2 minutes before',
  );
  await expect(fact(sessions, 'Deactivation or password reset')).toHaveText('Ends every session');
  await expect(sessions.locator('dl')).not.toContainText('7 days');
  // SEC-4: both rules are in force, so the card has no "not in force yet" note.
  await expect(sessions).not.toContainText('Not in force yet');
  await expect(sessions.getByRole('link', { name: 'Open Staff Management' })).toHaveAttribute(
    'href',
    '/team',
  );
  await expect(page.getByRole('link', { name: 'Open Audit Log' })).toHaveAttribute(
    'href',
    '/audit-log',
  );
});

// SEC-4: 15 minutes without activity sign staff out; the workspace warns 2 minutes before.
test('warns before the idle sign-out, and Stay Signed In keeps the session', async ({ page }) => {
  await page.clock.install();
  await page.goto(url);
  await expect(page.getByTestId('session-rules')).toBeVisible({ timeout: 60_000 });
  const warning = page.getByRole('dialog', { name: 'You will be signed out soon' });
  await page.clock.fastForward('12:00');
  await expect(warning).toHaveCount(0);
  await page.clock.fastForward('01:30');
  await expect(warning).toContainText('signed out in about 2 minutes');
  await warning.getByRole('button', { name: 'Stay Signed In' }).click();
  await expect(warning).toHaveCount(0);
  await page.clock.fastForward('05:00');
  await expect(warning).toHaveCount(0);
});

test('fits a phone screen without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(url);
  await expect(fact(page.getByTestId('mfa-policy'), 'Active staff accounts')).toHaveText(/^\d+$/, {
    timeout: 60_000,
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

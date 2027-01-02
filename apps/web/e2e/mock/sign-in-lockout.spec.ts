import { type Page, expect, test } from '@playwright/test';

// The wait after too many wrong passwords, on the staff and the client sign-in page: the answer's
// `details.retryAt` is counted down, the button is off until then, and the next try works. In mock
// mode staff sign-in is a real call (answered here); the portal's is mocks/client-auth.ts, which
// locks an email for 15 minutes from its 5th wrong password, as the API. Synthetic data only.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const START = new Date('2026-12-01T15:00:00.000Z');
const WAIT = /Too many tries\. Try again in 1[45]:\d\d/;

const form = (page: Page) => page.getByTestId('sign-in-form');
const note = (page: Page) => page.getByTestId('lockout');
const button = (page: Page) => form(page).getByRole('button', { name: 'Sign In' });
async function tryWith(page: Page, email: string, password = 'Wrong-password-1') {
  await form(page).getByLabel('Email Address').fill(email);
  await form(page).getByLabel('Password', { exact: true }).fill(password);
  await form(page).getByLabel('Password', { exact: true }).press('Enter');
}
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('staff: counts down, keeps the button off, is right after a sleep, and lets them in at zero', async ({
  page,
}) => {
  await page.clock.install({ time: START });
  await page.setViewportSize({ width: 390, height: 900 });
  let calls = 0;
  let locked = true;
  await page.route('**/api/v1/auth/sign-in', async (route) => {
    calls++;
    const now = await page.evaluate(() => Date.now());
    await (locked
      ? route.fulfill({
          status: 429,
          headers: { 'retry-after': '900' },
          json: {
            error: {
              code: 'RATE_LIMITED',
              message: 'Too many attempts. Please try again later.',
              details: { retryAt: new Date(now + 900_000).toISOString() },
            },
          },
        })
      : route.fulfill({
          status: 401,
          json: { error: { code: 'INVALID_CREDENTIALS', message: 'Not right' } },
        }));
  });
  await page.goto(`http://app.localhost:${port}/sign-in`);
  await expect(button(page)).toBeEnabled({ timeout: 60_000 });
  await tryWith(page, 'locked@example.test');
  await expect(note(page)).toContainText(WAIT);
  await expect(note(page).getByRole('alert')).toContainText(/Try again at \d+:\d\d [AP]M/);
  await expect(button(page)).toBeDisabled();
  expect(await fits(page)).toBe(true);

  // Enter sends nothing while the wait lasts.
  await tryWith(page, 'locked@example.test', 'Another-password-2');
  await expect(note(page)).toContainText(WAIT);
  expect(calls).toBe(1);

  // The laptop slept for 13 minutes: the time is right at once, not where it stopped.
  await page.clock.fastForward('13:00');
  await expect(note(page)).toContainText(/Try again in [12]:\d\d/);
  await expect(button(page)).toBeDisabled();
  await page.clock.fastForward('02:30');
  await expect(note(page)).toHaveText('You can try again now.');
  await expect(button(page)).toBeEnabled();
  locked = false;
  await tryWith(page, 'locked@example.test');
  await expect(page.getByText('Email or password is incorrect.')).toBeVisible();
  await expect(note(page)).toHaveCount(0);
  expect(calls).toBe(2);
});

test('staff: the wait is one email’s, and a limit without a time keeps its plain message', async ({
  page,
}) => {
  let timed = true;
  await page.route('**/api/v1/auth/sign-in', (route) =>
    route.fulfill({
      status: 429,
      headers: { 'retry-after': '900' },
      json: {
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many attempts. Please try again later.',
          ...(timed ? { details: { retryAt: new Date(Date.now() + 900_000).toISOString() } } : {}),
        },
      },
    }),
  );
  await page.goto(`http://app.localhost:${port}/sign-in`);
  await expect(button(page)).toBeEnabled({ timeout: 60_000 });
  await tryWith(page, 'locked@example.test');
  await expect(button(page)).toBeDisabled();
  await form(page).getByLabel('Email Address').fill('colleague@example.test');
  await expect(button(page)).toBeEnabled();
  await expect(note(page)).toHaveCount(0);
  await form(page).getByLabel('Email Address').fill('Locked@example.test');
  await expect(button(page)).toBeDisabled();
  timed = false;
  await tryWith(page, 'colleague@example.test');
  await expect(
    page.getByText('Too many attempts. Wait a few minutes and try again.'),
  ).toBeVisible();
  await expect(note(page)).toHaveCount(0);
  await expect(button(page)).toBeEnabled();
});

test('client: an email with an account and one without look the same', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.clock.install({ time: START });
  const seen: string[] = [];
  for (const email of ['john@example.com', 'nobody-here@example.test']) {
    await page.goto(`http://portal.localhost:${port}/lvp/sign-in`);
    await expect(button(page)).toBeEnabled({ timeout: 60_000 });
    for (let i = 0; i < 5; i++) {
      await tryWith(page, email);
      await expect(form(page).getByText('Email or password is incorrect.')).toBeVisible();
      await expect(form(page).getByLabel('Password', { exact: true })).toHaveValue('');
      await expect(button(page)).toBeEnabled();
    }
    // The right password is refused too while the email is locked.
    await tryWith(page, email, 'Sample-pass-2026');
    await expect(note(page)).toContainText(WAIT);
    await expect(button(page)).toBeDisabled();
    expect(await fits(page)).toBe(true);
    seen.push((await note(page).innerText()).replace(/\d+:\d\d/g, '0:00'));
    await page.clock.fastForward('15:01');
    await expect(note(page)).toHaveText('You can try again now.');
    await expect(button(page)).toBeEnabled();
  }
  expect(seen[0]).toBe(seen[1]);
  await tryWith(page, 'john@example.com', 'Sample-pass-2026');
  await expect(page).toHaveURL(`http://portal.localhost:${port}/lvp/home`);
});

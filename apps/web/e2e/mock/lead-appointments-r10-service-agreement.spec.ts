import { expect, test, type Page } from '@playwright/test';

// Appointments Review 4 (R10): each service can turn its client agreement off. Add / Edit Service
// has a Client Agreement panel: on (the default) lists the agreements clients sign, with a link
// to Settings > Legal to upload or write one, and an amber warning when none is published; off
// says clients submit this service's intake without signing, and the choice is saved
// (agreementOff). On Begin Online, a service with its agreement off shows no agreement or
// signature, keeps the Terms and Privacy box, and its button reads "Continue to Review". Mock data
// is synthetic.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;
const portal = (path: string) => `http://portal.localhost:${port}${path}`;
const id = '0199c0e0-0a00-7000-8000-000000000001';
test.use({ viewport: { width: 1440, height: 1000 } });

test('Edit Service: the warning shows while signing is on with nothing published, hides when off, and off is saved', async ({
  page,
}) => {
  // The agreements mock starts with no agreement at all.
  await page.addInitScript(() => window.sessionStorage.setItem('fv-mock-empty', 'agreements'));
  await page.goto(app(`/services-pricing/${id}/edit`));
  await expect(page.getByTestId('service-name')).toHaveValue('Personal Tax Preparation', {
    timeout: 60_000,
  });
  const panel = page.getByTestId('panel-client-agreement');
  await expect(panel).toBeVisible();
  const on = panel.getByRole('radio', {
    name: "Clients sign an agreement when they submit this service's intake",
  });
  const off = panel.getByRole('radio', {
    name: "Off: clients submit this service's intake without signing",
  });
  await expect(on).toBeChecked();
  const warning = panel.getByTestId('service-agreement-warning');
  await expect(warning).toContainText(
    "Signing is on, but there's no published agreement for this service.",
  );
  await expect(panel.getByTestId('service-agreement-legal-link')).toHaveAttribute(
    'href',
    '/settings/legal?tab=agreements',
  );

  await off.check();
  await expect(warning).toHaveCount(0);
  await expect(panel.getByTestId('service-agreement-off-note')).toHaveText(
    "Clients submit this service's intake without signing.",
  );
  await expect(panel.getByTestId('service-agreement-legal-link')).toHaveCount(0);

  await page.getByTestId('save-changes').click();
  await expect(page).toHaveURL(/\/services-pricing$/);
  const row = page.getByRole('row').filter({ hasText: 'Personal Tax Preparation' });
  await row.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByTestId('service-name')).toHaveValue('Personal Tax Preparation');
  await expect(
    page.getByTestId('panel-client-agreement').getByRole('radio', { name: /^Off/ }),
  ).toBeChecked();
  await expect(page.getByTestId('service-agreement-warning')).toHaveCount(0);

  // Back on: the warning comes back.
  await page
    .getByTestId('panel-client-agreement')
    .getByRole('radio', { name: /^Clients sign/ })
    .check();
  await expect(page.getByTestId('service-agreement-warning')).toBeVisible();
});

test('Edit Service: with a published firm-wide agreement it is listed and there is no warning', async ({
  page,
}) => {
  await page.goto(app(`/services-pricing/${id}/edit`));
  const panel = page.getByTestId('panel-client-agreement');
  await expect(panel.getByTestId('service-agreement-list')).toContainText(
    'Client Intake Agreement (sample) (version 2)',
    { timeout: 60_000 },
  );
  await expect(panel.getByTestId('service-agreement-warning')).toHaveCount(0);
});

test('Add Service: signing is on by default', async ({ page }) => {
  await page.goto(app('/services-pricing/new'));
  const panel = page.getByTestId('panel-client-agreement');
  await expect(panel.getByRole('radio', { name: /^Clients sign/ })).toBeChecked({
    timeout: 60_000,
  });
  await expect(panel.getByRole('radio', { name: /^Off/ })).not.toBeChecked();
});

test('Settings > Legal opens the Intake agreements tab from the editor link', async ({ page }) => {
  await page.goto(app('/settings/legal?tab=agreements'));
  await expect(page.getByRole('tab', { name: 'Intake agreements' })).toHaveAttribute(
    'aria-selected',
    'true',
    { timeout: 60_000 },
  );
  await expect(page.getByTestId('agreement').first()).toBeVisible();
});

/** Starts the Payroll form on the mock's Begin Online ("agreementoff" in the email: agreement off). */
async function startPayroll(page: Page, email: string) {
  await page.goto(portal('/lvp/begin/payroll'));
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill(email);
  await page.getByRole('button', { name: 'Start My Form' }).click();
  await expect(page.getByTestId('step-line')).toHaveText(/^Step 1 of/, { timeout: 60_000 });
}

/** Answers every empty shown field of the step with made-up values. */
async function fillStep(page: Page) {
  const root = page.getByTestId('intake-page').locator('form');
  for (let round = 0; round < 3; round += 1) {
    for (const input of await root.locator('input:visible').all()) {
      const type = (await input.getAttribute('type')) ?? 'text';
      if (['radio', 'checkbox', 'file'].includes(type) || (await input.inputValue())) continue;
      const kind = (await input.getAttribute('data-type')) ?? '';
      const value =
        type === 'date' || kind === 'date'
          ? '2026-06-01'
          : type === 'email'
            ? 'owner@example.test'
            : type === 'tel'
              ? '4045550123'
              : type === 'password'
                ? '900123456'
                : type === 'url'
                  ? 'example.test'
                  : kind === 'zip'
                    ? '30303'
                    : kind === 'currency' ||
                        kind === 'number' ||
                        (await input.getAttribute('inputmode')) === 'decimal'
                      ? '10'
                      : 'Synthetic answer';
      await input.fill(value);
    }
    for (const area of await root.locator('textarea:visible').all()) {
      if (!(await area.inputValue())) await area.fill('Synthetic details.');
    }
    for (const select of await root.locator('select:visible').all()) {
      const first = (await select.locator('option').first().textContent()) ?? '';
      if (/Add another/.test(first)) continue;
      if (!(await select.inputValue())) await select.selectOption({ index: 1 });
    }
    for (const set of await root.locator('fieldset:visible').all()) {
      const choices = set.locator('input[type=radio], input[type=checkbox]');
      if ((await choices.count()) === 0 || (await set.locator('input:checked').count()) > 0)
        continue;
      await choices.first().check();
    }
  }
}

test.describe('Begin Online with the service agreement off', () => {
  test.describe.configure({ timeout: 240_000 });

  test('no agreement or signature, the Terms and Privacy box stays, and "Continue to Review"', async ({
    page,
  }) => {
    await startPayroll(page, 'agreementoff@lvp.test');
    await fillStep(page);
    await page.getByRole('button', { name: 'Continue to Step 2' }).click();
    await expect(page.getByTestId('step-line')).toHaveText(/^Step 2 of/, { timeout: 30_000 });
    await fillStep(page);
    // Nothing is signed: no "& Sign Service Agreement" on the way to the review.
    await expect(
      page.getByRole('button', { name: 'Continue to Review & Sign Service Agreement' }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Continue to Review', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Submit Intake Form' })).toBeVisible({
      timeout: 30_000,
    });
    // Intake guide A SH-04.2: the step's name says so too, the same everywhere.
    await expect(page.getByTestId('step-line')).toHaveText('Step 3 of 3: Review & Submit');
    await expect(page.locator('[aria-current="step"]')).toContainText('Review & Submit');
    await expect(page.getByTestId('step-banner')).toContainText('Review & Submit');
    await expect(page.getByTestId('intake-page')).not.toContainText('Review & Sign');
    // No agreement and no signature fields; the Terms and Privacy box and its two policies stay.
    await expect(page.getByLabel('Signature (type your full name) *')).toHaveCount(0);
    const legal = page.getByTestId('legal-acceptance');
    await expect(legal).toBeVisible();
    await expect(legal.getByRole('button', { name: 'Terms of Service' })).toBeVisible();
    await expect(legal.getByRole('button', { name: 'Privacy Policy' })).toBeVisible();
    // Not ticked: the form is not sent.
    await page.getByRole('button', { name: 'Submit Intake Form' }).click();
    await expect(
      page.getByText('Please accept the Terms of Service and Privacy Policy to continue.'),
    ).toBeVisible();
    await legal.getByLabel('I accept the Terms of Service and Privacy Policy. *').check();
    // The firm's consent box, when its settings ask for one.
    await page.getByRole('button', { name: 'Submit Intake Form' }).click();
    const consent = page.getByTestId('intake-consent');
    await expect(consent.getByRole('alert')).toHaveText(
      'Tick the box to confirm your information before you submit.',
    );
    await consent.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Submit Intake Form' }).click();
    await expect(page).toHaveURL(/\/lvp\/begin\/done\?form=payroll$/, { timeout: 30_000 });
  });

  test('with the agreement on, the button still says "Review & Sign Service Agreement"', async ({
    page,
  }) => {
    await startPayroll(page, 'avery.signs@lvp.test');
    await fillStep(page);
    await page.getByRole('button', { name: 'Continue to Step 2' }).click();
    await expect(page.getByTestId('step-line')).toHaveText(/^Step 2 of/, { timeout: 30_000 });
    await expect(
      page.getByRole('button', { name: 'Continue to Review & Sign Service Agreement' }),
    ).toBeVisible();
  });
});

// Intake Forms Review 3, AT rows: Annual Tax asks the tax year first and says it after, has the
// taxpayer's Employer Name, the two new residency choices, the two dependent questions and the
// documents acknowledgement. Mock mode. Synthetic data only.
import { expect, test } from '@playwright/test';

test.describe.configure({ timeout: 180_000 });

const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const origin = `http://portal.localhost:${port}`;

test('Annual Tax: tax year, employer, residency and dependent questions', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${origin}/lvp/begin/annual-tax`);
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill('avery@example.test');
  await page.getByRole('button', { name: 'Start My Form' }).click();

  const year = page.getByLabel('Tax Year You Are Filing For *');
  await expect(year).toBeVisible({ timeout: 60_000 });
  await expect(page.getByLabel('Employer Name')).toBeVisible();
  await expect(page.getByLabel('U.S. resident for tax purposes')).toBeVisible();
  await expect(page.getByLabel('Not sure, please review my tax residency')).toBeVisible();
  // Intake guide A AT-02.1: no "Other" status any more.
  await expect(page.getByLabel('Other', { exact: true })).toHaveCount(0);
  // AT-02.2: the residency help is closed until opened, and links to the IRS.
  const residency = page
    .getByTestId('info-disclosure')
    .filter({ hasText: 'How tax residency is decided' });
  await expect(residency.getByRole('link', { name: /substantial presence test/ })).toBeHidden();
  await residency.getByText('How tax residency is decided').click();
  await expect(residency.getByRole('link', { name: /substantial presence test/ })).toHaveAttribute(
    'href',
    /^https:\/\/www\.irs\.gov\//,
  );

  // AT-06.3: no year is named before the client gives one.
  await expect(page.getByText('types of income you received in the tax year.')).toBeVisible();
  // The chosen year is the one the form says from then on.
  await year.fill('2023');
  await expect(page.getByText('types of income you received in 2023')).toBeVisible();

  await page
    .getByRole('group', { name: /Do you have any dependents/ })
    .getByLabel('Yes')
    .check();
  await expect(
    page.getByLabel(/how many months did this dependent live with you/).first(),
  ).toBeVisible();
  await expect(page.getByText('Could anyone else claim this person').first()).toBeVisible();
  // AT-03.1: 6 months opens the more-than-half question, and the yes/no Lives with you is gone.
  await page
    .getByLabel(/how many months did this dependent live with you/)
    .first()
    .selectOption('6');
  await expect(
    page.getByText('Did this dependent live with you for more than half of the tax year?').first(),
  ).toBeVisible();
  await expect(page.getByLabel('Lives with you')).toHaveCount(0);
  // AT-06.1: the Child Tax Credit is a question with Not sure, not a checkbox.
  await expect(
    page.getByText('do you believe this dependent qualifies for the Child Tax Credit').first(),
  ).toBeVisible();
  // AT-04.1: the prompt above Add Another Dependent.
  await expect(page.getByTestId('group-add-prompt')).toContainText(
    'Do you have any other dependents to report',
  );
  // AT-05.1: the dependents help panel opens with the tax year in its links.
  const help = page
    .getByTestId('info-disclosure')
    .filter({ hasText: 'Who qualifies as a dependent?' });
  await help.getByText('Who qualifies as a dependent?').click();
  await expect(help.getByRole('listitem').first()).toBeVisible();
  for (const link of await help.getByRole('link').all()) {
    expect(await link.getAttribute('href')).not.toContain('{');
  }
  // AT-04.1: the same person twice is named at the top of the second row on Continue.
  const fillDependent = async (n: number, last: string) => {
    const row = page.getByTestId(`dependents-${n}`);
    await row.getByLabel('First name *').fill('Riley');
    await row.getByLabel('Last name *').fill(last);
    await row.getByLabel('Date of Birth *').fill('2016-05-03');
  };
  await fillDependent(1, 'Example');
  await page.getByRole('button', { name: 'Add Another Dependent' }).click();
  await fillDependent(2, 'example');
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByTestId('dependents-2').getByTestId('group-row-error')).toHaveText(
    'This dependent is already listed as Dependent 1',
  );
  await expect(page.getByTestId('dependents-1').getByTestId('group-row-error')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/at-annual-step1.png', fullPage: true });
});

// Intake guide A AT-06.3 (#74): the Child Tax Credit questions follow the tax year chosen.
test('Annual Tax: the Child Tax Credit questions follow the tax year', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${origin}/lvp/begin/annual-tax`);
  await page.getByLabel('First Name *').fill('Avery');
  await page.getByLabel('Last Name *').fill('Example');
  await page.getByLabel('Email Address *').fill('avery@example.test');
  await page.getByRole('button', { name: 'Start My Form' }).click();
  const year = page.getByLabel('Tax Year You Are Filing For *');
  await expect(year).toBeVisible({ timeout: 60_000 });
  await page
    .getByRole('group', { name: /Do you have any dependents/ })
    .getByLabel('Yes')
    .check();

  const advance = page.getByText(/Did you receive advance Child Tax Credit payments in 2021/);
  const ssn = page.getByText(/have a Social Security number valid for employment\?/);
  // No year yet: the dependent's question names none, and no year's rules show.
  await expect(
    page.getByText(/qualifies for the Child Tax Credit for the tax year\?/).first(),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Child Tax Credit for/ })).toHaveCount(0);
  // The Credit for Other Dependents began in 2018.
  await year.fill('2017');
  await expect(page.getByText(/For 2017, .* it began in 2018\./)).toBeVisible();
  await year.fill('2021');
  await expect(page.getByRole('heading', { name: 'Child Tax Credit for 2021' })).toBeVisible();
  await expect(advance).toBeVisible();
  await expect(ssn).toHaveCount(0);

  await year.fill('2025');
  await expect(page.getByRole('heading', { name: 'Child Tax Credit for 2025' })).toBeVisible();
  await expect(ssn).toBeVisible();
  await expect(advance).toHaveCount(0);
  await ssn.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/at-child-tax-credit-2025.png' });

  await year.fill('2023');
  await expect(
    page.getByText(/For 2023, the Child Tax Credit is for a qualifying child under 17/),
  ).toBeVisible();
  await expect(ssn).toHaveCount(0);
  await expect(advance).toHaveCount(0);

  // 390 px: no sideways scroll.
  await page.setViewportSize({ width: 390, height: 900 });
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(wide).toBe(false);
});

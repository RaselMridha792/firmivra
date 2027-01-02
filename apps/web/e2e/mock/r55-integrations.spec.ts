import { expect, test, type Page } from '@playwright/test';
import {
  integrationManageFixture,
  MANAGE_INTEGRATION_ID,
} from '../../src/mocks/integrations-manage';
import { IntegrationEnvironment, IntegrationTab } from '@firmivra/types';
import { integrationOverviewFixture } from '../../src/mocks/integrations';
import { setupFixture } from '../../src/mocks/integrations-connect';
import { marketplaceFixture } from '../../src/mocks/integrations-marketplace';

// R55, Octavia's Integrations review of Oct 28: Cancel and Back keep the list's search, filters,
// sort and view (IN-F02), one set of category names (IN-F03), and a Help icon per area (IN-F04).
// Mock mode, as the Owner; one 1440 px screenshot of the overview.
const port = String(Number(process.env['WEB_PORT'] ?? '3000') + 1);
const app = (path: string) => `http://app.localhost:${port}${path}`;

/** The firm's integrations API, from the shared fixtures (the client calls the real API). */
async function fixtures(page: Page) {
  await page.route('**/api/v1/business/integrations**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.includes('/providers/')) return route.fulfill({ json: setupFixture('data') });
    if (url.pathname.endsWith('/marketplace')) {
      return route.fulfill({
        json: marketplaceFixture(
          { search: url.searchParams.get('search') ?? '', sort: 'popular' },
          false,
        ),
      });
    }
    return route.fulfill({
      json: integrationOverviewFixture(
        {
          tab: IntegrationTab.parse(url.searchParams.get('tab') ?? 'all'),
          environment: IntegrationEnvironment.parse(url.searchParams.get('environment') ?? 'LIVE'),
          search: url.searchParams.get('search') ?? '',
          ...(url.searchParams.get('readiness')
            ? {
                readiness: url.searchParams.get('readiness') as 'connectable' | 'coming_soon',
              }
            : {}),
        },
        false,
      ),
    });
  });
}

test('Overview: View details, then Cancel returns to the same search (IN-F02 A)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await fixtures(page);
  await page.goto(app('/integrations'));
  await page.getByLabel('Search integrations').fill('Microsoft');
  await expect(page).toHaveURL(/search=Microsoft/);
  await page.getByRole('button', { name: 'Actions for Microsoft 365' }).click();
  await page.getByRole('menuitem', { name: 'View details' }).click();
  // Connected in the fixture, so View details opens its Manage page, carrying where it came from.
  await expect(page).toHaveURL(
    /\/integrations\/[^/?]+\?from=%2Fintegrations%3Fsearch%3DMicrosoft$/,
  );
  // Browser Back gives the same list.
  await page.goBack();
  await expect(page.getByLabel('Search integrations')).toHaveValue('Microsoft');
  // Setup's Cancel returns there too.
  await page.goto(
    app(
      `/integrations/microsoft365/connect?from=${encodeURIComponent('/integrations?search=Microsoft')}`,
    ),
  );
  // Integrations Review 3 (R03): Cancel is a button that also drops unsaved choices.
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/\/integrations\?search=Microsoft$/);
  await expect(page.getByLabel('Search integrations')).toHaveValue('Microsoft');
});

test('Marketplace: the search and view live in the address, so Back keeps them (IN-F02 B)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await fixtures(page);
  await page.goto(app('/integrations/marketplace'));
  await page.getByLabel('Search integrations').fill('website');
  await expect(page).toHaveURL(/search=website/);
  await page.goto(app('/integrations'));
  await page.goBack();
  await expect(page.getByLabel('Search integrations')).toHaveValue('website');
});

test('one set of category names, and a Help icon per area (IN-F03, F04)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await fixtures(page);
  await page.goto(app('/integrations'));
  const categories = page.getByRole('combobox').filter({ hasText: 'CRM & Lead Generation' });
  await expect(categories).toHaveCount(1);
  await expect(page.getByText('Crm & Leads')).toHaveCount(0);
  for (const topic of [
    'Integrations overview',
    'Search, filters and Live or Test',
    'Integration health',
  ]) {
    await expect(page.getByRole('button', { name: `About ${topic}` })).toBeVisible();
  }
  const health = page.getByRole('button', { name: 'About Integration health' });
  await expect(health).toHaveAccessibleDescription(/nothing has been checked/);
  await health.focus();
  await page.screenshot({ path: 'e2e/mock/r55-screenshots/integrations/overview.png' });
});

test('a provider not enabled yet reads so and offers no Connect; readiness and chips (IN-Y01, Y03, Y04)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await fixtures(page);
  await page.goto(app('/integrations'));
  await expect(page.getByText(/more coming soon/)).toBeVisible();
  const notYet = page.getByTestId('integration-card').filter({ hasText: 'Not available yet' });
  await expect(notYet.first()).toBeVisible();
  await expect(notYet.first().getByRole('link', { name: 'Connect' })).toHaveCount(0);
  await page.getByLabel('Integration readiness').selectOption({ label: 'Coming soon' });
  const chips = page.getByTestId('integration-filter-chips');
  await expect(chips).toContainText('Coming soon');
  await expect(chips).toContainText('shown');
  await expect(
    page.getByTestId('integration-card').filter({ hasText: 'Not connected' }),
  ).toHaveCount(0);
  await page.screenshot({ path: 'e2e/mock/r55-screenshots/integrations/overview-readiness.png' });
  await chips.getByRole('button', { name: 'Clear all filters' }).click();
  await expect(chips).toHaveCount(0);
});

/** I-UA05: the API's readiness and next step on each provider that cannot connect yet. */
function withReadiness<T>(json: T): T {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') {
      const o = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v)]));
      if (typeof o['provider'] === 'string' && o['comingSoon'] === true)
        return {
          ...o,
          readiness: 'SETUP_PENDING',
          nextStep: {
            who: 'FIRMIVRA',
            what: `Firmivra finishes its developer setup with ${String(o['name'])}. Then you sign in here.`,
          },
        };
      return o;
    }
    return value;
  };
  return walk(json) as T;
}

test('a provider that cannot connect yet says how close it is and who acts next (I-UA05)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route('**/api/v1/business/integrations**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/marketplace'))
      return route.fulfill({
        json: withReadiness(marketplaceFixture({ search: '', sort: 'popular' }, false)),
      });
    return route.fulfill({
      json: withReadiness(
        integrationOverviewFixture({ tab: 'all', environment: 'LIVE', search: '' }, false),
      ),
    });
  });
  await page.goto(app('/integrations'));
  const pending = page
    .getByTestId('integration-card')
    .filter({ hasText: 'Developer setup pending' })
    .first();
  await expect(pending).toBeVisible({ timeout: 60_000 });
  await expect(pending.getByTestId('next-step')).toContainText(
    'Next: Firmivra. Firmivra finishes its developer setup with',
  );
  await expect(pending.getByRole('link', { name: 'Connect' })).toHaveCount(0);

  await page.goto(app('/integrations/marketplace'));
  const payroll = page
    .getByTestId('marketplace-integration')
    .filter({ hasText: 'Payroll Providers' });
  await expect(payroll).toContainText('Next: Firmivra.', { timeout: 60_000 });
  await payroll.getByRole('button', { name: 'Options for Payroll Providers' }).click();
  await page.getByRole('menuitem', { name: 'View details' }).click();
  const facts = page.getByRole('dialog').getByTestId('readiness-facts');
  await expect(facts).toContainText('Readiness:Developer setup pending');
  await expect(facts).toContainText('Who acts next:Firmivra.');
});

// Integrations Review 3 (R03) replaces IN-Y05's Keep draft / Discard: Cancel, Escape and the close
// button keep nothing unsaved; only Save as Draft keeps entries, labelled Draft.
test('Cancel and Escape keep nothing unsaved; Save as Draft keeps it, labelled Draft (R03)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await fixtures(page);
  await page.goto(app('/integrations/marketplace'));
  const open = page.getByRole('button', { name: 'Request Integration' }).first();
  await open.click();
  const name = page.getByLabel('Provider / software name');
  await name.fill('Synthetic Ledger');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await open.click();
  await expect(name).toHaveValue('');
  await expect(page.getByTestId('request-draft-label')).toHaveCount(0);
  await name.fill('Synthetic Ledger');
  await page.keyboard.press('Escape');
  await open.click();
  await expect(name).toHaveValue('');
  // Save as Draft keeps it; later edits that are cancelled go back to the saved draft.
  await name.fill('Synthetic Ledger');
  await page.getByRole('button', { name: 'Save as Draft' }).click();
  await open.click();
  await expect(name).toHaveValue('Synthetic Ledger');
  await expect(page.getByTestId('request-draft-label')).toContainText('Draft');
  await page.screenshot({ path: 'e2e/mock/r55-screenshots/integrations/request-keep-draft.png' });
  await name.fill('Synthetic Ledger changed');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await open.click();
  await expect(name).toHaveValue('Synthetic Ledger');
});

test('Disconnect says what happens before it happens (IN-Y17)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route(
    `**/api/v1/business/integrations/connections/${MANAGE_INTEGRATION_ID}**`,
    (route) => route.fulfill({ json: integrationManageFixture() }),
  );
  await page.goto(app(`/integrations/${MANAGE_INTEGRATION_ID}`));
  await page.getByRole('button', { name: 'Disconnect' }).first().click();
  const outcome = page.getByTestId('disconnect-outcome');
  await expect(outcome).toContainText('None of your clients');
  await expect(outcome).toContainText('kept');
  await page.screenshot({ path: 'e2e/mock/r55-screenshots/integrations/disconnect.png' });
});

test('connecting shows the provider’s facts first, in its own words (IN-Y11, Y12)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await fixtures(page);
  await page.goto(app('/integrations/quickbooks/connect'));
  const facts = page.getByTestId('provider-facts');
  await expect(facts).toContainText('Sign-in');
  await expect(facts).toContainText('Sync direction');
  await expect(facts).toContainText('How often');
  await expect(facts).toContainText('Test environment');
  await expect(page.getByText("You'll be redirected to your provider")).toHaveCount(0);
  await page.screenshot({ path: 'e2e/mock/r55-screenshots/integrations/connect-facts.png' });
});

test('API & Webhooks: one direction, built-in wording, what it needs, and the true first run (I-R2-07)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await fixtures(page);
  // The catalog's API & Webhooks: built in, events out only (synthetic fixture).
  const base = setupFixture('data');
  const customApi = {
    ...base,
    provider: {
      ...base.provider,
      provider: 'custom_api',
      name: 'API & Webhooks',
      category: 'CUSTOM',
      logo: 'custom_api',
      authMethod: 'NONE',
      environments: ['LIVE'],
      directions: ['EXPORT'],
      entities: [
        {
          key: 'events',
          label: 'Events',
          description: 'Events sent to your endpoint',
          defaultEnabled: true,
          directions: ['EXPORT'],
        },
      ],
      permissions: [],
      options: [],
      credentialFields: [],
    },
  };
  await page.route('**/api/v1/business/integrations/providers/**', (route) =>
    route.fulfill({ json: customApi }),
  );
  await page.goto(app('/integrations/custom_api/connect'));
  await expect(page.getByRole('heading', { name: 'Set Up API & Webhooks' })).toBeVisible({
    timeout: 60_000,
  });
  const facts = page.getByTestId('provider-facts');
  await expect(facts).toContainText('Out of Firmivra');
  await expect(facts).not.toContainText('Into Firmivra');
  const note = page.getByTestId('api-webhooks-note');
  for (const term of ['Endpoint', 'Events', 'Signing secret', 'First send'])
    await expect(note.getByText(term, { exact: true })).toBeVisible();
  await expect(page.getByText('Secure Authorization')).toHaveCount(0);
  await expect(page.getByText('Built into Firmivra')).toBeVisible();
  await expect(page.getByText('Create the connection here', { exact: true })).toBeVisible();
  const complete = page.getByTestId('setup-complete');
  await expect(note).toContainText('Not active yet: your choice is saved, but they are not sent.');
  await expect(complete).toContainText('Events are not sent yet: only Send Test Event');
  await expect(complete).not.toContainText('initial sync');
  await expect(complete).toContainText('Create the connection to complete setup.');
  await expect(complete.getByLabel('Run a connection test after connecting')).toBeVisible();
});

test('a provider sign-in setup says what connecting really does: a test, then the scheduled sync (I-R2-07)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await fixtures(page);
  await page.goto(app('/integrations/microsoft365/connect'));
  const complete = page.getByTestId('setup-complete');
  await expect(complete).toContainText(
    // Integrations Review 3 (R05).
    'No data moves until you review and start the first sync with Run First Sync',
    { timeout: 60_000 },
  );
  await expect(complete).not.toContainText('starts the initial sync');
  await expect(complete).toContainText('No data is synced by the test.');
  await expect(page.getByText('Secure Authorization')).toBeVisible();
});

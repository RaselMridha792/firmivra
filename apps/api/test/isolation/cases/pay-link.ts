// An invoice email's View or Pay link (Client Portal Review 3 R10), opened on the firm's portal
// signed out. Every route is public, so the suite's firm and portal sweeps don't apply; the walls
// are the firm from the slug, the invoice from the emailed token's hash at that firm, and then this
// browser's HttpOnly cookie for that invoice (fv_pl_{slug}: sealed by the API, binding the firm,
// the invoice and the token's hash, checked against the link on every call).
// test/e2e/invoice-pay-link.e2e.test.ts checks them: another firm's slug, a made-up, expired or
// turned-off token, and a missing, made-up or other invoice's cookie are each 410 LINK_INVALID.
import type { CaseModule } from '../world.js';

const LINK =
  "Public, signed out: acts only on the invoice named by this browser's sealed link cookie at this " +
  "firm, while that link is live; no cookie, another firm's or another invoice's is 410 " +
  'LINK_INVALID (invoice-pay-link e2e)';
const BASE = '/api/v1/portal/:firmSlug/pay-link';

export const excluded: CaseModule['excluded'] = {
  [`POST ${BASE}/open`]:
    "Public: opens an invoice only by the emailed token's hash at this firm; any other token is 410",
  [`GET ${BASE}/:invoiceId`]: LINK,
  [`POST ${BASE}/:invoiceId/checkout`]: LINK,
};

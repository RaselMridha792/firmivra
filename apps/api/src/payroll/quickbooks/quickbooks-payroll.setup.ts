import type { Database } from '@firmivra/db';
import type { AuditService } from '../../audit/audit.service.js';
import type { Env } from '../../config/env.js';
import type { ProviderAdapter } from '../../integrations/provider-adapter.js';
import type { ProviderHttp } from '../../integrations/safe-http.js';
import type { SecretStore } from '../../integrations/secret-store.js';
import { PayrollImporter } from '../provider-import/payroll-importer.js';
import { IntuitClient } from './intuit-client.js';
import { QuickBooksPayrollAdapter } from './quickbooks-payroll.adapter.js';

/**
 * QuickBooks Payroll's adapter, once Firmivra's Intuit app is configured (its client id and
 * secret); none otherwise, so the provider stays "Developer setup pending" and nothing can connect.
 */
export function quickBooksPayrollAdapters(
  env: Pick<Env, 'QUICKBOOKS_PAYROLL_CLIENT_ID' | 'QUICKBOOKS_PAYROLL_CLIENT_SECRET'>,
  http: ProviderHttp,
  database: Database,
  audit: AuditService,
  secrets: SecretStore,
): ProviderAdapter[] {
  const clientId = env.QUICKBOOKS_PAYROLL_CLIENT_ID;
  const clientSecret = env.QUICKBOOKS_PAYROLL_CLIENT_SECRET;
  if (!clientId || !clientSecret) return [];
  return [
    new QuickBooksPayrollAdapter(
      new IntuitClient(http, { clientId, clientSecret }),
      secrets,
      new PayrollImporter(database, audit),
    ),
  ];
}

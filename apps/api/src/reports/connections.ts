import type { TxClient } from '@firmivra/db';
import { PAYROLL_PROVIDERS, type ReportCategory, type ReportConnection } from '@firmivra/types';
import { CHANNEL_PROVIDERS } from '../communications/communications.service.js';
import { LIVE_CONNECTION_STATUSES } from '../payroll/payroll.shared.js';

/**
 * Reports Review 3 R03: whether the outside service behind a category is connected for this firm,
 * by the same rule its own module uses. The reports show what Firmivra itself holds either way;
 * this says why the rest is not there. Null: the category needs no connection.
 */
export async function connectionOf(
  tx: TxClient,
  businessId: string,
  category: ReportCategory,
): Promise<ReportConnection | null> {
  const integration = (providers: string[]) =>
    tx.integrationConnection.findFirst({
      where: {
        businessId,
        provider: { in: providers },
        status: { in: [...LIVE_CONNECTION_STATUSES] },
      },
      select: { id: true },
    });
  switch (category) {
    case 'BOOKKEEPING': {
      const found = await tx.bookkeepingConnection.findFirst({
        where: { businessId, status: { not: 'DISCONNECTED' } },
        select: { id: true },
      });
      return {
        connected: !!found,
        message: found
          ? 'Accounting software is connected.'
          : 'No client’s accounting software is connected yet, so there is no sync to report. Statuses and report dates are the firm’s own. Connect it on the client’s Bookkeeping page.',
      };
    }
    case 'PAYROLL': {
      const found = await integration(Object.keys(PAYROLL_PROVIDERS));
      return {
        connected: !!found,
        message: found
          ? 'A payroll provider is connected.'
          : 'No payroll provider is connected yet. Pay runs your firm prepares still show here. Connect a provider in Integrations.',
      };
    }
    case 'COMMUNICATIONS': {
      const found = await integration([...CHANNEL_PROVIDERS.EMAIL, ...CHANNEL_PROVIDERS.SMS]);
      return {
        connected: !!found,
        message: found
          ? 'An email or text channel is connected.'
          : 'No email or text channel is connected yet. Portal announcements still show here. Connect a channel in Integrations.',
      };
    }
    default:
      return null;
  }
}

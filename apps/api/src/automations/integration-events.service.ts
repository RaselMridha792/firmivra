import { createHash } from 'node:crypto';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Database } from '@firmivra/db';
import { DATABASE } from '../database/database.module.js';

export interface ProviderAutomationEventInput {
  businessId: string;
  connectionId: string;
  clientId: string;
  eventType: string;
  providerEventId: string;
  occurredAt: Date;
}

/**
 * Automations Review 3 R03: keeps one client event a provider adapter reported (Integrations calls
 * this with what an adapter's sync returned, for the types the adapter lists). There is no
 * unsigned generic webhook route. Only normalized fields are stored; the provider event id is
 * hashed before persistence and the provider payload is never accepted here.
 */
@Injectable()
export class AutomationIntegrationEventsService {
  constructor(@Inject(DATABASE) private readonly database: Database) {}

  async record(input: ProviderAutomationEventInput): Promise<{ created: boolean }> {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.connectionId) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.clientId) ||
      !/^[a-z][a-z0-9_.-]{0,99}$/.test(input.eventType) ||
      typeof input.providerEventId !== 'string' ||
      input.providerEventId.trim().length < 1 ||
      input.providerEventId.length > 500 ||
      !(input.occurredAt instanceof Date) ||
      !Number.isFinite(input.occurredAt.getTime())
    ) {
      throw new Error('Invalid normalized provider event');
    }

    const providerEventHash = createHash('sha256').update(input.providerEventId).digest('hex');
    return this.database.withScope(
      { kind: 'business', businessId: input.businessId },
      async (tx) => {
        const [connection, client] = await Promise.all([
          tx.integrationConnection.findFirst({
            // A sync that is still finishing its bookkeeping reports for a live connection too.
            where: {
              businessId: input.businessId,
              id: input.connectionId,
              status: { in: ['CONNECTED', 'SYNCING'] },
            },
            select: { id: true },
          }),
          tx.client.findFirst({
            where: { businessId: input.businessId, id: input.clientId, archivedAt: null },
            select: { id: true },
          }),
        ]);
        if (!connection || !client)
          throw new NotFoundException('Connected provider or client not found');

        const result = await tx.automationIntegrationEvent.createMany({
          data: {
            businessId: input.businessId,
            connectionId: connection.id,
            clientId: client.id,
            eventType: input.eventType,
            providerEventHash,
            occurredAt: input.occurredAt,
          },
          skipDuplicates: true,
        });
        return { created: result.count === 1 };
      },
    );
  }
}

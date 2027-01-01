import type { Prisma, TxClient } from '@firmivra/db';

/**
 * Audit Log Review 3, AL-R04: the rows that concern one client, for the log's Client filter. A
 * row concerns the client when it is about the client's own record or portal account, about a
 * record that belongs to them (an engagement, an invoice, a document, a request to sign...), when
 * its details name the client (`clientId`, or `clientIds` for a bulk action), or when the client
 * did it themselves (their portal login). Nothing new is stored: the links are read when the log
 * is, in the firm's scope.
 */

type Ids = { id: string }[];

/**
 * The filter for `clientId`, with the client's name for the filter's label, or null when no such
 * client of the firm is in the reader's reach (`reach` is the clients list's own rule): then the
 * log shows nothing, and never says whether the id is a client elsewhere. The name is read here,
 * so the screen never opens the client record (which logs `client.viewed`) to label the filter.
 */
export async function clientRowsFilter(
  tx: TxClient,
  businessId: string,
  clientId: string,
  reach: Prisma.ClientWhereInput,
): Promise<{
  where: Prisma.AuditLogWhereInput;
  client: { id: string; name: string };
} | null> {
  const id = clientId.toLowerCase();
  const client = await tx.client.findFirst({
    where: { AND: [{ businessId, id }, reach] },
    select: { id: true, displayName: true },
  });
  if (!client) return null;
  const own = { businessId, clientId: id };
  const select = { id: true } as const;
  const accounts = await tx.clientAccount.findMany({
    where: own,
    select: { id: true, userId: true },
  });
  const owned: [string, Ids][] = [
    ['client_account', accounts],
    ['engagement', await tx.engagement.findMany({ where: own, select })],
    ['invoice', await tx.invoice.findMany({ where: own, select })],
    // These write rows with their own id only (Stripe's payment events, a schedule's daily run).
    [
      'payment',
      await tx.payment.findMany({ where: { businessId, invoice: { clientId: id } }, select }),
    ],
    ['recurring_invoice', await tx.recurringInvoice.findMany({ where: own, select })],
    ['document_request_packet', await tx.documentRequestPacket.findMany({ where: own, select })],
    ['task_series', await tx.taskSeries.findMany({ where: own, select })],
    ['project_deadline', await tx.projectDeadline.findMany({ where: own, select })],
    ['document', await tx.document.findMany({ where: own, select })],
    ['document_request', await tx.documentRequest.findMany({ where: own, select })],
    ['appointment', await tx.appointment.findMany({ where: own, select })],
    ['tax_return', await tx.taxReturn.findMany({ where: own, select })],
    ['compliance_deadline', await tx.complianceDeadline.findMany({ where: own, select })],
    ['task', await tx.task.findMany({ where: own, select })],
    ['message_thread', await tx.messageThread.findMany({ where: own, select })],
    ['esign_request', await tx.esignRequest.findMany({ where: own, select })],
    [
      'esign_recipient',
      await tx.esignRecipient.findMany({
        where: { businessId, request: { clientId: id } },
        select,
      }),
    ],
    [
      'intake',
      await tx.intake.findMany({ where: { businessId, engagement: { clientId: id } }, select }),
    ],
  ];
  const users = accounts.map((a) => a.userId);
  return {
    where: {
      OR: [
        { entityType: 'client', entityId: id },
        { metadata: { path: ['clientId'], equals: id } },
        { metadata: { path: ['clientIds'], array_contains: [id] } },
        ...owned.flatMap(([entityType, rows]) =>
          rows.length
            ? [{ entityType, entityId: { in: rows.map((r) => r.id.toLowerCase()) } }]
            : [],
        ),
        ...(users.length ? [{ actorUserId: { in: users } }] : []),
      ],
    },
    client: { id: client.id, name: client.displayName },
  };
}

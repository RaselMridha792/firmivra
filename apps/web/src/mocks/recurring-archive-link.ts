// Invoices Review 3 (mock only): archiving a client pauses its active recurring invoices, as the API
// does. mocks/invoices.ts imports the clients mock, so it is loaded only when it is needed.

const activeOf = async (clientIds: readonly string[]) => {
  const { mockSchedules } = await import('./invoices');
  return [...mockSchedules().values()].filter(
    (d) => d.status === 'ACTIVE' && clientIds.includes(d.client.id),
  );
};
export const mockActiveSchedules = async (clientIds: readonly string[]) =>
  (await activeOf(clientIds)).length;
export const mockPauseSchedules = async (clientId: string, by: string) => {
  for (const d of await activeOf([clientId])) {
    d.status = 'PAUSED';
    d.pausedReason = 'CLIENT_ARCHIVED';
    d.upcoming = [];
    d.history.unshift({ action: 'paused_client_archived', at: new Date().toISOString(), by });
  }
};

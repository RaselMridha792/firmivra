// The portal invitations the mocks sent, on their own so that the leads mock can send one (Convert
// to Client) without loading the clients and advisory mocks, which load the leads mock.

export interface InvitationState {
  sent: { id: string; at: number; revokedAt: number | null }[];
}

/** Every client's invitations (built on first use). */
let states: Map<string, InvitationState> | undefined;
export const stateOf = (id: string): InvitationState => {
  states ??= new Map<string, InvitationState>();
  const s = states.get(id) ?? { sent: [] };
  states.set(id, s);
  return s;
};

/** An invitation sent to the client now. */
export function mockSendPortalInvitation(clientId: string): void {
  stateOf(clientId).sent.push({ id: crypto.randomUUID(), at: Date.now(), revokedAt: null });
}

import type { MessageTemplateRow } from '@firmivra/types';

/**
 * Templates M14: a Task template starts tasks only once it names the task template it stands for
 * (Structure, TP-F08); the others are listed apart, with what to do.
 */
export function checklistTemplates(
  rows: readonly Pick<MessageTemplateRow, 'id' | 'name' | 'linkedTemplateId'>[],
) {
  return {
    ready: rows.filter((r) => r.linkedTemplateId),
    unlinked: rows.filter((r) => !r.linkedTemplateId),
  };
}

/** New Task from the task template, on this client and their advisory engagement. */
export function advisoryChecklistHref(
  taskTemplateId: string,
  clientId: string,
  engagementId: string | null,
): string {
  const q = new URLSearchParams({ template: taskTemplateId, clientId });
  if (engagementId) q.set('engagementId', engagementId);
  return `/tasks/new?${q.toString()}`;
}

/** New Message to this client: its Use a Template offers the shared message templates. */
export const advisoryMessageHref = (clientId: string) =>
  `/messages/new?${new URLSearchParams({ clientId }).toString()}`;

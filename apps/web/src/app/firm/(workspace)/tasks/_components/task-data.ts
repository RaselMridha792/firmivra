'use client';

import { api } from '../../../../../lib/api';
import { useApiQuery } from '../../../../../lib/query';
import { TASKS_KEY } from './task-shared';

/** The firm's active members, as the assignee pickers list them. */
export function useMembers() {
  // Bookkeeping Review 3 (N05 one-off): the task's own member list, which Staff can read. The team
  // directory (api.team.list) is Owner and Admin only, so Staff had no one to assign and could
  // not save a task.
  const team = useApiQuery([...TASKS_KEY, 'members'], () => api.taskWork.assignees());
  return { members: team.data?.items ?? [], query: team };
}

/** The configured task types (archived ones are left out of the pickers). */
export function useTypes() {
  const types = useApiQuery([...TASKS_KEY, 'types'], () => api.taskWork.types());
  return { types: (types.data ?? []).filter((t) => t.archivedAt === null), query: types };
}

/** Clients for the pickers and the filter (the first 100 active ones). */
export function useClients() {
  const clients = useApiQuery([...TASKS_KEY, 'clients'], () => api.clients.list({ limit: 100 }));
  return {
    clients: (clients.data?.items ?? []).map((c) => ({ id: c.id, displayName: c.displayName })),
    query: clients,
  };
}

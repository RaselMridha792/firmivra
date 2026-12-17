import { type ApiRequest, parseInput, toQuery } from '../client.js';
import {
  CreateDashboardCardRequest,
  DashboardCardId,
  DashboardCardPreview,
  DashboardCardSettings,
  DashboardCardTemplate,
  OrderDashboardCardsRequest,
  PreviewDashboardCardRequest,
  RemoveDashboardCardRequest,
  UpdateDashboardCardRequest,
} from './cards.js';
import { DashboardPermissions, DashboardSummary, DashboardSummaryQuery } from './schemas.js';

const CARDS = '/business/settings/dashboard-cards';
const card = (id: string) => `${CARDS}/${parseInput(DashboardCardId, id)}`;

/**
 * `api.dashboard`: the firm dashboard's numbers (Owner, Admin and Staff). The query picks the
 * Client Pipeline period and the revenue year (the design's This Month and This Year selectors).
 */
export function createDashboardClient(request: ApiRequest) {
  return {
    summary: async (query: DashboardSummaryQuery = {}): Promise<DashboardSummary> =>
      request(
        DashboardSummary,
        `/business/dashboard/summary${toQuery(parseInput(DashboardSummaryQuery, query))}`,
      ),
    /** V5: what the signed-in member may do in each module (their grants, not the role's default). */
    permissions: async (): Promise<DashboardPermissions> =>
      request(DashboardPermissions, '/business/dashboard/permissions'),
    /** D4: Settings > Dashboard Cards (Owner and Admin). */
    cards: {
      list: async (): Promise<DashboardCardSettings> => request(DashboardCardSettings, CARDS),
      create: async (body: CreateDashboardCardRequest): Promise<DashboardCardTemplate> =>
        request(DashboardCardTemplate, CARDS, {
          method: 'POST',
          body: parseInput(CreateDashboardCardRequest, body),
        }),
      update: async (
        id: string,
        body: UpdateDashboardCardRequest,
      ): Promise<DashboardCardTemplate> =>
        request(DashboardCardTemplate, card(id), {
          method: 'PATCH',
          body: parseInput(UpdateDashboardCardRequest, body),
        }),
      /** Review 3 R04: removes one card; the ones after it move up. */
      remove: async (
        id: string,
        body: RemoveDashboardCardRequest,
      ): Promise<DashboardCardSettings> =>
        request(DashboardCardSettings, `${card(id)}/remove`, {
          method: 'POST',
          body: parseInput(RemoveDashboardCardRequest, body),
        }),
      /** Review 3 R04: removes every saved card, so the dashboard shows the defaults again. */
      restoreDefaults: async (): Promise<DashboardCardSettings> =>
        request(DashboardCardSettings, `${CARDS}/restore-defaults`, { method: 'POST' }),
      order: async (body: OrderDashboardCardsRequest): Promise<DashboardCardSettings> =>
        request(DashboardCardSettings, `${CARDS}/order`, {
          method: 'PUT',
          body: parseInput(OrderDashboardCardsRequest, body),
        }),
      preview: async (body: PreviewDashboardCardRequest): Promise<DashboardCardPreview> =>
        request(DashboardCardPreview, `${CARDS}/preview`, {
          method: 'POST',
          body: parseInput(PreviewDashboardCardRequest, body),
        }),
    },
  };
}

export type DashboardClient = ReturnType<typeof createDashboardClient>;

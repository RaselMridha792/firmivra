// Compliance & Deadlines Review 3 (firmivra-team #91, part 2): the routes of
// src/compliance/compliance-insights.controller.ts and the ones this part adds to
// src/compliance/compliance-library.controller.ts. Their records are those of cases/compliance.ts.
import type { CaseModule } from '../world.js';

const BASE = '/api/v1/business/compliance';
const deadline = { id: 'complianceDeadline' };

export const cases: CaseModule['cases'] = {
  [`GET ${BASE}/deadlines/:id/overview`]: { params: deadline },
  // Red-N3
  [`GET ${BASE}/suggestions/:id/explanation`]: { params: { id: 'complianceSuggestion' } },
  // P15
  [`POST ${BASE}/recurrences/:id/restore`]: { params: { id: 'complianceRecurrence' } },
};

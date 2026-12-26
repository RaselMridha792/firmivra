import { type ApiRequest, parseInput, toQuery } from '../client.js';
import { ComplianceRecurrence, ComplianceRecurrenceId, ComplianceSuggestionId } from './rules.js';
import { ComplianceDeadlineId } from './schemas.js';
import {
  ComplianceDeadlineOverview,
  DeadlineChangePreview,
  DeadlineChangePreviewRequest,
  ComplianceSuggestionExplanation,
  ComplianceWorkQueue,
  ComplianceWorkQueueQuery,
} from './review3b.js';

const deadline = (id: string) =>
  `/business/compliance/deadlines/${parseInput(ComplianceDeadlineId, id)}`;

/**
 * Compliance Review 3 (firmivra-team #91, part 2): the calls `api.compliance` adds for the rows of
 * this part. Same reach as the deadline (404 NOT_FOUND for a deadline the caller cannot see).
 */
export function review3bCompliance(request: ApiRequest) {
  return {
    /** D05: the original, weekend/holiday-adjusted, extended filing and payment due dates. */
    deadlineOverview: async (id: string): Promise<ComplianceDeadlineOverview> =>
      request(ComplianceDeadlineOverview, `${deadline(id)}/overview`),
    /**
     * P15: brings an archived recurring definition or template back as the same record. A
     * template is usable again at once; a recurring definition comes back paused. Owner and
     * Admin only (403); 409 RECURRENCE_STATE when it is not archived.
     */
    restoreRecurrence: async (id: string): Promise<ComplianceRecurrence> =>
      request(
        ComplianceRecurrence,
        `/business/compliance/recurrences/${parseInput(ComplianceRecurrenceId, id)}/restore`,
        { method: 'POST' },
      ),
    /** Red-N4: what saving these dates and reminders would change, before saving. */
    deadlineChangePreview: async (
      id: string,
      body: DeadlineChangePreviewRequest,
    ): Promise<DeadlineChangePreview> =>
      request(DeadlineChangePreview, `${deadline(id)}/change-preview`, {
        method: 'POST',
        body: parseInput(DeadlineChangePreviewRequest, body),
      }),
    /** Red-N3: which rule matched, the client inputs it read and where the date came from. */
    suggestionExplanation: async (id: string): Promise<ComplianceSuggestionExplanation> =>
      request(
        ComplianceSuggestionExplanation,
        `/business/compliance/suggestions/${parseInput(ComplianceSuggestionId, id)}/explanation`,
      ),
    /** Red-N2: the at-risk deadlines with why, who owns them and what to do next. */
    workQueue: async (query: ComplianceWorkQueueQuery = {}): Promise<ComplianceWorkQueue> =>
      request(
        ComplianceWorkQueue,
        `/business/compliance/work-queue${toQuery(parseInput(ComplianceWorkQueueQuery, query))}`,
      ),
  };
}

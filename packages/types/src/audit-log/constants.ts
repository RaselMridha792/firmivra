/** The maximum number of rows the audit-log CSV export returns. */
export const AUDIT_LOG_EXPORT_LIMIT = 10_000;

/**
 * Audit Log Review 3, AL-R12: the most days one read or export covers. Older retained entries are
 * read a range at a time, back to the start of the retention period.
 */
export const AUDIT_LOG_MAX_RANGE_DAYS = 366;

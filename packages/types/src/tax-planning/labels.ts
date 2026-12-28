import type { StrategyCategory, TaxPlanEventKind } from '../db-enums.js';

/** A strategy's category in words: the same in the firm's screens and the client's portal. */
export const STRATEGY_CATEGORY_LABELS: Record<StrategyCategory, string> = {
  RETIREMENT: 'Retirement',
  DEDUCTIONS: 'Deductions',
  BUSINESS: 'Business',
  CREDITS: 'Credits',
  ENTITY: 'Entity',
  TIMING: 'Timing',
  INVESTMENT: 'Investment',
  ESTATE_OTHER: 'Estate & Other',
};

/** What each line of a plan's history says. */
export const TAX_PLAN_EVENT_LABELS: Record<TaxPlanEventKind, string> = {
  STATUS: 'Status changed',
  REOPEN: 'Reopened',
  REVISE: 'Revised',
  FINALIZE: 'Finalized',
  SEND: 'Sent for the client’s review',
  ARCHIVE: 'Archived',
  RESTORE: 'Restored',
  REVIEW_REQUESTED: 'Sent for internal review',
  INFO_REQUESTED: 'Information requested',
  CLIENT_REQUEST: 'Client request recorded',
  APPROVED: 'Client approval recorded',
  DELIVERED: 'Delivered to the client',
  STAFF_APPROVED: 'Staff sign-off recorded',
};

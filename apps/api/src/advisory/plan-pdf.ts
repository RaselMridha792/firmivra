import { HttpException, HttpStatus } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  type AdvisoryArea,
  type DownloadLink,
  type MyAdvisoryPlanContent,
  planKindOf,
  planSections,
  planTypeLabel,
} from '@firmivra/types';
import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from 'pdf-lib';
import type { ReportFiles } from '../reports/report-files.js';
import { DISCLAIMER } from './advisory.common.js';
import { lines, winAnsi } from './resource-pdf.js';

// Business Advisory Review 3 BA-07: a business plan version as a PDF, the client's own words of it
// (what the portal shows them: the firm's area notes, figures and staff-only recommendations are
// never on it). The staff download and the client's are the same document for the same version.

/** What a version keeps (advisory-plans.service.ts `Content`), as the client may read it. */
export interface KeptPlan {
  planName?: string;
  targetYear?: number;
  planType?: string | null;
  profile?: { businessName?: unknown; entityType?: unknown; registration?: unknown };
  strategy?: { summary?: unknown; areas?: unknown; website?: unknown };
  /** The written sections, and Review 3 BP-05's pages under `layout` (plan-document.ts). */
  document?: { sections?: unknown };
  revisionSummary?: string | null;
  goals?: { title: string; area: string | null; targetDate: string | null; status: string }[];
  recommendations?: {
    title: string;
    rationale: string | null;
    impactLabel: string | null;
    status: string;
    clientVisible?: boolean;
  }[];
  workstreams?: { serviceName: string; status: string }[];
  disclaimer?: string;
}

type ClientContent = MyAdvisoryPlanContent;

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);

const part = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {};

/** BP-07: null when the plan says nothing about it. */
function registrationOf(profile: KeptPlan['profile']): ClientContent['registration'] {
  const r = part(profile?.registration);
  const steps = (Array.isArray(r['steps']) ? r['steps'] : []).flatMap((x) => {
    const title = text(part(x)['title']);
    return title ? [{ title, done: part(x)['done'] === true }] : [];
  });
  const status = text(r['status']);
  const jurisdiction = text(r['jurisdiction']);
  return status || jurisdiction || steps.length
    ? { status, entityType: text(profile?.entityType), jurisdiction, steps }
    : null;
}
/** BP-06: null when the tab is empty. */
function websiteOf(strategy: KeptPlan['strategy']): ClientContent['website'] {
  const w = part(strategy?.website);
  // BP-06: staff may keep it out of the client's plan; their own notes on it never leave the firm.
  if (w['included'] === false) return null;
  const site = {
    brandIdentity: text(w['brandIdentity']),
    status: text(w['status']),
    objectives: text(w['objectives']),
    plannedWork: text(w['plannedWork']),
  };
  return Object.values(site).some(Boolean) ? site : null;
}
/** BP-03: a Comprehensive plan's sections that have words, in order; Milestones lists the goals. */
const sectionsOf = (kept: KeptPlan): ClientContent['sections'] =>
  planKindOf(kept.planType) === 'COMPREHENSIVE'
    ? planSections(kept.planType, kept.document)
        .filter((x) => x.included && (x.text || (x.key === 'MILESTONES' && kept.goals?.length)))
        .map(({ key, title, text: words }) => ({ key, title, text: words }))
    : [];

/** A kept version in the client's words: the portal's plan view and the PDF both use it. */
export function clientContent(kept: KeptPlan): ClientContent {
  const areas = Array.isArray(kept.strategy?.areas)
    ? (kept.strategy.areas as { area?: unknown; objective?: unknown }[])
    : [];
  return {
    name: kept.planName ?? 'Business plan',
    targetYear: kept.targetYear ?? 0,
    businessName: text(kept.profile?.businessName),
    summary: text(kept.strategy?.summary),
    // An area's own notes are the firm's: only the area and its objective.
    focusAreas: areas.flatMap((a) =>
      typeof a.area === 'string' && typeof a.objective === 'string'
        ? [{ area: a.area as AdvisoryArea, objective: a.objective }]
        : [],
    ),
    goals: (kept.goals ?? []).map((g) => ({
      title: g.title,
      area: g.area,
      targetDate: g.targetDate,
      status: g.status as ClientContent['goals'][number]['status'],
    })),
    // Only the recommendations the version kept as shown to the client.
    recommendations: (kept.recommendations ?? [])
      .filter((r) => r.clientVisible === true)
      .map((r) => ({
        title: r.title,
        rationale: r.rationale,
        impactLabel: r.impactLabel,
        status: r.status as ClientContent['recommendations'][number]['status'],
      })),
    services: (kept.workstreams ?? [])
      .filter((w) => w.status !== 'DECLINED')
      .map((w) => ({
        name: w.serviceName,
        status: w.status as ClientContent['services'][number]['status'],
      })),
    planType: planTypeLabel(kept.planType),
    revisionSummary: text(kept.revisionSummary),
    registration: registrationOf(kept.profile),
    website: websiteOf(kept.strategy),
    sections: sectionsOf(kept),
    disclaimer: kept.disclaimer ?? DISCLAIMER,
  };
}

const AREA: Record<AdvisoryArea, string> = {
  REVENUE_GROWTH: 'Revenue Growth',
  PROFITABILITY: 'Profitability',
  FUNDING: 'Funding',
  EXPANSION: 'Expansion',
  STAFFING: 'Staffing',
  OPERATIONS: 'Operations',
  MARKETING_SALES: 'Marketing / Sales',
  BUSINESS_SETUP: 'Business Setup',
  FINANCIAL_MANAGEMENT: 'Financial Management',
};
const WEBSITE: Record<string, string> = {
  NONE: 'No website yet',
  PLANNED: 'Planned',
  LIVE: 'Live',
  REDESIGN: 'Being redesigned',
};
const REGISTRATION: Record<string, string> = {
  REGISTERED: 'Registered',
  IN_PROGRESS: 'Registration in progress',
  NOT_REGISTERED: 'Not registered yet',
  NOT_APPLICABLE: 'Registration not needed',
  NOT_SURE: 'Registration to be confirmed',
};
/** IN_PROGRESS → In Progress. */
export const statusText = (s: string) =>
  s
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

export interface PlanPdfInput {
  firmName: string;
  content: ClientContent;
  version: number;
  /** The firm's day the version was delivered (YYYY-MM-DD); null: not delivered yet. */
  deliveredOn: string | null;
  /** The client's approval of exactly this version, on the firm's day; null when not approved. */
  approvedOn: string | null;
}

const PAGE = { width: 612, height: 792, margin: 54 };
const NAVY = rgb(0.06, 0.13, 0.33);
const GREY = rgb(0.4, 0.42, 0.47);

export async function renderPlanPdf(input: PlanPdfInput): Promise<Uint8Array> {
  const { content: c } = input;
  const doc = await PDFDocument.create();
  doc.setTitle(winAnsi(`${c.name} (version ${input.version})`));
  doc.setProducer('Firmivra');
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const usable = PAGE.width - PAGE.margin * 2;
  let page: PDFPage = doc.addPage([PAGE.width, PAGE.height]);
  let y = PAGE.height - PAGE.margin;
  const write = (t: string, size: number, font: PDFFont, color = NAVY, gap = 6, indent = 0) => {
    for (const line of lines(t, font, size, usable - indent)) {
      if (y - size < PAGE.margin) {
        page = doc.addPage([PAGE.width, PAGE.height]);
        y = PAGE.height - PAGE.margin;
      }
      y -= size;
      page.drawText(line, { x: PAGE.margin + indent, y, size, font, color });
      y -= gap;
    }
  };
  const heading = (t: string) => {
    y -= 10;
    write(t, 14, bold, NAVY, 8);
  };
  const item = (title: string, detail: string | null, meta?: string) => {
    write(title, 11, bold, NAVY, 3, 10);
    if (detail) write(detail, 10, regular, NAVY, 3, 10);
    if (meta) write(meta, 9, regular, GREY, 8, 10);
    else y -= 5;
  };

  write(input.firmName, 11, bold, GREY, 18);
  write(c.name, 22, bold, NAVY, 8);
  write(
    [
      c.businessName,
      c.planType ? `${c.planType} plan`.replace(/ plan plan$/i, ' plan') : null,
      `Target year ${c.targetYear}`,
      `Version ${input.version}`,
    ]
      .filter(Boolean)
      .join(' · '),
    11,
    regular,
    GREY,
    4,
  );
  write(
    input.approvedOn
      ? `Approved by the client on ${input.approvedOn}.`
      : input.deliveredOn
        ? `Delivered on ${input.deliveredOn}.`
        : 'Not delivered to the client yet.',
    10,
    regular,
    GREY,
    14,
  );
  if (c.revisionSummary) {
    heading('What changed in this version');
    write(c.revisionSummary, 11, regular);
  }
  // BP-03: the written plan first, in the order staff set; Milestones carries the goals.
  const goals = () => {
    for (const g of c.goals)
      item(
        g.title,
        null,
        [
          g.area && (AREA[g.area as AdvisoryArea] ?? statusText(g.area)),
          g.targetDate ? `Target ${g.targetDate}` : null,
          statusText(g.status),
        ]
          .filter(Boolean)
          .join(' · '),
      );
  };
  for (const x of c.sections) {
    heading(x.title);
    if (x.text) write(x.text, 11, regular);
    if (x.key === 'MILESTONES') goals();
  }
  if (c.summary) {
    heading(c.sections.length ? 'Strategy' : 'Summary');
    write(c.summary, 11, regular);
  }
  if (c.focusAreas.length) {
    heading('Focus areas');
    for (const a of c.focusAreas) item(AREA[a.area] ?? statusText(a.area), a.objective);
  }
  if (c.goals.length && !c.sections.some((x) => x.key === 'MILESTONES')) {
    heading('Goals');
    goals();
  }
  if (c.website) {
    heading('Website & Branding');
    if (c.website.brandIdentity) item('Brand identity', c.website.brandIdentity);
    if (c.website.status) item('Website', WEBSITE[c.website.status] ?? null);
    if (c.website.objectives) item('Objectives', c.website.objectives);
    if (c.website.plannedWork) item('Planned work', c.website.plannedWork);
  }
  if (c.registration) {
    heading('Business registration');
    const { status, entityType, jurisdiction, steps } = c.registration;
    item(
      status ? (REGISTRATION[status] ?? statusText(status)) : 'Registration',
      null,
      [entityType, jurisdiction].filter(Boolean).join(' · ') || undefined,
    );
    for (const x of steps) item(x.title, null, x.done ? 'Done' : 'To do');
  }
  if (c.recommendations.length) {
    heading('Recommendations');
    for (const r of c.recommendations)
      item(
        r.title,
        r.rationale,
        [r.impactLabel ? `Estimated impact: ${r.impactLabel}` : null, statusText(r.status)]
          .filter(Boolean)
          .join(' · '),
      );
  }
  if (c.services.length) {
    heading('Services');
    for (const s of c.services) item(s.name, null, statusText(s.status));
  }
  y -= 14;
  write(c.disclaimer, 9, regular, GREY, 4);
  return doc.save();
}

/** "Growth Plan 2027", version 2 → growth-plan-2027-v2. */
export const planFileName = (name: string, version: number) =>
  `${
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'business-plan'
  }-v${version}`;

/** Keeps a generated PDF for 5 minutes behind a download link; 503 when the store is down. */
export async function pdfLink(
  files: ReportFiles,
  businessId: string,
  bytes: Uint8Array,
  fileName: string,
  kind = 'advisory-plan',
): Promise<DownloadLink> {
  const key = `tenant/${businessId}/reports/${kind}-${randomUUID()}.pdf`;
  try {
    await files.put(key, bytes, 'application/pdf');
    const url = await files.presignDownload({ key, fileName, contentType: 'application/pdf' });
    return { url, expiresAt: new Date(Date.now() + 300_000).toISOString() };
  } catch {
    throw new HttpException(
      {
        code: 'FILE_STORE_UNAVAILABLE',
        message: 'The file could not be saved. Try again shortly.',
      },
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}

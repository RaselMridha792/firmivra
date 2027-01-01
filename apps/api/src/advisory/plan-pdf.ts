import { HttpException, HttpStatus } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AdvisoryArea, DownloadLink, MyAdvisoryPlan } from '@firmivra/types';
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
  profile?: { businessName?: unknown };
  strategy?: { summary?: unknown; areas?: unknown };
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
  /** Review 3 BP-05: the paged document (plan-document.ts), when one was written. */
  document?: unknown;
}

type ClientContent = Pick<
  MyAdvisoryPlan,
  | 'name'
  | 'targetYear'
  | 'businessName'
  | 'summary'
  | 'focusAreas'
  | 'goals'
  | 'recommendations'
  | 'services'
  | 'disclaimer'
>;

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);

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
    [c.businessName, `Target year ${c.targetYear}`, `Version ${input.version}`]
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
        ? `Delivered on ${input.deliveredOn}; not approved by the client.`
        : 'Not delivered to the client yet.',
    10,
    regular,
    GREY,
    14,
  );
  if (c.summary) {
    heading('Summary');
    write(c.summary, 11, regular);
  }
  if (c.focusAreas.length) {
    heading('Focus areas');
    for (const a of c.focusAreas) item(AREA[a.area] ?? statusText(a.area), a.objective);
  }
  if (c.goals.length) {
    heading('Goals');
    for (const g of c.goals)
      item(
        g.title,
        null,
        [g.area, g.targetDate ? `Target ${g.targetDate}` : null, statusText(g.status)]
          .filter(Boolean)
          .join(' · '),
      );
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

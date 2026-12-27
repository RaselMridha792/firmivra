import { PayloadTooLargeException } from '@nestjs/common';
import type { Prisma, TxClient } from '@firmivra/db';
import {
  DEFAULT_PLAN_LAYOUT,
  PLAN_LAYOUT_LIMITS,
  PlanLayout,
  type PlanLayoutPictureType,
  planDocumentTexts,
  planLayoutBytes,
} from '@firmivra/types';
import type { PlanPdfContent } from './plan-pdf.js';

// Tax Planning Review 3 (R02, Rasel's yes for tax_plan_layouts on Dec 26): the plan's document as
// staff lay it out in Document View. One working copy per plan (version null) that every staff
// member sees and changes; when a version is kept (finalized, sent, delivered) the working copy is
// frozen with it (`freezeLayout`) and never changes, so a kept version's Word file and PDF stay as
// they were. The layout holds the logo's place, the margins, the text staff changed, and text
// boxes and pictures placed on a page. Pictures are files under the firm's own prefix
// (tenant/{businessId}/tax-plan-layouts/{planId}/); the layout keeps only their ids and types.

/** What tax_plan_layouts.content holds: the layout and the number of its format. */
const FORMAT = 1;
export const storedLayout = (layout: PlanLayout): Prisma.InputJsonObject => ({
  v: FORMAT,
  ...layout,
});

/**
 * A stored layout, checked again on every read. Content with no format number (the seed writes
 * the layout as it is) is the first format. Content of another format (none yet) or content that
 * fails the check reads as the default layout instead of failing the plan's document.
 */
export function layoutOf(content: unknown): PlanLayout {
  if (!content || typeof content !== 'object' || Array.isArray(content)) return DEFAULT_PLAN_LAYOUT;
  const { v = FORMAT, ...layout } = content as Record<string, unknown>;
  if (v !== FORMAT) return DEFAULT_PLAN_LAYOUT;
  const parsed = PlanLayout.safeParse(layout);
  return parsed.success ? parsed.data : DEFAULT_PLAN_LAYOUT;
}

/** 413 LAYOUT_TOO_LARGE: the layout is larger than the document can keep. */
export function assertLayoutSize(layout: PlanLayout): void {
  if (planLayoutBytes(layout) > PLAN_LAYOUT_LIMITS.maxBytes)
    throw new PayloadTooLargeException({
      code: 'LAYOUT_TOO_LARGE',
      message: `The document is too large to save (at most ${PLAN_LAYOUT_LIMITS.maxBytes / 1024} KB). Shorten the text or remove some text boxes.`,
    });
}

/** Where a plan's pictures are kept: under the firm's own prefix, in the plan's own folder. */
export const pictureFolder = (businessId: string, planId: string) =>
  `tenant/${businessId}/tax-plan-layouts/${planId}/`;
export const pictureKey = (
  businessId: string,
  planId: string,
  pictureId: string,
  type: PlanLayoutPictureType,
) => `${pictureFolder(businessId, planId)}${pictureId}.${type === 'image/png' ? 'png' : 'jpg'}`;

/** The plan's client-facing content with the text staff changed in the document. */
export function withLayoutTexts(content: PlanPdfContent, layout: PlanLayout): PlanPdfContent {
  return {
    ...content,
    texts: planDocumentTexts(
      {
        planName: content.planName,
        clientName: content.clientName,
        clientNotes: content.clientNotes,
      },
      layout.texts,
    ),
  };
}

/**
 * The layout a document is drawn with: the working copy (`version` null) or the one frozen with
 * that kept version; the default one when none was saved.
 */
export async function layoutFor(
  tx: TxClient,
  businessId: string,
  planId: string,
  version: number | null,
): Promise<PlanLayout> {
  const row = await tx.taxPlanLayout.findFirst({
    where: { businessId, planId, version },
    select: { content: true },
  });
  return row ? layoutOf(row.content) : DEFAULT_PLAN_LAYOUT;
}

/**
 * A version was just kept: the layout it is drawn with is frozen with it, a copy of the working
 * copy (or, for a delivery of an approved version, of that version's own layout). Nothing is
 * written when there is none: the version then has the default layout, which never changes.
 */
export async function freezeLayout(
  tx: TxClient,
  businessId: string,
  planId: string,
  version: number,
  userId: string,
  from: number | null = null,
): Promise<void> {
  const source = await tx.taxPlanLayout.findFirst({
    where: { businessId, planId, version: from },
    select: { content: true },
  });
  if (!source) return;
  await tx.taxPlanLayout.create({
    data: {
      businessId,
      planId,
      version,
      content: source.content as Prisma.InputJsonObject,
      updatedByUserId: userId,
    },
  });
}

/** Every picture id the plan's layouts hold (the working copy and each kept version). */
export async function picturesInLayouts(
  tx: TxClient,
  businessId: string,
  planId: string,
): Promise<Map<string, { type: PlanLayoutPictureType; versions: (number | null)[] }>> {
  const rows = await tx.taxPlanLayout.findMany({
    where: { businessId, planId },
    select: { version: true, content: true },
  });
  const found = new Map<string, { type: PlanLayoutPictureType; versions: (number | null)[] }>();
  for (const row of rows) {
    for (const p of layoutOf(row.content).pictures) {
      const seen = found.get(p.id);
      if (seen) seen.versions.push(row.version);
      else found.set(p.id, { type: p.type, versions: [row.version] });
    }
  }
  return found;
}

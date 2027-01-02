import type { TxClient } from '@firmivra/db';
import { campaignFooterHtml } from '@firmivra/types';
import { withFirmFooterHtml } from '../templates/firm-footer.js';
import { escapeHtml } from '../templates/merge-fields.js';
import { mergeFirm, type MergeFirm } from './merge-values.js';

/** What a firm's campaign emails carry around their content. */
export interface CampaignFirm extends MergeFirm {
  /** Settings > Communications: who it is from, where replies go and the text around it. */
  fromName: string;
  replyTo: string | null;
  header: string | null;
  footer: string | null;
  disclaimer: string | null;
}

/** `madeBy`: the member who made the email or text, for its Staff fields. */
export async function campaignFirm(
  tx: TxClient,
  businessId: string,
  portalBase: string,
  madeBy: string | null = null,
): Promise<CampaignFirm> {
  const [firm, member, b] = await Promise.all([
    mergeFirm(tx, businessId, portalBase),
    madeBy
      ? tx.membership.findFirst({
          where: { businessId, userId: madeBy },
          select: { user: { select: { name: true, email: true, phone: true } } },
        })
      : null,
    tx.businessBrandProfile.findUnique({
      where: { businessId },
      select: {
        emailFromName: true,
        replyToEmail: true,
        emailHeader: true,
        emailFooter: true,
        emailDisclaimer: true,
      },
    }),
  ]);
  return {
    ...firm,
    staff: member?.user ?? null,
    fromName: b?.emailFromName?.trim() || firm.name,
    replyTo: b?.replyToEmail?.trim() || null,
    header: b?.emailHeader?.trim() || null,
    footer: b?.emailFooter?.trim() || null,
    disclaimer: b?.emailDisclaimer?.trim() || null,
  };
}

/** The firm's header, the filled content, its footer and disclaimer. */
export function withFirmText(html: string, firm: CampaignFirm): string {
  const header = firm.header
    ? `<p><strong>${escapeHtml(firm.header).replace(/\r?\n/g, '<br />')}</strong></p>`
    : '';
  return header + withFirmFooterHtml(html, firm);
}

/** A campaign email's whole HTML: the firm's text around it, then who sent it and the opt-out. */
export function campaignEmailHtml(html: string, firm: CampaignFirm, link: string): string {
  return (
    withFirmText(html, firm) +
    campaignFooterHtml({ name: firm.name, address: firm.postalAddress ?? '' }, link)
  );
}

import {
  Controller,
  Get,
  Inject,
  Injectable,
  Module,
  NotFoundException,
  Param,
} from '@nestjs/common';
import type { Database } from '@firmivra/db';
import {
  FirmSlug,
  LegalKind,
  type LegalDocument,
  type LegalVersion,
  type PortalContact,
  type PortalInfo,
  type PortalOffices,
} from '@firmivra/types';
import { timeOfDayFromDb, usableTimeZone } from '../appointments/calendar.js';
import { generalOf } from '../admin-settings/settings.mappers.js';
import { Public } from '../auth/decorators.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { DATABASE } from '../database/database.module.js';
import { hexColor } from '../notify/branding.js';

/** A theme colour as the page's CSS takes it: `#RRGGBB`, or null to derive it from the primary. */
const themeColor = (value: string | null | undefined): string | null => hexColor(value, '') || null;
import { brandAssetUrl } from '../settings/brand-assets.service.js';
import { logoUrl } from '../settings/logo-checks.js';

/** Until the firm sets its own: the navy and gold of the portal mockups. */
export const DEFAULT_PRIMARY_COLOR = '#1F3A6B';
/** Until the firm picks its own accent (settings or the setup wizard): the mockups' gold. */
export const DEFAULT_ACCENT_COLOR = '#C9A227';
// Prelaunch-N1: the platform support contact the public package pages show until a Super Admin
// saves the real one in System Settings > General. The phone is a synthetic placeholder; the lead
// replaces it (in settings or here) before launch.
export const DEFAULT_PLATFORM_SUPPORT_PHONE = '(404) 555-0100';

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
const KIND = { terms: 'TERMS', privacy: 'PRIVACY' } as const;
/** Only the version and date go to the browser, never the document's id. */
const shown = (v: LegalVersion | null): LegalVersion | null =>
  v && { version: v.version, publishedAt: v.publishedAt };

type Address = {
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
};
const text = (value: string | null | undefined) => value?.trim() || null;
/** "1 Main St", "Suite 2", "Auburn, GA 30011": only the parts that are set. */
const addressLines = (a: Address): string[] => {
  const place = [text(a.city), [text(a.state), text(a.postalCode)].filter(Boolean).join(' ')]
    .filter(Boolean)
    .join(', ');
  return [text(a.addressLine1), text(a.addressLine2), place].filter((l): l is string => !!l);
};

/**
 * Company Profile is the source; Locations' main office fills what it leaves empty (guide 9.4).
 * The address comes whole from one of them, never a street from one and a city from the other.
 * With no profile, a location's own details (the portal's contact card, client-portal/).
 */
export function contactOf(
  profile: (Address & { contactPhone: string | null; contactEmail: string | null }) | null,
  office:
    | (Address & {
        phone: string | null;
        email: string | null;
        hours: { weekday: number; opensAt: Date; closesAt: Date }[];
      })
    | null,
): PortalContact {
  const fromProfile = profile && text(profile.addressLine1) ? addressLines(profile) : [];
  return {
    phone: text(profile?.contactPhone) ?? text(office?.phone),
    email: text(profile?.contactEmail) ?? text(office?.email),
    addressLines: fromProfile.length > 0 ? fromProfile : office ? addressLines(office) : [],
    hours: (office?.hours ?? []).map((h) => ({
      weekday: h.weekday,
      opensAt: timeOfDayFromDb(h.opensAt),
      closesAt: timeOfDayFromDb(h.closesAt),
    })),
  };
}

/**
 * The portal's public reads (docs/api/client-auth.yaml). Only ACTIVE firms have a portal: any
 * other slug answers 404, so the portal never shows whether a firm exists.
 */
@Injectable()
export class PortalInfoService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** An ACTIVE firm by its portal slug (any letter case), or 404 (also for a slug that can't be one). */
  async activeFirm(firmSlug: string): Promise<{ id: string; slug: string; name: string }> {
    const slug = FirmSlug.safeParse(firmSlug);
    if (!slug.success) throw notFound();
    const firm = await this.db.forPlatform().business.findUnique({
      where: { slug: slug.data },
      select: { id: true, slug: true, name: true, status: true },
    });
    if (firm?.status !== 'ACTIVE') throw notFound();
    return firm;
  }

  /** A firm by its portal slug whatever its status, or null: only for signing out. */
  async firmBySlug(firmSlug: string): Promise<{ id: string; slug: string; name: string } | null> {
    const slug = FirmSlug.safeParse(firmSlug);
    if (!slug.success) return null;
    return this.db.forPlatform().business.findUnique({
      where: { slug: slug.data },
      select: { id: true, slug: true, name: true },
    });
  }

  /** Whether the firm takes sign-ups now, and the documents a sign-up accepts (with their ids). */
  async signUpPolicy(businessId: string) {
    const [settings, terms, privacy] = await Promise.all([
      this.db.forBusiness(businessId).businessSettings.findUnique({
        where: { businessId },
        select: { clientSignUpEnabled: true },
      }),
      this.currentVersion(businessId, 'TERMS'),
      this.currentVersion(businessId, 'PRIVACY'),
    ]);
    const open = (settings?.clientSignUpEnabled ?? true) && terms !== null && privacy !== null;
    return { open, terms, privacy };
  }

  /**
   * Prelaunch-N1: Firmivra's own support phone, from System Settings > General (the
   * `platform_settings` 'general' row, which Super Admins edit). Until one is saved there, the
   * prelaunch placeholder, so the public package pages always have one to show. Never the support
   * email: visitors write through the support form (POST /public/inquiries).
   */
  async platformContact(): Promise<{ phone: string | null }> {
    const row = await this.db.forPlatform().platformSetting.findUnique({
      where: { key: 'general' },
      select: { value: true },
    });
    const general = generalOf(row?.value);
    return { phone: general.supportPhone ?? DEFAULT_PLATFORM_SUPPORT_PHONE };
  }

  async info(firmSlug: string): Promise<PortalInfo> {
    const firm = await this.activeFirm(firmSlug);
    const scope = this.db.forBusiness(firm.id);
    const [settings, terms, privacy, mainOffice, intake, platformContact] = await Promise.all([
      scope.businessSettings.findUnique({
        where: { businessId: firm.id },
        select: {
          logoKey: true,
          logoLightKey: true,
          faviconKey: true,
          loginBackgroundKey: true,
          loginMessage: true,
          sidebarSlogan: true,
          sidebarMotto: true,
          brandColor: true,
          accentColor: true,
          sidebarColor: true,
          textPrimaryColor: true,
          textSecondaryColor: true,
          buttonColor: true,
          clientSignUpEnabled: true,
          portalName: true,
          portalHeader: true,
          welcomeMessage: true,
          portalSignInLabel: true,
          portalSignUpLabel: true,
          contactPhone: true,
          contactEmail: true,
          addressLine1: true,
          addressLine2: true,
          city: true,
          state: true,
          postalCode: true,
          timezone: true,
        },
      }),
      this.currentVersion(firm.id, 'TERMS'),
      this.currentVersion(firm.id, 'PRIVACY'),
      scope.firmOffice.findFirst({
        where: { isMain: true, archivedAt: null, status: 'ACTIVE' },
        select: {
          phone: true,
          email: true,
          addressLine1: true,
          addressLine2: true,
          city: true,
          state: true,
          postalCode: true,
          hours: {
            orderBy: [{ weekday: 'asc' }, { opensAt: 'asc' }],
            select: { weekday: true, opensAt: true, closesAt: true },
          },
        },
      }),
      // Intake Review 2 23-g: whether the forms outside the portal carry the firm's branding.
      scope.intakeSettings.findUnique({
        where: { businessId: firm.id },
        select: { useFirmBranding: true },
      }),
      this.platformContact(),
    ]);
    return {
      business: { slug: firm.slug, name: firm.name },
      branding: {
        logoUrl: logoUrl(this.env.PORTAL_BASE_URL, firm.slug, settings?.logoKey),
        logoLightUrl: logoUrl(this.env.PORTAL_BASE_URL, firm.slug, settings?.logoLightKey, 'light'),
        sidebarSlogan: settings?.sidebarSlogan ?? null,
        sidebarMotto: settings?.sidebarMotto ?? null,
        primaryColor: settings?.brandColor ?? DEFAULT_PRIMARY_COLOR,
        // As the emails do: only a `#rrggbb` value reaches the page's CSS.
        accentColor: hexColor(settings?.accentColor, DEFAULT_ACCENT_COLOR),
        // Null: the portal derives the colour from the primary one (the look before these existed).
        sidebarColor: themeColor(settings?.sidebarColor),
        textPrimaryColor: themeColor(settings?.textPrimaryColor),
        textSecondaryColor: themeColor(settings?.textSecondaryColor),
        buttonColor: themeColor(settings?.buttonColor),
        portalName: settings?.portalName ?? `${firm.name} Client Portal`,
        header: settings?.portalHeader ?? null,
        welcomeMessage: settings?.welcomeMessage ?? null,
        signInLabel: settings?.portalSignInLabel ?? null,
        signUpLabel: settings?.portalSignUpLabel ?? null,
        formBranding: intake?.useFirmBranding ?? true,
        faviconUrl: brandAssetUrl(
          this.env.PORTAL_BASE_URL,
          firm.slug,
          'FAVICON',
          settings?.faviconKey,
        ),
        loginBackgroundUrl: brandAssetUrl(
          this.env.PORTAL_BASE_URL,
          firm.slug,
          'LOGIN_BACKGROUND',
          settings?.loginBackgroundKey,
        ),
        loginMessage: settings?.loginMessage ?? null,
      },
      // Sign-up needs both documents to accept, and the firm's say-so.
      signUpOpen: (settings?.clientSignUpEnabled ?? true) && terms !== null && privacy !== null,
      legal: { terms: shown(terms), privacy: shown(privacy) },
      contact: contactOf(settings, mainOffice),
      // Prelaunch-N1: Firmivra's support contact for the public package pages.
      platformContact,
      // SM10: the portal header's clock shows the firm's zone, named.
      timezone: usableTimeZone(settings?.timezone),
    };
  }

  /** The firm's active, unarchived locations, primary first (the sign-up form's office choice). */
  async offices(firmSlug: string): Promise<PortalOffices> {
    const firm = await this.activeFirm(firmSlug);
    const rows = await this.db.forBusiness(firm.id).firmOffice.findMany({
      where: { businessId: firm.id, status: 'ACTIVE', archivedAt: null },
      orderBy: [{ isMain: 'desc' }, { name: 'asc' }, { id: 'asc' }],
      take: 200,
      select: {
        id: true,
        name: true,
        addressLine1: true,
        addressLine2: true,
        city: true,
        state: true,
        postalCode: true,
      },
    });
    return {
      offices: rows.map((o) => ({ id: o.id, name: o.name, addressLines: addressLines(o) })),
    };
  }

  async legal(firmSlug: string, kind: string): Promise<LegalDocument> {
    const parsed = LegalKind.safeParse(kind);
    if (!parsed.success) throw notFound();
    const firm = await this.activeFirm(firmSlug);
    const doc = await this.db.forBusiness(firm.id).firmLegalDocument.findFirst({
      where: { kind: KIND[parsed.data] },
      orderBy: { version: 'desc' },
      select: { version: true, publishedAt: true, body: true },
    });
    if (!doc) throw notFound();
    return {
      kind: parsed.data,
      version: doc.version,
      publishedAt: doc.publishedAt.toISOString(),
      body: doc.body,
    };
  }

  /** The highest published version of a document, or null when the firm has none yet. */
  async currentVersion(
    businessId: string,
    kind: 'TERMS' | 'PRIVACY',
  ): Promise<(LegalVersion & { id: string }) | null> {
    const doc = await this.db.forBusiness(businessId).firmLegalDocument.findFirst({
      where: { kind },
      orderBy: { version: 'desc' },
      select: { id: true, version: true, publishedAt: true },
    });
    return doc
      ? { id: doc.id, version: doc.version, publishedAt: doc.publishedAt.toISOString() }
      : null;
  }
}

/** GET /api/v1/portal/{firmSlug}/info and /legal/{kind}: public, for the portal layout and sign-up. */
@Controller('portal/:firmSlug')
export class PortalInfoController {
  constructor(private readonly portal: PortalInfoService) {}

  @Get('info')
  @Public()
  info(@Param('firmSlug') firmSlug: string): Promise<PortalInfo> {
    return this.portal.info(firmSlug);
  }

  @Get('offices')
  @Public()
  offices(@Param('firmSlug') firmSlug: string): Promise<PortalOffices> {
    return this.portal.offices(firmSlug);
  }

  @Get('legal/:kind')
  @Public()
  legal(@Param('firmSlug') firmSlug: string, @Param('kind') kind: string): Promise<LegalDocument> {
    return this.portal.legal(firmSlug, kind);
  }
}

@Module({
  controllers: [PortalInfoController],
  providers: [PortalInfoService],
  exports: [PortalInfoService],
})
export class PortalInfoModule {}

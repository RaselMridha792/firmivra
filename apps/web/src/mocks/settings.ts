import {
  ApiRequestError,
  ConfirmLogoUploadRequest,
  CreateLogoUploadRequest,
  FirmSettings,
  FirmSetup,
  LegalDocument,
  LegalKind,
  LegalVersionNumber,
  LOGO_ERRORS,
  LogoVariant,
  parseInput,
  PublishLegalDocumentRequest,
  SetupStep,
  type SettingsClient,
  UpdateFirmSettingsRequest,
} from '@firmivra/types';
import { renameMockBusiness } from './me';

/** A 2 x 2 blue square (PNG), the mock's uploaded logo. */
const MOCK_LOGO =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGNkYPj/n4EIwDiqEAAqEAEA9xMPUgAAAABJRU5ErkJggg==';

/**
 * Mock data for `api.settings`. The web kit's mock mode (NEXT_PUBLIC_API_MOCK) swaps the real
 * client for `createSettingsMock()`. Synthetic data only. It checks input with the same schemas
 * and returns the API's error codes, so a screen built on it works unchanged against the API.
 */
const at = '2026-10-06T09:00:00.000Z';

let settingsCache: FirmSettings | undefined;

/**
 * The firm's amount rounding as the mock's Tax Returns reads it (business_settings in the API):
 * Settings › Tax Statuses writes it here (Review 3 F29).
 */
let taxRounding: FirmSettings['taxAmountRounding'] = 'EXACT';
export const mockTaxAmountRounding = () => taxRounding;
let legalCache: readonly LegalDocument[] | undefined;

/**
 * The sample firm (LVP, Pending Setup). Built on first use, so importing this file runs nothing
 * and a production build drops it; parsed, so a fixture that breaks the contract fails then.
 */
export function settingsFixture(): FirmSettings {
  settingsCache ??= FirmSettings.parse({
    business: {
      id: '0199b6a0-0000-7000-8000-0000000000a1',
      slug: 'lvp',
      legalName: 'Sample Legal Name LLC',
      status: 'PENDING_SETUP',
    },
    name: 'LVP Accounting & Taxes',
    contactEmail: 'office@lvp.test',
    contactPhone: '(555) 010-0100',
    website: null,
    addressLine1: '100 Sample Road',
    addressLine2: null,
    city: 'Springfield',
    state: 'GA',
    postalCode: '30000',
    country: 'US',
    timezone: 'America/New_York',
    logoUrl: null,
    logoLightUrl: null,
    sidebarSlogan: null,
    sidebarMotto: null,
    primaryColor: null,
    accentColor: null,
    sidebarColor: null,
    textPrimaryColor: null,
    textSecondaryColor: null,
    buttonColor: null,
    portalName: null,
    portalHeader: null,
    welcomeMessage: null,
    clientSignUpEnabled: true,
    entityType: 'LLC',
    einLast4: null,
    teamSize: 4,
    services: ['TAX_PREPARATION', 'BOOKKEEPING'],
    description: null,
    taxSeasonStart: null,
    taxSeasonEnd: null,
    taxAmountRounding: 'EXACT',
    updatedAt: at,
  });
  return settingsCache;
}

const document = (kind: LegalKind, version: number, body: string): LegalDocument =>
  LegalDocument.parse({ kind, version, publishedAt: at, body });

/** Terms versions 1 and 2 and Privacy version 1. Built on first use. */
export function legalFixtures(): readonly LegalDocument[] {
  legalCache ??= [
    document('terms', 1, '# Terms of Service\n\nSample terms for testing. Not a real agreement.'),
    document('terms', 2, '# Terms of Service\n\nSample terms, version 2. Not a real agreement.'),
    document('privacy', 1, '# Privacy Policy\n\nSample policy for testing. Not a real policy.'),
  ];
  return legalCache;
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 250));
const fail = (status: number, code: string, message: string) =>
  new ApiRequestError(status, code, message);
const STEP_NAMES: Record<SetupStep, string> = {
  branding: 'Branding',
  businessDetails: 'Business details',
  team: 'Team and access',
  clientPortal: 'Client portal',
};

/**
 * An in-memory `api.settings` with the same functions, rules and errors as the API.
 * The firm starts in Pending Setup with no wizard step done; `setupDone: true` starts it Active.
 * `role: 'STAFF'` lets a screen try its no-permission state: every call gets 403 FORBIDDEN.
 * `encryptionDown: true` answers a change with an EIN 503 ENCRYPTION_UNAVAILABLE, as the API does
 * while the firm's key isn't ready. `noLegal: true` starts with no Terms or Privacy published.
 */
export function createSettingsMock(
  options: {
    role?: 'OWNER' | 'ADMIN' | 'STAFF';
    setupDone?: boolean;
    encryptionDown?: boolean;
    noLegal?: boolean;
  } = {},
): SettingsClient {
  // State is replaced, never edited, and callers always get copies, like a real API response.
  const sample = settingsFixture();
  let settings: FirmSettings = {
    ...sample,
    business: {
      ...sample.business,
      status: options.setupDone ? 'ACTIVE' : 'PENDING_SETUP',
    },
  };
  // Invoices R04: what each stored logo is, so Branding can ask for an older WebP logo again as
  // PNG or JPG. A spec starts the firm with only a WebP logo with sessionStorage
  // 'firmivra-mock:webp-logo' = 'on'. New uploads arrive as PNG (the browser converts a WebP).
  const logoTypes: Record<LogoVariant, string | null> = { dark: null, light: null };
  const withReupload = () => {
    const present = Object.values(logoTypes).filter((t): t is string => t !== null);
    settings = {
      ...settings,
      logoNeedsReupload: present.length > 0 && present.every((t) => t === 'image/webp'),
    };
  };
  if (typeof window !== 'undefined' && sessionStorage.getItem('firmivra-mock:webp-logo') === 'on') {
    logoTypes.dark = 'image/webp';
    settings = { ...settings, logoUrl: MOCK_LOGO };
  }
  withReupload();
  let setup: FirmSetup = options.setupDone
    ? { completedSteps: [...SetupStep.options], completedAt: at }
    : { completedSteps: [], completedAt: null };
  let documents: LegalDocument[] = options.noLegal
    ? []
    : legalFixtures().map((doc) => ({ ...doc }));
  const now = () => new Date().toISOString();
  const copySettings = () => ({
    ...settings,
    business: { ...settings.business },
    services: [...settings.services],
  });
  const copySetup = () => ({ ...setup, completedSteps: [...setup.completedSteps] });
  const allowed = async () => {
    await pause();
    if (options.role === 'STAFF') throw fail(403, 'FORBIDDEN', 'This action is not permitted');
  };
  const versionsOf = (kind: LegalKind) =>
    documents.filter((doc) => doc.kind === kind).sort((a, b) => b.version - a.version);

  return {
    get: async () => {
      await allowed();
      return copySettings();
    },
    update: async (body) => {
      await allowed();
      const { ein, ...patch } = parseInput(UpdateFirmSettingsRequest, body);
      if (ein && options.encryptionDown) {
        throw fail(503, 'ENCRYPTION_UNAVAILABLE', 'The EIN cannot be saved right now');
      }
      const changes = Object.fromEntries(
        Object.entries(patch).filter(([, value]) => value !== undefined),
      );
      // The EIN is write-only: only its last 4 digits are kept, as in the API.
      if (ein !== undefined) changes.einLast4 = ein === null ? null : ein.slice(-4);
      settings = { ...settings, ...changes, updatedAt: now() };
      taxRounding = settings.taxAmountRounding;
      // GET /business reads the same row.
      if (typeof changes.name === 'string') renameMockBusiness(changes.name);
      return copySettings();
    },

    createLogoUpload: async (body) => {
      await allowed();
      const { sha256, variant, contentType } = parseInput(CreateLogoUploadRequest, body);
      return {
        uploadToken: `mock-logo-${variant}-${sha256.slice(0, 8)}-${contentType.slice(6)}`,
        url: `mock:logo/${sha256.slice(0, 8)}`,
        method: 'PUT',
        headers: {},
        expiresAt: now(),
      };
    },
    // The mock keeps no file: any confirmed upload shows this picture.
    confirmLogoUpload: async (body) => {
      await allowed();
      const { uploadToken } = parseInput(ConfirmLogoUploadRequest, body);
      if (!uploadToken.startsWith('mock-logo-')) {
        throw fail(410, 'UPLOAD_EXPIRED', LOGO_ERRORS.UPLOAD_EXPIRED);
      }
      const variant: LogoVariant = uploadToken.startsWith('mock-logo-light-') ? 'light' : 'dark';
      const field = variant === 'light' ? 'logoLightUrl' : 'logoUrl';
      logoTypes[variant] = `image/${uploadToken.slice(uploadToken.lastIndexOf('-') + 1)}`;
      settings = { ...settings, [field]: MOCK_LOGO, updatedAt: now() };
      withReupload();
      return copySettings();
    },
    removeLogo: async (variant = 'dark') => {
      await allowed();
      const which = parseInput(LogoVariant, variant);
      const field = which === 'light' ? 'logoLightUrl' : 'logoUrl';
      logoTypes[which] = null;
      settings = { ...settings, [field]: null, updatedAt: now() };
      withReupload();
      return copySettings();
    },

    getSetup: async () => {
      await allowed();
      return copySetup();
    },
    completeStep: async (step) => {
      await allowed();
      const done = parseInput(SetupStep, step);
      if (!setup.completedAt && !setup.completedSteps.includes(done)) {
        const steps = new Set([...setup.completedSteps, done]);
        setup = { ...setup, completedSteps: SetupStep.options.filter((s) => steps.has(s)) };
      }
      return copySetup();
    },
    finishSetup: async () => {
      await allowed();
      if (!setup.completedAt) {
        const missing = SetupStep.options.filter((s) => !setup.completedSteps.includes(s));
        if (missing.length > 0) {
          const names = missing.map((s) => STEP_NAMES[s]).join(', ');
          throw fail(409, 'SETUP_INCOMPLETE', `Finish these steps first: ${names}`);
        }
        setup = { ...setup, completedAt: now() };
        settings = { ...settings, business: { ...settings.business, status: 'ACTIVE' } };
      }
      return copySetup();
    },

    getLegal: async (kind) => {
      await allowed();
      const versions = versionsOf(parseInput(LegalKind, kind));
      const current = versions[0];
      return {
        current: current ? { ...current } : null,
        versions: versions.map(({ version, publishedAt }) => ({ version, publishedAt })),
      };
    },
    getLegalVersion: async (kind, version) => {
      await allowed();
      const wanted = parseInput(LegalVersionNumber, version);
      const doc = versionsOf(parseInput(LegalKind, kind)).find((d) => d.version === wanted);
      if (!doc) throw fail(404, 'NOT_FOUND', 'Not found');
      return { ...doc };
    },
    publishLegal: async (kind, body) => {
      await allowed();
      const which = parseInput(LegalKind, kind);
      const { body: text } = parseInput(PublishLegalDocumentRequest, body);
      const version = (versionsOf(which)[0]?.version ?? 0) + 1;
      const doc: LegalDocument = { kind: which, version, publishedAt: now(), body: text };
      documents = [...documents, doc];
      return { ...doc };
    },
  };
}

'use client';

import {
  ApiRequestError,
  type BusinessSummary,
  FIRM_ROLE_LABELS,
  type MembershipRole,
  type PermissionModule,
} from '@firmivra/types';
import { Button } from '@firmivra/ui';
import {
  ArrowsClockwise,
  Briefcase,
  CalendarDots,
  Calculator,
  ChartLineUp,
  ChartPieSlice,
  CheckSquare,
  CurrencyDollar,
  ChatCircleDots,
  ClipboardText,
  Files,
  FileText,
  GearSix,
  Globe,
  House,
  IdentificationCard,
  Notepad,
  PaperPlaneTilt,
  type Icon,
  PuzzlePiece,
  Receipt,
  ShieldCheck,
  Signature,
  Tag,
  Target,
  UserGear,
  UserPlus,
  Users,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { type ReactNode, Suspense, useCallback, useEffect, useState } from 'react';
import { AppShell } from '../../../components/app-shell/app-shell';
import {
  FirmBell,
  FirmFooter,
  FirmSearch,
  HelpButton,
  HelpSupportPanel,
  NewMenu,
} from '../../../components/app-shell/firm-controls';
import { IdleWarning } from '../../../components/app-shell/idle-warning';
import type { NavItem } from '../../../components/app-shell/types';
import { FirmContext } from '../../../components/firm-context';
import { useNonce } from '../../../components/nonce';
import { OriginBar } from '../../../components/origin-bar';
import { SignedIn, useMe } from '../../../components/signed-in';
import { api } from '../../../lib/api';
import { COMPANY } from '../../../lib/company';
import { portalAuth } from '../../../lib/auth';
import { useApiQuery } from '../../../lib/query';
import { applyFirmTheme } from '../../../lib/theme';
import { errorMessage } from '../../../lib/errors';
import { claimCache } from '../../../lib/session';
import { pageCallsScript, startEarly, takeEarly } from '../../../lib/early';
import { mocked } from '../../../lib/mock';
import { useMyGrants } from '../../../lib/my-grants';
import { pageCallUrls, startDashboardCalls } from './_components/dashboard-calls';

// The firm's menu (docs/junior/PAGE-MAP.md; Fahad owns this list, F03). Items marked `managers`
// show only to Owner and Admin; the API still checks every request.
/** The design's solid icons: Phosphor's fill weight. */
const solid =
  (Glyph: Icon): NavItem['icon'] =>
  (props) => <Glyph weight="fill" {...props} />;

type MenuItem = Omit<NavItem, 'children'> & {
  managers?: true;
  /** Communications follow-up B01: shown only to a member whose grants include viewing it. */
  module?: PermissionModule;
  /** Staff open it by their role, although the default grid does not list it for them. */
  staff?: true;
  children?: MenuItem[];
};

const link = (label: string, glyph: Icon, href: string, managers?: true) => ({
  label,
  icon: solid(glyph),
  href,
  ...(managers && { managers }),
});
/**
 * Octavia's order (docs/mockups/firm-workspace/dashboard); the extras keep their place. Clients is
 * a group of Overview, Sign-ups and Documents, as her Client Sign-ups design of Oct 25 draws it.
 */
const items: MenuItem[] = [
  link('Dashboard', House, '/'),
  {
    label: 'Clients',
    icon: solid(Users),
    children: [
      link('Overview', Users, '/clients'),
      link('Sign-ups', UserPlus, '/sign-ups', true),
      link('Documents', Files, '/documents'),
    ],
  },
  link('Leads', Target, '/leads'),
  link('Appointments', CalendarDots, '/calendar'),
  link('Intake Forms', FileText, '/intake-forms'),
  link('Client Portal', Globe, '/client-portal'),
  link('Tax Returns', IdentificationCard, '/tax-returns'),
  link('Bookkeeping', Calculator, '/bookkeeping'),
  link('Payroll', CurrencyDollar, '/payroll'),
  {
    ...link('Tax Planning & Strategy', ChartPieSlice, '/tax-planning'),
    module: 'TAX_PLANNING' as const,
    staff: true as const,
  },
  link('Business Advisory & Development', Briefcase, '/business-advisory'),
  link('Invoices & Payments', Receipt, '/invoices'),
  link('Messages', ChatCircleDots, '/messages'),
  {
    ...link('Communications', PaperPlaneTilt, '/communications'),
    module: 'COMMUNICATIONS' as const,
  },
  link('Tasks', CheckSquare, '/tasks'),
  link('Automations', ArrowsClockwise, '/automations'),
  link('Compliance & Deadlines', ShieldCheck, '/compliance'),
  link('Reports', ChartLineUp, '/reports'),
  link('Templates', Notepad, '/templates'),
  link('Services & Pricing', Tag, '/services-pricing'),
  link('Workspaces', Briefcase, '/workspaces'),
  link('Firm Sign', Signature, '/firm-sign'),
  link('Audit log', ClipboardText, '/audit-log', true),
  link('Staff Management', UserGear, '/team', true),
  link('Integrations', PuzzlePiece, '/integrations'),
  link('Settings', GearSix, '/settings', true),
];

/** The "+ New" menu: where each new thing is created (all of them are pages that exist). */
/**
 * "+ New" (Octavia's Q6 and Q7): each opens its creation form; opening the menu creates nothing.
 * Shown when the role's grid lets it create in the module.
 */
/**
 * Dashboard Review Two V8: as this code loads in the browser, the user, the firm and, when the
 * dashboard is the page opened, its widgets' calls start side by side, not one after another;
 * <SignedIn>, FirmArea and the dashboard take them (lib/early.ts). The API knows the firm from the
 * session, so no call waits for another.
 */
/** The page's first script (V8): the same GETs, sent from the HTML before this code has loaded. */
const PAGE_CALLS = pageCallsScript(pageCallUrls());

if (typeof window !== 'undefined') {
  startEarly('firm:me', () => api.me());
  startEarly('firm:business', () => api.currentBusiness());
  if (window.location.pathname === '/') startDashboardCalls(window.location.search);
}

const newLinks: { label: string; href: string; module: PermissionModule }[] = [
  { label: 'New client', href: '/clients?new=1', module: 'CLIENTS' },
  { label: 'New lead', href: '/leads?new=1', module: 'LEADS' },
  { label: 'New appointment', href: '/calendar', module: 'APPOINTMENTS' },
  { label: 'New task', href: '/tasks/new', module: 'TASKS' },
  { label: 'New invoice', href: '/invoices/new', module: 'INVOICES_PAYMENTS' },
  { label: 'New message', href: '/messages?new=1', module: 'MESSAGES' },
  { label: 'Bulk email', href: '/communications/new?channel=EMAIL', module: 'COMMUNICATIONS' },
  { label: 'Upload documents', href: '/documents/upload', module: 'DOCUMENTS' },
];

/** What a signed-in person sees when the firm can't be opened (GET /business). */
const FIRM_ERRORS: Record<string, string> = {
  BUSINESS_INACTIVE: 'This firm is not active right now. Contact Firmivra support.',
  BUSINESS_REQUIRED:
    "Your account belongs to more than one firm, and choosing a firm isn't available yet.",
  NOT_FOUND: "Your account isn't a member of a firm on this site.",
};

/** Every firm workspace page with the sidebar: the sign-in check, the firm, then the shell. */
export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  // The request's CSP nonce (root layout); the script's hash in lib/csp.ts allows it as well.
  const nonce = useNonce();
  return (
    <>
      {/* V8: runs from the server's HTML only (a script React adds later never runs); the mock
          API answers in the browser, so with mocks there is nothing to send early. */}
      {mocked('me') ? null : (
        <script
          nonce={nonce}
          suppressHydrationWarning
          // eslint-disable-next-line @eslint-react/dom-no-dangerously-set-innerhtml -- fixed text from constants (lib/early.ts), never from input
          dangerouslySetInnerHTML={{ __html: PAGE_CALLS }}
        />
      )}
      <SignedIn site="firm" signInPath="/sign-in" signedOutHome="/welcome">
        <FirmArea>{children}</FirmArea>
      </SignedIn>
    </>
  );
}

function FirmArea({ children }: { children: ReactNode }) {
  const { me, signOut } = useMe();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [firm, setFirm] = useState<BusinessSummary | null>(null);
  const [error, setError] = useState<{ code: string; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    takeEarly('firm:business', () => api.currentBusiness()).then(
      (b) => {
        if (!active) return;
        // Another firm than last time on this tab starts with an empty data cache.
        claimCache(queryClient, 'firm', b.id);
        setFirm(b);
      },
      (e: unknown) => {
        if (!active) return;
        const code = e instanceof ApiRequestError ? e.code : 'ERROR';
        // A firm still in Pending Setup finishes the setup wizard first; a lost session signs in.
        if (code === 'BUSINESS_SETUP_REQUIRED') router.replace('/setup');
        else if (e instanceof ApiRequestError && e.status === 401) router.replace('/sign-in');
        // An in-person signing locked this session: only the kiosk's own pages open (R13).
        else if (code === 'KIOSK_LOCKED') router.replace('/firm-sign/in-person');
        else
          setError({
            code,
            // The Access Start Date's own text says the day.
            text:
              code === 'ACCESS_NOT_STARTED'
                ? errorMessage(e)
                : (FIRM_ERRORS[code] ?? "We couldn't open your firm."),
          });
      },
    );
    return () => {
      active = false;
    };
  }, [router, queryClient]);
  // After a settings save: the header shows the new name without a reload. A failed reload keeps
  // the name on screen; the next page load shows the new one.
  const refresh = useCallback(async () => {
    const b = await api.currentBusiness().catch(() => null);
    setFirm((current) => (b && current?.id === b.id ? b : current));
  }, []);

  if (error) {
    return (
      <div
        data-testid="firm-error"
        className="mx-auto flex max-w-xl flex-col items-start gap-3 p-6"
      >
        <p className="font-medium text-text">{error.text}</p>
        <p className="text-sm text-muted">({error.code})</p>
        <Button variant="secondary" onClick={() => void signOut()}>
          Sign out
        </Button>
      </div>
    );
  }
  if (!firm) {
    return (
      <div aria-busy="true" className="flex min-h-screen items-center justify-center text-muted">
        Loading…
      </div>
    );
  }

  const role = me.memberships.find((m) => m.business.id === firm.id && m.status === 'ACTIVE')?.role;
  const manager = role === 'OWNER' || role === 'ADMIN';
  return (
    <FirmShell firm={firm} role={role} manager={manager}>
      {/* Pages read the firm and the role with useFirm() (and <RequireRole>). */}
      <FirmContext value={{ firm, role, refresh }}>{children}</FirmContext>
      <IdleWarning />
    </FirmShell>
  );
}

/** The sidebar and header with the firm's own logo, motto and unread count. */
function FirmShell({
  firm,
  role,
  manager,
  children,
}: {
  firm: BusinessSummary;
  role: MembershipRole | undefined;
  manager: boolean;
  children: ReactNode;
}) {
  // V5: the New menu follows the member's own grants, not the role's default grid.
  const can = useMyGrants();
  // B01: the same grants hide a module the member may not view, once they have arrived.
  const grants = useApiQuery(['dashboard', 'permissions'], () => api.dashboard.permissions());
  const mayView = (m: PermissionModule | undefined) =>
    !m || !grants.data || (grants.data.grants[m]?.includes('VIEW') ?? false);
  // The portal's public info is the one place every role can read the firm's logo and motto.
  const info = useApiQuery(['firm', firm.id, 'branding'], () => portalAuth(firm.slug).info());
  const unread = useApiQuery(['messages', 'unread-count'], () => api.messages.unreadCount());
  // Overview guide 19: open security alerts badge Settings (Owner and Admin, who see Settings).
  const alerts = useApiQuery(['settings', 'security-alerts'], () =>
    manager ? api.settingsOverview.securityAlerts() : Promise.resolve(null),
  );
  // Dashboard Review 2 (U2): the header clock shows the firm's time zone, which every role reads.
  const availability = useApiQuery(['availability'], () => api.availability.get());
  const clockZone = availability.data?.timezone ?? (availability.isError ? undefined : null);
  // U2: when the firm's zone can't be read, the clock shows the device's and says so.
  const clockFallback = availability.isError && !availability.data;
  const branding = info.data?.branding;
  const badge = unread.data?.total;
  const alertCount = alerts.data?.count;
  // The Help & Support slide-out opens from the "?" button and from the account menu.
  const [help, setHelp] = useState(false);
  // The firm's theme colours on the page root, so dialogs and menus drawn outside the shell follow
  // them too; removed when the workspace closes (another firm, or signing out).
  useEffect(() => applyFirmTheme(document.documentElement.style, branding), [branding]);
  return (
    <AppShell
      subtitle="Firm workspace"
      clockZone={clockZone}
      clockFallback={clockFallback}
      sections={[
        items
          .filter(
            (i) => (manager || !i.managers) && (mayView(i.module) || (i.staff && role === 'STAFF')),
          )
          .map((i) =>
            i.children ? { ...i, children: i.children.filter((c) => manager || !c.managers) } : i,
          )
          .map((i) => (i.href === '/messages' && badge ? { ...i, badge } : i))
          .map((i) =>
            i.href === '/settings' && alertCount
              ? {
                  ...i,
                  badge: alertCount,
                  badgeHref: '/settings/security?alerts=open',
                  badgeLabel: `${alertCount} security ${alertCount === 1 ? 'alert' : 'alerts'} to review`,
                }
              : i,
          ),
      ]}
      roleLabel={role ? FIRM_ROLE_LABELS[role] : 'Staff'}
      brand={{
        name: firm.name,
        logoUrl: branding?.logoUrl ?? null,
        slogan: branding?.sidebarSlogan ?? null,
        motto: branding?.sidebarMotto ?? null,
      }}
      headerStart={<FirmSearch team={manager} />}
      headerActions={
        <>
          <NewMenu links={newLinks.filter((l) => can(l.module, 'CREATE'))} />
          <HelpButton onOpen={() => setHelp(true)} />
        </>
      }
      // Settings review, Overview item 9: for everyone; Admin Panel (Settings) for Owner and Admin.
      accountMenu={[
        { label: 'My Profile', href: '/profile' },
        { label: 'My Settings', href: '/settings/notifications' },
        { label: 'Help & Support', onSelect: () => setHelp(true) },
        ...(manager ? [{ label: 'Admin Panel', href: '/settings/overview' }] : []),
      ]}
      bell={<FirmBell />}
      footer={
        <FirmFooter
          name={firm.name}
          logoUrl={branding?.logoLightUrl ?? null}
          supportEmail={COMPANY.supportEmail}
        />
      }
    >
      {/* SH1: Back to the exact place a workspace link came from (`?from=`). */}
      <Suspense fallback={null}>
        <OriginBar />
      </Suspense>
      {children}
      <HelpSupportPanel
        open={help}
        onClose={() => setHelp(false)}
        email={COMPANY.supportEmail}
        firmName={firm.name}
      />
    </AppShell>
  );
}

'use client';

import { ApiRequestError, type BusinessSummary } from '@firmivra/types';
import {
  Calculator,
  CalendarDays,
  CircleHelp,
  LogOut,
  ChartColumn,
  PenLine,
  ClipboardList,
  CloudUpload,
  FileText,
  House,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  UserRound,
} from 'lucide-react';
import { useParams, usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react';
import { Button, Modal } from '@firmivra/ui';
import Image from 'next/image';
import Link from 'next/link';
import { Header } from '../../../../components/app-shell/header';
import lvpLogo from './_components/lvp-logo.png';
import { usePortal } from '../layout';
import { PortalFooter } from '../(public)/_components/portal-footer';
import { taglineWords } from '../(public)/_components/tagline';
import { HelpDialog } from './_components/help-dialog';
import { PortalBell } from './_components/portal-bell';
import { menuState } from './_components/portal-menu';
import { usePortalTabs } from './_components/portal-tabs';
import type { NavSections } from '../../../../components/app-shell/types';
import { SignedIn, useMe } from '../../../../components/signed-in';
import { api } from '../../../../lib/api';
import { useApiQuery } from '../../../../lib/query';

/** The sidebar's motto when the firm sets none, as every portal design shows it (R61). */
const DEFAULT_MOTTO = ['Plan', 'Prepare', 'Prosper'];

// Client menu (docs/junior/PAGE-MAP.md). Messages shows the unread firm messages. "Signatures" shows
// when the firm uses Firm Sign, "Tax Calculators" when the firm shares at least one calculator,
// "Tax Plans" once the firm sent the client a tax plan (P4-8). A
// tab the firm turned off (Settings > Client Portal > Features) leaves the menu.
const sections = (
  slug: string,
  extra: {
    signatures: boolean;
    calculators: boolean;
    taxPlans: boolean;
    unread: number;
    tabOn: (page: string) => boolean;
  },
): NavSections => [
  [
    { label: 'Home', icon: House, href: `/${slug}/home` },
    { label: 'My Documents', icon: CloudUpload, href: `/${slug}/documents` },
    { label: 'Intake Forms', icon: FileText, href: `/${slug}/intake` },
    {
      label: 'Messages',
      icon: MessageSquare,
      href: `/${slug}/messages`,
      badge: extra.unread || undefined,
    },
    { label: 'Appointments', icon: CalendarDays, href: `/${slug}/appointments` },
    { label: 'Invoices & Payments', icon: Receipt, href: `/${slug}/invoices` },
    { label: 'My Services', icon: ChartColumn, href: `/${slug}/services` },
    ...(extra.signatures
      ? [{ label: 'Signatures', icon: PenLine, href: `/${slug}/signatures` }]
      : []),
    ...(extra.calculators
      ? [{ label: 'Tax Calculators', icon: Calculator, href: `/${slug}/calculator` }]
      : []),
    // P4-8: once the firm sent this client a tax plan.
    ...(extra.taxPlans
      ? [{ label: 'Tax Plans', icon: ClipboardList, href: `/${slug}/tax-plans` }]
      : []),
    { label: 'My Profile', icon: UserRound, href: `/${slug}/profile` },
  ].filter((item) => extra.tabOn(item.href.split('/')[2] ?? '')),
];

/**
 * A menu line by its state on the page (./_components/portal-menu.ts): the page's own line in the
 * firm's button colour (the designs' royal blue; the accent when the firm sets none), a related
 * line softly.
 */
const MENU_LINE = {
  active: 'bg-action text-on-action',
  related: 'bg-navigation-hover',
  plain: 'hover:bg-navigation-hover',
} as const;

/**
 * Every signed-in portal page: the sign-in check, then the client's firm (GET /portal/{slug}/business;
 * another firm's portal answers NOT_FOUND), then the client shell. Nahid builds the look from
 * docs/mockups/client-portal/My docs tab.png (N01, R17).
 */
export default function ClientLayout({ children }: { children: ReactNode }) {
  const { firmSlug } = useParams<{ firmSlug: string }>();
  return (
    <SignedIn site="portal" signInPath={`/${firmSlug}/sign-in`} firmSlug={firmSlug}>
      <ClientArea slug={firmSlug}>{children}</ClientArea>
    </SignedIn>
  );
}

function ClientArea({ slug, children }: { slug: string; children: ReactNode }) {
  const { me } = useMe();
  const router = useRouter();
  const [firm, setFirm] = useState<BusinessSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A client still waiting for the firm's approval sees the "account created" page instead.
  const pending =
    me.clientAccounts.find((c) => c.business.slug.toLowerCase() === slug.toLowerCase())?.status ===
    'PENDING_APPROVAL';

  useEffect(() => {
    if (pending) {
      router.replace(`/${slug}/sign-up/done`);
      return;
    }
    let active = true;
    api.portalBusiness(slug).then(
      (b) => active && setFirm(b),
      (e: unknown) => active && setError(e instanceof ApiRequestError ? e.code : 'ERROR'),
    );
    return () => {
      active = false;
    };
  }, [slug, pending, router]);

  if (error) {
    return (
      <div data-testid="firm-error" className="mx-auto max-w-xl p-6 text-sm">
        <p className="font-medium text-text">This portal isn&apos;t available for your account.</p>
        <p className="mt-1 text-muted">({error})</p>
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

  return <PortalShell slug={slug}>{children}</PortalShell>;
}

/** Client Portal Review 3 R01: where the desktop menu's folded state is kept, on this device. */
const MENU_COLLAPSED_KEY = 'firmivra.portal.menu-collapsed';
const menuListeners = new Set<() => void>();
const subscribeMenu = (listener: () => void) => {
  menuListeners.add(listener);
  return () => menuListeners.delete(listener);
};
const readMenu = () => window.localStorage.getItem(MENU_COLLAPSED_KEY) === '1';
const setMenuCollapsed = (next: boolean) => {
  window.localStorage.setItem(MENU_COLLAPSED_KEY, next ? '1' : '0');
  for (const listener of menuListeners) listener();
};

/**
 * docs/mockups/client-portal/My docs tab.png: a full-width header with the firm's logo, the menu
 * on the left (a drawer below 768 px), and a full-width footer.
 */
function PortalShell({ children, slug }: { children: ReactNode; slug: string }) {
  const { business, branding, timezone } = usePortal();
  const { me, signOut } = useMe();
  const pathname = usePathname();
  // The first name in the greeting: the firm's button blue on the Business, My Uploaded Documents,
  // Tax Returns and Receipts & Invoices tabs, its accent elsewhere (the tab designs, R61).
  const blueName = ['business', 'documents', 'taxes', 'invoices'].some(
    (page) => pathname === `/${slug}/${page}`,
  );
  const [drawer, setDrawer] = useState(false);
  const [help, setHelp] = useState(false);
  // Client Portal Review 3 R01: the desktop menu folds to its icons; the choice is kept on this
  // device. Every line keeps its name for screen readers and as a tooltip.
  const collapsed = useSyncExternalStore(subscribeMenu, readMenu, () => false);
  const toggleMenu = () => setMenuCollapsed(!collapsed);
  // A failed check only hides the menu line.
  const signatures = useApiQuery(['my-signatures-status', slug], () =>
    api.mySignatures(slug).status(),
  );
  const calculators = useApiQuery(['my-calculators', slug], () => api.myCalculators(slug).list());
  const taxPlans = useApiQuery(['my-tax-plans', slug], () => api.myTaxPlans(slug).list());
  const unread = useApiQuery(['my-messages', slug, 'unread'], () =>
    api.myMessages(slug).unreadCount(),
  );
  const firmMotto = taglineWords(branding);
  const motto = firmMotto.length > 0 ? firmMotto : DEFAULT_MOTTO;
  const tabOn = usePortalTabs(slug);
  const nav = sections(slug, {
    signatures: signatures.data?.enabled === true,
    calculators: (calculators.data?.length ?? 0) > 0,
    taxPlans: (taxPlans.data?.length ?? 0) > 0,
    unread: unread.data?.count ?? 0,
    tabOn,
  });
  const mottoBlock = (
    <div
      data-testid="sidebar-motto"
      className="mt-auto bg-firm-sidebar px-8 pt-8 pb-6 text-on-firm-sidebar"
    >
      <span aria-hidden className="block h-0.5 w-12 bg-firm-accent" />
      {motto.map((word) => (
        <span key={word} className="mt-2 block text-sm tracking-brand uppercase">
          {word}
        </span>
      ))}
    </div>
  );
  const menu = (inDrawer: boolean) => {
    const slim = !inDrawer && collapsed;
    return (
      <nav
        aria-label="Main"
        id={inDrawer ? undefined : 'portal-side-menu'}
        className={`flex h-full flex-col bg-firm-sidebar text-on-firm-sidebar ${slim ? 'px-2 py-4' : 'p-4'}`}
      >
        {inDrawer ? <p className="text-xl font-bold">{business.name}</p> : null}
        {inDrawer ? null : (
          <Button
            variant="ghost"
            className={`mb-2 gap-4 text-on-firm-sidebar hover:text-firm-text ${slim ? 'justify-center px-2' : 'justify-start px-4'}`}
            aria-expanded={!slim}
            aria-controls="portal-side-menu"
            title={slim ? 'Expand menu' : 'Collapse menu'}
            onClick={toggleMenu}
          >
            {slim ? (
              <PanelLeftOpen aria-hidden className="size-6" />
            ) : (
              <PanelLeftClose aria-hidden className="size-6" />
            )}
            <span className={slim ? 'sr-only' : undefined}>
              {slim ? 'Expand menu' : 'Collapse menu'}
            </span>
          </Button>
        )}
        {nav.flat().map(({ label, icon: Icon, href, badge }) => {
          const state = href ? menuState(pathname, slug, href) : undefined;
          return (
            <Link
              key={label}
              href={href ?? `/${business.slug}/home`}
              onClick={() => setDrawer(false)}
              aria-current={state === 'active' ? 'page' : undefined}
              data-menu-state={state ?? undefined}
              title={slim ? label : undefined}
              className={`relative flex items-center gap-4 rounded-control py-3 text-base ${slim ? 'justify-center px-2' : 'px-4'} ${MENU_LINE[state ?? 'plain']}`}
            >
              <Icon aria-hidden className="size-6 shrink-0" />
              <span className={slim ? 'sr-only' : 'flex-1'}>{label}</span>
              {badge ? (
                <span
                  className={`flex size-6 items-center justify-center rounded-full text-xs font-bold ${slim ? 'absolute top-0 right-0' : ''} ${state === 'active' ? 'bg-on-action text-action' : 'bg-action text-on-action'}`}
                >
                  {badge}
                  <span className="sr-only"> unread</span>
                </span>
              ) : null}
            </Link>
          );
        })}
        <hr className="my-4 border-navigation-hover" />
        {/* Client Portal Review 3 R13: Help sits with Log Out on every page. */}
        <Button
          variant="ghost"
          className={`gap-4 text-base! text-on-firm-sidebar hover:text-firm-text ${slim ? 'justify-center px-2' : 'justify-start px-4'}`}
          title={slim ? 'Help' : undefined}
          onClick={() => {
            setDrawer(false);
            setHelp(true);
          }}
        >
          <CircleHelp aria-hidden className="size-6" />
          <span className={slim ? 'sr-only' : undefined}>Help</span>
        </Button>
        <Button
          variant="ghost"
          className={`gap-4 text-base! text-on-firm-sidebar hover:text-firm-text ${slim ? 'justify-center px-2' : 'justify-start px-4'}`}
          title={slim ? 'Log Out' : undefined}
          onClick={() => void signOut()}
        >
          <LogOut aria-hidden className="size-6" />
          <span className={slim ? 'sr-only' : undefined}>Log Out</span>
        </Button>
        {inDrawer ? mottoBlock : null}
      </nav>
    );
  };
  return (
    <div className="flex min-h-screen flex-col">
      <div className="flex items-stretch border-b border-border bg-surface print:hidden">
        <Link
          href={`/${business.slug}/home`}
          className="hidden w-sidebar shrink-0 items-center gap-3 px-4 text-lg font-bold text-firm-text md:flex"
        >
          {branding.logoUrl ? (
            <Image unoptimized src={branding.logoUrl} alt={business.name} width={176} height={56} />
          ) : business.slug === 'lvp' ? (
            <Image
              src={lvpLogo}
              alt={business.name}
              sizes="192px"
              className="h-16 w-auto object-contain"
            />
          ) : (
            business.name
          )}
        </Link>
        {/* The user menu's avatar as the designs draw it: a pale circle with navy initials (R61). */}
        <div className="min-w-0 flex-1 [&_header]:border-b-0 [&_header>div:first-of-type]:flex-1 [&_header>div:first-of-type]:text-center [&_button[aria-haspopup=menu]>span:first-child]:bg-folder-surface [&_button[aria-haspopup=menu]>span:first-child]:text-heading">
          <Header
            roleLabel="Client"
            hideRole
            // SM10: the date, time and the firm's time zone, as on every firm page.
            clock
            clockZone={timezone}
            onOpenMenu={() => setDrawer(true)}
            bell={<PortalBell slug={slug} />}
            greeting={
              <>
                <p className="font-display text-xl font-bold text-heading md:text-3xl">
                  Welcome Back,{' '}
                  <span className={blueName ? 'text-action' : 'text-link'}>
                    {me.user.name.split(' ')[0]}
                  </span>
                  !
                </p>
                <p className="hidden text-base font-normal md:block">
                  Your documents. Your services. All in one place.
                </p>
              </>
            }
          />
        </div>
      </div>
      <div className="flex flex-1">
        {/* The menu stays at the top while the page scrolls, the motto at the bottom. */}
        <aside
          data-testid="portal-sidebar"
          data-collapsed={collapsed ? 'true' : 'false'}
          className={`hidden shrink-0 flex-col bg-firm-sidebar md:flex print:hidden ${collapsed ? 'w-20' : 'w-sidebar'}`}
        >
          <div className="sticky top-0">{menu(false)}</div>
          {collapsed ? null : <div className="sticky bottom-0 mt-auto">{mottoBlock}</div>}
        </aside>
        <main className="min-w-0 flex-1 p-4 md:p-6">{children}</main>
      </div>
      <div className="print:hidden">
        <PortalFooter contact={tabOn('messages')} compact />
      </div>
      <div className="[&_dialog]:m-0 [&_dialog]:h-screen! [&_dialog]:max-h-screen! [&_dialog]:w-sidebar! [&_dialog]:rounded-none [&_dialog]:p-0 [&_dialog>div]:p-4">
        <Modal open={drawer} title="Portal menu" onClose={() => setDrawer(false)}>
          {menu(true)}
        </Modal>
      </div>
      {/* R13: outside the drawer's styles above, so it opens as a dialog, as from Home. */}
      <HelpDialog slug={business.slug} open={help} onClose={() => setHelp(false)} />
    </div>
  );
}

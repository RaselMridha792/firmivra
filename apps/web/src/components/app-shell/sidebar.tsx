'use client';

import { ChevronDown, ChevronsLeft, ChevronsRight, LogOut } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type FocusEvent, type MouseEvent, useEffect, useRef, useState } from 'react';
import { useMe } from '../signed-in';
import firmivraLogoWhite from './firmivra-logo-white.png';
import { initials, isActive, type NavSections } from './types';

/** The firm's own look in the firm workspace: its logo on top, its slogan and motto at the bottom. */
export interface FirmBrand {
  name: string;
  /** The logo for dark backgrounds. */
  logoUrl: string | null;
  /** Gold script under the menu, for example "More Than Taxes. We Build Futures."; none when empty. */
  slogan: string | null;
  /** Small capitals under the slogan, words split by "|"; none when empty. */
  motto: string | null;
}

/** Each sentence of the slogan on its own line, as the design sets it. */
const sentences = (text: string) => text.split(/(?<=[.!?])\s+/);
const words = (text: string) =>
  text
    .split('|')
    .map((w) => w.trim())
    .filter(Boolean);

/** A count badge's shape (its colour follows the menu). */
const badgeLook = 'min-w-8 shrink-0 rounded-pill px-2 py-0.5 text-center text-xs font-semibold';

/** Navy sidebar: logo, menu groups, the signed-in user and Log out. */
export function Sidebar({
  subtitle,
  sections,
  roleLabel,
  brand,
  onNavigate,
  collapsed = false,
  collapsible = false,
  onToggle,
}: {
  /** The firm workspace: firm logo and motto, the blue pill for the open page, no user block. */
  brand?: FirmBrand;
  subtitle: string;
  sections: NavSections;
  roleLabel: string;
  /** Closes the mobile drawer after a click. */
  onNavigate?: () => void;
  /** The firm menu as icons alone, each named on hover and focus (Overview guide 18). */
  collapsed?: boolean;
  /** Whether this sidebar can collapse without a firm brand. */
  collapsible?: boolean;
  /** Shows the collapse button on the sidebar's edge. */
  onToggle?: () => void;
}) {
  const slim = Boolean((brand || collapsible) && collapsed);
  // The name of the icon under the pointer or focus, beside the slim menu (outside its scroller).
  const [tip, setTip] = useState<{ label: string; top: number } | null>(null);
  const showTip = (label: string, el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    setTip({ label, top: box.top + box.height / 2 });
  };
  const tipOn = (label: string) => ({
    onMouseEnter: (e: MouseEvent<HTMLElement>) => showTip(label, e.currentTarget),
    onFocus: (e: FocusEvent<HTMLElement>) => showTip(label, e.currentTarget),
    onMouseLeave: () => setTip(null),
    onBlur: () => setTip(null),
  });
  const pathname = usePathname();
  const { me, signOut } = useMe();
  // When one item's path holds another's (/sales and /sales/pipeline), only the longest match is
  // the current page.
  const current = sections
    .flat()
    .flatMap((item) => [item, ...(item.children ?? [])])
    .map((item) => item.href)
    .filter((href): href is string => Boolean(href) && isActive(pathname, href ?? ''))
    .reduce<string | undefined>(
      (best, href) => (best && best.length >= href.length ? best : href),
      undefined,
    );
  // The menu's scrollbar is hidden (it looked wrong next to the navy menu), so a soft fade at its
  // bottom edge shows while more items are below.
  const menuRef = useRef<HTMLDivElement>(null);
  // The current page's item stays in view: a module low in a long menu (Integrations in the firm
  // workspace) would otherwise open below the fold. The menu settles as the session's items and the
  // firm's footer arrive, so it is kept in view on each resize until the person scrolls the menu.
  // Only the menu scrolls, never the page.
  useEffect(() => {
    const menu = menuRef.current;
    if (!menu || !current) return;
    let touched = false;
    const show = () => {
      const item = menu.querySelector<HTMLElement>('[aria-current="page"]');
      if (touched || !item) return;
      const box = menu.getBoundingClientRect();
      const row = item.getBoundingClientRect();
      if (row.bottom > box.bottom) menu.scrollTop += row.bottom - box.bottom + 24;
      else if (row.top < box.top) menu.scrollTop -= box.top - row.top + 24;
    };
    const stop = () => {
      touched = true;
    };
    show();
    const observer = new ResizeObserver(show);
    observer.observe(menu);
    for (const child of menu.children) observer.observe(child);
    menu.addEventListener('wheel', stop, { passive: true });
    menu.addEventListener('touchstart', stop, { passive: true });
    menu.addEventListener('keydown', stop);
    return () => {
      observer.disconnect();
      menu.removeEventListener('wheel', stop);
      menu.removeEventListener('touchstart', stop);
      menu.removeEventListener('keydown', stop);
    };
  }, [current]);
  const [moreBelow, setMoreBelow] = useState(false);
  // Groups start open, so every page stays one click away; the person may close one.
  const [closed, setClosed] = useState<readonly string[]>([]);
  useEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const update = () => setMoreBelow(menu.scrollTop + menu.clientHeight < menu.scrollHeight - 1);
    update();
    menu.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(menu);
    for (const child of menu.children) observer.observe(child);
    return () => {
      menu.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, [sections]);
  return (
    <nav
      aria-label="Main"
      data-collapsed={slim ? 'true' : undefined}
      className={`relative flex h-full flex-col bg-navigation text-on-navigation transition-[width] ${brand ? (slim ? 'w-18' : 'w-61.5') : slim ? 'w-18' : 'w-72'}`}
    >
      {onToggle && (brand || collapsible) ? (
        <button
          type="button"
          onClick={() => {
            setTip(null);
            onToggle();
          }}
          aria-label={slim ? 'Expand menu' : 'Collapse menu'}
          aria-expanded={!slim}
          aria-controls="main-menu"
          data-testid="sidebar-toggle"
          // Clients Review 3 R25: higher up, beside the logo; larger and in the action colour so
          // it stands out on the menu and the page alike; a clear focus ring. The submenu
          // chevrons are unchanged.
          className="absolute -right-4 top-16 z-10 flex size-8 items-center justify-center rounded-full border-2 border-surface bg-action text-on-action shadow-md hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        >
          {slim ? (
            <ChevronsRight aria-hidden className="size-5" />
          ) : (
            <ChevronsLeft aria-hidden className="size-5" />
          )}
        </button>
      ) : null}
      {brand ? (
        <div className={`shrink-0 ${slim ? 'px-2 pb-3 pt-4' : 'px-5 pb-5 pt-4'}`}>
          <span
            data-testid="firm-name"
            className={
              brand.logoUrl
                ? 'sr-only'
                : slim
                  ? 'block text-center text-lg font-semibold'
                  : 'block text-xl font-semibold'
            }
            title={slim ? brand.name : undefined}
          >
            {slim && !brand.logoUrl ? initials(brand.name) : brand.name}
          </span>
          {brand.logoUrl ? (
            <Image
              unoptimized
              src={brand.logoUrl}
              alt=""
              width={200}
              height={100}
              className={`block h-auto w-full object-contain ${slim ? 'max-h-12 object-center' : 'max-h-[100px] object-left'}`}
            />
          ) : null}
        </div>
      ) : slim ? (
        <div className="flex shrink-0 justify-center px-2 pb-4 pt-4" aria-label="Firmivra">
          <span className="flex size-10 items-center justify-center rounded-lg bg-brand-500 text-xl font-bold text-white">
            F
          </span>
        </div>
      ) : (
        <div className="px-6 pb-4 pt-3">
          <Image
            src={firmivraLogoWhite}
            alt="Firmivra"
            priority
            sizes="208px"
            className="block h-auto w-52"
          />
          {/* Under the wordmark, which starts about 58 px into the logo. */}
          <p className="-mt-3 ml-14.5 whitespace-nowrap text-xs tracking-brand uppercase">
            {subtitle}
          </p>
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={menuRef}
          id="main-menu"
          data-testid="sidebar-menu"
          onScroll={() => setTip(null)}
          className={`flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${brand ? 'py-1' : ''}`}
        >
          {sections.map((items, i) => (
            <ul
              key={items[0]?.label ?? 'group'}
              className={`flex flex-col ${i > 0 ? 'relative mt-2 pt-4 before:absolute before:inset-x-6 before:top-0 before:border-t before:border-platform-navy-raised' : ''}`}
            >
              {items.map((item) => {
                const Icon = item.icon;
                if (slim) {
                  // Icons alone: a group opens its first page; the name shows beside the icon.
                  const href = item.href ?? item.children?.find((c) => c.href)?.href;
                  const active =
                    item.href === current || (item.children ?? []).some((c) => c.href === current);
                  const icon = <Icon aria-hidden className="size-[20px] shrink-0" />;
                  if (!href) {
                    return (
                      <li
                        key={item.label}
                        aria-disabled="true"
                        {...tipOn(`${item.label} (soon)`)}
                        className="mx-auto my-px flex size-10 items-center justify-center text-brand-100"
                      >
                        {icon}
                        <span className="sr-only">{item.label}</span>
                      </li>
                    );
                  }
                  return (
                    <li key={item.label} className="relative my-px">
                      <Link
                        href={href}
                        onClick={onNavigate}
                        aria-current={active ? 'page' : undefined}
                        {...tipOn(item.label)}
                        className={`relative mx-auto flex size-10 items-center justify-center rounded-control ${active ? 'bg-nav-active' : 'hover:bg-navigation-hover'}`}
                      >
                        {icon}
                        <span className="sr-only">{item.label}</span>
                        {item.badge && !item.badgeHref ? (
                          <span className="absolute -right-1 -top-1 min-w-5 rounded-pill bg-danger px-1 text-center text-xs leading-5 font-semibold">
                            {item.badge}
                          </span>
                        ) : null}
                      </Link>
                      {item.badge && item.badgeHref ? (
                        <Link
                          href={item.badgeHref}
                          onClick={onNavigate}
                          aria-label={item.badgeLabel ?? String(item.badge)}
                          data-testid="nav-badge-link"
                          {...tipOn(item.badgeLabel ?? String(item.badge))}
                          className="absolute right-2 -top-1 min-w-5 rounded-pill bg-danger px-1 text-center text-xs leading-5 font-semibold hover:underline"
                        >
                          {item.badge}
                        </Link>
                      ) : null}
                    </li>
                  );
                }
                const body = (
                  <>
                    <Icon
                      aria-hidden
                      className={`shrink-0 ${brand ? 'size-[20px] -my-0.5' : 'size-6'}`}
                    />
                    <span className={`min-w-0 flex-1 ${brand ? '' : 'whitespace-nowrap'}`}>
                      {item.label}
                    </span>
                    {item.soon ? (
                      <span className="shrink-0 rounded-pill bg-platform-navy-raised px-2 py-0.5 text-xs text-brand-100">
                        Soon
                      </span>
                    ) : null}
                    {item.badge && !item.badgeHref ? (
                      <span className={`${badgeLook} ${brand ? 'bg-danger' : 'bg-brand-500'}`}>
                        {item.badge}
                      </span>
                    ) : null}
                  </>
                );
                // A badge with a page of its own sits over the row's right end, outside its link.
                const badgeLink =
                  item.badge && item.badgeHref ? (
                    <Link
                      href={item.badgeHref}
                      onClick={onNavigate}
                      aria-label={item.badgeLabel ?? String(item.badge)}
                      data-testid="nav-badge-link"
                      className={`${badgeLook} absolute top-1/2 -translate-y-1/2 hover:underline ${brand ? 'right-7 bg-danger' : 'right-9 bg-brand-500'}`}
                    >
                      {item.badge}
                    </Link>
                  ) : null;
                // The firm menu as the firm-workspace designs draw it (dashboard, Integrations):
                // 34 px rows of 14 px regular text, the open page semibold (R1, Oct 20).
                // Firmivra's own menu (Super Admin, 18 items) tightens its 40 px rows to 36 px in a
                // window under 1000 px tall, so a 1920 × 1080 screen's browser shows it whole.
                const row = `flex items-start ${brand ? 'gap-3 px-3.5 py-1.5 text-sm leading-5 font-normal' : 'gap-2.5 px-6 py-2 text-base [@media(max-height:1000px)]:py-1.5'}`;
                if (item.children) {
                  const open = !closed.includes(item.label);
                  const id = `nav-group-${item.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
                  return (
                    <li key={item.label} className={brand ? 'my-px' : undefined}>
                      <button
                        type="button"
                        aria-expanded={open}
                        aria-controls={id}
                        onClick={() =>
                          setClosed(
                            open
                              ? [...closed, item.label]
                              : closed.filter((label) => label !== item.label),
                          )
                        }
                        className={`${row} w-[calc(100%-1.625rem)] text-left hover:bg-navigation-hover ${brand ? 'ml-3 mr-3.5 rounded-control' : 'mr-3 rounded-r-control border-l-4 border-transparent'}`}
                      >
                        {body}
                        <ChevronDown
                          aria-hidden
                          className={`size-4 shrink-0 self-center transition-transform ${open ? 'rotate-180' : ''}`}
                        />
                      </button>
                      {open ? (
                        <ul
                          id={id}
                          className={`flex flex-col border-l border-on-navigation/30 ${brand ? 'ml-6 mr-3.5 mt-px' : 'ml-9 mr-3'}`}
                        >
                          {item.children.map((child) =>
                            child.href ? (
                              <li key={child.label} className="my-px">
                                <Link
                                  href={child.href}
                                  onClick={onNavigate}
                                  aria-current={child.href === current ? 'page' : undefined}
                                  className={`ml-2 flex items-start rounded-control py-1.5 pl-5 pr-3 leading-5 ${brand ? 'text-sm' : 'text-base'} ${child.href === current ? 'bg-nav-active font-semibold' : 'hover:bg-navigation-hover'}`}
                                >
                                  {child.label}
                                </Link>
                              </li>
                            ) : null,
                          )}
                        </ul>
                      ) : null}
                    </li>
                  );
                }
                if (!item.href) {
                  return (
                    <li
                      key={item.label}
                      aria-disabled="true"
                      className={`${row} text-brand-100 ${brand ? 'my-px' : ''}`}
                    >
                      {body}
                    </li>
                  );
                }
                const active = item.href === current;
                return (
                  <li key={item.label} className={`relative ${brand ? 'my-px' : ''}`}>
                    <Link
                      href={item.href}
                      onClick={onNavigate}
                      aria-current={active ? 'page' : undefined}
                      className={
                        row +
                        (badgeLink ? ' pr-14' : '') +
                        (brand
                          ? ' ml-3 mr-3.5 rounded-control ' +
                            (active ? 'bg-nav-active font-semibold' : 'hover:bg-navigation-hover')
                          : ' mr-3 rounded-r-control border-l-4 ' +
                            (active
                              ? 'border-info bg-navigation-hover font-semibold'
                              : 'border-transparent hover:bg-navigation-hover'))
                      }
                    >
                      {body}
                    </Link>
                    {badgeLink}
                  </li>
                );
              })}
            </ul>
          ))}
        </div>
        {moreBelow ? (
          <div
            aria-hidden
            data-testid="sidebar-menu-fade"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-navigation to-transparent"
          />
        ) : null}
      </div>

      {slim && tip ? (
        <span
          aria-hidden
          data-testid="nav-tip"
          style={{ top: tip.top }}
          className="pointer-events-none fixed left-20 z-50 -translate-y-1/2 whitespace-nowrap rounded-control bg-surface px-2.5 py-1 text-sm font-semibold text-heading shadow-lg"
        >
          {tip.label}
        </span>
      ) : null}
      {brand ? (
        !slim && (brand.slogan || brand.motto) ? (
          <div className="mx-4 flex shrink-0 flex-col items-center gap-2 border-t border-on-navigation/40 pb-4 pt-3">
            {brand.slogan ? (
              <p
                data-testid="firm-slogan"
                className="max-w-38 -rotate-12 text-center font-script text-[32px] leading-[0.82] text-gold-light"
              >
                {sentences(brand.slogan).map((line) => (
                  <span key={line} className="block">
                    {line}
                  </span>
                ))}
              </p>
            ) : null}
            {brand.motto ? (
              <p
                data-testid="firm-motto"
                className="text-center text-[11px] font-semibold uppercase tracking-wide text-on-navigation/80"
              >
                {words(brand.motto).flatMap((word, i) => [
                  i > 0 ? (
                    <span key={`bar-${word}`} aria-hidden className="mx-2 text-gold-light">
                      |
                    </span>
                  ) : null,
                  word,
                ])}
              </p>
            ) : null}
          </div>
        ) : null
      ) : slim ? (
        // Collapsed: the initials and the Logout icon alone; their names show beside them.
        <div className="mx-2 flex shrink-0 flex-col items-center gap-2 border-t border-platform-navy-raised pb-6 pt-4">
          <span
            tabIndex={0}
            {...tipOn(`${me.user.name}, ${roleLabel}`)}
            className="flex size-10 items-center justify-center rounded-full bg-disabled text-sm font-semibold text-brand-900"
          >
            <span aria-hidden>{initials(me.user.name)}</span>
            <span className="sr-only">
              {me.user.name}, {roleLabel}
            </span>
          </span>
          <button
            type="button"
            onClick={() => void signOut()}
            {...tipOn('Logout')}
            className="flex size-10 items-center justify-center rounded-control hover:bg-navigation-hover"
          >
            <LogOut aria-hidden className="size-[20px]" />
            <span className="sr-only">Logout</span>
          </button>
        </div>
      ) : (
        <div className="mx-6 flex flex-col gap-4 border-t border-platform-navy-raised pb-10 pt-5">
          <div className="flex items-center gap-3">
            <span className="flex size-11 items-center justify-center rounded-full bg-disabled text-sm font-semibold text-brand-900">
              {initials(me.user.name)}
            </span>
            <span className="flex flex-1 flex-col text-sm">
              <span className="font-semibold">{me.user.name}</span>
              <span className="text-brand-100">{roleLabel}</span>
            </span>
            <ChevronDown aria-hidden className="size-4 text-brand-100" />
          </div>
          <button
            type="button"
            onClick={() => void signOut()}
            className="-mx-3 flex items-center gap-4 rounded-control px-3 py-2 text-base hover:bg-navigation-hover"
          >
            <LogOut aria-hidden className="size-6" />
            Logout
          </button>
        </div>
      )}
    </nav>
  );
}

'use client';

import { CalendarBlank, List, PencilSimple, X } from '@phosphor-icons/react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { isCurrentSitePage, SITE_NAV, type SiteAccountLinks } from '../../../lib/site-links';
import logo from '../../../components/app-shell/firmivra-logo.png';
import { ScheduleDemoButton } from './schedule-demo';

/**
 * The website header (FIR-70 H01): logo, the seven page links and the account buttons
 * (Schedule Demo opens the demo request dialog, H07). On small
 * screens the links fold into a menu button. Log In, Sign Up and the trial leave the website for
 * the firm workspace host (lib/site-links.ts).
 */
export function SiteHeader({ links }: { links: SiteAccountLinks }) {
  const pathname = usePathname() ?? '/';
  // The menu is open on the page it was opened on, so a page change closes it; Escape too.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (next: boolean) => setOpenOn(next ? pathname : null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpenOn(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <header className="sticky top-0 z-40 border-b border-white/40 bg-site-glass backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center gap-4 px-6 py-4 min-[1150px]:px-9">
        <Link href="/" aria-label="Firmivra home" className="flex shrink-0 items-start">
          <Image src={logo} alt="Firmivra" priority className="h-auto w-32 2xl:w-36" />
          <sup aria-label="trademark" className="ml-0.5 text-xs font-bold text-heading">
            ™
          </sup>
        </Link>

        <button
          type="button"
          className="ml-auto inline-flex size-11 items-center justify-center rounded-control border border-border bg-surface text-heading min-[1150px]:hidden"
          aria-controls="site-navigation"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? (
            <X size={22} weight="bold" aria-hidden />
          ) : (
            <List size={22} weight="bold" aria-hidden />
          )}
          <span className="sr-only">{open ? 'Close navigation menu' : 'Open navigation menu'}</span>
        </button>

        <nav
          id="site-navigation"
          aria-label="Main navigation"
          className={`${open ? 'flex' : 'hidden'} absolute inset-x-0 top-full flex-col gap-4 border-b border-border bg-surface px-6 py-5 shadow-lg min-[1150px]:static min-[1150px]:ml-1 min-[1150px]:flex min-[1150px]:flex-1 min-[1150px]:flex-row min-[1150px]:items-center min-[1150px]:gap-4 min-[1150px]:border-0 min-[1150px]:bg-transparent min-[1150px]:p-0 min-[1150px]:shadow-none`}
        >
          <ul className="flex flex-col gap-1 min-[1150px]:flex-row min-[1150px]:gap-2.5 2xl:gap-4">
            {SITE_NAV.map((item) => {
              const current = isCurrentSitePage(item.href, pathname);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={current ? 'page' : undefined}
                    className={`block py-2 text-base font-bold text-heading underline-offset-8 hover:text-action min-[1150px]:py-1 min-[1150px]:text-sm 2xl:text-base ${
                      current ? 'underline decoration-site-teal decoration-2' : ''
                    }`}
                  >
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap min-[1150px]:ml-auto min-[1150px]:flex-nowrap min-[1150px]:items-center">
            <ScheduleDemoButton className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-2 text-sm font-bold whitespace-nowrap text-heading hover:text-action 2xl:px-3">
              <CalendarBlank size={18} weight="bold" aria-hidden />
              Schedule Demo
            </ScheduleDemoButton>
            <a
              href={links.logIn}
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-platform-teal px-3 text-sm font-bold 2xl:px-4 text-white shadow-sm hover:bg-site-teal"
            >
              Log In
            </a>
            <a
              href={links.signUp}
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-action bg-surface px-3 text-sm font-bold 2xl:px-4 text-action shadow-sm hover:bg-brand-50"
            >
              Sign Up
            </a>
            <a
              href={links.trial}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-action px-3 text-sm font-bold 2xl:px-4 whitespace-nowrap text-on-action shadow-sm hover:bg-action-hover"
            >
              Start a 14-day free trial
              <PencilSimple size={16} weight="fill" aria-hidden />
            </a>
          </div>
        </nav>
      </div>
    </header>
  );
}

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
 * The website header (FIR-70 H01): a slim top bar with Schedule Demo (it opens the demo request
 * dialog, H07), Log In and Sign Up, then the logo, the seven page links on one line and the trial
 * button. The top bar scrolls away (-top-10 is its height) and the main row stays. On small
 * screens the links and the trial fold into a menu button; the top bar stays. Log In, Sign Up and
 * the trial leave the website for the firm workspace host (lib/site-links.ts).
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
    <header className="sticky -top-10 z-40 border-b border-border/70 bg-site-glass shadow-sm backdrop-blur-md">
      <div className="bg-linear-to-r from-site-ink via-site-deep to-site-teal">
        <nav
          aria-label="Account"
          className="mx-auto flex h-10 max-w-[83rem] items-center justify-end gap-2 px-6"
        >
          <ScheduleDemoButton className="mr-auto inline-flex h-7 items-center justify-center gap-1.5 rounded-lg px-1 text-xs font-bold whitespace-nowrap text-white hover:text-site-mint focus-visible:outline-white sm:mr-0 sm:px-3">
            <CalendarBlank size={14} weight="bold" aria-hidden />
            Schedule Demo
          </ScheduleDemoButton>
          <a
            href={links.logIn}
            className="inline-flex h-7 items-center justify-center rounded-lg border border-white/40 px-3 text-xs font-bold whitespace-nowrap text-white hover:border-white hover:bg-white/10 focus-visible:outline-white"
          >
            Log In
          </a>
          <a
            href={links.signUp}
            className="inline-flex h-7 items-center justify-center rounded-lg bg-site-mint px-3 text-xs font-bold whitespace-nowrap text-on-site-mint hover:bg-site-mint-hover focus-visible:outline-white"
          >
            Sign Up
          </a>
        </nav>
      </div>

      <div className="mx-auto flex h-19 max-w-[83rem] items-center gap-4 px-6 xl:gap-6">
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
          className={`${open ? 'flex' : 'hidden'} absolute inset-x-0 top-full max-h-[calc(100dvh-7.5rem)] flex-col gap-4 overflow-y-auto border-b border-border bg-surface px-6 py-5 shadow-lg min-[1150px]:static min-[1150px]:flex min-[1150px]:max-h-none min-[1150px]:flex-1 min-[1150px]:flex-row min-[1150px]:items-center min-[1150px]:gap-4 min-[1150px]:overflow-visible min-[1150px]:border-0 min-[1150px]:bg-transparent min-[1150px]:p-0 min-[1150px]:shadow-none`}
        >
          <ul className="flex flex-col gap-1 min-[1150px]:mx-auto min-[1150px]:flex-row min-[1150px]:gap-4 xl:gap-6 2xl:gap-9">
            {SITE_NAV.map((item) => {
              const current = isCurrentSitePage(item.href, pathname);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={current ? 'page' : undefined}
                    className={`block py-2 text-base font-bold whitespace-nowrap text-heading underline-offset-8 hover:text-action min-[1150px]:py-1 min-[1150px]:text-sm xl:text-base ${
                      current ? 'underline decoration-site-teal decoration-2' : ''
                    }`}
                  >
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="flex shrink-0 flex-col sm:flex-row min-[1150px]:items-center">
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

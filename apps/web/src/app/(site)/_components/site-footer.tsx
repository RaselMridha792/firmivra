import {
  FacebookLogo,
  InstagramLogo,
  LinkedinLogo,
  YoutubeLogo,
} from '@phosphor-icons/react/dist/ssr';
import Image, { type StaticImageData } from 'next/image';
import Link from 'next/link';
import { COMPANY } from '../../../lib/company';
import { copyrightYear, type SiteAccountLinks } from '../../../lib/site-links';
import logoWhite from '../../../components/app-shell/firmivra-logo-white.png';
import about from './art/footer/about.svg';
import contact from './art/footer/contact.svg';
import demo from './art/footer/demo.svg';
import faq from './art/footer/faq.svg';
import features from './art/footer/features.svg';
import home from './art/footer/home.svg';
import login from './art/footer/login.svg';
import pricing from './art/footer/pricing.svg';
import privacy from './art/footer/privacy.svg';
import refund from './art/footer/refund.svg';
import signup from './art/footer/signup.svg';
import support from './art/footer/support.svg';
import terms from './art/footer/terms.svg';
import workflow from './art/footer/workflow.svg';
import { ScheduleDemoButton } from './schedule-demo';

interface FooterLink {
  label: string;
  /** Empty for Schedule Demo, which opens the demo request dialog (FIR-70 H07). */
  href: string;
  icon: StaticImageData;
}

/**
 * The website footer (FIR-70 H04). Video Tutorials, Careers and Meet the Team are not in this
 * phase (no content yet), so they are left out. Terms, Privacy and Refund open the legal pages
 * on the firm workspace host.
 */
export function SiteFooter({ links }: { links: SiteAccountLinks }) {
  const columns: { title: string; items: FooterLink[] }[] = [
    {
      title: 'Explore',
      items: [
        { label: 'Home', href: '/', icon: home },
        { label: 'Features', href: '/#features', icon: features },
        { label: 'How It Works', href: '/#how-it-works', icon: workflow },
        { label: 'Packages & Pricing', href: '/pricing', icon: pricing },
      ],
    },
    {
      title: 'Firmivra',
      items: [
        { label: 'About', href: '/about', icon: about },
        { label: 'FAQ', href: '/faq', icon: faq },
        { label: 'Contact Us', href: '/contact', icon: contact },
        { label: 'Help & Support', href: '/support', icon: support },
      ],
    },
    {
      title: 'Your next step',
      items: [
        { label: 'Schedule Demo', href: '', icon: demo },
        { label: 'Start a 14-day free trial', href: links.trial, icon: signup },
        { label: 'Log In', href: links.logIn, icon: login },
      ],
    },
  ];
  const legal: FooterLink[] = [
    { label: 'Terms of Service', href: COMPANY.termsUrl, icon: terms },
    { label: 'Privacy Policy', href: COMPANY.privacyUrl, icon: privacy },
    { label: 'Refund Policy', href: COMPANY.refundUrl, icon: refund },
  ];
  const socials = [
    { label: 'YouTube', Icon: YoutubeLogo, tone: 'bg-danger' },
    { label: 'Instagram', Icon: InstagramLogo, tone: 'bg-purple' },
    { label: 'LinkedIn', Icon: LinkedinLogo, tone: 'bg-navy' },
    { label: 'Facebook', Icon: FacebookLogo, tone: 'bg-action' },
  ];

  return (
    <footer className="border-t-2 border-sky bg-linear-to-br from-site-ink via-site-deep to-site-teal px-6 pt-14 pb-8 text-white">
      <div className="mx-auto max-w-7xl">
        <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-[1.2fr_1fr_1fr_1fr]">
          <div>
            <Link
              href="/"
              aria-label="Firmivra home"
              className="inline-flex items-start focus-visible:outline-white"
            >
              <Image src={logoWhite} alt="Firmivra" className="h-auto w-44" />
              <sup aria-label="trademark" className="ml-0.5 text-xs font-bold">
                ™
              </sup>
            </Link>
            <p className="mt-5 text-white/85">Your firm. Your workflow. Connected.</p>
            <p className="mt-6 font-bold">Stay connected</p>
            <ul aria-label="Social platforms" className="mt-3 flex gap-3">
              {socials.map(({ label, Icon, tone }) => (
                <li key={label}>
                  <span
                    role="img"
                    aria-label={label}
                    className={`inline-flex size-11 items-center justify-center rounded-xl ${tone}`}
                  >
                    <Icon size={22} weight="fill" aria-hidden />
                  </span>
                </li>
              ))}
            </ul>
          </div>
          {columns.map((col) => (
            <nav key={col.title} aria-label={col.title}>
              <p className="text-lg font-bold">{col.title}</p>
              <ul className="mt-5 space-y-4">
                {col.items.map((item) => (
                  <li key={item.label}>
                    <FooterAnchor item={item} />
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-white/15 pt-6">
          <span className="text-sm text-white/85">© {copyrightYear()} Firmivra</span>
          <nav aria-label="Legal">
            <ul className="flex flex-wrap gap-3">
              {legal.map((item) => (
                <li key={item.label}>
                  <a
                    href={item.href}
                    className="inline-flex min-h-14 items-center gap-3 rounded-xl border border-white/15 px-5 text-sm font-bold hover:bg-white/10 focus-visible:outline-white"
                  >
                    <Image src={item.icon} alt="" width={26} height={26} />
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </div>
    </footer>
  );
}

function FooterAnchor({ item }: { item: FooterLink }) {
  const inner = (
    <>
      <Image src={item.icon} alt="" width={40} height={40} />
      <span>{item.label}</span>
    </>
  );
  const className =
    'flex items-center gap-4 font-bold hover:text-site-mint focus-visible:outline-white';
  if (item.href === '') {
    return <ScheduleDemoButton className={className}>{inner}</ScheduleDemoButton>;
  }
  return item.href.startsWith('/') ? (
    <Link href={item.href} className={className}>
      {inner}
    </Link>
  ) : (
    <a href={item.href} className={className}>
      {inner}
    </a>
  );
}

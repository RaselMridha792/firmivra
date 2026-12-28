'use client';

import { ArrowUpRight } from '@phosphor-icons/react';
import Image from 'next/image';
import { useRef, useState, type KeyboardEvent } from 'react';
import logo from '../../../../components/app-shell/firmivra-logo.png';

/** The six core areas, word for word from the design. Each link points at a story note below. */
const AREAS = [
  {
    id: 'purpose',
    tab: 'Purpose',
    label: 'Our purpose',
    title: 'Make the work feel connected.',
    copy: 'Firmivra’s purpose is to help professional-service firms bring their relationships, information and responsibilities into a clearer shared context.',
    points: [
      'A connected view of the firm',
      'Clearer context between people and work',
      'Less fragmentation as a design goal',
    ],
    href: '#mission',
    link: 'Explore our mission',
    wedge:
      'M138.31 40.41 A224 224 0 0 1 341.69 40.41 L298.11 125.95 A128 128 0 0 0 181.89 125.95 Z',
    at: 'left-1/2 top-[13.33%]',
  },
  {
    id: 'clients',
    tab: 'Clients',
    label: 'Client relationships',
    title: 'Start with the relationship.',
    copy: 'The planned client journey connects leads, intake, appointments, documents and communication around the people a firm serves.',
    points: [
      'Leads and client context',
      'Intake and scheduling',
      'Lead follow-up and client engagement',
    ],
    href: '#approach',
    link: 'Explore our approach',
    wedge:
      'M362.00 52.14 A224 224 0 0 1 463.69 228.28 L367.82 233.30 A128 128 0 0 0 309.71 132.65 Z',
    at: 'left-[81.75%] top-[31.67%]',
  },
  {
    id: 'work',
    tab: 'Work',
    label: 'Work & workflows',
    title: 'Give each next step a place.',
    copy: 'The vision connects tasks, documents and responsibilities so the work can be understood as a shared workflow—not isolated handoffs.',
    points: [
      'Tasks and workflow context',
      'Document storage and access permissions',
      'Reporting as a planned capability',
    ],
    href: '#problem',
    link: 'Explore the problem',
    wedge:
      'M463.69 251.72 A224 224 0 0 1 362.00 427.86 L309.71 347.35 A128 128 0 0 0 367.82 246.70 Z',
    at: 'left-[81.75%] top-[68.33%]',
  },
  {
    id: 'team',
    tab: 'Team',
    label: 'People & responsibility',
    title: 'Keep people connected to the work.',
    copy: 'Planned staff coordination would help firms relate the work to the people responsible for it, while keeping client and staff roles distinct.',
    points: [
      'Staff coordination',
      'Shared context and responsibilities',
      'Role-based access as part of the vision',
    ],
    href: '#approach',
    link: 'Explore the approach',
    wedge:
      'M341.69 439.59 A224 224 0 0 1 138.31 439.59 L181.89 354.05 A128 128 0 0 0 298.11 354.05 Z',
    at: 'left-1/2 top-[86.67%]',
  },
  {
    id: 'services',
    tab: 'Services',
    label: 'Professional-service firms',
    title: 'Respect how each firm works.',
    copy: 'Firmivra is being designed for tax, accounting, bookkeeping, payroll, consulting, business advisory and other professional-service firms.',
    points: [
      'A firm-centered workspace',
      'Planned billing and FirmSign capabilities',
      'Specialist tools retained where needed',
    ],
    href: '#audience',
    link: 'Explore who it is for',
    wedge:
      'M118.00 427.86 A224 224 0 0 1 16.31 251.72 L112.18 246.70 A128 128 0 0 0 170.29 347.35 Z',
    at: 'left-[18.25%] top-[68.33%]',
  },
  {
    id: 'vision',
    tab: 'Vision',
    label: 'The long-term vision',
    title: 'One workspace. A clearer way forward.',
    copy: 'The aim is a more connected journey from the first inquiry through client relationships, coordinated work and team responsibility.',
    points: [
      'Connected essential functions',
      'Configuration appropriate to the firm',
      'A product vision still in development',
    ],
    href: '#vision',
    link: 'Explore the future vision',
    wedge:
      'M16.31 228.28 A224 224 0 0 1 118.00 52.14 L170.29 132.65 A128 128 0 0 0 112.18 233.30 Z',
    at: 'left-[18.25%] top-[31.67%]',
  },
] as const;

/** "Different parts. One shared purpose.": a six-segment wheel with one panel per segment. */
export function CoreWheel() {
  const [selected, setSelected] = useState(0);
  const tabButtonsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const area = AREAS[selected]!;

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    const last = AREAS.length - 1;
    const next =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? selected === last
          ? 0
          : selected + 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? selected === 0
            ? last
            : selected - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null;
    if (next === null) return;
    e.preventDefault();
    setSelected(next);
    tabButtonsRef.current[next]?.focus();
  }

  return (
    <div className="mt-10 grid items-center gap-10 lg:grid-cols-[1fr_1.1fr]">
      <div>
        <div className="relative mx-auto aspect-square w-full max-w-md">
          <svg aria-hidden viewBox="0 0 480 480" className="absolute inset-0 size-full">
            {AREAS.map((a, i) => (
              <path
                key={a.id}
                d={a.wedge}
                className={`stroke-site-glow/40 transition-colors ${i === selected ? 'fill-site-mint' : 'fill-site-teal/40'}`}
              />
            ))}
          </svg>
          <div role="tablist" aria-label="Core areas of the Firmivra vision">
            {AREAS.map((a, i) => (
              <button
                key={a.id}
                ref={(el) => {
                  tabButtonsRef.current[i] = el;
                }}
                type="button"
                role="tab"
                id={`about-tab-${a.id}`}
                aria-selected={i === selected}
                aria-controls="about-core-panel"
                tabIndex={i === selected ? 0 : -1}
                onClick={() => setSelected(i)}
                onKeyDown={onKeyDown}
                className={`absolute ${a.at} flex h-14 w-28 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-xl text-lg font-bold focus-visible:outline-white sm:text-xl ${i === selected ? 'text-on-site-mint' : 'text-white hover:text-site-mint'}`}
              >
                {a.tab}
              </button>
            ))}
          </div>
          <div className="absolute inset-[29%] flex flex-col items-center justify-center rounded-full bg-linear-to-b from-white to-brand-50 shadow-lg ring-8 ring-site-ink/60">
            <Image src={logo} alt="Firmivra" className="h-auto w-4/5" />
            <span className="mt-1 text-xs font-bold tracking-eyebrow text-heading uppercase">
              One connected vision
            </span>
          </div>
        </div>
        <p className="mt-5 text-center text-sm text-white/85">
          Select a segment. Follow the connection.
        </p>
      </div>

      <div
        id="about-core-panel"
        role="tabpanel"
        aria-labelledby={`about-tab-${area.id}`}
        tabIndex={0}
        className="rounded-3xl border border-site-glow/40 bg-site-deep/70 p-8 shadow-lg focus-visible:outline-white"
      >
        <p className="text-xs font-bold tracking-eyebrow text-site-mint uppercase">{area.label}</p>
        <h3 className="mt-4 text-2xl font-extrabold">{area.title}</h3>
        <p className="mt-4 leading-relaxed text-white/90">{area.copy}</p>
        <ul className="mt-5 space-y-2 text-sm text-white/90">
          {area.points.map((point) => (
            <li key={point} className="flex items-baseline gap-3">
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-site-mint" />
              {point}
            </li>
          ))}
        </ul>
        <a
          href={area.href}
          className="mt-6 inline-flex items-center gap-2 border-b border-site-mint/60 pb-1 text-sm font-bold text-site-mint hover:text-site-mint-hover focus-visible:outline-white"
        >
          {area.link} <ArrowUpRight size={16} weight="bold" aria-hidden />
        </a>
      </div>
    </div>
  );
}

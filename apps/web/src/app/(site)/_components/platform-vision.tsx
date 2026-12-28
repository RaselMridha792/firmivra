'use client';

import {
  ArrowSquareUpRight,
  ArrowUpRight,
  FlowArrow,
  Minus,
  Plus,
  TreeStructure,
  UsersThree,
  type Icon,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { ScheduleDemoButton } from './schedule-demo';
import { useState } from 'react';

interface Stage {
  id: string;
  step: string;
  title: string;
  note: string;
  icon: Icon;
  surface: string;
  intro: string;
  details: { term: string; text: string }[];
  scope: string[];
}

const PACKAGE_SCOPE = 'Available areas and controls depend on your package and setup.';

/** The Platform Vision's four stages, word for word from the design. */
export const STAGES: readonly Stage[] = [
  {
    id: 'leads',
    step: '01',
    title: 'Leads',
    note: 'A thoughtful first step',
    icon: ArrowSquareUpRight,
    surface: 'from-brand-50 to-subtle',
    intro: 'Keep new inquiries and follow-up steps together before they become client work.',
    details: [
      {
        term: 'Leads',
        text: 'Record prospects, notes and status, and follow their progress toward becoming clients.',
      },
      { term: 'Appointments', text: 'Coordinate booking, availability and meeting details.' },
      {
        term: 'Follow-ups',
        text: 'Use manual reminders. Automated lead follow-ups depend on your package.',
      },
    ],
    scope: [PACKAGE_SCOPE],
  },
  {
    id: 'clients',
    step: '02',
    title: 'Clients & relationships',
    note: 'Shared client context',
    icon: UsersThree,
    surface: 'from-accent-soft to-accent-soft',
    intro: 'Bring client information, conversations and service history into one place.',
    details: [
      {
        term: 'Clients',
        text: 'Explore client records and sign-ups, with Overview, Documents, Messages, Invoices and Signatures tabs.',
      },
      {
        term: 'Client Portal',
        text: 'Client-facing areas for documents, intake forms, messages, appointments, invoices, services and signatures.',
      },
      { term: 'Intake Forms', text: 'Gather the information needed for client services.' },
    ],
    scope: [PACKAGE_SCOPE],
  },
  {
    id: 'workflows',
    step: '03',
    title: 'Work & workflows',
    note: 'Clear next steps',
    icon: FlowArrow,
    surface: 'from-portal-tint-lavender to-subtle',
    intro: 'Connect everyday tasks with deadlines and the services your firm delivers.',
    details: [
      {
        term: 'Tasks & Compliance',
        text: 'Follow next steps, responsibilities and due dates in Tasks and Compliance & Deadlines.',
      },
      {
        term: 'Service areas',
        text: 'Organize Tax Returns, Bookkeeping, Payroll, Tax Planning & Strategy, and Business Advisory & Development work.',
      },
      {
        term: 'Templates, Automations & Reports',
        text: 'Use reusable starting points, plan-dependent workflow automation and reporting on firm activity.',
      },
    ],
    scope: [PACKAGE_SCOPE],
  },
  {
    id: 'team',
    step: '04',
    title: 'Staff & team',
    note: 'Coordinated ownership',
    icon: TreeStructure,
    surface: 'from-folder-surface to-brand-50',
    intro: 'Keep team responsibilities and workspace access clear.',
    details: [
      { term: 'Staff Management', text: 'Explore team members, roles and permissions.' },
      { term: 'Tasks', text: 'Connect responsibilities with the work and next steps to follow.' },
      {
        term: 'Settings',
        text: 'Manage workspace preferences and configuration available to your role.',
      },
    ],
    scope: [
      'Team controls vary: self-account access for SoloFirm plans, limited two-user controls for DuoFirm, and Staff Management for TeamFirm, GrowFirm and ScaleFirm.',
      PACKAGE_SCOPE,
    ],
  },
];

/** FIR-70 H04: The Platform Vision, four expandable stage cards and the summary panel. */
export function PlatformVision() {
  const [open, setOpen] = useState<string | null>(null);

  return (
    <section id="features" aria-labelledby="features-title" className="bg-surface px-6 py-16">
      <div className="mx-auto max-w-7xl">
        <p className="text-base font-bold tracking-eyebrow text-platform-teal uppercase">
          The Platform Vision
        </p>
        <h2
          id="features-title"
          className="mt-3 text-3xl font-extrabold text-heading sm:text-4xl lg:text-5xl"
        >
          Every part of your practice.
          <br />
          One shared direction.
        </h2>

        <div className="mt-8 rounded-3xl border border-border bg-surface px-5 py-8 sm:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-lg font-bold tracking-eyebrow text-platform-teal uppercase">
              Connected by design
            </p>
            <span className="rounded-sm border border-border px-2 py-1 text-xs tracking-eyebrow text-muted uppercase">
              Capability areas
            </span>
          </div>
          <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-2xl font-bold text-heading">One shared firm workspace.</p>
            <span className="text-xs text-muted">
              Follow the connected stages of your practice.
            </span>
          </div>

          <ul
            aria-label="The planned connected workspace"
            className="mt-6 grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-4 lg:gap-8"
          >
            {STAGES.map((stage) => (
              <StageCard
                key={stage.id}
                stage={stage}
                open={open === stage.id}
                onToggle={() => setOpen(open === stage.id ? null : stage.id)}
              />
            ))}
          </ul>

          <p className="mt-8 flex items-center gap-3 text-xs font-bold text-text">
            <span aria-hidden className="h-px flex-1 bg-border" />
            Client lifecycle <span className="text-platform-teal">+</span> team coordination{' '}
            <span className="text-muted">=</span> a shared workspace
            <span aria-hidden className="h-px flex-1 bg-border" />
          </p>

          <div className="mt-6 rounded-2xl border border-border bg-linear-to-r from-subtle to-brand-50 px-6 py-7 shadow-md sm:px-7">
            <h3 className="text-2xl font-extrabold text-heading sm:text-3xl">
              <span className="block text-action sm:text-4xl">One connected workspace.</span>
              From first contact to completed work.
            </h3>
            <p className="mt-4 max-w-4xl text-sm leading-relaxed text-text">
              Bring your practice into one coordinated workflow—with leads, client relationships,
              intake, scheduling, document storage and access controls, tasks, team
              responsibilities, communication, billing, signatures, reporting, lead follow-up, and
              more.
            </p>
            <div className="mt-6 flex flex-wrap gap-4">
              <Link
                href="/pricing"
                className="inline-flex min-h-11 items-center gap-3 rounded-xl bg-action px-6 text-sm font-bold text-on-action shadow-md hover:bg-action-hover"
              >
                View Plans &amp; Pricing <ArrowUpRight size={16} weight="bold" aria-hidden />
              </Link>
              <ScheduleDemoButton className="inline-flex min-h-11 items-center gap-3 rounded-xl border border-action bg-surface px-6 text-sm font-bold text-action shadow-sm hover:bg-brand-50">
                Schedule a Demo <ArrowUpRight size={16} weight="bold" aria-hidden />
              </ScheduleDemoButton>
            </div>
          </div>
          <p className="mt-5 text-xs leading-relaxed text-muted">
            The connections show shared context and team coordination; clients and staff remain
            distinct roles. Confirm available modules, supported integrations and setup requirements
            before relying on a capability.
          </p>
        </div>
      </div>
    </section>
  );
}

function StageCard({
  stage,
  open,
  onToggle,
}: {
  stage: Stage;
  open: boolean;
  onToggle: () => void;
}) {
  const detailsId = `stage-details-${stage.id}`;
  const titleId = `stage-title-${stage.id}`;
  const StageIcon = stage.icon;
  return (
    <li
      className={`rounded-2xl border bg-linear-to-br ${stage.surface} ${open ? 'border-action shadow-md' : 'border-border'}`}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={detailsId}
        className="flex min-h-56 w-full flex-col p-5 text-left"
        onClick={onToggle}
      >
        <span className="flex w-full items-center justify-between text-xs font-bold text-muted">
          {stage.step}
          <StageIcon size={20} weight="fill" className="text-action" aria-hidden />
        </span>
        <span id={titleId} className="mt-5 text-lg font-bold text-heading">
          {stage.title}
        </span>
        <span className="mt-4 text-sm text-muted">{stage.note}</span>
        <span className="mt-auto flex w-full items-center justify-between pt-6 text-sm font-bold text-heading">
          {open ? 'Click to close' : 'Click to learn more'}
          {open ? <Minus size={14} aria-hidden /> : <Plus size={14} aria-hidden />}
        </span>
      </button>
      <div
        id={detailsId}
        role="region"
        aria-labelledby={titleId}
        hidden={!open}
        className="mx-5 border-t border-border pt-5 pb-5"
      >
        <p className="text-sm leading-relaxed text-text">{stage.intro}</p>
        <dl className="mt-4 space-y-3 text-sm">
          {stage.details.map((d) => (
            <div key={d.term}>
              <dt className="font-bold text-heading">{d.term}</dt>
              <dd className="mt-1 leading-relaxed text-text">{d.text}</dd>
            </div>
          ))}
        </dl>
        {stage.scope.map((s) => (
          <p key={s} className="mt-4 text-xs leading-relaxed text-muted">
            {s}
          </p>
        ))}
        <button
          type="button"
          onClick={onToggle}
          className="mt-4 flex w-full items-center justify-between border-t border-border pt-4 text-sm font-bold text-heading"
        >
          Close details <Minus size={14} aria-hidden />
        </button>
      </div>
    </li>
  );
}

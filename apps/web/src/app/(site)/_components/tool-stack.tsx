'use client';

import { ArrowUpRight, PushPin } from '@phosphor-icons/react';
import { Tabs } from '@firmivra/ui';
import Link from 'next/link';
import { ScheduleDemoButton } from './schedule-demo';
import { useState } from 'react';
import {
  toolStackExample,
  TOOL_STACK_KEYS,
  type ToolStackExample,
  type ToolStackKey,
} from '../../../lib/tool-stack';

/**
 * FIR-70 H03: "Less friction. More focus." The tool-stack comparison with its Tax & Accounting /
 * Professional Services toggle. Example estimates only, with the design's disclaimers kept word
 * for word (lib/tool-stack.ts holds the lists).
 */
export function ToolStack() {
  const [key, setKey] = useState<ToolStackKey>('tax');
  const current = toolStackExample(key);

  return (
    <section aria-labelledby="tool-stack-title" className="bg-surface px-6 py-10">
      <div className="mx-auto max-w-7xl rounded-3xl bg-linear-to-br from-brand-50 to-subtle px-6 py-10 sm:px-14 sm:py-12">
        <p className="text-sm font-bold tracking-eyebrow text-platform-teal uppercase">
          Less friction. More focus.
        </p>
        <h2 id="tool-stack-title" className="mt-4 text-3xl font-extrabold text-heading sm:text-4xl">
          Your work is connected. Your software should be too.
        </h2>
        <p className="mt-5 text-base text-muted sm:text-lg">
          Choose your business type. Example tool-stack estimates—not measured industry averages.
        </p>

        <div className="mt-6 [&_[role=tablist]]:flex-wrap">
          <Tabs
            label="Choose business type for tool-stack estimate"
            variant="segmented"
            value={key}
            onChange={(id) => setKey(id as ToolStackKey)}
            items={TOOL_STACK_KEYS.map((k) => {
              const ex = toolStackExample(k);
              return { id: k, label: ex.label, content: <ExamplePanel example={ex} /> };
            })}
          />
        </div>

        <p
          role="status"
          aria-live="polite"
          className="rounded-xl border border-border bg-linear-to-r from-brand-50 to-accent-soft px-5 py-4 text-base font-bold text-heading"
        >
          {current.reduction}
        </p>

        <div className="mt-6 flex flex-wrap gap-4">
          <Link
            href="/pricing"
            className="inline-flex min-h-11 items-center gap-3 rounded-xl bg-action px-6 text-base font-bold text-on-action shadow-md hover:bg-action-hover"
          >
            View Plans &amp; Pricing <ArrowUpRight size={16} weight="bold" aria-hidden />
          </Link>
          <ScheduleDemoButton className="inline-flex min-h-11 items-center gap-3 rounded-xl border border-action bg-surface px-6 text-base font-bold text-action shadow-sm hover:bg-brand-50">
            Schedule a Demo <ArrowUpRight size={16} weight="bold" aria-hidden />
          </ScheduleDemoButton>
        </div>

        <p className="mt-6 text-sm text-muted">
          <strong className="text-text">Availability and configuration dependent.</strong>{' '}
          Specialist tools remain where needed.
        </p>
        <p className="mt-2 text-sm text-muted">
          These hypothetical examples assume Firmivra can group the workspace functions shown.
          Counts cover only the listed tools—not every planned capability as a separate app. Verify
          available modules, supported integrations and provider requirements first. Additional
          tools may be required. These are not tested configurations, measured savings or guaranteed
          tool-count reductions.
        </p>

        <div className="mt-6 grid gap-3 border-t border-border pt-6 text-sm sm:grid-cols-[12rem_1fr] sm:gap-8">
          <strong className="text-heading">What the estimates do—and do not—count</strong>
          <p className="leading-relaxed text-muted">
            Each named item counts as one assumed tool or service. Seven workspace categories are
            grouped into Firmivra in both examples. Tax preparation/filing, accounting-ledger work,
            specialist service delivery and payment processing are not assumed to be replaced. Email
            hosting, telephone service and other unlisted tools are outside this comparison—not
            silently included or removed. No cost, time savings or industry-average claim is made.
          </p>
        </div>
      </div>
    </section>
  );
}

function ExamplePanel({ example }: { example: ToolStackExample }) {
  return (
    <div>
      <h3 className="text-2xl font-bold text-heading">{example.title}</h3>
      <p className="mt-3 text-sm leading-relaxed text-muted">
        Examples for tax/accounting practices and professional-service companies, such as
        consultants and business advisors. Each listed category assumes one separate app; a function
        is not automatically a separate system. Existing suites may already combine several
        functions.
      </p>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <article className="flex flex-col rounded-2xl border border-border bg-surface p-6 shadow-sm">
          <CardLabel tone="bg-action">Example separate tools / services</CardLabel>
          <Count value={example.beforeCount} tone="text-action" unit="listed tools/services" />
          <ul aria-label="Assumed separate tools" className="mt-5 grid gap-2.5 sm:grid-cols-2">
            {example.before.map((tool) => (
              <ToolChip key={tool.name} name={tool.name} muted={tool.specialist} />
            ))}
          </ul>
          <p className="mt-5 text-xs leading-relaxed text-muted">
            The count is the number of tools/services explicitly listed—not subscriptions, vendors
            or a survey result.
          </p>
        </article>

        <article className="flex flex-col rounded-2xl border border-accent bg-linear-to-br from-surface to-accent-soft p-6 shadow-sm">
          <CardLabel tone="bg-platform-teal">Connected setup</CardLabel>
          <Count value={example.afterCount} tone="text-platform-teal" unit="tools/services" />
          <div className="mt-5 rounded-xl border border-border border-l-4 border-l-platform-teal bg-surface p-5">
            <p className="flex items-center gap-3 text-xl font-bold text-heading">
              <PushPin size={26} weight="fill" className="text-action" aria-hidden />
              Firmivra workspace
            </p>
            <p className="mt-3 text-sm leading-relaxed text-muted">
              Potential consolidation of the seven listed workspace tools: client CRM, scheduling,
              document organization, task tracking, staff coordination, intake forms and FirmSign.
              This is a planning example, not a claim that every module is implemented or included
              in every package. Team features, signing, form limits and other access depend on the
              selected plan and verified availability. Specialist production software and payment
              processing remain separate.
            </p>
          </div>
          <ul
            aria-label="Specialist tools retained in the planned example"
            className="mt-3 grid gap-2.5 sm:grid-cols-2"
          >
            {example.retained.map((name) => (
              <ToolChip key={name} name={name} teal />
            ))}
          </ul>
          <p className="mt-5 text-xs leading-relaxed text-muted">
            One Firmivra workspace plus every specialist tool/service listed here.
          </p>
        </article>
      </div>
    </div>
  );
}

function CardLabel({ tone, children }: { tone: string; children: string }) {
  return (
    <p className="flex items-center gap-2 text-xs font-bold tracking-eyebrow text-heading uppercase">
      <i aria-hidden className={`size-1.5 rounded-pill ${tone}`} />
      {children}
    </p>
  );
}

function Count({ value, tone, unit }: { value: number; tone: string; unit: string }) {
  return (
    <div className="mt-5 flex items-center gap-4 border-b border-divider pb-6">
      <span className={`text-6xl leading-none font-extrabold ${tone}`}>{value}</span>
      <span className="text-sm text-muted">
        {unit}
        <br />
        in this example
      </span>
    </div>
  );
}

function ToolChip({ name, muted, teal }: { name: string; muted?: boolean; teal?: boolean }) {
  return (
    <li
      className={`flex items-center gap-2.5 rounded-lg border border-border px-3 py-3 text-sm ${
        muted ? 'bg-table-head text-muted' : 'bg-surface text-text'
      }`}
    >
      <i
        aria-hidden
        className={`size-2 shrink-0 rounded-sm border-2 ${teal ? 'border-platform-teal' : muted ? 'border-control-border' : 'border-action'}`}
      />
      {name}
    </li>
  );
}

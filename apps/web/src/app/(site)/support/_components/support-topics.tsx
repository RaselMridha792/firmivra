'use client';

import {
  ArrowRight,
  CaretRight,
  CreditCard,
  type Icon,
  Key,
  RocketLaunch,
  SquaresFour,
  Wrench,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useRef } from 'react';
import { moveTab, supportCategoryOf, SUPPORT_TOPICS } from '../../../../lib/site-support';
import { SupportRequestButton, useSupportTopics } from './support-request';

const ICONS: Record<string, { icon: Icon; tone: string }> = {
  'getting-started': { icon: RocketLaunch, tone: 'bg-info-soft text-info' },
  'account-access': { icon: Key, tone: 'bg-warning-soft text-warning' },
  workspace: { icon: SquaresFour, tone: 'bg-success-soft text-success' },
  billing: { icon: CreditCard, tone: 'bg-purple-soft text-purple' },
  'technical-help': { icon: Wrench, tone: 'bg-danger-soft text-danger' },
};

/**
 * FIR-70 H13: "What can we help you clarify?" Five topic tabs (WAI-ARIA tabs: arrows, Home and
 * End move and select) and the selected topic's details to prepare, with Request Support for it.
 */
export function SupportTopics() {
  const { selected, setSelected } = useSupportTopics();
  const tabButtonsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const topic = SUPPORT_TOPICS[selected] ?? SUPPORT_TOPICS[0]!;

  const select = (index: number) => {
    setSelected(index);
    tabButtonsRef.current[index]?.focus();
  };

  return (
    <div className="mt-8">
      <div
        role="tablist"
        aria-label="Support topics"
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
      >
        {SUPPORT_TOPICS.map((t, i) => {
          const on = i === selected;
          const { icon: Glyph, tone } = ICONS[t.id] ?? ICONS['getting-started']!;
          return (
            <button
              key={t.id}
              ref={(el) => {
                tabButtonsRef.current[i] = el;
              }}
              type="button"
              role="tab"
              id={`support-tab-${t.id}`}
              aria-selected={on}
              aria-controls={`support-panel-${t.id}`}
              tabIndex={on ? 0 : -1}
              onClick={() => setSelected(i)}
              onKeyDown={(e) => {
                const next = moveTab(i, e.key, SUPPORT_TOPICS.length);
                if (next === null) return;
                e.preventDefault();
                select(next);
              }}
              className={`flex min-h-11 flex-col items-start gap-2 rounded-2xl border p-4 text-left transition-colors ${
                on
                  ? 'border-action bg-brand-50 shadow-md'
                  : 'border-border bg-surface hover:border-action'
              }`}
            >
              <span className={`flex size-10 items-center justify-center rounded-xl ${tone}`}>
                <Glyph size={22} weight="duotone" aria-hidden />
              </span>
              <span className="font-bold text-heading">{t.name}</span>
              <span className="text-sm text-muted">{t.short}</span>
            </button>
          );
        })}
      </div>

      <section
        role="tabpanel"
        id={`support-panel-${topic.id}`}
        aria-labelledby={`support-tab-${topic.id}`}
        tabIndex={0}
        className="mt-6 grid gap-6 rounded-2xl border border-border bg-surface p-6 shadow-sm md:grid-cols-2 md:p-8"
      >
        <div>
          <span className="text-xs font-bold tracking-eyebrow text-platform-teal uppercase">
            {topic.name}
          </span>
          <h3 className="mt-3 text-2xl font-extrabold text-heading">{topic.title}</h3>
          <p className="mt-3 text-text">{topic.intro}</p>
        </div>
        <div>
          <h4 className="font-bold text-heading">Useful details to prepare</h4>
          <ul className="mt-3 space-y-3">
            {topic.details.map((line) => (
              <li key={line} className="flex gap-3 text-text">
                <CaretRight
                  size={16}
                  weight="bold"
                  className="mt-1 shrink-0 text-action"
                  aria-hidden
                />
                {line === '{pricing}' ? (
                  <span>
                    Compare the published prices and allowances on{' '}
                    <Link href="/pricing" className="font-semibold text-action underline">
                      Packages &amp; Pricing
                    </Link>
                    .
                  </span>
                ) : (
                  <span>{line}</span>
                )}
              </li>
            ))}
          </ul>
          <SupportRequestButton
            category={supportCategoryOf(topic.id) || undefined}
            className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-control border border-action px-5 font-semibold text-action hover:bg-brand-50"
          >
            Request Support<span className="sr-only"> about {topic.name}</span>
            <ArrowRight size={16} weight="bold" aria-hidden />
          </SupportRequestButton>
        </div>
      </section>
    </div>
  );
}

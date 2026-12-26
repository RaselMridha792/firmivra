'use client';

import { ArrowRight, MagnifyingGlass, Plus } from '@phosphor-icons/react';
import Link from 'next/link';
import { useState } from 'react';
import {
  FAQ_ITEMS,
  FAQ_TOPICS,
  faqCountLabel,
  filterFaq,
  type FaqTopic,
} from '../../../../lib/site-faq';

/** The FAQ cards with the search field and the topic filter. */
export function FaqLibrary() {
  const [topic, setTopic] = useState<FaqTopic>('all');
  const [search, setSearch] = useState('');
  const shown = filterFaq(FAQ_ITEMS, topic, search);

  function reset() {
    setTopic('all');
    setSearch('');
  }

  const resetButton = (
    <button
      type="button"
      onClick={reset}
      className="min-h-11 rounded-control border border-border bg-surface px-4 text-sm font-bold text-heading hover:bg-subtle"
    >
      Reset filters
    </button>
  );

  return (
    <>
      <div className="mt-8 space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1">
            <label htmlFor="faq-search" className="text-sm font-bold text-heading">
              Find an answer
            </label>
            <div className="relative mt-2">
              <MagnifyingGlass
                size={18}
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
              />
              <input
                id="faq-search"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search questions or topics"
                autoComplete="off"
                aria-controls="faq-cards"
                aria-describedby="faq-results-count"
                className="min-h-11 w-full rounded-control border border-border bg-surface pr-3 pl-10 text-text placeholder:text-muted"
              />
            </div>
          </div>
          {resetButton}
        </div>
        <div role="group" aria-label="Filter questions by topic" className="flex flex-wrap gap-2">
          {FAQ_TOPICS.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={topic === t.id}
              onClick={() => setTopic(t.id)}
              className={`min-h-10 rounded-pill border px-4 text-sm font-bold ${topic === t.id ? 'border-action bg-action text-on-action' : 'border-border bg-surface text-heading hover:bg-brand-50'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <p
          id="faq-results-count"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="text-sm text-muted"
        >
          {faqCountLabel(shown.length)}
        </p>
      </div>

      <div id="faq-cards" className="mt-6 grid items-start gap-5 md:grid-cols-2">
        {shown.map((item) => (
          <details
            key={item.id}
            id={item.id}
            className="group scroll-mt-24 rounded-2xl border border-border bg-surface shadow-sm open:border-action"
          >
            <summary className="flex cursor-pointer list-none flex-col gap-2 p-6 pr-14 relative [&::-webkit-details-marker]:hidden">
              <span className="text-xs font-bold tracking-eyebrow text-platform-teal uppercase">
                {item.label}
              </span>
              <span className="text-lg font-bold text-heading">{item.question}</span>
              <Plus
                size={20}
                weight="bold"
                aria-hidden
                className="absolute top-6 right-6 text-action transition group-open:rotate-45 motion-reduce:transition-none"
              />
            </summary>
            <div className="space-y-3 border-t border-border px-6 pt-4 pb-6 text-text">
              {item.answer.map((p) => (
                <p key={p} className="leading-relaxed">
                  {p}
                </p>
              ))}
              {item.link ? (
                <Link
                  href={item.link.href}
                  className="inline-flex items-center gap-2 font-bold text-action hover:text-action-hover"
                >
                  {item.link.label} <ArrowRight size={16} weight="bold" aria-hidden />
                </Link>
              ) : null}
            </div>
          </details>
        ))}
      </div>

      {shown.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-border bg-surface p-8 text-center">
          <h3 className="text-xl font-bold text-heading">No matching questions.</h3>
          <p className="mt-2 text-muted">Try another word or choose All topics.</p>
          <div className="mt-4">{resetButton}</div>
        </div>
      ) : null}
    </>
  );
}

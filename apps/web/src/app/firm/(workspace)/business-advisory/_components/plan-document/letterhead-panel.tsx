'use client';

import { NO_LETTERHEAD, PLAN_DOC_LIMITS, type PlanDocLetterhead } from '@firmivra/types';
import { Button, Checkbox, Input, Select } from '@firmivra/ui';
import { ImageSquare, Trash } from '@phosphor-icons/react';
import { useState } from 'react';
import { card } from '../ba-shared';
import { PictureView } from './blocks';
import { pagesOf, pagesText } from './page-list';

/**
 * Business Advisory Review 3 BP-08: what stands in the margins of the pages. The business's logo is
 * uploaded once and shown on the first page, on every page or on the pages chosen.
 */
export function LetterheadPanel({
  planId,
  letterhead,
  localLogo,
  busy,
  onChange,
  onChooseLogo,
}: {
  planId: string;
  letterhead: PlanDocLetterhead | undefined;
  /** The logo's file, when it was just uploaded. */
  localLogo: string | undefined;
  busy: boolean;
  onChange: (next: PlanDocLetterhead, key?: string) => void;
  onChooseLogo: () => void;
}) {
  const head = letterhead ?? NO_LETTERHEAD;
  const { logo } = head;
  const set = (change: Partial<PlanDocLetterhead>, key?: string) =>
    onChange({ ...head, ...change }, key);
  const setLogo = (change: Partial<NonNullable<PlanDocLetterhead['logo']>>) =>
    logo && set({ logo: { ...logo, ...change } });
  const [typed, setTyped] = useState<string | null>(null);
  const badPages = typed !== null && !pagesOf(typed)?.length;

  return (
    <section className={card} aria-label="Logo, header and footer" data-testid="letterhead-panel">
      <h2 className="mb-3 font-display text-lg font-bold text-heading">Logo, header and footer</h2>
      <div className="flex flex-col gap-3">
        {logo ? (
          <>
            <div className="flex items-center justify-between gap-3">
              <span
                className="block h-12 max-w-40 overflow-hidden"
                style={{ aspectRatio: logo.ratio }}
              >
                <PictureView
                  planId={planId}
                  pictureId={logo.pictureId}
                  alt="Business logo"
                  local={localLogo}
                />
              </span>
              <span className="flex gap-2">
                <Button variant="secondary" disabled={busy} onClick={onChooseLogo}>
                  {busy ? 'Uploading…' : 'Replace'}
                </Button>
                <Button
                  variant="danger"
                  aria-label="Remove the logo"
                  onClick={() => set({ logo: null })}
                >
                  <Trash aria-hidden weight="fill" className="size-4" />
                </Button>
              </span>
            </div>
            <Select
              label="Show the logo on"
              value={logo.on}
              options={[
                { value: 'cover', label: 'The cover (first page)' },
                { value: 'all', label: 'All pages' },
                { value: 'selected', label: 'Selected pages' },
              ]}
              onChange={(e) => {
                const on = e.target.value as typeof logo.on;
                setLogo({ on, pages: on === 'selected' && !logo.pages.length ? [1] : logo.pages });
              }}
            />
            {logo.on === 'selected' ? (
              <Input
                label="Pages"
                hint="For example 1, 3, 5-7"
                value={typed ?? pagesText(logo.pages)}
                {...(badPages ? { error: 'Write page numbers, such as 1, 3, 5-7.' } : {})}
                onChange={(e) => {
                  setTyped(e.target.value);
                  const pages = pagesOf(e.target.value);
                  if (pages?.length) setLogo({ pages });
                }}
                onBlur={() => {
                  if (!badPages) setTyped(null);
                }}
              />
            ) : null}
            <Select
              label="Side"
              value={logo.side}
              options={[
                { value: 'left', label: 'Left' },
                { value: 'right', label: 'Right' },
              ]}
              onChange={(e) => setLogo({ side: e.target.value as typeof logo.side })}
            />
          </>
        ) : (
          <Button variant="outline" disabled={busy} onClick={onChooseLogo}>
            <ImageSquare aria-hidden weight="fill" className="size-5" />
            {busy ? 'Uploading…' : 'Upload the business logo'}
          </Button>
        )}
        <Input
          label="Header"
          maxLength={PLAN_DOC_LIMITS.headChars}
          value={head.header}
          onChange={(e) => set({ header: e.target.value }, 'header')}
        />
        <Input
          label="Footer"
          maxLength={PLAN_DOC_LIMITS.headChars}
          value={head.footer}
          onChange={(e) => set({ footer: e.target.value }, 'footer')}
        />
        <Select
          label="Page numbers"
          value={head.pageNumbers}
          options={[
            { value: 'none', label: 'None' },
            { value: 'number', label: '1, 2, 3' },
            { value: 'of', label: 'Page 1 of 3' },
          ]}
          onChange={(e) => set({ pageNumbers: e.target.value as PlanDocLetterhead['pageNumbers'] })}
        />
        <Checkbox
          label="No header, footer or number on the first page"
          checked={head.skipFirst}
          onChange={(e) => set({ skipFirst: e.target.checked })}
        />
      </div>
    </section>
  );
}

import type { Icon } from '@phosphor-icons/react';
import { createElement, type ReactNode } from 'react';

/**
 * Staff Review 3 R03 (approved simplification): every staff profile, Edit Staff and My Profile
 * alike, is the same four sections in the same order.
 */
export const PROFILE_SECTIONS = [
  { id: 'profile', label: 'Profile' },
  { id: 'employment-workload', label: 'Employment & Workload' },
  { id: 'access-security', label: 'Access & Security' },
  { id: 'documents', label: 'Documents' },
] as const;
export type ProfileSectionId = (typeof PROFILE_SECTIONS)[number]['id'];

/**
 * The plain header of a staff profile (R03): the way back, the tile, the title and one line under
 * it. The same on Edit Staff and My Profile; no picture, streak, motto or banner.
 */
export function ProfileHeader({
  icon,
  title,
  subtitle,
  back,
}: {
  icon: Icon;
  title: string;
  subtitle: string;
  /** "Back to Staff Management" above the title. */
  back?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-3" data-testid="profile-header">
      {back}
      <div className="flex items-center gap-4">
        <span
          aria-hidden
          className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-action text-on-action"
        >
          {createElement(icon, { weight: 'fill', className: 'size-8' })}
        </span>
        <div className="min-w-0">
          <h1 data-testid="page-title" className="text-3xl font-bold text-heading">
            {title}
          </h1>
          <p className="text-base text-muted">{subtitle}</p>
        </div>
      </div>
    </header>
  );
}

/** Jumps to each of the four sections; they are all on the page, one under the other. */
export function ProfileSectionNav() {
  return (
    <nav aria-label="Profile sections" data-testid="profile-sections">
      <ul className="flex flex-wrap gap-2">
        {PROFILE_SECTIONS.map((section, index) => (
          <li key={section.id}>
            <a
              href={`#${section.id}`}
              className="inline-flex min-h-10 items-center rounded-lg border border-divider bg-surface px-4 text-sm font-semibold text-action hover:bg-folder-surface"
            >
              {index + 1}. {section.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * A part of a section that is not an everyday edit (pay, security actions): set apart under its
 * own title, with its own buttons, and never saved by the page's Save Changes.
 */
export function ApartBlock({
  title,
  note,
  testId,
  action,
  children,
}: {
  title: string;
  note: string;
  testId: string;
  /** A button beside the title (Edit Pay). */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      data-testid={testId}
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-divider bg-subtle p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-bold text-heading">{title}</h3>
          <p className="text-sm text-muted">{note}</p>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Read-only facts of a section: a label and its value, side by side from the sm width up. */
export function FactList({ rows, testId }: { rows: [string, string][]; testId?: string }) {
  return (
    <dl data-testid={testId} className="grid gap-x-6 gap-y-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-sm font-semibold text-heading">{label}</dt>
          <dd className="mb-2 text-sm break-words text-text sm:mb-0">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

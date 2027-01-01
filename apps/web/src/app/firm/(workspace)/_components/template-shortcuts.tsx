import { DashboardLink } from './dashboard-link';

/**
 * Templates Review 3 M19: the dashboard's way to the one central library, for the members whose
 * Staff Management grants let them see it. Create shows only to those who may create. Nothing is
 * sent from here: a template is used in the module where the work is.
 */
export function TemplateShortcuts({ mayCreate }: { mayCreate: boolean }) {
  const links = [
    { href: '/templates', label: 'Open Templates' },
    { href: '/templates?view=favorites', label: 'My Favorites' },
    ...(mayCreate ? [{ href: '/templates/new', label: 'Create a Template' }] : []),
  ];
  return (
    <section
      aria-label="Template shortcuts"
      data-testid="template-shortcuts"
      className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl bg-surface p-4 shadow-md"
    >
      <div className="min-w-0 flex-1">
        <h2 className="font-bold text-heading">Templates</h2>
        <p className="text-sm text-muted">
          Your firm’s approved messages, requests and checklists, used where you work.
        </p>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        {links.map((l) => (
          <DashboardLink
            key={l.href}
            href={l.href}
            className="inline-flex min-h-9 items-center text-sm font-semibold text-link"
          >
            {l.label}
          </DashboardLink>
        ))}
      </div>
    </section>
  );
}

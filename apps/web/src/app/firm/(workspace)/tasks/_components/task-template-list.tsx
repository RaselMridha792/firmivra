import type { TaskTemplate } from '@firmivra/types';
import { assigneeRule, dueRule } from './template-rules';

/** Templates Review 3 M15: the firm's task templates to choose from, each with its rules. */
export function TaskTemplateList({
  templates,
  loading,
  failed = false,
  onChoose,
}: {
  templates: readonly TaskTemplate[];
  loading: boolean;
  failed?: boolean;
  onChoose: (t: TaskTemplate) => void;
}) {
  if (templates.length === 0)
    return (
      <p className="rounded-lg bg-canvas p-4 text-center text-sm text-muted">
        {loading ? 'Loading…' : failed ? 'Templates could not be loaded.' : 'No templates yet.'}
      </p>
    );
  return (
    <ul className="divide-y divide-divider" data-testid="task-template-list">
      {templates.map((t) => (
        <li key={t.id}>
          <button
            type="button"
            onClick={() => onChoose(t)}
            className="flex w-full flex-col py-2 text-left hover:bg-canvas"
          >
            <span className="text-sm font-semibold text-heading">{t.name}</span>
            <span className="text-xs text-muted">
              {[
                `${t.checklist.length} checklist item${t.checklist.length === 1 ? '' : 's'}`,
                `Assignee: ${assigneeRule(t)}`,
                dueRule(t),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

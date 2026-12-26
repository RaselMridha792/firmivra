import type { FormColors } from '@firmivra/types';
import type { CSSProperties, ReactNode } from 'react';

/** The begin-online theme's inputs for a form's own colours; the contract checks their contrast. */
export const formColorVars = ({ main, accent }: FormColors): Record<string, string> => ({
  '--color-firm-primary': main,
  '--color-on-firm-sidebar': 'var(--color-white)',
  '--color-firm-accent': accent,
  '--color-firm-intake': accent,
  // The review's section headings and the upload boxes are drawn in the info blue.
  '--color-info': main,
  '--color-step-number': 'var(--color-white)',
});

/**
 * Intake guide A SH-02.1: a form in its own colours. The theme is declared again on this element,
 * so every token it derives (headings, banner, buttons, links) follows them. Without colours the
 * children stay as they are, in the firm's.
 */
export function FormColorScope({
  colors,
  children,
}: {
  colors: FormColors | null | undefined;
  children: ReactNode;
}) {
  if (!colors) return children;
  return (
    <div
      data-theme="begin-online"
      data-testid="form-color-scope"
      className="min-w-0 text-firm-primary"
      style={formColorVars(colors) as CSSProperties}
    >
      {children}
    </div>
  );
}

/**
 * Compliance Review 3, P39: after Save finds errors, the first field marked invalid, in the order
 * the form shows them, takes the keyboard focus once the inline messages are drawn (a screen
 * reader then reads the field with its message, through its aria-describedby).
 */
export function focusFirstError(root: ParentNode = document): void {
  requestAnimationFrame(() => root.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
}

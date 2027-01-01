/** Pages as they are typed ("1, 3, 5-7") to their numbers in order; null when it is not a list. */
export function pagesOf(typed: string): number[] | null {
  const pages = new Set<number>();
  for (const part of typed.split(',')) {
    const t = part.trim();
    if (!t) continue;
    const m = /^(\d{1,3})(?:\s*[-\u2013]\s*(\d{1,3}))?$/.exec(t);
    if (!m) return null;
    const from = Number(m[1]);
    const to = Number(m[2] ?? m[1]);
    if (from < 1 || to < from || to - from > 100) return null;
    for (let p = from; p <= to; p += 1) pages.add(p);
  }
  return pages.size > 100 ? null : [...pages].sort((a, b) => a - b);
}

/** The numbers back as they are typed: "1, 3, 5-7". */
export function pagesText(pages: readonly number[]): string {
  const runs: [number, number][] = [];
  for (const p of pages) {
    const last = runs[runs.length - 1];
    if (last && p === last[1] + 1) last[1] = p;
    else runs.push([p, p]);
  }
  return runs
    .map(([a, b]) => (a === b ? String(a) : b === a + 1 ? `${a}, ${b}` : `${a}-${b}`))
    .join(', ');
}

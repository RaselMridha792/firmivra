import {
  PLAN_DOC_BOX_PAD,
  PLAN_DOC_TEXT,
  type PlanDocAlign,
  type PlanDocParagraph,
  PlanDocParagraphStyle,
  type PlanDocRun,
} from '@firmivra/types';

// The editor's formatted text on the page and back: a paragraph is a <p> with its style and side in
// data attributes, its text in <b>, <i> and <u>. Built and read node by node, never as HTML text.

const TAG = { b: 'b', i: 'i', u: 'u' } as const;

export function paragraphNode(p: PlanDocParagraph): HTMLParagraphElement {
  const el = document.createElement('p');
  el.dataset['s'] = p.style;
  el.dataset['a'] = p.align;
  for (const r of p.runs) {
    let node: Node = document.createTextNode(r.text);
    for (const k of ['u', 'i', 'b'] as const) {
      if (!r[k]) continue;
      const wrap = document.createElement(TAG[k]);
      wrap.append(node);
      node = wrap;
    }
    el.append(node);
  }
  // An empty paragraph needs a line to stand on, and so does a line break at the very end.
  if (!p.runs.length || p.runs[p.runs.length - 1]!.text.endsWith('\n'))
    el.append(document.createElement('br'));
  return el;
}

type Marks = Pick<PlanDocRun, 'b' | 'i' | 'u'>;
const same = (a: Marks, b: Marks) => a.b === b.b && a.i === b.i && a.u === b.u;

function marksOf(el: HTMLElement, from: Marks): Marks {
  const tag = el.tagName;
  const weight = el.style.fontWeight;
  const b = tag === 'B' || tag === 'STRONG' || weight === 'bold' || Number(weight) >= 600;
  const i = tag === 'I' || tag === 'EM' || el.style.fontStyle === 'italic';
  const u = tag === 'U' || el.style.textDecoration.includes('underline');
  return {
    ...from,
    ...(b ? { b: true as const } : {}),
    ...(i ? { i: true as const } : {}),
    ...(u ? { u: true as const } : {}),
  };
}

function runsOf(nodes: Iterable<Node>): PlanDocRun[] {
  const runs: PlanDocRun[] = [];
  const add = (text: string, marks: Marks) => {
    if (!text) return;
    const last = runs[runs.length - 1];
    if (last && same(last, marks)) last.text += text;
    else runs.push({ text, ...marks });
  };
  const walk = (node: Node, marks: Marks) => {
    if (node.nodeType === Node.TEXT_NODE)
      add((node.nodeValue ?? '').replace(/\u00a0/g, ' ').replace(/\r/g, ''), marks);
    else if (node instanceof HTMLElement) {
      if (node.tagName === 'BR') add('\n', marks);
      else node.childNodes.forEach((c) => walk(c, marksOf(node, marks)));
    }
  };
  for (const n of nodes) walk(n, {});
  // The last <br> only holds the line open.
  const last = runs[runs.length - 1];
  if (last?.text.endsWith('\n')) {
    last.text = last.text.slice(0, -1);
    if (!last.text) runs.pop();
  }
  return runs;
}

const isBlock = (n: Node): n is HTMLElement =>
  n instanceof HTMLElement && /^(P|DIV|H[1-6]|LI|BLOCKQUOTE)$/.test(n.tagName);

export function readParagraphs(root: HTMLElement): PlanDocParagraph[] {
  const out: PlanDocParagraph[] = [];
  let loose: Node[] = [];
  const flush = () => {
    if (loose.length) out.push({ style: 'p', align: 'left', runs: runsOf(loose) });
    loose = [];
  };
  for (const n of root.childNodes) {
    if (!isBlock(n)) {
      loose.push(n);
      continue;
    }
    flush();
    const style = PlanDocParagraphStyle.safeParse(n.dataset['s']);
    const align = n.dataset['a'];
    out.push({
      style: style.success ? style.data : 'p',
      align: align === 'center' || align === 'right' ? align : 'left',
      runs: runsOf(n.childNodes),
    });
  }
  flush();
  return out.length ? out : [{ style: 'p', align: 'left', runs: [] }];
}

/** True when the browser left something other than paragraphs at the top (all text deleted). */
export const needsRebuild = (root: HTMLElement) =>
  root.childNodes.length === 0 || [...root.childNodes].some((n) => !isBlock(n));

/** The paragraphs the selection touches inside `root`. */
export function selectedParagraphs(root: HTMLElement): HTMLElement[] {
  const s = window.getSelection();
  if (!s?.rangeCount || !root.contains(s.anchorNode)) return [];
  const range = s.getRangeAt(0);
  return [...root.children].filter(
    (c): c is HTMLElement => c instanceof HTMLElement && range.intersectsNode(c),
  );
}
export function setParagraphs(
  root: HTMLElement,
  change: { style?: PlanDocParagraph['style']; align?: PlanDocAlign },
) {
  const chosen = selectedParagraphs(root);
  for (const p of chosen) {
    if (change.style) p.dataset['s'] = change.style;
    if (change.align) p.dataset['a'] = change.align;
  }
  return chosen.length > 0;
}
export function caretAt(node: Node, end = false) {
  const range = document.createRange();
  range.selectNodeContents(node);
  range.collapse(!end);
  const s = window.getSelection();
  s?.removeAllRanges();
  s?.addRange(range);
}

/** The page's own text styles, from the measures the PDF is set with. */
export const RICH_CSS = `
.plan-doc{font-family:Arial,Helvetica,"Liberation Sans",sans-serif}
.plan-doc [data-rich]{display:flow-root;outline:none;counter-reset:n}
.plan-doc [data-rich]>*{white-space:pre-wrap;overflow-wrap:anywhere;position:relative;counter-reset:n;margin:0}
.plan-doc [data-rich]>[data-s=number]{counter-reset:none;counter-increment:n}
.plan-doc [data-rich]>[data-a=center]{text-align:center}
.plan-doc [data-rich]>[data-a=right]{text-align:right}
.plan-doc [data-rich]>[data-s=bullet]::before{content:"\\2022";position:absolute;left:4pt}
.plan-doc [data-rich]>[data-s=number]::before{content:counter(n) ".";position:absolute;left:4pt}
.plan-doc [data-rich]>[data-s=quote]{box-shadow:inset 6pt 0 0 var(--color-surface),inset 8pt 0 0 var(--color-border)}
.plan-doc [data-box]{padding:${PLAN_DOC_BOX_PAD}pt}
${Object.entries(PLAN_DOC_TEXT)
  .map(
    ([style, t]) =>
      `.plan-doc [data-rich]>[data-s=${style}]{font-size:${t.size}pt;line-height:${t.line}pt;padding-left:${t.indent}pt;font-weight:${t.bold ? 700 : 400}${t.bold ? ';color:var(--color-heading)' : ''}}
.plan-doc [data-box]>*+[data-s=${style}]{margin-top:${t.gap}pt}`,
  )
  .join('\n')}
`;

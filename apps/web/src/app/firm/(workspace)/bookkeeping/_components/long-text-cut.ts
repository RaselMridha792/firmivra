/** Where a long text is cut: after `sentences` sentences or `chars` characters, whichever comes
 * first, on a word boundary. `null` when the text is short enough to show whole. */
export function cutPoint(text: string, sentences = 4, chars = 420): number | null {
  let end = text.length;
  const stop = /[.!?]+["')\]]*(\s+|$)/g;
  let seen = 0;
  for (let m = stop.exec(text); m; m = stop.exec(text)) {
    seen += 1;
    if (seen === sentences) {
      end = m.index + m[0].trimEnd().length;
      break;
    }
  }
  if (end > chars) {
    const space = text.lastIndexOf(' ', chars);
    end = space > chars / 2 ? space : chars;
  }
  // Not worth a toggle for a few more words.
  return text.length - end > 40 ? end : null;
}

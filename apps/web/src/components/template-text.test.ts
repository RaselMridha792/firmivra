import { describe, expect, it } from 'vitest';
import { fitWords, toPlainText } from './template-text';

describe('toPlainText (R3-R01)', () => {
  it('keeps plain text (an SMS) as it is', () => {
    expect(toPlainText('  Hi Jamie, see you at 10:00 AM.  ')).toBe(
      'Hi Jamie, see you at 10:00 AM.',
    );
  });

  it('turns paragraphs, breaks and lists into lines', () => {
    const html =
      '<p>Hi <strong>Jamie</strong>,</p><p>Your appointment:<br>Nov 4, 2026</p><ul><li>Photo ID</li><li>W-2</li></ul>';
    expect(toPlainText(html)).toBe('Hi Jamie,\nYour appointment:\nNov 4, 2026\n• Photo ID\n• W-2');
  });

  it('decodes entities and drops script and style', () => {
    expect(
      toPlainText('<p>Tom &amp; Jerry&#39;s &lt;firm&gt;&nbsp;Inc.</p><style>p{}</style>'),
    ).toBe("Tom & Jerry's <firm> Inc.");
  });
});

describe('fitWords (Templates Review 3 M05)', () => {
  it('says when the end of a template is left out, counting its words and not its tags', () => {
    expect(fitWords('<p>Hello</p>', 5)).toEqual({ text: 'Hello', cut: false });
    expect(fitWords('<p>Hello there</p>', 5)).toEqual({ text: 'Hello', cut: true });
  });
});

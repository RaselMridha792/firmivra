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

  it('keeps the address of a link and of a button, once when the words are the address', () => {
    expect(
      toPlainText(
        '<p>See <a href="https://firm.example.test/a?x=1&amp;y=2" target="_blank"><strong>our guide</strong></a> first.</p>',
      ),
    ).toBe('See our guide: https://firm.example.test/a?x=1&y=2 first.');
    expect(
      toPlainText(
        '<p><a class="fv-button" href="https://pay.example.test">Pay Now</a><a class="fv-button" href="https://book.example.test">Book</a></p>',
      ),
    ).toBe('Pay Now: https://pay.example.test Book: https://book.example.test');
    expect(
      toPlainText(
        '<p><a href="https://firm.example.test/">firm.example.test</a>, <a href="mailto:office@firm.example.test?subject=Hi">office@firm.example.test</a>, <a href="tel:5550104000">(555) 010-4000</a></p>',
      ),
    ).toBe('firm.example.test, office@firm.example.test, (555) 010-4000');
    expect(
      toPlainText(
        '<p><a href="mailto:office@firm.example.test">Email us</a> or <a href="tel:5550104000">call</a></p>',
      ),
    ).toBe('Email us: office@firm.example.test or call: 5550104000');
  });

  it('keeps only web, mail and phone addresses, and one still to be filled', () => {
    expect(toPlainText('<p><a href="javascript:alert(1)">Open</a> <a name="x">Top</a></p>')).toBe(
      'Open Top',
    );
    expect(toPlainText('<p><a href="[Payment Link]">Pay Now</a></p>')).toBe(
      'Pay Now: [Payment Link]',
    );
  });
});

describe('fitWords (Templates Review 3 M05)', () => {
  it('says when the end of a template is left out, counting its words and not its tags', () => {
    expect(fitWords('<p>Hello</p>', 5)).toEqual({ text: 'Hello', cut: false });
    expect(fitWords('<p>Hello there</p>', 5)).toEqual({ text: 'Hello', cut: true });
  });
});

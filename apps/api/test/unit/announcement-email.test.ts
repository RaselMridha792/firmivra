import { describe, expect, it } from 'vitest';
import {
  announcementEmailHtml,
  announcementFooterHtml,
  announcementUnsubscribeUrl,
} from '../../src/communications/announcement-email.js';

const TOKEN = '0199b6a1-0000-7000-8000-000000000001.abc-def';

describe('R3-R05 announcement email', () => {
  it('links to the portal unsubscribe page with the token in the fragment', () => {
    expect(announcementUnsubscribeUrl('https://portal.example.test/', 'lvp', TOKEN)).toBe(
      `https://portal.example.test/lvp/unsubscribe#token=${encodeURIComponent(TOKEN)}`,
    );
  });

  it('escapes the firm name and the link in the footer', () => {
    const footer = announcementFooterHtml('Sample & <Co>', 'https://x.test/a"b');
    expect(footer).toContain('Sample &amp; &lt;Co&gt;');
    expect(footer).toContain('href="https://x.test/a&quot;b"');
    expect(footer).toContain('Unsubscribe from announcement emails');
    expect(footer).toContain('Important notices about your account will still reach you.');
  });

  it('puts the footer after the announcement', () => {
    const html = announcementEmailHtml('<p>News</p>', 'Sample Firm', 'https://x.test/u');
    expect(html.startsWith('<p>News</p><hr>')).toBe(true);
  });
});

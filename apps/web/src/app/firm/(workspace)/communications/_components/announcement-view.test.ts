import { describe, expect, it } from 'vitest';
import { announcementHtml, reachText } from './announcement-view';

describe('R3-R05 announcement previews', () => {
  it('the portal shows the content alone; the email adds the unsubscribe footer', () => {
    expect(announcementHtml('portal', '<p>News</p>', 'Sample Firm')).toBe('<p>News</p>');
    const email = announcementHtml('email', '<p>News</p>', 'Sample Firm');
    expect(email.startsWith('<p>News</p><hr>')).toBe(true);
    expect(email).toContain('Unsubscribe from announcement emails');
    expect(email).toContain('from Sample Firm by email');
  });

  it('counts the portal and email reach, and says nothing without it', () => {
    expect(reachText({ portal: 3, email: 2 })).toBe('In the portal: 3 · By email: 2');
    expect(reachText(null)).toBeNull();
    expect(reachText(undefined)).toBeNull();
  });
});

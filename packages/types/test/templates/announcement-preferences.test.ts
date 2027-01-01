import { describe, expect, it } from 'vitest';
import {
  announcementEmailHtml,
  MyAnnouncementPreferences,
  UpdateMyAnnouncementPreferences,
} from '../../src/index.js';

describe('R3-R05 announcement preference and email', () => {
  it('takes one on/off switch and nothing else', () => {
    expect(UpdateMyAnnouncementPreferences.parse({ announcements: false })).toEqual({
      announcements: false,
    });
    expect(UpdateMyAnnouncementPreferences.safeParse({ announcements: 'no' }).success).toBe(false);
    expect(
      UpdateMyAnnouncementPreferences.safeParse({ announcements: true, clientId: 'x' }).success,
    ).toBe(false);
    expect(MyAnnouncementPreferences.parse({ announcements: true })).toEqual({
      announcements: true,
    });
  });

  it('ends an emailed announcement with the escaped unsubscribe footer', () => {
    const html = announcementEmailHtml('<p>News</p>', 'A & B', 'https://x.test/u?a=1&b=2');
    expect(html.startsWith('<p>News</p><hr>')).toBe(true);
    expect(html).toContain('from A &amp; B by email');
    expect(html).toContain('href="https://x.test/u?a=1&amp;b=2"');
  });
});

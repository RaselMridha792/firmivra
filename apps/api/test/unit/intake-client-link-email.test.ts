// Unit: Intake Forms Review 3, R2-19b/21. A client's request email (intake.sent, intake.reminder)
// with its no-login secure link has two separate ways in: "Fill Out This Form" to the link and
// "Complete in My Client Portal" to the form in the portal. Without a link it stays as it was.
import { describe, expect, it } from 'vitest';
import { FIRMIVRA_BRANDING, type Branding } from '../../src/notify/branding.js';
import {
  INTAKE_PORTAL_ACTION,
  INTAKE_SECURE_LINK_ACTION,
  render,
  type RenderedEmail,
} from '../../src/notify/templates.js';

const PORTAL = 'https://portal.example.test';
const firm: Branding = { ...FIRMIVRA_BRANDING, name: 'Sample Tax Co (fake)', isFirm: true };
const options = { linkOrigins: [PORTAL] };
const portalLink = `${PORTAL}/sample/intake/0b6f3c2e-8a1d-4f5e-9c7b-2d4e6f8a0b1c`;
const secureLink = `${PORTAL}/sample/form#token=${'a'.repeat(43)}`;
const base = {
  name: 'Pat Sample',
  formTitle: 'Annual Tax Intake',
  link: portalLink,
  subject: null,
  message: null,
  dueOn: null,
  expiresAt: null,
};

const email = (template: 'intake.sent' | 'intake.reminder', data: object) =>
  render(template, { ...base, ...data }, firm, options) as RenderedEmail;

describe('a client request email with its secure link', () => {
  for (const template of ['intake.sent', 'intake.reminder'] as const) {
    it(`${template}: a "Fill Out This Form" button to the link and a separate portal button`, () => {
      const out = email(template, {
        secureLink,
        secureLinkExpiresAt: new Date('2027-01-15T17:00:00Z'),
      });
      expect(out.html).toContain(INTAKE_SECURE_LINK_ACTION);
      expect(out.html).toContain(INTAKE_PORTAL_ACTION);
      // Two buttons, each to its own place.
      expect(out.html).toContain(`href="${secureLink}"`);
      expect(out.html).toContain(`href="${portalLink}"`);
      expect(out.html.indexOf(INTAKE_SECURE_LINK_ACTION)).toBeLessThan(
        out.html.indexOf(INTAKE_PORTAL_ACTION),
      );
      expect(out.text).toContain(secureLink);
      expect(out.text).toContain(portalLink);
      expect(out.text).toContain('Opening it sends nothing');
      expect(out.text).toContain('January 15, 2027');
      expect(out.html).not.toContain('Open my form');
    });

    it(`${template}: without a link, only the portal button, as before`, () => {
      const out = email(template, {});
      expect(out.html).toContain('Open my form');
      expect(out.html).not.toContain(INTAKE_SECURE_LINK_ACTION);
      expect(out.html).not.toContain(INTAKE_PORTAL_ACTION);
    });
  }

  it('refuses a secure link to anywhere but the portal', () => {
    expect(() =>
      email('intake.sent', {
        secureLink: 'https://evil.example.test/form#token=x',
        secureLinkExpiresAt: new Date('2027-01-15T17:00:00Z'),
      }),
    ).toThrow();
  });
});

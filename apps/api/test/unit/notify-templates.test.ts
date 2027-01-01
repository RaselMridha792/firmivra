import { describe, expect, it } from 'vitest';
import { type Branding, FIRMIVRA_BRANDING } from '../../src/notify/branding.js';
import {
  ALWAYS_SENT,
  type NotifyTemplate,
  TEMPLATE_CHANNEL,
  TEMPLATE_SENDER,
} from '../../src/notify/notify.types.js';
import {
  NotifyTemplateError,
  type RenderOptions,
  type RenderedEmail,
  escapeHtml,
  render as renderWithout,
} from '../../src/notify/templates.js';
import { FIRM_NAME, LINK_ORIGINS, SAMPLE_DATA } from './notify-fixtures.js';

const firm: Branding = {
  name: FIRM_NAME,
  primaryColor: '#1F3A6B',
  accentColor: '#C9A227',
  logoUrl: null,
  timeZone: 'America/New_York',
  isFirm: true,
};
const templates = Object.keys(TEMPLATE_CHANNEL) as NotifyTemplate[];
/** render with the sites' origins, as SendingNotifyService passes them from config. */
const render: typeof renderWithout = (t, data, branding, options: RenderOptions = {}) =>
  renderWithout(t, data, branding, { linkOrigins: LINK_ORIGINS, ...options });
/** Firmivra's own templates (firm applications, Super Admin messages) in its branding. */
const brandingOf = (t: NotifyTemplate) =>
  TEMPLATE_SENDER[t] === 'platform' ? FIRMIVRA_BRANDING : firm;
const email = <T extends NotifyTemplate>(t: T, data = SAMPLE_DATA[t], options = {}) =>
  render(t, data, brandingOf(t), options) as RenderedEmail;

describe('templates', () => {
  it.each(templates)('%s renders synthetic data with no undefined and no raw markup', (t) => {
    const out = render(t, SAMPLE_DATA[t], brandingOf(t));
    expect(out.channel).toBe(TEMPLATE_CHANNEL[t]);
    const all = JSON.stringify(out);
    for (const bad of ['undefined', 'null', 'NaN', '[object Object]', 'Invalid Date']) {
      expect(all).not.toContain(bad);
    }
    if (out.channel === 'sms') {
      expect(out.text).toContain(TEMPLATE_SENDER[t] === 'platform' ? 'Firmivra' : FIRM_NAME);
      if (t === 'client.signup-sms-code') {
        expect(out.text).toBe(`482913 is your ${FIRM_NAME} verification code. Never share it.`);
      }
      if (t === 'staff.phone-code') {
        expect(out.text).toBe(
          `482913 is your ${FIRM_NAME} code to verify your mobile number. Never share it.`,
        );
      }
      return;
    }
    expect(out.subject).not.toMatch(/[\r\n]/);
    expect(out.text.length).toBeGreaterThan(40);
    // Every value is escaped in the HTML: names and messages never become markup.
    expect(out.html).not.toContain('<Tax>');
    expect(out.html).not.toContain('<b>your</b>');
    expect(out.html).not.toContain('"Co"');
  });

  it('puts the firm in client emails and Firmivra in platform emails', () => {
    const invoice = email('invoice.sent');
    expect(invoice.subject).toBe(`New invoice from ${FIRM_NAME}`);
    expect(invoice.html).toContain(escapeHtml(FIRM_NAME));
    expect(invoice.html).toContain('background:#1F3A6B');
    expect(invoice.text).toContain(`Sent by ${FIRM_NAME} through Firmivra.`);
    expect(invoice.fromName).toBe(FIRM_NAME);
    const app = email('firm-application.received');
    expect(app.html).toContain(`background:${FIRMIVRA_BRANDING.primaryColor}`);
    expect(app.text).toContain('Sent by Firmivra.');
    // "Turn off emails like this" only where a preference can switch it off (step 5): a message
    // to someone with an account (canOptOut), never an ALWAYS_SENT one or a bare address.
    for (const t of templates) {
      const out = JSON.stringify(render(t, SAMPLE_DATA[t], brandingOf(t), { canOptOut: true }));
      if (ALWAYS_SENT.has(t)) expect(out).not.toContain('notification settings');
      else if (TEMPLATE_CHANNEL[t] === 'sms')
        expect(out).toContain('Turn off texts like this in your notification settings.');
      else expect(out).toContain('turn off emails like this in your notification settings');
      expect(JSON.stringify(render(t, SAMPLE_DATA[t], brandingOf(t)))).not.toContain(
        'notification settings',
      );
    }
  });

  it('names the firm the branding was loaded for, never a firm name from the data', () => {
    const data = { ...SAMPLE_DATA['invoice.sent'], firmName: 'Other Synthetic Firm' };
    const out = email('invoice.sent', data);
    expect(JSON.stringify(out)).not.toContain('Other Synthetic Firm');
    expect(out.subject).toBe(`New invoice from ${FIRM_NAME}`);
    const sms = render('client.signup-sms-code', { code: '482913', firmName: 'Other' }, firm);
    expect(sms).toMatchObject({ text: expect.stringContaining(FIRM_NAME) as string });
  });

  it("refuses a firm's template in Firmivra's branding and the other way round", () => {
    expect(() => render('invoice.sent', SAMPLE_DATA['invoice.sent'], FIRMIVRA_BRANDING)).toThrow(
      NotifyTemplateError,
    );
    const approved = SAMPLE_DATA['firm-application.approved'];
    expect(() => render('firm-application.approved', approved, firm)).toThrow(
      "Firmivra's own message",
    );
  });

  it('drops bidi and zero-width characters from the firm name everywhere it shows', () => {
    const spoof = { ...firm, name: 'Sample Tax \u202Emoc.elpmaxe\u200B' };
    const out = render('invoice.sent', SAMPLE_DATA['invoice.sent'], spoof) as RenderedEmail;
    expect(out.fromName).toBe('Sample Tax moc.elpmaxe');
    expect(JSON.stringify(out)).not.toMatch(/[\u202E\u200B]/);
  });

  it('escapes links, keeps the activation fragment and writes dates plainly', () => {
    const doc = email('document.requested');
    expect(doc.html).toContain('href="https://portal.example.test/sample/documents?a=1&amp;b=2"');
    expect(doc.text).toContain('Please upload it by November 1, 2026.');
    const invite = email('staff.invite');
    expect(invite.text).toContain('https://app.example.test/activate#token=synthetic-token');
    expect(invite.text).toContain('until Thursday, October 15, 2026 at 9:00 AM EDT');
    expect(email('appointment.booked').text).toContain(
      'When: Tuesday, October 20, 2026 at 9:30 AM CDT',
    );
  });

  it("Review 2 (B7, B9): an appointment notice carries the firm's own words and the instructions, else the standard wording", () => {
    const plain = email('appointment.reminder');
    expect(plain.text).toContain('This is a reminder of your appointment with');
    expect(plain.text).not.toContain('Instructions:');
    const own = email('appointment.reminder', {
      ...SAMPLE_DATA['appointment.reminder'],
      message: 'Fake: please bring your 1099s.',
      instructions: 'Fake: park in the back lot.',
    });
    expect(own.text).toContain('This is a reminder of your appointment with');
    expect(own.text).toContain('Fake: please bring your 1099s.');
    expect(own.text).toContain('Instructions: Fake: park in the back lot.');
    const confirmed = email('appointment.booked', {
      ...SAMPLE_DATA['appointment.booked'],
      message: 'Fake: we look forward to seeing you.',
    });
    expect(confirmed.text).toContain('Fake: we look forward to seeing you.');
  });

  it("A7: a Text reminder names the firm, the time and the portal link, with the reminder's note and the instructions shown in texts, kept short", () => {
    const sms = (data: Partial<(typeof SAMPLE_DATA)['appointment.reminder-sms']> = {}) => {
      const out = render(
        'appointment.reminder-sms',
        { ...SAMPLE_DATA['appointment.reminder-sms'], ...data },
        firm,
      );
      if (out.channel !== 'sms') throw new Error('not a text');
      return out.text;
    };
    expect(sms()).toBe(
      `${FIRM_NAME}: reminder of your Tax review on Tuesday, October 20, 2026 at 9:30 AM CDT. Fake: bring your W-2. Details: https://portal.example.test/sample/documents?a=1&b=2`,
    );
    expect(sms({ message: null })).not.toContain('Fake');
    const long = sms({ instructions: `Fake: ${'x'.repeat(500)}\nsecond line` });
    expect(long).toContain('Instructions: Fake: xxx');
    expect(long).toContain('…');
    expect(long).not.toContain('\n');
    expect(long.length).toBeLessThan(800);
  });

  it('Review 2 (row 8): a notice asks the client to confirm only while the firm waits for it', () => {
    const ask = 'Please confirm this appointment in your client portal.';
    expect(email('appointment.booked').text).not.toContain(ask);
    for (const template of ['appointment.booked', 'appointment.reminder'] as const) {
      const waiting = email(template, { ...SAMPLE_DATA[template], confirmAsk: true });
      expect(waiting.text).toContain(ask);
      const done = email(template, { ...SAMPLE_DATA[template], confirmAsk: false });
      expect(done.text).not.toContain(ask);
    }
  });

  it("P4-1: a lead's appointment email has no portal link and never asks to confirm in a portal", () => {
    for (const template of ['appointment.lead-booked', 'appointment.lead-reminder'] as const) {
      const out = email(template, { ...SAMPLE_DATA[template], message: 'Fake: bring the W-2.' });
      expect(out.text).toContain('When: Tuesday, October 20, 2026 at 9:30 AM CDT');
      expect(out.text).toContain('Fake: bring the W-2.');
      expect(out.text).not.toContain('View appointment');
      expect(out.text).not.toContain('client portal');
      expect(JSON.stringify(out)).not.toContain('portal.example.test');
    }
    expect(email('appointment.lead-booked').text).toContain('is booked.');
    expect(email('appointment.lead-reminder').text).toContain('This is a reminder');
  });

  it('q18: a declined client sign-up carries no reason; a declined firm application does', () => {
    const data = { ...SAMPLE_DATA['client.signup-declined'], reason: 'Synthetic private reason' };
    expect(JSON.stringify(email('client.signup-declined', data))).not.toContain('Synthetic');
    expect(email('firm-application.declined').text).toContain('> Not an accounting firm.');
  });

  it('asks for a reply only when the email has a Reply-To', () => {
    const plain = email('firm-application.info-requested');
    const reply = email('firm-application.info-requested', undefined, { canReply: true });
    expect(plain.text).not.toContain('Reply to this email');
    expect(reply.text).toContain('Reply to this email');
    expect(reply.html).toContain('&lt;b&gt;your&lt;/b&gt; license number.<br>Thanks.');
  });

  it('refuses data a template cannot use, naming the field only', () => {
    const bad = (t: NotifyTemplate, data: object) => () => render(t, data as never, firm);
    const invite = { ...SAMPLE_DATA['staff.invite'], link: 'javascript:alert(1)' };
    expect(bad('staff.invite', invite)).toThrow(NotifyTemplateError);
    const blank = { ...SAMPLE_DATA['invoice.sent'], invoiceNumber: ' ' };
    expect(bad('invoice.sent', blank)).toThrow('Template data needs invoiceNumber');
    const due = { ...SAMPLE_DATA['document.requested'], dueOn: '2026-02-30' };
    expect(bad('document.requested', due)).toThrow('dueOn');
    expect(bad('client.signup-email-code', { code: '12 34' })).toThrow('Invalid code');
    expect(bad('no.such' as NotifyTemplate, {})).toThrow('Unknown template');
  });

  it('falls back to safe colours and shows a logo only from https', () => {
    const odd = render('invoice.sent', SAMPLE_DATA['invoice.sent'], {
      ...firm,
      primaryColor: 'red;background:url(x)',
      logoUrl: 'http://cdn.example.test/logo.png',
    }) as RenderedEmail;
    expect(odd.html).not.toContain('url(x)');
    expect(odd.html).not.toContain('<img');
    const logo = render('invoice.sent', SAMPLE_DATA['invoice.sent'], {
      ...firm,
      logoUrl: 'https://cdn.example.test/logo.png?a=1&b=2',
    }) as RenderedEmail;
    expect(logo.html).toContain('<img src="https://cdn.example.test/logo.png?a=1&amp;b=2"');
  });
});

describe('firm-application.received', () => {
  it('is fixed text: nothing the applicant submitted can reach the unverified address', () => {
    const probe = {
      name: 'Your account is locked. Restore it at https://evil.example.test/restore',
      legalName: 'Probe <b>Corp</b> https://evil.example.test/',
      fullName: 'Probe Person',
      message: 'Probe message',
    };
    const plain = email('firm-application.received', {});
    const probed = email('firm-application.received', probe as never);
    // The same email whatever the data holds: no value of it is read.
    expect(probed).toEqual(plain);
    const all = JSON.stringify(probed);
    for (const value of ['evil', 'locked', 'Probe', 'Restore']) expect(all).not.toContain(value);
    expect(plain.text).toContain(
      "Thank you, we received your application. We review every application and we'll be in touch by email.",
    );
  });

  it('the later firm-application emails keep the names (a Super Admin has read the form)', () => {
    expect(email('firm-application.declined').text).toContain('Hi Jordan Sample,');
    expect(email('firm-application.approved').text).toContain('Sample Tax Partners LLC');
  });
});

describe('links', () => {
  const invite = (value: string, options: RenderOptions = {}) =>
    render('staff.invite', { ...SAMPLE_DATA['staff.invite'], link: value }, firm, options);
  const linkOf = (value: string) => {
    const out = invite(value) as RenderedEmail;
    return /Accept the invitation:\n(\S+)/.exec(out.text)?.[1];
  };

  it('accepts a link on each site, returned in its normalised form', () => {
    expect(linkOf('https://app.example.test/activate#token=synthetic-token')).toBe(
      'https://app.example.test/activate#token=synthetic-token',
    );
    expect(linkOf('https://portal.example.test/sample/sign-in')).toBe(
      'https://portal.example.test/sample/sign-in',
    );
    expect(linkOf('https://admin.example.test/applications')).toBe(
      'https://admin.example.test/applications',
    );
    expect(linkOf('https://APP.example.test:443/a/../activate')).toBe(
      'https://app.example.test/activate',
    );
  });

  it.each([
    ['a lookalike host (suffix)', 'https://app.example.test.evil.test/activate'],
    ['a lookalike host (dash)', 'https://app-example.test/activate'],
    ['a lookalike host (trailing dot)', 'https://app.example.test./activate'],
    ['the site in the path', 'https://evil.test/app.example.test/activate'],
    ['another port', 'https://app.example.test:8443/activate'],
    ['userinfo before another host', 'https://app.example.test@evil.test/activate'],
    ['userinfo on the site', 'https://good@app.example.test/activate'],
    ['a user and password on the site', 'https://user:secret@portal.example.test/sample'],
    ['http for an https site', 'http://app.example.test/activate'],
    ['javascript:', 'javascript:alert(1)'],
    ['data:', 'data:text/html,<script>alert(1)</script>'],
    ['protocol-relative', '//app.example.test/activate'],
    ['a relative path', '/activate'],
    ['a leading NUL', '\u0000https://app.example.test/activate'],
    ['a leading control character', '\u001fhttps://app.example.test/activate'],
    ['a leading space', ' https://app.example.test/activate'],
    ['an embedded control character', 'https://app.example.test/act\u0007ivate'],
    ['an embedded tab', 'https://app.example.test/act\tivate'],
    ['an embedded line break', 'https://app.example.test/activate\r\nBcc: x'],
    ['an embedded bidi override', 'https://app.example.test/‮etavitca'],
    ['an embedded zero-width space', 'https://app.example.test/​activate'],
  ])('refuses %s', (_label, value) => {
    expect(() => invite(value)).toThrow(NotifyTemplateError);
    expect(() => invite(value)).toThrow('Template data needs link as a link to a Firmivra site');
  });

  it('refuses every link when no site origins are given', () => {
    const good = 'https://app.example.test/activate#token=synthetic-token';
    expect(() => invite(good, { linkOrigins: [] })).toThrow(NotifyTemplateError);
    expect(() => renderWithout('staff.invite', SAMPLE_DATA['staff.invite'], firm)).toThrow(
      'a link to a Firmivra site',
    );
  });

  it('takes http only when config gave an http site (development and test)', () => {
    const local = { linkOrigins: ['http://app.localhost:3000'] };
    const out = invite('http://app.localhost:3000/activate#token=t', local) as RenderedEmail;
    expect(out.text).toContain('http://app.localhost:3000/activate#token=t');
    expect(() => invite('https://app.localhost:3000/activate', local)).toThrow(NotifyTemplateError);
  });
});

describe('Begin Online and leads', () => {
  const probe = {
    name: 'Your account is locked. Restore it at https://evil.example.test/restore',
    firstName: 'Probe <b>Person</b>',
    email: 'probe@evil.example.test',
    message: 'Probe message',
  };

  it('the two visitor emails read nothing the visitor typed', () => {
    for (const t of ['begin-online.resume-link', 'lead.confirmation'] as const) {
      const plain = email(t);
      const probed = email(t, { ...SAMPLE_DATA[t], ...probe } as never);
      expect(probed).toEqual(plain);
      const all = JSON.stringify(probed);
      for (const value of ['evil', 'locked', 'Probe', 'Restore']) expect(all).not.toContain(value);
    }
  });

  it('R10: an invoice email with its own link views or pays with it, and signs in apart', () => {
    for (const t of ['invoice.sent', 'invoice.reminder', 'invoice.overdue'] as const) {
      const portalOnly = email(t);
      expect(portalOnly.text).toContain('Sign in to the client portal to see and pay it.');
      expect(portalOnly.html).not.toContain('View or Pay Invoice');
      const secureLink = SAMPLE_DATA[t].link.replace(
        /^(https?:\/\/[^/]+).*$/,
        '$1/sample/pay#token=x',
      );
      const out = email(t, {
        ...SAMPLE_DATA[t],
        secureLink,
        secureLinkExpiresAt: new Date('2027-01-26T15:00:00Z'),
      });
      expect(out.html).toContain('/sample/pay#token=x');
      expect(out.html).toContain('View or Pay Invoice');
      expect(out.html).toContain('Sign In to Client Portal');
      expect(out.text).toContain('no sign-in needed');
      expect(out.text).toContain('works until');
      expect(out.text).not.toContain('Sign in to the client portal to see and pay it.');
    }
  });

  it('the resume link keeps its #token= fragment', () => {
    const out = email('begin-online.resume-link');
    expect(out.html).toContain('/sample/begin/resume#token=synthetic-token');
    expect(out.text).toContain('/sample/begin/resume#token=synthetic-token');
  });

  it('escapes markup in a name and a service name', () => {
    const invite = email('client.portal-invite', {
      ...SAMPLE_DATA['client.portal-invite'],
      name: 'Robin <script>x</script>',
    });
    expect(invite.html).not.toContain('<script>');
    expect(invite.html).toContain('&lt;script&gt;');
    const received = email('lead.received', {
      ...SAMPLE_DATA['lead.received'],
      serviceName: 'Tax <img src=x>',
    });
    expect(received.html).not.toContain('<img src=x>');
    expect(received.html).toContain('&lt;img src=x&gt;');
  });
});

describe('intake.received', () => {
  it('thanks the sender with the form and the firm, and carries no answer', () => {
    const got = email('intake.received');
    expect(got.subject).toMatch(/ received your form$/);
    expect(got.text).toContain('Personal Tax Intake Form');
    expect(got.text).toContain('This email has none of your answers.');
    const probed = email('intake.received', {
      ...SAMPLE_DATA['intake.received'],
      answers: 'Secret probe answer',
    } as never);
    expect(probed).toEqual(got);
  });
});

describe('intake.submitted-notice', () => {
  it('names the form and the firm, links to the workspace, and carries nothing a client wrote', () => {
    const notice = email('intake.submitted-notice');
    expect(notice.subject).toBe('Intake form submitted: Personal Tax Intake Form');
    expect(notice.text).toContain('Personal Tax Intake Form');
    expect(notice.text).toContain('https://app.example.test/intake-forms');
    expect(notice.text).toContain('this email has none of them');
    const probed = email('intake.submitted-notice', {
      ...SAMPLE_DATA['intake.submitted-notice'],
      answers: 'Secret probe answer',
    } as never);
    expect(probed).toEqual(notice);
    const escaped = email('intake.submitted-notice', {
      ...SAMPLE_DATA['intake.submitted-notice'],
      formTitle: 'Tax <img src=x>',
    });
    expect(escaped.html).not.toContain('<img src=x>');
  });

  it('names only the client, never an answer or a file (Intake guide A SH-05.1 to SH-05.3)', () => {
    const named = email('intake.submitted-notice', {
      ...SAMPLE_DATA['intake.submitted-notice'],
      clientName: 'Sample Client',
    });
    expect(named.subject).toBe(
      'Intake form submitted: Personal Tax Intake Form from Sample Client',
    );
    expect(named.text).toContain('Sample Client submitted Personal Tax Intake Form');
    // One link only: the signed-in workspace.
    expect(named.text.match(/https?:\/\/\S+/g)?.filter((l) => !l.includes('unsubscribe'))).toEqual([
      'https://app.example.test/intake-forms',
    ]);
    const probed = email('intake.submitted-notice', {
      ...SAMPLE_DATA['intake.submitted-notice'],
      clientName: 'Sample Client',
      ssn: '123-45-6789',
      fileName: 'w2.pdf',
      income: 5_000_000,
    } as never);
    expect(probed).toEqual(named);
  });
});

describe('lead.received', () => {
  it('names only the client, never an answer or a file (Intake guide A SH-05.1 to SH-05.3)', () => {
    const plain = email('lead.received');
    expect(plain.subject).toBe('New Begin Online request: Annual Tax');
    const named = email('lead.received', {
      ...SAMPLE_DATA['lead.received'],
      clientName: 'Sample Client',
    });
    expect(named.subject).toBe('New Begin Online request: Annual Tax from Sample Client');
    expect(named.text).toContain('Sample Client sent');
    expect(named.text).toContain('this email has none of them');
    expect(named.text.match(/https?:\/\/\S+/g)?.filter((l) => !l.includes('unsubscribe'))).toEqual([
      'https://app.example.test/leads/1',
    ]);
    const probed = email('lead.received', {
      ...SAMPLE_DATA['lead.received'],
      clientName: 'Sample Client',
      ssn: '123-45-6789',
      fileName: 'w2.pdf',
    } as never);
    expect(probed).toEqual(named);
  });
});

describe('message.received', () => {
  it('never carries the message text, only the name and the link', () => {
    const plain = email('message.received');
    const probed = email('message.received', {
      ...SAMPLE_DATA['message.received'],
      text: 'Secret probe body',
      body: 'Secret probe body',
    } as never);
    expect(probed).toEqual(plain);
    expect(JSON.stringify(probed)).not.toContain('Secret probe');
    expect(plain.subject).toBe(`New message in ${FIRM_NAME}'s portal`);
    expect(plain.text).toContain('https://portal.example.test/sample/messages');
  });

  it('Review 2 (Messaging): the text only when the message was sent with it; documents as a count', () => {
    const chosen = email('message.received', {
      ...SAMPLE_DATA['message.received'],
      includesBody: true,
      body: 'Your organizer is ready (fake).',
      documents: 2,
    });
    expect(chosen.text).toContain('Your organizer is ready (fake).');
    expect(chosen.text).toContain('It has 2 documents. Sign in to your portal to view them.');
    expect(chosen.text).toContain('https://portal.example.test/sample/messages');
    // A count, never a file name or a file.
    const one = email('message.received', { ...SAMPLE_DATA['message.received'], documents: 1 });
    expect(one.text).toContain('It has 1 document. Sign in to your portal to view it.');
    expect(one.text).not.toContain('organizer');
  });

  it('Review 3 F05: names the protected PDFs and the files that stay in the portal', () => {
    const sent = email('message.received', {
      ...SAMPLE_DATA['message.received'],
      documents: 3,
      attachedPdfs: 2,
      notAttached: 1,
    });
    expect(sent.text).toContain(
      `2 PDFs are attached, protected with the password ${FIRM_NAME} gives you separately (by phone or text, never by email).`,
    );
    expect(sent.text).toContain('1 file could not be attached: open it in your portal.');
    // Without documents, the counts alone never show.
    const none = email('message.received', {
      ...SAMPLE_DATA['message.received'],
      attachedPdfs: 1,
      notAttached: 2,
    });
    expect(none.text).not.toContain('attached');
  });
});

describe("Templates Review 3 M02: an action's email in the firm's own words", () => {
  const words = {
    subject: 'Welcome aboard\nBcc: someone@example.test',
    text: 'Hello Robin,\nWelcome <script>alert(1)</script>\n\nSee you soon.',
  };
  it.each([
    ['client.portal-invitation', 'link'],
    ['client.signup-approved', 'signInLink'],
    ['client.signup-declined', null],
  ] as const)('%s takes the words as plain text and keeps its own link', (t, link) => {
    const out = email(t, { ...SAMPLE_DATA[t], words } as never);
    expect(out.subject).toBe('Welcome aboard Bcc: someone@example.test');
    expect(out.html).toContain('See you soon.');
    expect(out.html).not.toContain('<script>');
    expect(out.text).toContain('Hello Robin,\nWelcome');
    if (link)
      expect(out.text).toContain((SAMPLE_DATA[t] as unknown as Record<string, string>)[link]);
    // Without words (or with empty ones) the standard email is unchanged.
    expect(email(t, { ...SAMPLE_DATA[t], words: { subject: ' ', text: '' } } as never)).toEqual(
      email(t),
    );
  });
});

describe("Templates Review 3 M17: a scheduled report's email with the firm's own message", () => {
  const data = SAMPLE_DATA['report.scheduled'];

  it('shows it above the link, as plain text; without one the email is the standard one', () => {
    const standard = email('report.scheduled', data);
    const own = email('report.scheduled', {
      ...data,
      message: 'Hello team,\n\nRead <b>this</b> first.',
    });
    expect(own.subject).toBe(standard.subject);
    expect(own.html).toContain('Read &lt;b&gt;this&lt;/b&gt; first.');
    expect(own.html.indexOf('first.')).toBeLessThan(own.html.indexOf(data.link));
    expect(own.text).toContain('Hello team,');
    expect(email('report.scheduled', { ...data, message: '  ' }).html).toBe(standard.html);
  });
});

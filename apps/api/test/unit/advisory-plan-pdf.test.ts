import { describe, expect, it } from 'vitest';
import {
  clientContent,
  type KeptPlan,
  planFileName,
  renderPlanPdf,
  statusText,
} from '../../src/advisory/plan-pdf.js';
import { pdfPages } from '../plan-pdf-text.js';

const kept: KeptPlan = {
  planName: 'Growth Plan 2027',
  targetYear: 2027,
  profile: { businessName: 'Sample Bakery (fake)' },
  strategy: {
    summary: 'Open a second shop (fake).',
    areas: [
      { area: 'EXPANSION', objective: 'A second shop (fake)', notes: 'Internal note (fake)' },
    ],
  },
  goals: [
    {
      title: 'Sign a lease (fake)',
      area: 'BUSINESS_SETUP',
      targetDate: '2027-03-01',
      status: 'PLANNING',
    },
  ],
  recommendations: [
    {
      title: 'Shown (fake)',
      rationale: 'Spreads the cost (fake).',
      impactLabel: '+10% Revenue',
      status: 'PROPOSED',
      clientVisible: true,
    },
    {
      title: 'Hidden (fake)',
      rationale: null,
      impactLabel: null,
      status: 'PROPOSED',
      clientVisible: false,
    },
  ],
  workstreams: [
    { serviceName: 'Business Planning (fake)', status: 'IN_PROGRESS' },
    { serviceName: 'Declined (fake)', status: 'DECLINED' },
  ],
  disclaimer: 'Advisory tools, not guarantees (fake).',
};

describe('BA-07 plan PDF', () => {
  it('keeps the client’s words only: no area notes, hidden recommendations or declined services', () => {
    const c = clientContent(kept);
    expect(c.focusAreas).toEqual([{ area: 'EXPANSION', objective: 'A second shop (fake)' }]);
    expect(c.recommendations.map((r) => r.title)).toEqual(['Shown (fake)']);
    expect(c.services.map((s) => s.name)).toEqual(['Business Planning (fake)']);
    expect(clientContent({}).name).toBe('Business plan');
  });

  it('prints the plan, its version and the approval of exactly that version', async () => {
    const bytes = await renderPlanPdf({
      firmName: 'Sample Firm (fake)',
      content: clientContent(kept),
      version: 2,
      deliveredOn: '2027-01-05',
      approvedOn: '2027-01-06',
    });
    const text = (await pdfPages(bytes)).join(' ');
    for (const words of [
      'Sample Firm (fake)',
      'Growth Plan 2027',
      'Version 2',
      'Approved by the client on 2027-01-06.',
      'Open a second shop (fake).',
      'Expansion',
      'Sign a lease (fake)',
      'Business Setup · Target 2027-03-01',
      'Estimated impact: +10% Revenue',
      'Business Planning (fake)',
      'In Progress',
      'Advisory tools, not guarantees (fake).',
    ])
      expect(text).toContain(words);
    expect(text).not.toContain('Internal note');
    expect(text).not.toContain('Hidden (fake)');
  });

  it('says when a version was not approved or not delivered, and runs onto more pages', async () => {
    const many: KeptPlan = {
      ...kept,
      goals: Array.from({ length: 80 }, (_, i) => ({
        title: `Goal ${i + 1} (fake)`,
        area: null,
        targetDate: null,
        status: 'PLANNING',
      })),
    };
    const pages = await pdfPages(
      await renderPlanPdf({
        firmName: 'Sample Firm (fake)',
        content: clientContent(many),
        version: 1,
        deliveredOn: null,
        approvedOn: null,
      }),
    );
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[0]).toContain('Not delivered to the client yet.');
    expect(pages.join(' ')).toContain('Goal 80 (fake)');
  });

  it('names the file and the statuses plainly', () => {
    expect(planFileName('Growth Plan 2027!', 2)).toBe('growth-plan-2027-v2');
    expect(planFileName('***', 1)).toBe('business-plan-v1');
    expect(statusText('AWAITING_CLIENT')).toBe('Awaiting Client');
  });
});

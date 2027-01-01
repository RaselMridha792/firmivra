import { describe, expect, it } from 'vitest';
import { requestListBody, SETUP_ROUTE } from './request-list-lines';

describe('R3-R06 request list set up in Templates', () => {
  it('makes a firm list from one document per line', () => {
    expect(
      requestListBody(' Annual tax ', 'W-2\n\n 1099-INT \nPrior year return (optional)'),
    ).toEqual({
      name: 'Annual tax',
      owner: 'FIRM',
      items: [
        { title: 'W-2', required: true },
        { title: '1099-INT', required: true },
        { title: 'Prior year return', required: false },
      ],
    });
  });

  it('needs a name and at least one document', () => {
    expect(requestListBody('', 'W-2')).toBeNull();
    expect(requestListBody('Annual tax', ' \n ')).toBeNull();
    expect(requestListBody('Annual tax', '(optional)')).toBeNull();
  });

  it('keeps within the API limits', () => {
    const body = requestListBody(
      'x'.repeat(150),
      Array.from({ length: 120 }, (_, i) => `Doc ${i}`).join('\n'),
    );
    expect(body!.name).toHaveLength(100);
    expect(body!.items).toHaveLength(100);
  });

  it('sends task and intake set-up to their own pages', () => {
    expect(SETUP_ROUTE.TASK.href).toBe('/tasks/templates/new');
    expect(SETUP_ROUTE.INTAKE_ORGANIZER.href).toBe('/intake-forms/templates');
  });
});

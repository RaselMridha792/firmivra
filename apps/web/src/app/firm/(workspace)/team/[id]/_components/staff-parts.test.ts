import { describe, expect, it } from 'vitest';
import { ASKED_WHEN_CHANGED, sameAsBefore } from './staff-parts';

// Staff Review 3 R05 (live check): a missing job title or department stops Save Changes only
// when the save changes that field.
describe('sameAsBefore', () => {
  const empty = { jobTitle: '', departmentIds: [] as string[], phone: null as string | null };

  it('leaves out the job title and department nobody touched', () => {
    const untouched = sameAsBefore({ ...empty, phone: '+12025550101' }, empty, ASKED_WHEN_CHANGED);
    expect([...untouched].sort()).toEqual(['departmentIds', 'jobTitle']);
  });

  it('asks for a job title or a department that this save takes away', () => {
    const before = { ...empty, jobTitle: 'Fake Preparer', departmentIds: ['d1', 'd2'] };
    expect(
      sameAsBefore({ ...before, jobTitle: '' }, before, ASKED_WHEN_CHANGED).has('jobTitle'),
    ).toBe(false);
    expect(
      sameAsBefore({ ...before, departmentIds: [] }, before, ASKED_WHEN_CHANGED).has(
        'departmentIds',
      ),
    ).toBe(false);
    // The same departments in the same order are not a change.
    expect(
      sameAsBefore({ ...before, departmentIds: ['d1', 'd2'] }, before, ASKED_WHEN_CHANGED).has(
        'departmentIds',
      ),
    ).toBe(true);
  });

  it('checks a field that was filled in for the first time', () => {
    const untouched = sameAsBefore(
      { ...empty, jobTitle: 'Fake Preparer' },
      empty,
      ASKED_WHEN_CHANGED,
    );
    expect(untouched.has('jobTitle')).toBe(false);
    expect(untouched.has('departmentIds')).toBe(true);
  });
});

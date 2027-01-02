import { describe, expect, it } from 'vitest';
import { staffPlaceFrom, staffPlaceHref, staffPlaceQuery } from './staff-place';

const DEPARTMENT = '7b1d3c52-0a4e-4f6b-9a57-2f1c8e4d9b10';
const LOCATION = '3f0c7f7e-5d7a-4c55-8a0e-6f0f3f3b2a11';
const plain = {
  search: '',
  departmentId: '',
  locationId: '',
  view: 'all',
  page: 1,
  pageSize: 10,
} as const;

describe('the Staff Directory place', () => {
  it('starts plain: every status, page 1, 10 a page', () => {
    expect(staffPlaceFrom({})).toEqual(plain);
    expect(staffPlaceQuery(plain)).toBe('');
    expect(staffPlaceHref('/team', plain)).toBe('/team');
  });

  it('reads the status a summary card opens', () => {
    expect(staffPlaceFrom({ status: 'active' }).view).toBe('active');
    expect(staffPlaceFrom({ status: 'inactive' }).view).toBe('inactive');
    expect(staffPlaceFrom({ status: 'drafts' }).view).toBe('drafts');
  });

  it('keeps every filter, the page and its size through the address', () => {
    const place = {
      search: 'bell',
      departmentId: DEPARTMENT,
      locationId: LOCATION,
      view: 'locked',
      page: 3,
      pageSize: 25,
    } as const;
    const query = staffPlaceQuery(place);
    expect(query).toBe(
      `search=bell&department=${DEPARTMENT}&location=${LOCATION}&status=locked&page=3&size=25`,
    );
    expect(staffPlaceFrom(Object.fromEntries(new URLSearchParams(query)))).toEqual(place);
    expect(staffPlaceHref('/team/directory', place)).toBe(`/team/directory?${query}`);
  });

  it('leaves anything unknown or malformed at its default', () => {
    expect(
      staffPlaceFrom({
        status: 'nope',
        department: 'not-a-uuid',
        location: '../x',
        page: '-2',
        size: '7',
        search: ['a', 'b'],
      }),
    ).toEqual(plain);
    expect(staffPlaceFrom({ page: '1.5' }).page).toBe(1);
    expect(staffPlaceFrom({ page: '10001' }).page).toBe(1);
    expect(staffPlaceFrom({ search: 'x'.repeat(150) }).search).toHaveLength(100);
  });
});

import { describe, expect, it } from 'vitest';
import { clientsPlaceFrom, clientsPlaceQuery } from './clients-place';

// Clients Review 3 R07: More Filters' several services live in the address as `services`.
const A = '0199b6a2-0000-7000-8000-000000000003';
const B = '0199b6a2-0000-7000-8000-000000000004';

describe('clientsPlaceFrom: several services (R07)', () => {
  it('reads two to ten services and writes them back', () => {
    const place = clientsPlaceFrom({ services: `${A},${B}` });
    expect(place.serviceIds).toBe(`${A},${B}`);
    expect(place.serviceId).toBe('');
    expect(clientsPlaceQuery(place)).toBe(
      new URLSearchParams({ services: `${A},${B}` }).toString(),
    );
  });

  it('leaves out one service, a repeat, a bad id or more than ten', () => {
    expect(clientsPlaceFrom({ services: A }).serviceIds).toBe('');
    expect(clientsPlaceFrom({ services: `${A},${A}` }).serviceIds).toBe('');
    expect(clientsPlaceFrom({ services: `${A},nope` }).serviceIds).toBe('');
    const eleven = Array.from(
      { length: 11 },
      (_, i) => `0199b6a2-0000-7000-8000-${String(i + 1).padStart(12, '0')}`,
    );
    expect(clientsPlaceFrom({ services: eleven.join(',') }).serviceIds).toBe('');
  });

  it('one service wins over several, as the API takes one or the other', () => {
    const place = clientsPlaceFrom({ service: A, services: `${A},${B}` });
    expect([place.serviceId, place.serviceIds]).toEqual([A, '']);
  });
});

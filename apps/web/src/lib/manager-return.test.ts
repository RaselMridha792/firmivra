import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearManagerReturn,
  keepManagerReturn,
  managerReturn,
  managerReturnHref,
  newManagerHref,
} from './manager-return';

const office = { id: 'fake-office', name: 'Fake Auburn Office' };

describe('the way back from Create Staff to a location (LOC-Edit-06)', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: (k: string) => kept.get(k) ?? null,
        setItem: (k: string, v: string) => void kept.set(k, v),
        removeItem: (k: string) => void kept.delete(k),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the location for two hours, or until it is used', () => {
    expect(managerReturn()).toBeNull();
    keepManagerReturn(office, 1_000);
    expect(managerReturn(2_000)).toEqual(office);
    expect(managerReturn(1_000 + 3 * 60 * 60 * 1000)).toBeNull();
    clearManagerReturn();
    expect(managerReturn(2_000)).toBeNull();
  });

  it('opens Create Staff for the location, in the address', () => {
    expect(newManagerHref('fake-office')).toBe('/team/new?managerFor=fake-office');
  });

  it('leads to the location with the person chosen', () => {
    expect(managerReturnHref(office, 'fake-user')).toBe(
      '/settings/locations/fake-office/edit?manager=fake-user',
    );
  });

  it('is nothing without storage', () => {
    vi.stubGlobal('window', {});
    keepManagerReturn(office);
    expect(managerReturn()).toBeNull();
  });
});

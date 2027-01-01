import { ApiRequestError } from '@firmivra/types';
import { MutationObserver, QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { apiMutationOptions, isMomentary, shouldRetry } from './query';

// Appointments Review 2 rows 8 / P8 (R61's live FAIL): after Confirm in the portal, the list
// reload removes the prompt, and with it the component that called `mutate`. A callback passed
// to `mutate` is then dropped; useApiMutation's own `onSuccess` is not. An observer with no
// subscriber stands for the unmounted component.
describe('useApiMutation onSuccess outlives the component', () => {
  it('runs before the refetch even with no component left, where a mutate callback is dropped', async () => {
    const client = new QueryClient();
    const order: string[] = [];
    client.setQueryData(['list'], 1);
    const refetch = vi.spyOn(client, 'invalidateQueries').mockImplementation(async () => {
      order.push('refetch');
    });
    const observer = new MutationObserver(
      client,
      apiMutationOptions(client, async (n: number) => n * 2, {
        invalidate: ['list'],
        onSuccess: (result) => order.push(`message ${result}`),
      }),
    );
    const dropped = vi.fn();
    await observer.mutate(21, { onSuccess: dropped });
    expect(order).toEqual(['message 42', 'refetch']);
    expect(refetch).toHaveBeenCalledWith({ queryKey: ['list'] });
    // No subscriber (the prompt unmounted): the per-call callback never ran.
    expect(dropped).not.toHaveBeenCalled();
  });

  // Admin Team's Edit Team Member and the Services & Pricing package editor are keyed on what
  // the save changes (`updatedAt`, `version`), so the refetch itself remounts them: the form is
  // there when Save is clicked and gone before the refetch ends. Their "saved" message and their
  // way back to the package page were `mutate` callbacks and sometimes never ran.
  it('still runs when the refetch remounts the form that saved', async () => {
    const client = new QueryClient();
    const order: string[] = [];
    let unmount = (): void => undefined;
    vi.spyOn(client, 'invalidateQueries').mockImplementation(async () => {
      // The refetched record has a new key: React drops the old form and its observer.
      unmount();
      order.push('refetch');
    });
    const observer = new MutationObserver(
      client,
      apiMutationOptions(client, async (name: string) => ({ name }), {
        invalidate: ['team'],
        onSuccess: (saved) => order.push(`Changes to ${saved.name} were saved.`),
      }),
    );
    unmount = observer.subscribe(() => undefined);
    const dropped = vi.fn();
    await observer.mutate('Fake Person', { onSuccess: dropped });
    expect(order).toEqual(['Changes to Fake Person were saved.', 'refetch']);
    expect(dropped).not.toHaveBeenCalled();
  });

  it('runs nothing on failure', async () => {
    const client = new QueryClient();
    const done = vi.fn();
    const observer = new MutationObserver(
      client,
      apiMutationOptions(client, () => Promise.reject(new Error('Fake: refused')), {
        onSuccess: done,
      }),
    );
    await expect(observer.mutate(undefined)).rejects.toThrow('Fake: refused');
    expect(done).not.toHaveBeenCalled();
  });
});

// Services & Pricing live check (Dec 16): a momentary server error left a Staff member's Services
// list on "Something went wrong on our side" until Try again. A read is tried once more after the
// API's SERVICE_BUSY or a gateway's 502/503/504; every other answer stays as it is.
describe('shouldRetry', () => {
  const busy = new ApiRequestError(503, 'SERVICE_BUSY', 'The service is busy.', 'r1', 5);
  const gateway = (status: number) => new ApiRequestError(status, `HTTP_${status}`, 'Bad Gateway');

  it('tries a read once more after a busy API, a gateway error or a network failure', () => {
    for (const error of [busy, gateway(502), gateway(503), gateway(504), new TypeError('fetch')]) {
      expect(isMomentary(error) || error instanceof TypeError).toBe(true);
      expect(shouldRetry(0, error)).toBe(true);
      expect(shouldRetry(1, error)).toBe(false);
    }
  });

  it("never tries again after the API's own answer", () => {
    for (const error of [
      new ApiRequestError(500, 'INTERNAL_ERROR', 'Something went wrong'),
      new ApiRequestError(503, 'ENCRYPTION_UNAVAILABLE', 'Not available'),
      new ApiRequestError(503, 'PAYMENT_PROVIDER_UNAVAILABLE', 'Not available'),
      new ApiRequestError(500, 'HTTP_500', 'Internal Server Error'),
      new ApiRequestError(404, 'NOT_FOUND', 'Not found'),
      new ApiRequestError(403, 'FORBIDDEN', 'No'),
      new ApiRequestError(429, 'RATE_LIMITED', 'Too many'),
    ]) {
      expect(isMomentary(error)).toBe(false);
      expect(shouldRetry(0, error)).toBe(false);
    }
  });
});

import { createHash } from 'node:crypto';
import { type EsignField, esignImageRef } from '@firmivra/types';
import type { EsignStore } from '../engine/engine.types.js';

// FS-N07: the picture of a Preparer image field. The file sits in the folder of the request (or
// template) it is on, named by its own SHA-256; the field's value holds only that reference, so a
// value from another request or firm finds nothing.

type Store = Pick<EsignStore, 'keyFor'>;
type Placed = Pick<EsignField, 'type' | 'value'>;

export const imageKey = (store: Store, businessId: string, ownerId: string, sha256: string) =>
  store.keyFor(businessId, ownerId, `image-${sha256}.png`);

/** The picture a field refers to, or null: another type, or no picture chosen yet. */
export const imageOf = (f: Placed) => (f.type === 'PREPARER_IMAGE' ? esignImageRef(f.value) : null);

export const imagesOf = (fields: readonly Placed[]) => [
  ...new Set(fields.map(imageOf).filter((x) => x !== null)),
];

/** The stored picture, only when it is the one the reference names. */
export async function readImage(
  store: Pick<EsignStore, 'keyFor' | 'read'>,
  businessId: string,
  ownerId: string,
  sha256: string,
): Promise<Uint8Array | null> {
  const bytes = await store.read(businessId, imageKey(store, businessId, ownerId, sha256));
  return bytes && createHash('sha256').update(bytes).digest('hex') === sha256 ? bytes : null;
}

/**
 * Copies the fields' pictures from one request or template to another and answers the fields. One
 * whose picture is gone loses its value, so the sender is asked for it again: never a reference
 * to nothing.
 */
export async function copyImages<T extends Placed>(
  store: Pick<EsignStore, 'keyFor' | 'read' | 'put'>,
  businessId: string,
  from: string,
  to: string,
  fields: readonly T[],
): Promise<T[]> {
  const copied = new Set<string>();
  for (const sha of imagesOf(fields)) {
    const png = await readImage(store, businessId, from, sha);
    if (!png) continue;
    await store.put(businessId, imageKey(store, businessId, to, sha), png, 'image/png');
    copied.add(sha);
  }
  return fields.map((f) =>
    f.type === 'PREPARER_IMAGE' && !copied.has(imageOf(f) ?? '') ? { ...f, value: null } : f,
  );
}

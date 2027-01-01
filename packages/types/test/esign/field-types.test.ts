import { describe, expect, it } from 'vitest';
import { EsignFieldType, ESIGN_SIGNER_ONLY_FIELDS } from '../../src/esign/enums.js';
import { EsignPutField } from '../../src/esign/schemas.js';

const SIGNER = '0199c0f0-0000-7000-8000-000000000001';
const base = {
  pageIndex: 0,
  x: 0.1,
  y: 0.1,
  w: 0.2,
  h: 0.03,
  required: true,
  options: [],
};

describe('FS-007/FS-N07 field types', () => {
  it('offers Title, Timestamp and Preparer image with the owner rules', () => {
    for (const t of ['TITLE', 'TIMESTAMP', 'PREPARER_IMAGE'] as const) {
      expect(EsignFieldType.options).toContain(t);
    }
    expect(ESIGN_SIGNER_ONLY_FIELDS).toContain('TITLE');
    expect(ESIGN_SIGNER_ONLY_FIELDS).toContain('TIMESTAMP');
    expect(ESIGN_SIGNER_ONLY_FIELDS).not.toContain('PREPARER_IMAGE');
  });

  it('keeps Title and Timestamp on a signer and refuses a typed timestamp', () => {
    expect(EsignPutField.safeParse({ ...base, recipientId: SIGNER, type: 'TITLE' }).success).toBe(
      true,
    );
    expect(
      EsignPutField.safeParse({ ...base, recipientId: SIGNER, type: 'TIMESTAMP' }).success,
    ).toBe(true);
    expect(
      EsignPutField.safeParse({ ...base, recipientId: SIGNER, type: 'TIMESTAMP', value: 'typed' })
        .success,
    ).toBe(false);
    expect(EsignPutField.safeParse({ ...base, recipientId: null, type: 'TITLE' }).success).toBe(
      false,
    );
  });

  it('keeps Preparer image staff-only, with a picture and never words', () => {
    const image = { ...base, recipientId: null, type: 'PREPARER_IMAGE' };
    // It may wait for its picture; the readiness check asks for it before the send.
    expect(EsignPutField.safeParse(image).success).toBe(true);
    expect(EsignPutField.safeParse({ ...image, value: `img:${'a'.repeat(64)}` }).success).toBe(
      true,
    );
    expect(EsignPutField.safeParse({ ...image, value: 'Preparer image' }).success).toBe(false);
    expect(EsignPutField.safeParse({ ...image, mergeKey: 'CLIENT_NAME' }).success).toBe(false);
    expect(EsignPutField.safeParse({ ...image, recipientId: SIGNER }).success).toBe(false);
  });
});

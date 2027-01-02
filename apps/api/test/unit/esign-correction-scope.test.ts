// FS-N12: what a correction changed, by position, and one hash per packet. Never a value.
import { describe, expect, it } from 'vitest';
import type { EsignField } from '@firmivra/types';
import {
  changedCounts,
  correctionScope,
  type PacketFacts,
  packetHash,
} from '../../src/esign/lifecycle/correction-scope.js';

const field = (over: Partial<EsignField> & { id: string }): EsignField =>
  ({
    recipientId: 'r1',
    type: 'SIGNATURE',
    pageIndex: 0,
    x: 0.1,
    y: 0.1,
    w: 0.3,
    h: 0.05,
    required: true,
    ...over,
  }) as EsignField;

const original: PacketFacts = {
  packetSha256: 'a'.repeat(64),
  documents: [{ id: 'd1', sha256: '1'.repeat(64) }],
  recipients: [{ id: 'r1' }],
  fields: [
    field({ id: 'f1' }),
    field({ id: 'f2', recipientId: null, type: 'TEXT', value: 'Fee: $100' }),
  ],
};
/** The revision as Replace copies it: new ids everywhere, same content. */
const copy = () => ({
  packetSha256: original.packetSha256,
  documents: [{ id: 'D1', sha256: '1'.repeat(64) }],
  recipients: [{ id: 'R1' }],
  fields: [
    field({ id: 'F1', recipientId: 'R1' }),
    field({ id: 'F2', recipientId: null, type: 'TEXT', value: 'Fee: $100' }),
  ],
});

describe('correctionScope', () => {
  it('finds nothing changed in an unchanged copy, and both hashes match', () => {
    const { scope, beforeSha256, afterSha256 } = correctionScope(original, copy());
    expect(scope).toEqual({
      documents: [],
      removedDocuments: 0,
      fields: [],
      removedFields: 0,
      senderValues: [],
    });
    expect(afterSha256).toBe(beforeSha256);
    expect(beforeSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('names a changed sender value by id, without the value, and the hashes differ', () => {
    const after = copy();
    after.fields[1] = { ...after.fields[1]!, value: 'Fee: $150' };
    after.packetSha256 = 'b'.repeat(64);
    const { scope, beforeSha256, afterSha256 } = correctionScope(original, after);
    expect(scope.senderValues).toEqual(['F2']);
    expect(scope.fields).toEqual([]);
    expect(afterSha256).not.toBe(beforeSha256);
    expect(JSON.stringify(scope)).not.toContain('150');
    expect(changedCounts(scope)).toEqual({ documents: 0, fields: 0, senderValues: 1 });
  });

  it('names a moved field, a replaced file, an added field and counts removed ones', () => {
    const after = copy();
    after.documents = [{ id: 'D9', sha256: '9'.repeat(64) }];
    after.fields = [
      { ...after.fields[0]!, y: 0.5 },
      after.fields[1]!,
      field({ id: 'F3', recipientId: 'R1', type: 'DATE_SIGNED' as EsignField['type'] }),
    ];
    const { scope } = correctionScope(original, after);
    expect(scope.documents).toEqual(['D9']);
    expect(scope.fields).toEqual(['F1', 'F3']);
    const fewer = copy();
    fewer.fields = [fewer.fields[0]!];
    expect(correctionScope(original, fewer).scope.removedFields).toBe(1);
  });

  it('a field moved to another signer is a change (recipients matched by position)', () => {
    const before: PacketFacts = { ...original, recipients: [{ id: 'r1' }, { id: 'r2' }] };
    const after = copy();
    after.recipients = [{ id: 'R1' }, { id: 'R2' }];
    after.fields[0] = { ...after.fields[0]!, recipientId: 'R2' };
    expect(correctionScope(before, after).scope.fields).toEqual(['F1']);
  });

  it('packetHash depends on the composed file too', () => {
    expect(packetHash({ ...original, packetSha256: 'c'.repeat(64) })).not.toBe(
      packetHash(original),
    );
  });
});

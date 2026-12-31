// Unit tests for R18 step 4, the Firm Sign store: keys only under tenant/<businessId>/esign/,
// firm A's call with a firm B key refused (S3 and the in-memory fake alike), vault copies only
// from the firm's own documents, and the engine module providing the store.
import { randomUUID } from 'node:crypto';
import {
  AbortMultipartUploadCommand,
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Test } from '@nestjs/testing';
import { describe, expect, it, vi } from 'vitest';
import { UPLOAD_LIMITS } from '@firmivra/types';
import { ConfigModule } from '../../src/config/config.module.js';
import { loadEnv } from '../../src/config/env.js';
import { EsignEngineModule } from '../../src/esign/engine/engine.module.js';
import { ESIGN_STORE, type EsignStore } from '../../src/esign/engine/engine.types.js';
import {
  checkKey,
  EsignKeyError,
  MemoryEsignStore,
  S3EsignStore,
} from '../../src/esign/engine/esign-store.js';
import { onlyPut } from '../../src/storage/document-storage.js';

const firmA = randomUUID();
const firmB = randomUUID();
const requestA = randomUUID();
const bytes = new TextEncoder().encode('%PDF-1.7 fake');

/** An S3 client that records commands and answers nothing. */
function fakeS3() {
  const sent: unknown[] = [];
  const s3 = { send: (command: unknown) => (sent.push(command), Promise.resolve({})) };
  return { s3: s3 as unknown as S3Client, sent };
}

describe('keys', () => {
  it('builds keys under the firm and the request', () => {
    expect(new MemoryEsignStore().keyFor(firmA, requestA, 'packet.pdf')).toBe(
      `tenant/${firmA}/esign/${requestA}/packet.pdf`,
    );
  });

  it('refuses other firms, other folders and path tricks', () => {
    const bad = [
      `tenant/${firmB}/esign/${requestA}/packet.pdf`,
      `tenant/${firmA}/documents/${randomUUID()}`,
      `tenant/${firmA}/esign/../../${firmB}/esign/x.pdf`,
      `tenant/${firmA}/esign/${requestA}/../x.pdf`,
      `tenant/${firmA}/esign/${requestA}//x.pdf`,
      `tenant/${firmA}/esign/`,
      `tenant/${firmA}/esign/${requestA}/a b.pdf`,
      `tenant/${firmA}/esign/x.pdf`,
      `tenant/${firmA}/esign/${requestA}`,
      `tenant/${firmA}/esign/${requestA}/..%2F..%2Fx.pdf`,
      `tenant/${firmA}/esign/${requestA}/..\\x.pdf`,
      `tenant/${firmA}/esign/${requestA}\\x.pdf`,
    ];
    for (const key of bad) expect(() => checkKey(firmA, key), key).toThrow(EsignKeyError);
    expect(() => checkKey('not-a-uuid', `tenant/not-a-uuid/esign/x`)).toThrow(EsignKeyError);
    const store = new MemoryEsignStore();
    expect(() => store.keyFor(firmA, 'x/../y', 'a.pdf')).toThrow(EsignKeyError);
    expect(() => store.keyFor(firmA, requestA, '../a.pdf')).toThrow(EsignKeyError);
  });
});

describe.each([
  ['memory', () => ({ store: new MemoryEsignStore() as EsignStore, sent: [] as unknown[] })],
  [
    'S3',
    () => {
      const { s3, sent } = fakeS3();
      return { store: new S3EsignStore(s3, 'fake-bucket') as EsignStore, sent };
    },
  ],
])('%s store', (_name, make) => {
  it("refuses firm A's call with a firm B key, before touching storage", async () => {
    const { store, sent } = make();
    const keyB = store.keyFor(firmB, randomUUID(), 'packet.pdf');
    const vaultB = `tenant/${firmB}/documents/${randomUUID()}`;
    const calls: (() => Promise<unknown>)[] = [
      () => store.put(firmA, keyB, bytes, 'application/pdf'),
      () => store.read(firmA, keyB),
      () => store.head(firmA, keyB),
      () => store.remove(firmA, keyB),
      () =>
        store.presignDownload(firmA, {
          key: keyB,
          fileName: 'a.pdf',
          contentType: 'application/pdf',
        }),
      () => store.copyFromVault(firmA, vaultB, store.keyFor(firmA, requestA, 'a.pdf')),
      () => store.copyFromVault(firmB, vaultB, store.keyFor(firmA, requestA, 'a.pdf')),
    ];
    for (const call of calls) {
      await expect(Promise.resolve().then(() => call())).rejects.toBeInstanceOf(EsignKeyError);
    }
    expect(sent).toEqual([]);
  });
});

describe('memory store', () => {
  it('puts, reads, heads, copies from the vault and removes', async () => {
    const store = new MemoryEsignStore();
    const key = store.keyFor(firmA, requestA, 'source/1.pdf');
    await store.put(firmA, key, bytes, 'application/pdf');
    expect(await store.read(firmA, key)).toEqual(bytes);
    expect(await store.head(firmA, key)).toEqual({
      sizeBytes: bytes.byteLength,
      contentType: 'application/pdf',
      contentEncoding: null,
    });

    const vault = `tenant/${firmA}/documents/${randomUUID()}`;
    store.objects.set(vault, { bytes, contentType: 'application/pdf' });
    const copy = store.keyFor(firmA, requestA, 'source/2.pdf');
    await store.copyFromVault(firmA, vault, copy);
    expect(await store.read(firmA, copy)).toEqual(bytes);

    await store.remove(firmA, key);
    expect(await store.read(firmA, key)).toBeNull();
    expect(await store.head(firmA, key)).toBeNull();
  });
});

describe('S3 store', () => {
  it('sends a PUT and a copy for keys in the firm', async () => {
    const { s3, sent } = fakeS3();
    const store = new S3EsignStore(s3, 'fake-bucket');
    const key = store.keyFor(firmA, requestA, 'final.pdf');
    await store.put(firmA, key, bytes, 'application/pdf');
    const vault = `tenant/${firmA}/documents/${randomUUID()}`;
    await store.copyFromVault(firmA, vault, key);
    const [put, copy] = sent as [PutObjectCommand, CopyObjectCommand];
    expect(put).toBeInstanceOf(PutObjectCommand);
    expect(put.input).toMatchObject({
      Bucket: 'fake-bucket',
      Key: key,
      ContentType: 'application/pdf',
    });
    expect(copy).toBeInstanceOf(CopyObjectCommand);
    // Never the scan's tags: the API may not read them, so a copy with them is refused (R14).
    expect(copy.input).toMatchObject({
      Key: key,
      CopySource: `fake-bucket/${vault}`,
      TaggingDirective: 'REPLACE',
    });
  });
});

describe('S3 store reads', () => {
  it('reads, heads and removes keys in the firm; refuses a firm B key before sending', async () => {
    const sent: unknown[] = [];
    const s3 = {
      send: (command: unknown) => {
        sent.push(command);
        return Promise.resolve({
          ContentLength: bytes.length,
          ContentType: 'application/pdf',
          Body: { transformToByteArray: () => Promise.resolve(bytes) },
        });
      },
    } as unknown as S3Client;
    const store = new S3EsignStore(s3, 'fake-bucket');
    const key = store.keyFor(firmA, requestA, 'packet.pdf');
    expect(await store.read(firmA, key)).toEqual(bytes);
    expect(await store.head(firmA, key)).toEqual({
      sizeBytes: bytes.length,
      contentType: 'application/pdf',
      contentEncoding: null,
    });
    await store.remove(firmA, key);
    expect(sent.map((c) => c?.constructor)).toEqual([
      GetObjectCommand,
      HeadObjectCommand,
      DeleteObjectCommand,
    ]);
    expect((sent as GetObjectCommand[]).every((c) => c.input.Key === key)).toBe(true);
    const other = `tenant/${firmB}/esign/${requestA}/packet.pdf`;
    expect(() => store.read(firmA, other)).toThrow(EsignKeyError);
    await expect(store.head(firmA, other)).rejects.toThrow(EsignKeyError);
    expect(() => store.remove(firmA, other)).toThrow(EsignKeyError);
    expect(sent).toHaveLength(3);
  });
});

describe('presigned uploads', () => {
  const sha256 = 'ab'.repeat(32);
  const file = { contentType: 'application/pdf', sizeBytes: 1234, sha256 };

  it('signs a PUT for exactly the file, only for keys in the firm', async () => {
    const s3 = new S3Client({
      region: 'us-east-1',
      credentials: { accessKeyId: 'FAKEKEY', secretAccessKey: 'fake-secret' },
    });
    const store = new S3EsignStore(s3, 'fake-bucket');
    const key = store.keyFor(firmA, requestA, 'attachments/a.pdf');
    const { url, headers } = onlyPut(await store.presignUpload(firmA, key, file));
    expect(url).toContain(key);
    expect(url).toContain('content-length');
    expect(headers).toEqual({
      'content-type': 'application/pdf',
      'x-amz-checksum-sha256': Buffer.from(sha256, 'hex').toString('base64'),
    });
    const other = `tenant/${firmB}/esign/${requestA}/a.pdf`;
    expect(() => store.presignUpload(firmA, other, file)).toThrow(EsignKeyError);
    const memory = new MemoryEsignStore();
    expect(() => memory.presignUpload(firmA, other, file)).toThrow(EsignKeyError);
    expect(onlyPut(await memory.presignUpload(firmA, key, file)).headers).toEqual(headers);
  });

  it('begins a multipart upload for a file over 16 MB, and completes or drops it in the firm', async () => {
    const s3 = new S3Client({
      region: 'us-east-1',
      credentials: { accessKeyId: 'FAKEKEY', secretAccessKey: 'fake-secret' },
    });
    const send = vi
      .spyOn(s3, 'send')
      .mockImplementation(() => Promise.resolve({ UploadId: 'fake-upload' }) as never);
    const store = new S3EsignStore(s3, 'fake-bucket');
    const key = store.keyFor(firmA, requestA, 'source/big');
    const big = { ...file, sizeBytes: UPLOAD_LIMITS.multipartThresholdBytes + 1 };
    const presigned = await store.presignUpload(firmA, key, big);
    expect(presigned).toMatchObject({ method: 'MULTIPART', uploadId: 'fake-upload' });
    const other = `tenant/${firmB}/esign/${requestA}/big`;
    expect(() => store.completeUpload(firmA, other, 'fake-upload', 1)).toThrow(EsignKeyError);
    expect(() => store.abortUpload(firmA, other, 'fake-upload')).toThrow(EsignKeyError);
    await store.abortUpload(firmA, key, 'fake-upload');
    expect(send.mock.calls.at(-1)?.[0]).toBeInstanceOf(AbortMultipartUploadCommand);

    // The in-memory store: parts at memory:// URLs, completed only when all are there.
    const memory = new MemoryEsignStore();
    const content = new Uint8Array(big.sizeBytes).fill(7);
    const parts = await memory.presignUpload(firmA, key, big);
    if (parts.method !== 'MULTIPART') throw new Error('expected a multipart upload');
    expect(parts.parts.map((p) => p.partNumber)).toEqual([1, 2]);
    memory.putPart(parts.parts[0]!.url, content.subarray(0, UPLOAD_LIMITS.partSizeBytes));
    expect(await memory.completeUpload(firmA, key, parts.uploadId, big.sizeBytes)).toBe('MISMATCH');
    memory.putPart(parts.parts[1]!.url, content.subarray(UPLOAD_LIMITS.partSizeBytes));
    expect(await memory.completeUpload(firmA, key, parts.uploadId, big.sizeBytes)).toBe('COMPLETE');
    expect((await memory.read(firmA, key))?.byteLength).toBe(big.sizeBytes);
    // Completed: again finds the object; another key with the id finds nothing.
    expect(await memory.completeUpload(firmA, key, parts.uploadId, big.sizeBytes)).toBe('COMPLETE');
    const elsewhere = store.keyFor(firmA, requestA, 'source/other');
    expect(await memory.completeUpload(firmA, elsewhere, parts.uploadId, 1)).toBe('MISSING');
    expect(() => memory.completeUpload(firmA, other, parts.uploadId, 1)).toThrow(EsignKeyError);
  });
});

describe('EsignEngineModule', () => {
  it('provides the store', async () => {
    process.env.S3_DOCUMENTS_BUCKET ??= 'fake-bucket';
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(loadEnv()), EsignEngineModule],
    }).compile();
    expect(moduleRef.get(ESIGN_STORE)).toBeInstanceOf(S3EsignStore);
    await moduleRef.close();
  });
});

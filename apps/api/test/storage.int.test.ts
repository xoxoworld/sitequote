import type { INestApplication } from '@nestjs/common';
import {
  DeleteBucketCommand,
  DeleteObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import type { StorageService } from '../src/storage/storage.service.js';
import { createTestApp } from './helpers/app.js';

/** The app's own StorageService (createTestApp re-imports the modules). */
const storageOf = async (app: INestApplication): Promise<StorageService> =>
  app.get((await import('../src/storage/storage.service.js')).StorageService);

describe('storage', () => {
  let app: INestApplication;
  let restoreEnv: () => void;
  let storage: StorageService;

  beforeAll(async () => {
    ({ app, restoreEnv } = await createTestApp());
    storage = await storageOf(app);
  });
  afterAll(async () => {
    await app.close();
    restoreEnv();
  });

  it('put then get returns the same bytes', async () => {
    const key = storage.keyFor('pdf', 'a', 'b.pdf');
    const body = Buffer.from('%PDF-1.7 한글');
    await storage.put(key, body, 'application/pdf');
    expect(await storage.get(key)).toEqual(body);
  });

  it('get of a missing key is null', async () => {
    expect(await storage.get(storage.keyFor('missing', 'x.pdf'))).toBeNull();
  });

  it('delete removes the object; deleting a missing key resolves', async () => {
    const key = storage.keyFor('photos', 'a', 'gone.webp');
    await storage.put(key, Buffer.from('x'), 'image/webp');
    await storage.delete(key);
    expect(await storage.get(key)).toBeNull();
    await expect(storage.delete(key)).resolves.toBeUndefined();
  });

  it('list returns every key under a prefix, also past one page of 1000', async () => {
    const keys = Array.from({ length: 1001 }, (_, i) =>
      storage.keyFor('photos', 'many', String(i)),
    );
    for (let i = 0; i < keys.length; i += 50)
      await Promise.all(
        keys
          .slice(i, i + 50)
          .map((k) => storage.put(k, Buffer.from('x'), 'image/webp')),
      );
    await storage.put(
      storage.keyFor('photos', 'many-more', '1'),
      Buffer.from('x'),
      'image/webp',
    );

    const listed = await storage.list(storage.keyFor('photos', 'many', ''));
    expect(listed.map((o) => o.key).sort()).toEqual(keys.sort());
    expect(
      Math.abs(Date.now() - listed[0]!.lastModified.getTime()),
    ).toBeLessThan(120_000);
  }, 60_000);

  it('keys carry the test prefix', () => {
    expect(storage.keyFor('pdf', 't', 'v.pdf')).toMatch(
      /^test-[0-9a-f-]+\/pdf\/t\/v\.pdf$/,
    );
  });
});

describe('storage with a bucket that does not exist yet', () => {
  const bucket = `sq-test-${crypto.randomUUID().slice(0, 8)}`;
  let app: INestApplication;
  let restoreEnv: () => void;

  afterAll(async () => {
    await app.close();
    restoreEnv();
    const s3 = new S3Client({
      endpoint: 'http://localhost:8333',
      region: 'auto',
      forcePathStyle: true,
      credentials: { accessKeyId: 'dev', secretAccessKey: 'dev' },
    });
    await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: 'k' }));
    await s3.send(new DeleteBucketCommand({ Bucket: bucket }));
  });

  it('the first put creates the bucket', async () => {
    ({ app, restoreEnv } = await createTestApp({
      S3_BUCKET: bucket,
      STORAGE_PREFIX: '',
    }));
    const storage = await storageOf(app);
    await storage.put('k', Buffer.from('x'), 'text/plain');
    expect(await storage.get('k')).toEqual(Buffer.from('x'));
  });
});

describe('with S3 down', () => {
  let app: INestApplication | undefined;
  let restoreEnv: (() => void) | undefined;

  afterAll(async () => {
    await Promise.race([
      app?.close(),
      new Promise((r) => setTimeout(r, 3_000)),
    ]);
    restoreEnv?.();
  });

  it('the app boots and answers live; a put fails', async () => {
    const started = createTestApp({ S3_ENDPOINT: 'http://127.0.0.1:1' });
    const result = await Promise.race([
      started,
      new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), 5_000)),
    ]);
    expect(result).not.toBe('timeout');
    ({ app, restoreEnv } = result as Awaited<typeof started>);
    await request(app.getHttpServer()).get('/v1/health/live').expect(200);
    await expect(
      (await storageOf(app)).put('k', Buffer.from('x'), 'text/plain'),
    ).rejects.toThrow();
  }, 30_000);
});

describe('with S3 that accepts connections and never answers', () => {
  let app: INestApplication | undefined;
  let restoreEnv: (() => void) | undefined;
  const stalled = createServer(() => {
    /* never responds */
  });

  beforeAll(async () => {
    await new Promise<void>((r) => stalled.listen(0, '127.0.0.1', r));
  });
  afterAll(async () => {
    await Promise.race([
      app?.close(),
      new Promise((r) => setTimeout(r, 3_000)),
    ]);
    restoreEnv?.();
    stalled.closeAllConnections();
    await new Promise((r) => stalled.close(r));
  });

  it('a put gives up instead of hanging the worker', async () => {
    const { port } = stalled.address() as AddressInfo;
    ({ app, restoreEnv } = await createTestApp({
      S3_ENDPOINT: `http://127.0.0.1:${port}`,
      S3_TIMEOUT_MS: '300',
    }));
    const storage = await storageOf(app);
    const started = Date.now();
    await expect(
      storage.put('k', Buffer.from('x'), 'text/plain'),
    ).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(8_000);
  }, 20_000);
});

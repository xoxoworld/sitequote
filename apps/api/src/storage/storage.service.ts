import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { Env } from '../config/env.js';

/** Missing object or bucket, as S3, SeaweedFS and R2 report it. */
function isNotFound(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return (
    e?.name === 'NoSuchKey' ||
    e?.name === 'NotFound' ||
    e?.name === 'NoSuchBucket' ||
    e?.$metadata?.httpStatusCode === 404
  );
}

/**
 * Files in S3-compatible storage: SeaweedFS locally and in CI, Cloudflare R2 in production.
 * Nothing here talks to S3 at boot, so the API starts (sign-in, quotes) while storage is down,
 * and jobs that need it fail and retry.
 */
@Injectable()
export class StorageService implements OnModuleDestroy {
  private readonly s3: S3Client;
  private readonly bucket: string;
  private readonly prefix: string;

  constructor(config: ConfigService<Env, true>) {
    this.bucket = config.get('S3_BUCKET', { infer: true });
    this.prefix = config.get('STORAGE_PREFIX', { infer: true });
    const timeout = config.get('S3_TIMEOUT_MS', { infer: true });
    this.s3 = new S3Client({
      endpoint: config.get('S3_ENDPOINT', { infer: true }),
      region: config.get('S3_REGION', { infer: true }),
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.get('S3_ACCESS_KEY_ID', { infer: true }),
        secretAccessKey: config.get('S3_SECRET_ACCESS_KEY', { infer: true }),
      },
      // A storage that accepts the connection and then stalls must not hang the queue worker
      // (one job at a time) or a download: give up, and let the SDK and the queue retry.
      requestHandler: {
        connectionTimeout: Math.min(timeout, 5_000),
        requestTimeout: timeout,
        // requestTimeout alone only logs a warning; socketTimeout is what ends the request.
        socketTimeout: timeout,
      },
      maxAttempts: 3,
      // SeaweedFS and R2 don't take the SDK's default CRC checksums on every request.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  onModuleDestroy(): void {
    this.s3.destroy();
  }

  /** A storage key under this app's prefix (tests get their own). */
  keyFor(...parts: string[]): string {
    return this.prefix + parts.join('/');
  }

  /**
   * Stores the object. A refused put looks whether the bucket is missing (a new development
   * setup, CI) and creates it. Never checked first: production keys may touch objects only, and
   * R2 refuses them anything about the bucket itself.
   */
  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    const send = () =>
      this.s3.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
        }),
      );
    try {
      await send();
    } catch (err) {
      // SeaweedFS answers 403 for a missing bucket, S3 and R2 404.
      const { $metadata } = err as { $metadata?: { httpStatusCode?: number } };
      const refused = isNotFound(err) || $metadata?.httpStatusCode === 403;
      if (!refused || !(await this.makeBucket())) throw err;
      await send();
    }
  }

  /** Removes the object; one that is already gone is fine. */
  async delete(key: string): Promise<void> {
    try {
      await this.s3.send(
        new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
      );
    } catch (err) {
      if (!isNotFound(err)) throw err;
    }
  }

  /** Every object whose key starts with the prefix (S3 answers 1000 at a time). */
  async list(prefix: string): Promise<{ key: string; lastModified: Date }[]> {
    const found: { key: string; lastModified: Date }[] = [];
    let token: string | undefined;
    try {
      do {
        const page = await this.s3.send(
          new ListObjectsV2Command({
            Bucket: this.bucket,
            Prefix: prefix,
            ContinuationToken: token,
          }),
        );
        for (const o of page.Contents ?? [])
          found.push({ key: o.Key!, lastModified: o.LastModified! });
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
    } catch (err) {
      if (isNotFound(err)) return [];
      throw err;
    }
    return found;
  }

  /** The object's bytes, or null when there is no such object. */
  async get(key: string): Promise<Buffer | null> {
    try {
      const res = await this.s3.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (!res.Body) return null;
      return Buffer.from(await res.Body.transformToByteArray());
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  /** True when the bucket is there now; false when these keys may not even ask. */
  private async makeBucket(): Promise<boolean> {
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return true; // Another put created it a moment ago.
    } catch (err) {
      if (!isNotFound(err)) return false;
    }
    try {
      await this.s3.send(new CreateBucketCommand({ Bucket: this.bucket }));
    } catch (err) {
      if ((err as { name?: string }).name !== 'BucketAlreadyOwnedByYou')
        throw err;
    }
    return true;
  }
}

import { GetObjectCommand, NoSuchKey, PutObjectCommand, S3Client, S3ServiceException } from "@aws-sdk/client-s3";

/** A stored file, ready to stream back. */
export interface StoredObject {
  body: ReadableStream<Uint8Array>;
  size: number;
  contentType?: string;
  /** Quoted, as it goes in an ETag header. */
  etag?: string;
}

export interface PutOptions {
  contentType: string;
  /** Small ASCII-safe notes kept with the file (who, when). */
  metadata?: Record<string, string>;
}

/** Where uploaded files live (it was an R2 bucket on Cloudflare). */
export interface FileStore {
  put(key: string, body: Uint8Array, options: PutOptions): Promise<void>;
  /** The file, or null when there is none under `key`. */
  get(key: string): Promise<StoredObject | null>;
}

/**
 * S3 bucket store. Credentials come from the AWS default chain (on EC2, the
 * instance role); none are ever read from config here. S3_ENDPOINT is only
 * for S3-compatible servers in development (MinIO and the like).
 */
export class S3FileStore implements FileStore {
  readonly #client: S3Client;

  constructor(
    readonly bucket: string,
    options: { region?: string; endpoint?: string } = {}
  ) {
    this.#client = new S3Client({
      region: options.region,
      ...(options.endpoint ? { endpoint: options.endpoint, forcePathStyle: true } : {}),
    });
  }

  async put(key: string, body: Uint8Array, options: PutOptions): Promise<void> {
    await this.#client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentLength: body.byteLength,
        ContentType: options.contentType,
        // Metadata travels as HTTP headers: keep it ASCII.
        Metadata: Object.fromEntries(Object.entries(options.metadata ?? {}).map(([k, v]) => [k, encodeURIComponent(v)])),
      })
    );
  }

  async get(key: string): Promise<StoredObject | null> {
    try {
      const res = await this.#client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      if (!res.Body) return null;
      return {
        body: res.Body.transformToWebStream() as ReadableStream<Uint8Array>,
        size: res.ContentLength ?? 0,
        contentType: res.ContentType,
        etag: res.ETag,
      };
    } catch (err) {
      if (err instanceof NoSuchKey) return null;
      const status = err instanceof S3ServiceException ? err.$metadata.httpStatusCode : undefined;
      if (status === 404) return null;
      // S3 answers 403 instead of 404 for a missing key when the caller lacks
      // s3:ListBucket. Treat it as missing, but say so: it can also mean the
      // role lost s3:GetObject.
      if (status === 403) {
        console.warn("[storage] S3 answered 403 for a read; treating it as not found (check s3:ListBucket / s3:GetObject)");
        return null;
      }
      throw err;
    }
  }
}

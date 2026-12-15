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
      if (err instanceof S3ServiceException && err.$metadata.httpStatusCode === 404) return null;
      throw err;
    }
  }
}

import "server-only";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";

/**
 * Private blob storage for uploaded documents. Files are never served directly:
 * every read goes through an authorized route that checks the organization.
 *
 * - Default: local disk under STORAGE_DIR (./.data/uploads), outside the web root.
 * - S3-compatible: set S3_BUCKET + S3_ACCESS_KEY_ID + S3_SECRET_ACCESS_KEY (+ S3_ENDPOINT/S3_REGION).
 */
export interface BlobStore {
  readonly kind: "local" | "s3";
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
}

const KEY_RE = /^orgs\/[0-9a-f-]{36}\/documents\/[0-9a-f-]{36}$/;

/** Keys are generated server-side from ids only — never from the uploaded filename. */
export function buildStorageKey(organizationId: string, documentId: string): string {
  const key = `orgs/${organizationId}/documents/${documentId}`;
  assertKey(key);
  return key;
}

function assertKey(key: string): void {
  if (!KEY_RE.test(key)) throw new Error("Invalid storage key");
}

class LocalDiskStore implements BlobStore {
  readonly kind = "local" as const;
  constructor(private readonly root: string) {}
  private resolve(key: string): string {
    assertKey(key);
    const full = path.resolve(this.root, key);
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new Error("Invalid storage key");
    return full;
  }
  async put(key: string, bytes: Uint8Array): Promise<void> {
    const full = this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
    await writeFile(full, bytes, { mode: 0o600 });
  }
  async get(key: string): Promise<Buffer> {
    return readFile(this.resolve(key));
  }
  async delete(key: string): Promise<void> {
    await rm(this.resolve(key), { force: true });
  }
}

class S3Store implements BlobStore {
  readonly kind = "s3" as const;
  private readonly client: S3Client;
  constructor(private readonly bucket: string) {
    const endpoint = process.env["S3_ENDPOINT"] || undefined;
    this.client = new S3Client({
      endpoint,
      region: process.env["S3_REGION"] || "auto",
      credentials: { accessKeyId: process.env["S3_ACCESS_KEY_ID"]!, secretAccessKey: process.env["S3_SECRET_ACCESS_KEY"]! },
      forcePathStyle: !!endpoint,
    });
  }
  async put(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    assertKey(key);
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: bytes, ContentType: contentType, ServerSideEncryption: "AES256" }));
  }
  async get(key: string): Promise<Buffer> {
    assertKey(key);
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return Buffer.from(await res.Body!.transformToByteArray());
  }
  async delete(key: string): Promise<void> {
    assertKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

const g = globalThis as unknown as { __veltrixStore?: BlobStore };

export function getStore(): BlobStore {
  if (g.__veltrixStore) return g.__veltrixStore;
  const bucket = process.env["S3_BUCKET"];
  if (bucket && process.env["S3_ACCESS_KEY_ID"] && process.env["S3_SECRET_ACCESS_KEY"]) {
    g.__veltrixStore = new S3Store(bucket);
  } else {
    g.__veltrixStore = new LocalDiskStore(path.resolve(/* turbopackIgnore: true */ process.env["STORAGE_DIR"] || ".data/uploads"));
  }
  return g.__veltrixStore;
}

/** Tests install a temp-dir store. */
export function setStore(store: BlobStore): void {
  g.__veltrixStore = store;
}

export function localStore(root: string): BlobStore {
  return new LocalDiskStore(root);
}

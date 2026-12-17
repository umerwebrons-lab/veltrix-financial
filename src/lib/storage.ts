import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

function getS3Client(): S3Client {
  const endpoint = process.env["S3_ENDPOINT"];
  const region = process.env["S3_REGION"] ?? "auto";
  const accessKeyId = process.env["S3_ACCESS_KEY_ID"];
  const secretAccessKey = process.env["S3_SECRET_ACCESS_KEY"];

  if (!accessKeyId || !secretAccessKey) {
    throw new Error("S3 credentials not configured");
  }

  return new S3Client({
    endpoint,
    region,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: !!endpoint,
  });
}

function getBucket(): string {
  const bucket = process.env["S3_BUCKET_NAME"];
  if (!bucket) throw new Error("S3_BUCKET_NAME not configured");
  return bucket;
}

function sanitizeFilename(filename: string): string {
  return filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 200);
}

export function buildStorageKey(organizationId: string, documentId: string, filename: string): string {
  return `orgs/${organizationId}/documents/${documentId}/${sanitizeFilename(filename)}`;
}

export async function generatePresignedUpload(params: {
  organizationId: string;
  documentId: string;
  filename: string;
  contentType: string;
  fileSizeBytes: number;
}): Promise<{ uploadUrl: string; storageKey: string; expiresAt: Date }> {
  const client = getS3Client();
  const bucket = getBucket();
  const storageKey = buildStorageKey(params.organizationId, params.documentId, params.filename);

  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: storageKey,
    ContentType: params.contentType,
    ContentLength: params.fileSizeBytes,
  });

  const expiresIn = 900;
  const uploadUrl = await getSignedUrl(client, command, { expiresIn });
  const expiresAt = new Date(Date.now() + expiresIn * 1000);

  return { uploadUrl, storageKey, expiresAt };
}

export async function getPresignedDownload(storageKey: string, expiresInSeconds = 600): Promise<string> {
  const client = getS3Client();
  const bucket = getBucket();

  const command = new GetObjectCommand({ Bucket: bucket, Key: storageKey });
  return getSignedUrl(client, command, { expiresIn: expiresInSeconds });
}

export async function deleteStorageObject(storageKey: string): Promise<void> {
  const client = getS3Client();
  const bucket = getBucket();

  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: storageKey }));
}

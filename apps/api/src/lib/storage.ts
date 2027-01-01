import { createHmac } from "node:crypto";

export interface SignedUrlResult {
  url: string;
  expiresAt: string;
}

export interface PrivateStorageSigner {
  createSignedReadUrl: (storageKey: string, ttlSeconds?: number) => Promise<SignedUrlResult>;
}

/**
 * Local HMAC-signed short-lived link signer for dev/tests.
 * Swap with an S3 GetObjectCommand presigner when real MinIO/S3 credentials are wired.
 */
export function createLocalPrivateStorageSigner(
  baseUrl: string,
  signingSecret: string
): PrivateStorageSigner {
  return {
    createSignedReadUrl: async (storageKey, ttlSeconds = 300) => {
      const expiresAtSec = Math.floor(Date.now() / 1000) + ttlSeconds;
      const sig = createHmac("sha256", signingSecret)
        .update(`${storageKey}.${expiresAtSec}`)
        .digest("base64url");
      const url = `${baseUrl}/private/${encodeURIComponent(storageKey)}?expires=${expiresAtSec}&sig=${sig}`;
      return {
        url,
        expiresAt: new Date(expiresAtSec * 1000).toISOString()
      };
    }
  };
}

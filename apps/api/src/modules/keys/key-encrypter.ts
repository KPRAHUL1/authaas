import { DecryptCommand, EncryptCommand, KMSClient } from '@aws-sdk/client-kms';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Env } from '../../config/env.js';

export const KEY_ENCRYPTER = Symbol('KEY_ENCRYPTER');

/** Wraps private key material at rest. LocalKeyEncrypter today; a KMS-backed one in AWS. */
export interface KeyEncrypter {
  encrypt(plaintext: string): Promise<string>;
  decrypt(ciphertext: string): Promise<string>;
}

export function createKeyEncrypter(
  env: Pick<Env, 'KEY_ENCRYPTION_PROVIDER' | 'KMS_KEY_ID' | 'KEY_ENCRYPTION_KEY'>,
): KeyEncrypter {
  return env.KEY_ENCRYPTION_PROVIDER === 'kms'
    ? new KmsKeyEncrypter(env.KMS_KEY_ID!)
    : new LocalKeyEncrypter(env.KEY_ENCRYPTION_KEY!);
}

/** AES-256-GCM with a 32-byte key-encryption key. Output: base64url(iv | tag | ciphertext). */
export class LocalKeyEncrypter implements KeyEncrypter {
  private readonly key: Buffer;

  constructor(base64urlKey: string) {
    this.key = Buffer.from(base64urlKey, 'base64url');
    if (this.key.length !== 32) throw new Error('Key-encryption key must be 32 bytes');
  }

  async encrypt(plaintext: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
  }

  async decrypt(ciphertext: string) {
    const raw = Buffer.from(ciphertext, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  }
}

/**
 * AWS KMS: the private key is encrypted directly under a KMS key, so no key-encryption key
 * ever exists outside KMS. Decrypt runs once per process start (and per rotation).
 */
export class KmsKeyEncrypter implements KeyEncrypter {
  private readonly client = new KMSClient({});
  private readonly context = { purpose: 'authaas-token-signing-key' };

  constructor(private readonly keyId: string) {}

  async encrypt(plaintext: string) {
    const out = await this.client.send(
      new EncryptCommand({
        KeyId: this.keyId,
        Plaintext: Buffer.from(plaintext),
        EncryptionContext: this.context,
      }),
    );
    return Buffer.from(out.CiphertextBlob!).toString('base64url');
  }

  async decrypt(ciphertext: string) {
    const out = await this.client.send(
      new DecryptCommand({
        KeyId: this.keyId,
        CiphertextBlob: Buffer.from(ciphertext, 'base64url'),
        EncryptionContext: this.context,
      }),
    );
    return Buffer.from(out.Plaintext!).toString('utf8');
  }
}

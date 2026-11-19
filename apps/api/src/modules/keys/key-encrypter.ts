import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/** Wraps private key material at rest. LocalKeyEncrypter today; a KMS-backed one in AWS. */
export interface KeyEncrypter {
  encrypt(plaintext: string): Promise<string>;
  decrypt(ciphertext: string): Promise<string>;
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

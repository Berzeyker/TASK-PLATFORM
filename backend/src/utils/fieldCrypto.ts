import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

// AES-256-GCM for individual column values (NFR-01, LFPDPPP). Pure functions: the key is always passed in.
// Stored form:  enc:v1:<iv>:<authTag>:<ciphertext>   (base64 parts, random 12-byte IV per value)
//   - "enc:v1:" marks a value as encrypted (so the migration can be re-run safely) and leaves room for key rotation.
//   - The field name is authenticated (AAD): ciphertext copied from one column to another fails to decrypt.

export const ENCRYPTED_PREFIX = 'enc:v1:';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const aad = (field: string) => Buffer.from(`task:v1:${field}`, 'utf8');

export const isEncrypted = (value: unknown): value is string => typeof value === 'string' && value.startsWith(ENCRYPTED_PREFIX);

/** Parses ENCRYPTION_KEY: base64 of exactly 32 bytes. Throws a message that says how to generate one. */
export function parseEncryptionKey(raw: string | undefined): Buffer {
  const hint = `Generate one with: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`;
  const value = raw?.trim();
  if (!value) throw new Error(`ENCRYPTION_KEY is required (an AES-256 key: 32 random bytes, base64). ${hint}`);
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error(`ENCRYPTION_KEY must be base64 of exactly 32 bytes (got ${key.length}). ${hint}`);
  // Buffer.from is lenient: it silently accepts URL-safe characters, line breaks and stray junk. Insist on the canonical
  // form, so a key that was mangled while being copied around fails now rather than decrypting to something else later.
  if (key.toString('base64') !== value) {
    throw new Error(`ENCRYPTION_KEY must be standard base64 (A-Z a-z 0-9 + / =) with no URL-safe characters, line breaks or stray characters. ${hint}`);
  }
  return key;
}

export function encryptField(plaintext: string, field: string, key: Buffer): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad(field));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return `${ENCRYPTED_PREFIX}${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${ciphertext.toString('base64')}`;
}

/** Throws (never returns garbage) if the value was tampered with, belongs to another field, or the key is wrong. */
export function decryptField(value: string, field: string, key: Buffer): string {
  const fail = () => new Error(`Cannot decrypt "${field}": wrong ENCRYPTION_KEY or corrupted data`);
  if (!isEncrypted(value)) throw fail();
  const parts = value.slice(ENCRYPTED_PREFIX.length).split(':');
  if (parts.length !== 3) throw fail();
  const [iv, tag, ciphertext] = parts.map((p) => Buffer.from(p, 'base64'));
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw fail();
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(aad(field));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw fail();
  }
}

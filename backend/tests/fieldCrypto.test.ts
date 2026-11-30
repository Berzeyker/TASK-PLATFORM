// B-04: the AES-256-GCM primitives (pure functions, no database).
import { randomBytes } from 'crypto';
import { describe, expect, it } from 'vitest';
import { decryptField, ENCRYPTED_PREFIX, encryptField, isEncrypted, parseEncryptionKey } from '../src/utils/fieldCrypto';

const key = randomBytes(32);
const otherKey = randomBytes(32);

describe('encrypt / decrypt', () => {
  it.each([
    ['plain text', 'La impresora del piso 2 no imprime'],
    ['accents and ñ', 'Contraseña de red: configuración incorrecta, ¿qué hago?'],
    ['emoji and CJK', 'Problema 🔥 con 日本語 y عربى'],
    ['an empty string', ''],
    ['whitespace and newlines', '  line one\n\tline two  \r\n'],
    ['text that looks like ciphertext', 'enc:v1:AAAA:BBBB:CCCC'],
    ['a long text (1 MB)', 'lorem ipsum '.repeat(90_000)],
  ])('round-trips %s', (_name, plaintext) => {
    const stored = encryptField(plaintext, 'description', key);
    expect(decryptField(stored, 'description', key)).toBe(plaintext);
  });

  it('stores enc:v1:<iv>:<tag>:<ciphertext> with a 12-byte IV and a 16-byte tag', () => {
    const stored = encryptField('hello', 'description', key);
    expect(stored.startsWith(ENCRYPTED_PREFIX)).toBe(true);
    const [iv, tag, ciphertext] = stored.slice(ENCRYPTED_PREFIX.length).split(':').map((p) => Buffer.from(p, 'base64'));
    expect(iv).toHaveLength(12);
    expect(tag).toHaveLength(16);
    expect(ciphertext).toHaveLength(Buffer.byteLength('hello')); // GCM is a stream mode: no padding
    expect(stored).not.toContain('hello');
  });

  it('uses a fresh random IV every time: the same text never encrypts to the same value', () => {
    const values = new Set(Array.from({ length: 200 }, () => encryptField('same text', 'description', key)));
    expect(values.size).toBe(200);
    const ivs = new Set([...values].map((v) => v.split(':')[2]));
    expect(ivs.size).toBe(200);
  });

  it('isEncrypted recognizes only marked strings', () => {
    expect(isEncrypted(encryptField('x', 'description', key))).toBe(true);
    for (const v of ['plain', '', null, undefined, 42, {}, 'ENC:V1:x']) expect(isEncrypted(v)).toBe(false);
  });
});

describe('anything wrong makes decryption THROW, never return garbage', () => {
  const stored = encryptField('top secret notes', 'resolutionNotes', key);
  const [, , iv, tag, ct] = ['enc', 'v1', ...stored.slice(ENCRYPTED_PREFIX.length).split(':')];
  const flip = (b64: string) => {
    const buf = Buffer.from(b64, 'base64');
    buf[0] ^= 0x01;
    return buf.toString('base64');
  };

  it.each([
    ['a flipped bit in the ciphertext', `${ENCRYPTED_PREFIX}${iv}:${tag}:${flip(ct)}`],
    ['a flipped bit in the auth tag', `${ENCRYPTED_PREFIX}${iv}:${flip(tag)}:${ct}`],
    ['a flipped bit in the IV', `${ENCRYPTED_PREFIX}${flip(iv)}:${tag}:${ct}`],
    ['a truncated value', stored.slice(0, stored.length - 6)],
    ['a missing part', `${ENCRYPTED_PREFIX}${iv}:${tag}`],
    ['an extra part', `${stored}:extra`],
    ['a short IV', `${ENCRYPTED_PREFIX}${Buffer.alloc(8).toString('base64')}:${tag}:${ct}`],
    ['a short tag', `${ENCRYPTED_PREFIX}${iv}:${Buffer.alloc(8).toString('base64')}:${ct}`],
    ['no marker (plaintext)', 'top secret notes'],
  ])('%s', (_name, bad) => {
    expect(() => decryptField(bad, 'resolutionNotes', key)).toThrow(/Cannot decrypt "resolutionNotes"/);
  });

  it('the wrong key', () => {
    expect(() => decryptField(stored, 'resolutionNotes', otherKey)).toThrow(/wrong ENCRYPTION_KEY/);
  });

  it('ciphertext moved to another column (the field name is authenticated)', () => {
    expect(() => decryptField(stored, 'description', key)).toThrow(/Cannot decrypt/);
    expect(decryptField(stored, 'resolutionNotes', key)).toBe('top secret notes');
  });

  it('the error never contains the plaintext', () => {
    try {
      decryptField(stored, 'description', key);
    } catch (e) {
      expect(String(e)).not.toContain('top secret');
    }
  });
});

describe('parseEncryptionKey', () => {
  it('accepts base64 of exactly 32 bytes', () => {
    const raw = randomBytes(32).toString('base64');
    expect(parseEncryptionKey(raw)).toHaveLength(32);
    expect(parseEncryptionKey(`  ${raw}\n`)).toHaveLength(32); // surrounding whitespace from .env files
  });

  it.each([
    ['missing', undefined, /ENCRYPTION_KEY is required/],
    ['empty', '', /ENCRYPTION_KEY is required/],
    ['blank', '   ', /ENCRYPTION_KEY is required/],
    ['31 bytes', randomBytes(31).toString('base64'), /exactly 32 bytes \(got 31\)/],
    ['33 bytes', randomBytes(33).toString('base64'), /exactly 32 bytes \(got 33\)/],
    ['hex instead of base64', randomBytes(32).toString('hex'), /exactly 32 bytes/],
    ['not base64 at all', 'this is definitely not a base64 key!!', /exactly 32 bytes/],
    ['a passphrase', 'correct horse battery staple', /exactly 32 bytes/],
    ['a URL-safe base64 key (right size, wrong alphabet)', Buffer.alloc(32, 0xfb).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'), /standard base64/],
    ['a key with a line break inside it', `${Buffer.alloc(32, 7).toString('base64').slice(0, 20)}\n${Buffer.alloc(32, 7).toString('base64').slice(20)}`, /standard base64/],
    ['a key with a stray character inside it', `${Buffer.alloc(32, 7).toString('base64').slice(0, 20)}*${Buffer.alloc(32, 7).toString('base64').slice(20)}`, /standard base64|exactly 32 bytes/],
  ])('rejects %s, with a hint on how to generate one', (_name, raw, message) => {
    expect(() => parseEncryptionKey(raw as string | undefined)).toThrow(message);
    expect(() => parseEncryptionKey(raw as string | undefined)).toThrow(/randomBytes\(32\)/);
  });
});

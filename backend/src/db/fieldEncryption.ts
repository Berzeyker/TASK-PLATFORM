/* eslint-disable @typescript-eslint/no-explicit-any */
import { config } from '../config';
import { decryptField, encryptField, isEncrypted } from '../utils/fieldCrypto';

/**
 * Column-level encryption (B-04), applied in one place so the routes do not change.
 * Keys are the model delegate names on the Prisma client (`prisma.ticket` -> "ticket").
 * Titles and emails stay readable on purpose (list views, notifications, the login key).
 */
export const ENCRYPTED_FIELDS: Record<string, readonly string[]> = {
  ticket: ['description', 'resolutionNotes', 'affectedDevice', 'location'],
  aiInteraction: ['querySanitized', 'answer'],
  aiFeedback: ['comment'],
};
const ALL_FIELDS = new Set(Object.values(ENCRYPTED_FIELDS).flat());

const WRITES = new Set(['create', 'createMany', 'createManyAndReturn', 'update', 'updateMany', 'upsert']);
const isPlain = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;

/** Throws if `node` mentions an encrypted column anywhere (used on where/orderBy: a search on ciphertext silently matches nothing). */
function findEncryptedKey(node: unknown): string | null {
  if (Array.isArray(node)) for (const item of node) { const hit = findEncryptedKey(item); if (hit) return hit; }
  else if (isPlain(node)) {
    for (const [key, value] of Object.entries(node)) {
      if (ALL_FIELDS.has(key)) return key;
      const hit = findEncryptedKey(value);
      if (hit) return hit;
    }
  }
  return null;
}

/** Nested writes (`interactions: { create: { querySanitized } }`) would store plaintext, so they are refused. */
function findNestedEncryptedWrite(data: unknown, depth = 0): string | null {
  if (Array.isArray(data)) for (const item of data) { const hit = findNestedEncryptedWrite(item, depth); if (hit) return hit; }
  else if (isPlain(data)) {
    for (const [key, value] of Object.entries(data)) {
      if (depth > 0 && ALL_FIELDS.has(key) && typeof value === 'string') return key;
      const hit = findNestedEncryptedWrite(value, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

function encryptRecord(model: string, record: any, key: Buffer): any {
  if (!isPlain(record)) return record;
  const out = { ...record };
  for (const field of ENCRYPTED_FIELDS[model] ?? []) {
    const v = out[field];
    if (typeof v === 'string') out[field] = encryptField(v, field, key);
    else if (isPlain(v) && typeof v.set === 'string') out[field] = { ...v, set: encryptField(v.set, field, key) }; // update syntax { set: "..." }
  }
  return out;
}

/** Decrypts every encrypted column anywhere in a result, including nested includes. Plaintext (legacy rows) passes through. */
function decryptResult(node: any, key: Buffer): any {
  if (Array.isArray(node)) return node.map((item) => decryptResult(item, key));
  if (!isPlain(node)) return node;
  const out: Record<string, any> = {};
  for (const [name, value] of Object.entries(node)) {
    out[name] = ALL_FIELDS.has(name) && isEncrypted(value) ? decryptField(value, name, key) : decryptResult(value, key);
  }
  return out;
}

function prepareArgs(model: string, op: string, args: any, key: Buffer): any {
  if (!args || typeof args !== 'object') return args;
  const next = { ...args };
  if (WRITES.has(op)) {
    const nested = findNestedEncryptedWrite(next.data) ?? findNestedEncryptedWrite(next.create) ?? findNestedEncryptedWrite(next.update);
    if (nested) throw new Error(`Cannot write "${nested}" through a nested relation write: sensitive columns must be written on their own model so they are encrypted (B-04).`);
    const mapData = (d: any) => (Array.isArray(d) ? d.map((row) => encryptRecord(model, row, key)) : encryptRecord(model, d, key));
    if ('data' in next) next.data = mapData(next.data);
    if (op === 'upsert') { next.create = mapData(next.create); next.update = mapData(next.update); }
  }
  for (const part of ['where', 'orderBy', 'cursor', 'distinct'] as const) {
    const hit = findEncryptedKey(next[part]);
    if (hit) throw new Error(`Cannot use "${hit}" in ${part}: it is stored encrypted, so filtering or sorting on it cannot work (B-04). Load the rows and filter in code.`);
  }
  return next;
}

function wrapDelegate(model: string, delegate: any, key: Buffer): any {
  return new Proxy(delegate, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof prop !== 'string' || typeof value !== 'function') return value;
      return async (args?: any, ...rest: any[]) => decryptResult(await value.call(target, prepareArgs(model, prop, args, key), ...rest), key);
    },
  });
}

/**
 * Wraps a Prisma client (or the transaction client handed to `$transaction` callbacks):
 * writes to the encrypted columns store ciphertext, reads return plaintext.
 * Not supported on purpose, because they would bypass or break the encryption: the array form of `$transaction`
 * (use the callback form), raw SQL on the encrypted tables (sees ciphertext), and fluent relation calls.
 */
export function withFieldEncryption<T extends object>(client: T, key: Buffer = config.encryptionKey): T {
  return new Proxy(client, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (prop === '$transaction') {
        return (arg: unknown, ...rest: unknown[]) => {
          if (typeof arg !== 'function') throw new Error('Use prisma.$transaction(async (tx) => {...}): the array form would bypass field encryption.');
          return (value as any).call(target, (tx: object) => arg(withFieldEncryption(tx, key)), ...rest);
        };
      }
      if (typeof prop === 'string' && !prop.startsWith('$') && !prop.startsWith('_') && value && typeof value === 'object') {
        return wrapDelegate(prop, value, key);
      }
      return typeof value === 'function' ? (value as any).bind(target) : value;
    },
  }) as T;
}

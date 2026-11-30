/* eslint-disable @typescript-eslint/no-explicit-any */
import { decryptField, ENCRYPTED_PREFIX, encryptField, isEncrypted } from '../utils/fieldCrypto';
import { ENCRYPTED_FIELDS } from './fieldEncryption';

export type MigrationSummary = Record<string, { plaintext: number; alreadyEncrypted: number }>;

type Options = { apply: boolean; batchSize?: number };

/**
 * Encrypts values that were stored as plaintext before B-04. Idempotent: values that already carry the `enc:v1:` marker
 * and NULLs are never touched, so it can be re-run after an interruption. Pass the RAW client (not the wrapped one).
 * Every ciphertext is decrypted back and compared before it is written. Without `apply` nothing is written (dry run).
 */
export async function encryptExistingRows(rawClient: any, key: Buffer, { apply, batchSize = 200 }: Options): Promise<MigrationSummary> {
  const summary: MigrationSummary = {};
  for (const [model, fields] of Object.entries(ENCRYPTED_FIELDS)) {
    for (const f of fields) summary[`${model}.${f}`] = { plaintext: 0, alreadyEncrypted: 0 };
    let lastId: string | number | undefined;
    for (;;) {
      const rows: any[] = await rawClient[model].findMany({
        where: {
          ...(lastId !== undefined ? { id: { gt: lastId } } : {}),
          OR: fields.map((f) => ({ [f]: { not: { startsWith: ENCRYPTED_PREFIX } } })), // NULLs never match
        },
        select: { id: true, ...Object.fromEntries(fields.map((f) => [f, true])) },
        orderBy: { id: 'asc' },
        take: batchSize,
      });
      if (!rows.length) break;
      for (const row of rows) {
        const data: Record<string, string> = {};
        for (const f of fields) {
          const value = row[f];
          if (typeof value !== 'string' || isEncrypted(value)) continue;
          const encrypted = encryptField(value, f, key);
          if (decryptField(encrypted, f, key) !== value) throw new Error(`Round-trip check failed for ${model}.${f} id=${row.id}; nothing more was written.`);
          data[f] = encrypted;
          summary[`${model}.${f}`].plaintext++;
        }
        if (apply && Object.keys(data).length) await rawClient[model].update({ where: { id: row.id }, data });
      }
      lastId = rows[rows.length - 1].id;
    }
  }
  return summary;
}

export type VerifySummary = { encrypted: number; plaintext: number; undecryptable: string[] };

/** Reads every sensitive value: counts how many are encrypted vs plaintext, and lists any that fail to decrypt (wrong key, corruption). */
export async function verifyEncryption(rawClient: any, key: Buffer): Promise<VerifySummary> {
  const result: VerifySummary = { encrypted: 0, plaintext: 0, undecryptable: [] };
  for (const [model, fields] of Object.entries(ENCRYPTED_FIELDS)) {
    let lastId: string | number | undefined;
    for (;;) {
      const rows: any[] = await rawClient[model].findMany({
        where: lastId !== undefined ? { id: { gt: lastId } } : {},
        select: { id: true, ...Object.fromEntries(fields.map((f) => [f, true])) },
        orderBy: { id: 'asc' },
        take: 500,
      });
      if (!rows.length) break;
      for (const row of rows) {
        for (const f of fields) {
          const value = row[f];
          if (typeof value !== 'string') continue;
          if (!isEncrypted(value)) { result.plaintext++; continue; }
          try { decryptField(value, f, key); result.encrypted++; } catch { result.undecryptable.push(`${model}.${f} id=${row.id}`); }
        }
      }
      lastId = rows[rows.length - 1].id;
    }
  }
  return result;
}

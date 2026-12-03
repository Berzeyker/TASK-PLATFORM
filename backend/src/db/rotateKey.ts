/* eslint-disable @typescript-eslint/no-explicit-any */
import { decryptField, encryptField, isEncrypted } from '../utils/fieldCrypto';
import { ENCRYPTED_FIELDS } from './fieldEncryption';

export type RotateSummary = Record<string, { reEncrypted: number; encrypted: number; alreadyNew: number }>;
export type RotateVerify = { withNewKey: number; withOldKey: number; plaintext: number; undecryptable: string[] };

type Options = { apply: boolean; batchSize?: number };

function decryptWith(value: string, field: string, key: Buffer): string | null {
  try {
    return decryptField(value, field, key);
  } catch {
    return null;
  }
}

/**
 * Rotates the field-encryption key. Every sensitive value is written with `newKey`:
 *  - ciphertext under `oldKey` is decrypted and re-encrypted;
 *  - plaintext values (rows from before field encryption existed) are encrypted too.
 * Idempotent and resumable: a value that already decrypts with `newKey` is left untouched, so an
 * interrupted run can be repeated. Every new ciphertext is decrypted back and compared before it is
 * written. Pass the RAW client (not the wrapped one). Without `apply` nothing is written.
 */
export async function rotateEncryptionKey(
  rawClient: any,
  oldKey: Buffer,
  newKey: Buffer,
  { apply, batchSize = 200 }: Options,
): Promise<RotateSummary> {
  const summary: RotateSummary = {};
  for (const [model, fields] of Object.entries(ENCRYPTED_FIELDS)) {
    for (const f of fields) summary[`${model}.${f}`] = { reEncrypted: 0, encrypted: 0, alreadyNew: 0 };
    let lastId: string | number | undefined;
    for (;;) {
      const rows: any[] = await rawClient[model].findMany({
        where: lastId !== undefined ? { id: { gt: lastId } } : {},
        select: { id: true, ...Object.fromEntries(fields.map((f) => [f, true])) },
        orderBy: { id: 'asc' },
        take: batchSize,
      });
      if (!rows.length) break;

      for (const row of rows) {
        const data: Record<string, string> = {};
        for (const f of fields) {
          const value = row[f];
          if (typeof value !== 'string') continue;

          let plaintext: string;
          if (isEncrypted(value)) {
            if (decryptWith(value, f, newKey) !== null) {
              summary[`${model}.${f}`].alreadyNew++; // already rotated: keep it, do not re-encrypt
              continue;
            }
            const decrypted = decryptWith(value, f, oldKey);
            if (decrypted === null) {
              throw new Error(
                `Cannot decrypt ${model}.${f} id=${row.id} with OLD_ENCRYPTION_KEY; nothing more was written.`,
              );
            }
            plaintext = decrypted;
            summary[`${model}.${f}`].reEncrypted++;
          } else {
            plaintext = value;
            summary[`${model}.${f}`].encrypted++;
          }

          const rotated = encryptField(plaintext, f, newKey);
          if (decryptField(rotated, f, newKey) !== plaintext) {
            throw new Error(`Round-trip check failed for ${model}.${f} id=${row.id}; nothing more was written.`);
          }
          data[f] = rotated;
        }
        if (apply && Object.keys(data).length) await rawClient[model].update({ where: { id: row.id }, data });
      }
      lastId = rows[rows.length - 1].id;
    }
  }
  return summary;
}

/** Counts how many sensitive values decrypt with the new key, only with the old one, are plaintext, or neither. */
export async function verifyRotation(rawClient: any, oldKey: Buffer, newKey: Buffer): Promise<RotateVerify> {
  const result: RotateVerify = { withNewKey: 0, withOldKey: 0, plaintext: 0, undecryptable: [] };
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
          if (!isEncrypted(value)) {
            result.plaintext++;
            continue;
          }
          if (decryptWith(value, f, newKey) !== null) result.withNewKey++;
          else if (decryptWith(value, f, oldKey) !== null) result.withOldKey++;
          else result.undecryptable.push(`${model}.${f} id=${row.id}`);
        }
      }
      lastId = rows[rows.length - 1].id;
    }
  }
  return result;
}

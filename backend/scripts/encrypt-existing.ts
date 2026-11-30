// Encrypts sensitive columns that were stored as plaintext before B-04.
//   npm run db:encrypt              dry run: reports what WOULD change, writes nothing
//   npm run db:encrypt -- --apply   encrypts (safe to re-run; already-encrypted values are skipped)
//   npm run db:encrypt -- --verify  checks that every encrypted value decrypts with the current ENCRYPTION_KEY
// Back up the database (or branch it in Neon) before --apply. Needs DATABASE_URL, DIRECT_URL and ENCRYPTION_KEY.
import { config } from '../src/config';
import { rawPrisma } from '../src/db/client';
import { encryptExistingRows, verifyEncryption } from '../src/db/encryptExisting';

async function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has('--verify')) {
    const result = await verifyEncryption(rawPrisma, config.encryptionKey);
    console.log(`encrypted values: ${result.encrypted}\nplaintext values: ${result.plaintext}`);
    if (result.undecryptable.length) {
      console.error(`CANNOT DECRYPT ${result.undecryptable.length} value(s): wrong ENCRYPTION_KEY, or corrupted data:\n  ${result.undecryptable.slice(0, 20).join('\n  ')}`);
      process.exitCode = 1;
    } else if (result.plaintext) {
      console.warn('Some values are still plaintext: run with --apply.');
      process.exitCode = 2;
    } else console.log('OK: everything is encrypted and decrypts with the current key.');
    return;
  }
  const apply = args.has('--apply');
  const summary = await encryptExistingRows(rawPrisma, config.encryptionKey, { apply });
  let total = 0;
  for (const [column, counts] of Object.entries(summary)) {
    total += counts.plaintext;
    console.log(`${column.padEnd(30)} ${apply ? 'encrypted' : 'would encrypt'}: ${counts.plaintext}`);
  }
  console.log(apply ? `\nDone: ${total} value(s) encrypted.` : `\nDry run: ${total} value(s) would be encrypted. Re-run with --apply to write.`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => rawPrisma.$disconnect());

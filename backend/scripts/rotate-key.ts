// Rotates the field-encryption key: decrypts with OLD_ENCRYPTION_KEY and re-encrypts with
// NEW_ENCRYPTION_KEY (plaintext rows are encrypted too).
//
//   OLD_ENCRYPTION_KEY=... NEW_ENCRYPTION_KEY=... npm run db:rotate-key            dry run
//   OLD_ENCRYPTION_KEY=... NEW_ENCRYPTION_KEY=... npm run db:rotate-key -- --apply  writes
//   OLD_ENCRYPTION_KEY=... NEW_ENCRYPTION_KEY=... npm run db:rotate-key -- --verify checks
//
// Stop the backend before --apply and back up the database (or branch it in Neon). Afterwards set
// ENCRYPTION_KEY to the new key and start the backend again. Safe to re-run if interrupted.
import { parseEncryptionKey } from '../src/utils/fieldCrypto';
import { rawPrisma } from '../src/db/client';
import { rotateEncryptionKey, verifyRotation } from '../src/db/rotateKey';

async function main() {
  const oldKey = parseEncryptionKey(process.env.OLD_ENCRYPTION_KEY);
  const newKey = parseEncryptionKey(process.env.NEW_ENCRYPTION_KEY);
  if (oldKey.equals(newKey)) throw new Error('OLD_ENCRYPTION_KEY and NEW_ENCRYPTION_KEY are the same.');

  const args = new Set(process.argv.slice(2));
  if (args.has('--verify')) {
    const result = await verifyRotation(rawPrisma, oldKey, newKey);
    console.log(
      `with new key: ${result.withNewKey}\nwith old key: ${result.withOldKey}\nplaintext: ${result.plaintext}`,
    );
    if (result.undecryptable.length) {
      console.error(
        `CANNOT DECRYPT ${result.undecryptable.length} value(s) with either key:\n  ${result.undecryptable
          .slice(0, 20)
          .join('\n  ')}`,
      );
      process.exitCode = 1;
    } else if (result.withOldKey || result.plaintext) {
      console.warn('Rotation is not finished: run with --apply.');
      process.exitCode = 2;
    } else console.log('OK: every value is encrypted with the new key.');
    return;
  }

  const apply = args.has('--apply');
  const summary = await rotateEncryptionKey(rawPrisma, oldKey, newKey, { apply });
  let total = 0;
  for (const [column, counts] of Object.entries(summary)) {
    total += counts.reEncrypted + counts.encrypted;
    console.log(
      `${column.padEnd(30)} ${apply ? 'rotated' : 'would rotate'}: ${counts.reEncrypted} · ` +
        `${apply ? 'encrypted' : 'would encrypt'}: ${counts.encrypted} · already new: ${counts.alreadyNew}`,
    );
  }
  console.log(
    apply
      ? `\nDone: ${total} value(s) written with the new key. Run --verify.`
      : `\nDry run: ${total} value(s) would be written. Re-run with --apply to write.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => rawPrisma.$disconnect());

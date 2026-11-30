# Field encryption (B-04)

Sensitive free text is stored **encrypted** (AES-256-GCM) in the database. The application code is unchanged: it writes and
reads plaintext, and `src/prisma.ts` encrypts on the way in and decrypts on the way out.

## What is encrypted

| Table | Columns |
|---|---|
| `Ticket` | `description`, `resolutionNotes`, `affectedDevice`, `location` |
| `AiInteraction` | `querySanitized`, `answer` |
| `AiFeedback` | `comment` (my addition: free text from users, same sensitivity) |

The list lives in `ENCRYPTED_FIELDS` (`src/db/fieldEncryption.ts`).

**Deliberately not encrypted:** ticket `title` (list views, notifications; tell people not to put personal data in it),
user emails (the login key), knowledge-base content (it is meant to be shared; note that *Convert to KB* copies the resolution
notes into a draft in clear text, so review drafts before publishing), uploaded files on disk, and audit/notification rows
(they hold ids, statuses and file names, never ticket text; a test checks this).

## Format

```
enc:v1:<iv>:<authTag>:<ciphertext>        (base64 parts; 12-byte random IV, 16-byte tag)
```

`enc:v1:` marks a value as encrypted (so the migration can be re-run safely) and leaves room for key rotation. The
**field name is authenticated** (GCM additional data): ciphertext copied from `resolutionNotes` into `description` fails to
decrypt. Tampered, truncated or wrongly-keyed values make the request fail with 500; garbage is never returned.
Ciphertext copied *between rows* is not detected (that would need the row id bound in too).

## The key

- `ENCRYPTION_KEY`: base64 of exactly 32 random bytes, standard alphabet, no line breaks. `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
- The API **refuses to start** if it is missing or malformed.
- Store it like `JWT_SECRET`: environment or secret manager, never in git, **never next to the database backups**.
- **Losing the key loses the data.** Keep an offline copy somewhere safe (a password manager).
- A restored backup or a Neon branch contains the same ciphertext: it needs the same key.
- Rotation is not implemented. The `v1` marker is there so a `v2` key can be introduced later (read both, write the new one, re-encrypt with a script like `db:encrypt`).

## Turning it on for an existing database

1. Set `ENCRYPTION_KEY` in the environment and deploy. New and edited values are encrypted from now on; old rows stay readable as plaintext.
2. **Back up first** (in Neon: create a branch).
3. `npm run db:encrypt` shows what *would* change. Nothing is written.
4. `npm run db:encrypt -- --apply` encrypts the old values. Safe to re-run; already-encrypted values and NULLs are skipped; each value is decrypted back and compared before it is written.
5. `npm run db:encrypt -- --verify` reads everything and confirms it decrypts with the current key (run it after any restore or key change; exit code 1 = cannot decrypt, 2 = plaintext remains).

## What you cannot do any more

You cannot filter or sort in SQL on an encrypted column (a `LIKE` on ciphertext matches nothing). The wrapper **throws** if code tries
(`where`, `orderBy`, `cursor`, `distinct`, also through a relation), instead of quietly returning nothing. The same goes for:
nested relation writes of sensitive text, and the array form of `prisma.$transaction([...])`. Use the callback form.
Ticket search today is by status/priority only, and the knowledge base is not encrypted, so nothing in the product is affected.
Raw SQL (`$queryRaw`) sees ciphertext; that is what makes the encryption real.

## Adding another encrypted column

1. Add it to `ENCRYPTED_FIELDS`.
2. Run `npm run db:encrypt -- --apply` to convert existing rows.
3. Extend `tests/encryption.test.ts` (and the exact-list test at its end).

## Tested

`tests/fieldCrypto.test.ts` (primitives, tampering, key validation), `tests/encryption.test.ts` (API plaintext, stored ciphertext, guard
rails, legacy rows, AI records), `tests/encryptExisting.test.ts` (migration: dry run, batches, idempotence, interruption, verify),
`tests/proxy.test.ts` (startup refuses a bad key). 29 deliberately planted bugs were each caught.
Not exercised here: Prisma's real client under the wrapper (no database engine in the build sandbox). The first `npm test` on your Neon branch does.

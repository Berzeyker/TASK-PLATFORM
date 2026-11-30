import { rawPrisma } from './db/client';
import { withFieldEncryption } from './db/fieldEncryption';

/** The client the application uses: sensitive columns are encrypted on write and decrypted on read (B-04). */
export const prisma = withFieldEncryption(rawPrisma);

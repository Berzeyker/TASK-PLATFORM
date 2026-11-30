import { PrismaClient } from '@prisma/client';

/**
 * The plain Prisma client: sees values exactly as stored (ciphertext for the encrypted columns).
 * Application code must use `prisma` from '../prisma' instead. This one is for the encryption migration and for tests
 * that check what is really in the database.
 */
export const rawPrisma = new PrismaClient();

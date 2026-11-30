import { vi } from 'vitest';

// Offline mode: every test file gets a fresh in-memory database seeded like prisma/seed.ts.
// Only the RAW client is replaced, so the real field-encryption wrapper in src/prisma.ts still runs on top of it.
vi.mock('../../src/db/client', async () => {
  const { createFakePrisma, seedFake } = await import('./fakePrisma');
  const fake = createFakePrisma();
  seedFake(fake.db);
  return { rawPrisma: fake.prisma };
});

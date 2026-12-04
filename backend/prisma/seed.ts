import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PrismaClient, Role } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { normalizeEmail } from '../src/utils/email';

const prisma = new PrismaClient();

interface KbSeedArticle {
  article_id: string;
  title: string;
  category: string;
  content: string;
}

async function main() {
  const pw = await bcrypt.hash('ChangeMe123!', 10); // DEV ONLY: change before any real deployment
  const users: [string, string, Role][] = [
    ['admin@task.local', 'Admin User', 'ADMIN'],
    ['agent@task.local', 'Agent User', 'AGENT'],
    ['manager@task.local', 'Manager User', 'MANAGER'],
    ['employee@task.local', 'Employee User', 'EMPLOYEE'],
  ];
  for (const [rawEmail, fullName, role] of users) {
    const email = normalizeEmail(rawEmail);
    await prisma.user.upsert({ where: { email }, update: {}, create: { email, fullName, role, passwordHash: pw } });
  }
  for (const name of ['Hardware', 'Software', 'Network', 'Account & Access', 'Email', 'Other'])
    await prisma.category.upsert({ where: { name }, update: {}, create: { name } });

  // The AI service indexes these same manuals at build time (ai-service/data/seed_manuals.json) using
  // the article_id as vector id (KB-001, KB-002, ...). The backend also needs them in Postgres because
  // the assistant may only cite articles the user's role is allowed to read. Without this, a fresh
  // database starts with zero articles and every question is escalated.
  const seedPath = path.join(__dirname, 'seed-data', 'kb-articles.json');
  const manuals = JSON.parse(readFileSync(seedPath, 'utf8')) as KbSeedArticle[];
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: normalizeEmail('admin@task.local') } });

  const categoryIds = new Map<string, number>();
  for (const name of [...new Set(manuals.map((manual) => manual.category))]) {
    const category = await prisma.category.upsert({ where: { name }, update: {}, create: { name } });
    categoryIds.set(name, category.id);
  }

  for (const manual of manuals) {
    const id = Number.parseInt(manual.article_id.replace(/\D/g, ''), 10);
    await prisma.kbArticle.upsert({
      where: { id },
      // Never overwrite articles edited from the app: the seed only fills in what is missing.
      update: {},
      create: {
        id,
        title: manual.title,
        content: manual.content,
        status: 'PUBLISHED',
        visibilityRole: 'EMPLOYEE',
        categoryId: categoryIds.get(manual.category) ?? null,
        tags: [],
        authorId: admin.id,
        publishedAt: new Date(),
      },
    });
  }

  // Explicit ids do not advance the sequence, so move it past the seeded rows or the next
  // article created from the app would collide with an existing id.
  await prisma.$executeRawUnsafe(
    `SELECT setval(pg_get_serial_sequence('"KbArticle"', 'id'), (SELECT COALESCE(MAX(id), 0) FROM "KbArticle"))`,
  );
}

main().finally(() => prisma.$disconnect());

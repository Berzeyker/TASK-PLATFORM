import { z } from 'zod';

/**
 * Emails are case-insensitive in practice. We store them trimmed and lower-cased so the same person
 * cannot end up with two accounts ("Ana@x.com" and "ana@x.com") and so login always matches the row
 * the admin created. PostgreSQL enforces it too, with a unique index on lower(email)
 * (prisma/migrations/20261203000000_user_email_case_insensitive).
 */
export const normalizeEmail = (raw: string): string => raw.trim().toLowerCase();

/** Validates and normalizes in one step: max 254 chars (RFC 5321), valid address, lower-case. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'El correo no puede superar los 254 caracteres')
  .email('Correo electrónico inválido');

-- Emails are case-insensitive. The application stores them trimmed and lower-cased, and this
-- migration enforces the same rule at the database level: two accounts can no longer differ only
-- by capitalization, and login can rely on an exact lookup of the normalized address.

-- If normalizing would merge two existing accounts, stop with a readable error instead of a
-- generic unique-violation. Fix those rows by hand (merge or rename) and re-run the migration.
DO $$
DECLARE
  duplicated text;
BEGIN
  SELECT lower(trim(email)) INTO duplicated
  FROM "User"
  GROUP BY lower(trim(email))
  HAVING count(*) > 1
  LIMIT 1;

  IF duplicated IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot normalize User.email: "%" is used by more than one account', duplicated;
  END IF;
END $$;

UPDATE "User" SET email = lower(trim(email)) WHERE email <> lower(trim(email));

CREATE UNIQUE INDEX "User_email_lower_key" ON "User" (lower(email));

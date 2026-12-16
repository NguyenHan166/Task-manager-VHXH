BEGIN;

-- Leave extensions and other legacy contact details intact. A collision
-- rolls back the entire migration instead of picking an account to own it.
LOCK TABLE "users" IN SHARE ROW EXCLUSIVE MODE;
WITH contacts AS (
    SELECT id, regexp_replace(
        translate(regexp_replace(phone_number, '^[[:space:]]+|[[:space:]]+$', '', 'g'), ' .-', ''),
        '^\+84', '0'
    ) AS phone
    FROM "users"
    WHERE phone_number IS NOT NULL
)
UPDATE "users" u
SET phone_number = c.phone
FROM contacts c
WHERE u.id = c.id
  AND c.phone ~ '^0([35789][0-9]{8}|2[0-9]{9})$'
  AND u.phone_number <> c.phone;

CREATE UNIQUE INDEX "users_login_phone_number_key" ON "users" ("phone_number")
    WHERE phone_number ~ '^0([35789][0-9]{8}|2[0-9]{9})$';

COMMIT;

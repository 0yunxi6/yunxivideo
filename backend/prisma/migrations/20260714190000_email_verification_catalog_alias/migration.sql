ALTER TABLE "users"
  ADD COLUMN "isEmailVerified" BOOLEAN NOT NULL DEFAULT false;

-- Existing accounts predate email confirmation and must remain usable.
UPDATE "users" SET "isEmailVerified" = true;

CREATE TABLE "email_verification_tokens" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "codeHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "email_verification_tokens_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "email_verification_tokens_userId_createdAt_idx"
  ON "email_verification_tokens"("userId", "createdAt");
CREATE INDEX "email_verification_tokens_expiresAt_idx"
  ON "email_verification_tokens"("expiresAt");
ALTER TABLE "email_verification_tokens"
  ADD CONSTRAINT "email_verification_tokens_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "catalog_aliases" (
  "id" TEXT NOT NULL,
  "providerId" TEXT NOT NULL,
  "staleVodId" TEXT NOT NULL,
  "canonicalVodId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "catalog_aliases_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "catalog_aliases_providerId_staleVodId_key"
  ON "catalog_aliases"("providerId", "staleVodId");
CREATE INDEX "catalog_aliases_expiresAt_idx"
  ON "catalog_aliases"("expiresAt");

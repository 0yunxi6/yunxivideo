CREATE TYPE "QrLoginStatus" AS ENUM ('PENDING', 'CONFIRMED', 'CONSUMED', 'CANCELLED', 'EXPIRED');

CREATE TABLE "qr_login_sessions" (
    "id" TEXT NOT NULL,
    "challengeHash" TEXT NOT NULL,
    "status" "QrLoginStatus" NOT NULL DEFAULT 'PENDING',
    "userId" TEXT,
    "browserUserAgent" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "confirmedAt" TIMESTAMP(3),
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "qr_login_sessions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "qr_login_sessions_challengeHash_key" ON "qr_login_sessions"("challengeHash");
CREATE INDEX "qr_login_sessions_status_expiresAt_idx" ON "qr_login_sessions"("status", "expiresAt");
CREATE INDEX "qr_login_sessions_userId_idx" ON "qr_login_sessions"("userId");

ALTER TABLE "qr_login_sessions"
ADD CONSTRAINT "qr_login_sessions_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "mobile_history" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "seriesTitle" TEXT NOT NULL DEFAULT '',
    "episode" TEXT NOT NULL DEFAULT '',
    "platform" TEXT NOT NULL DEFAULT '',
    "platformLabel" TEXT NOT NULL DEFAULT '',
    "cover" TEXT NOT NULL DEFAULT '',
    "apiUrl" TEXT NOT NULL DEFAULT '',
    "apiName" TEXT NOT NULL DEFAULT '',
    "quality" TEXT NOT NULL DEFAULT 'auto',
    "playCount" INTEGER NOT NULL DEFAULT 1,
    "positionSeconds" INTEGER NOT NULL DEFAULT 0,
    "durationSeconds" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mobile_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mobile_favorites" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "seriesTitle" TEXT NOT NULL DEFAULT '',
    "episode" TEXT NOT NULL DEFAULT '',
    "cover" TEXT NOT NULL DEFAULT '',
    "platform" TEXT NOT NULL DEFAULT '',
    "platformLabel" TEXT NOT NULL DEFAULT '',
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mobile_favorites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "mobile_history_userId_updatedAt_idx" ON "mobile_history"("userId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "mobile_history_userId_sourceUrl_key" ON "mobile_history"("userId", "sourceUrl");

-- CreateIndex
CREATE INDEX "mobile_favorites_userId_idx" ON "mobile_favorites"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "mobile_favorites_userId_sourceUrl_key" ON "mobile_favorites"("userId", "sourceUrl");

-- AddForeignKey
ALTER TABLE "mobile_history" ADD CONSTRAINT "mobile_history_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobile_favorites" ADD CONSTRAINT "mobile_favorites_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

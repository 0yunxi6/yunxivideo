ALTER TABLE "mobile_history"
  ADD COLUMN "catalogRef" TEXT NOT NULL DEFAULT '';

ALTER TABLE "mobile_favorites"
  ADD COLUMN "catalogRef" TEXT NOT NULL DEFAULT '';

CREATE INDEX "mobile_history_userId_catalogRef_idx"
  ON "mobile_history"("userId", "catalogRef");

CREATE INDEX "mobile_favorites_userId_catalogRef_idx"
  ON "mobile_favorites"("userId", "catalogRef");

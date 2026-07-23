import type { PlayHistory } from "../types";

const SOURCE_INDEX_KEY = "vip-play-source-index";

function routeKey(providerId: string, vodId: string): string {
  return `${providerId}::${vodId}`;
}

function readMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(SOURCE_INDEX_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, number>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function rememberPlaySource(
  providerId: string,
  vodId: string,
  sourceIndex: number,
): void {
  try {
    const map = readMap();
    map[routeKey(providerId, vodId)] = Math.max(0, sourceIndex);
    localStorage.setItem(SOURCE_INDEX_KEY, JSON.stringify(map));
  } catch {
    /* Local storage can be unavailable; playback still falls back to line 1. */
  }
}

function readPlaySource(providerId: string, vodId: string): number {
  return readMap()[routeKey(providerId, vodId)] ?? 0;
}

export function buildHistoryPlayPath(item: PlayHistory): string {
  const params = new URLSearchParams();
  params.set("provider", item.providerId);
  params.set("source", String(readPlaySource(item.providerId, item.vodId)));
  params.set("ep", String(item.episodeIndex));
  return `/play/${encodeURIComponent(item.vodId)}?${params.toString()}`;
}

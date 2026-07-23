import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Clock3, Trash2, Play } from "lucide-react";
import { api } from "../api";
import type { PlayHistory } from "../types";
import { EmptyState } from "../components/EmptyState";
import { LazyImage } from "../components/LazyImage";
import { MediaGridSkeleton } from "../components/MediaGridSkeleton";
import { buildHistoryPlayPath } from "../utils/playRoute";
const HISTORY_PATH = "/history";
const HISTORY_CACHE_TTL_MS = 60_000;

export function HistoryPage() {
  const initialHistory = api.peek<PlayHistory[]>(HISTORY_PATH);
  const [items, setItems] = useState<PlayHistory[]>(initialHistory ?? []);
  const [loading, setLoading] = useState(!initialHistory);
  const navigate = useNavigate();

  async function load() {
    const cached = api.peek<PlayHistory[]>(HISTORY_PATH);
    if (cached) {
      setItems(cached);
    }
    setLoading(!cached);
    try {
      setItems(
        await api.get<PlayHistory[]>(HISTORY_PATH, true, {
          ttlMs: HISTORY_CACHE_TTL_MS,
        }),
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function remove(id: string) {
    await api.delete(`/history/${id}`);
    api.invalidate(HISTORY_PATH);
    setItems((prev) => prev.filter((i) => i.id !== id));
  }

  async function clearAll() {
    await api.delete("/history/clear");
    api.invalidate(HISTORY_PATH);
    setItems([]);
  }

  function resume(h: PlayHistory) {
    navigate(buildHistoryPlayPath(h));
  }

  function progressPct(h: PlayHistory) {
    if (!h.durationSec) return 0;
    return Math.min(100, Math.round((h.positionSec / h.durationSec) * 100));
  }

  return (
    <div className="library-page">
      <div className="list-head">
        <div>
          <h2>
            <Clock3 size={20} /> 继续观看
          </h2>
          {!loading ? <p>{items.length} 条观看记录</p> : null}
        </div>
        {items.length > 0 ? (
          <button className="ghost-btn" type="button" onClick={clearAll}>
            <Trash2 size={15} /> 清空记录
          </button>
        ) : null}
      </div>

      {loading ? (
        <MediaGridSkeleton count={12} className="library-media-grid" />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Clock3 size={28} />}
          title="还没有观看记录"
          description="开始播放后，这里会自动记录你的续播进度。"
          action={
            <Link to="/" className="empty-link">
              去首页看看
            </Link>
          }
        />
      ) : (
        <div className="media-grid library-media-grid history-media-grid">
          {items.map((h) => (
            <div key={h.id} className="history-card">
              <button
                className="history-poster"
                type="button"
                onClick={() => resume(h)}
                aria-label={`继续观看 ${h.title}`}
              >
                <LazyImage src={h.cover} alt={h.title} />
                <div className="media-hover">
                  <span className="media-play">
                    <Play size={20} fill="currentColor" />
                  </span>
                </div>
                {progressPct(h) > 0 ? (
                  <div className="history-progress">
                    <span style={{ width: `${progressPct(h)}%` }} />
                  </div>
                ) : null}
              </button>
              <div className="media-meta">
                <strong className="media-name">{h.title}</strong>
                <span className="media-sub">
                  {h.episodeName ? `看到 ${h.episodeName}` : "已观看"}
                </span>
              </div>
              <button
                className="history-del"
                type="button"
                onClick={() => remove(h.id)}
                title="删除记录"
                aria-label={`删除 ${h.title} 的观看记录`}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

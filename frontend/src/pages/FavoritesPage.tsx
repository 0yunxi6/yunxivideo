import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Star, Trash2 } from "lucide-react";
import { api } from "../api";
import type { Favorite } from "../types";
import { MediaCard } from "../components/MediaCard";
import { EmptyState } from "../components/EmptyState";
import { MediaGridSkeleton } from "../components/MediaGridSkeleton";

const FAVORITES_PATH = "/favorites";
const FAVORITES_CACHE_TTL_MS = 60_000;

export function FavoritesPage() {
  const initialFavorites = api.peek<Favorite[]>(FAVORITES_PATH);
  const [items, setItems] = useState<Favorite[]>(initialFavorites ?? []);
  const [loading, setLoading] = useState(!initialFavorites);

  useEffect(() => {
    (async () => {
      const cached = api.peek<Favorite[]>(FAVORITES_PATH);
      if (cached) {
        setItems(cached);
      }
      setLoading(!cached);
      try {
        setItems(
          await api.get<Favorite[]>(FAVORITES_PATH, true, {
            ttlMs: FAVORITES_CACHE_TTL_MS,
          }),
        );
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function removeFavorite(id: string) {
    await api.delete(`/favorites/${id}`);
    api.invalidate(FAVORITES_PATH);
    setItems((prev) => prev.filter((item) => item.id !== id));
  }

  return (
    <div className="library-page">
      <div className="list-head">
        <div>
          <h2>
            <Star size={20} /> 我的收藏
          </h2>
          {!loading ? <p>{items.length} 个收藏</p> : null}
        </div>
      </div>

      {loading ? (
        <MediaGridSkeleton count={12} className="library-media-grid" />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Star size={28} />}
          title="还没有收藏"
          description="在详情页点收藏后，喜欢的内容会出现在这里。"
          action={
            <Link to="/" className="empty-link">
              去首页逛逛
            </Link>
          }
        />
      ) : (
        <div className="media-grid library-media-grid favorites-media-grid">
          {items.map((fav) => (
            <div className="favorite-card" key={fav.id}>
              <MediaCard
                providerId={fav.providerId}
                item={{
                  vodId: fav.vodId,
                  name: fav.title,
                  cover: fav.cover,
                  remarks: fav.remarks,
                  year: null,
                  area: null,
                  typeName: null,
                  score: null,
                }}
              />
              <button
                className="favorite-remove"
                type="button"
                title="取消收藏"
                aria-label={`取消收藏 ${fav.title}`}
                onClick={() => removeFavorite(fav.id)}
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

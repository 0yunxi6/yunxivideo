import { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams, useNavigate, Link } from "react-router-dom";
import { ListVideo, Star, Play, ChevronLeft } from "lucide-react";
import { api, ApiError, tokenStore } from "../api";
import type {
  DetailResult,
  Favorite,
  MediaDetail,
  OfficialEpisodeListResult,
  PlaySource,
} from "../types";
import { EmptyState } from "../components/EmptyState";
import { mediaImageUrl } from "../utils/posterFallback";

const FALLBACK =
  "data:image/svg+xml;charset=utf-8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="280"><rect width="100%" height="100%" fill="#1b2229"/></svg>`,
  );
const DETAIL_CACHE_TTL_MS = 30 * 60_000;
const USER_LIST_CACHE_TTL_MS = 60_000;
const OFFICIAL_EPISODES_CACHE_TTL_MS = 60 * 60_000;

function buildDetailPath(vodId: string, providerId?: string) {
  const q = providerId ? `?providerId=${providerId}` : "";
  return `/catalog/detail/${encodeURIComponent(vodId)}${q}`;
}

export function DetailPage() {
  const { vodId = "" } = useParams();
  const [searchParams] = useSearchParams();
  const providerId = searchParams.get("provider") ?? undefined;
  const navigate = useNavigate();
  const initialDetail = api.peek<DetailResult>(
    buildDetailPath(vodId, providerId),
    false,
    undefined,
    "local",
  );

  const [detail, setDetail] = useState<MediaDetail | null>(
    initialDetail?.detail ?? null,
  );
  const [resolvedProvider, setResolvedProvider] = useState<string>(
    initialDetail?.providerId ?? "",
  );
  const [officialEpisodes, setOfficialEpisodes] =
    useState<OfficialEpisodeListResult | null>(null);
  const [officialEpisodesLoading, setOfficialEpisodesLoading] = useState(false);
  const [activeSource, setActiveSource] = useState(0);
  const [loading, setLoading] = useState(!initialDetail);
  const [error, setError] = useState("");
  const [favorited, setFavorited] = useState(false);

  useEffect(() => {
    let active = true;
    const path = buildDetailPath(vodId, providerId);
    setOfficialEpisodes(null);
    setOfficialEpisodesLoading(false);
    const cached = api.peek<DetailResult>(path, false, undefined, "local");
    if (cached) {
      setDetail(cached.detail);
      setResolvedProvider(cached.providerId);
    }
    (async () => {
      setLoading(!cached);
      setError("");
      try {
        const res = await api.get<DetailResult>(path, false, {
          ttlMs: DETAIL_CACHE_TTL_MS,
          storage: "local",
        });
        if (!active) return;
        setDetail(res.detail);
        setResolvedProvider(res.providerId);
        // 默认选中第一条线路（采集源原始顺序，统一经解析源播放）
      } catch (err) {
        if (active) setError(err instanceof ApiError ? err.message : "加载失败");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [vodId, providerId]);

  useEffect(() => {
    if (!detail) return;
    let active = true;
    const params = new URLSearchParams({ title: detail.name });
    const sourceFrom = detail.playSources[0]?.from;
    if (sourceFrom) params.set("sourceFrom", sourceFrom);
    const path = `/resolve/episodes?${params.toString()}`;
    const cached = api.peek<OfficialEpisodeListResult>(
      path,
      false,
      undefined,
      "session",
    );
    setOfficialEpisodes(cached ?? null);
    setOfficialEpisodesLoading(!cached);

    (async () => {
      try {
        const result = await api.get<OfficialEpisodeListResult>(path, false, {
          ttlMs: OFFICIAL_EPISODES_CACHE_TTL_MS,
          storage: "session",
        });
        if (active) setOfficialEpisodes(result);
      } catch {
        if (active) setOfficialEpisodes(null);
      } finally {
        if (active) setOfficialEpisodesLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [detail]);

  // 查询是否已收藏
  useEffect(() => {
    if (!detail || !resolvedProvider) return;
    if (!tokenStore.access) {
      setFavorited(false);
      return;
    }
    (async () => {
      try {
        const favs = await api.get<Favorite[]>("/favorites", true, {
          ttlMs: USER_LIST_CACHE_TTL_MS,
        });
        const found = favs.find(
          (f) => f.providerId === resolvedProvider && f.vodId === vodId,
        );
        setFavorited(!!found);
      } catch {
        // 未登录忽略
      }
    })();
  }, [detail, resolvedProvider, vodId]);

  const currentSource = useMemo<PlaySource | null>(() => {
    if (!officialEpisodes?.episodes.length) return null;
    return {
      from: officialEpisodes.platform ?? "official",
      isDirect: false,
      episodes: officialEpisodes.episodes,
    };
  }, [officialEpisodes]);
  const episodeCount = currentSource?.episodes.length ?? 0;

  async function toggleFavorite() {
    if (!detail) return;
    const loginState = {
      from: {
        pathname: `/detail/${vodId}`,
        search: providerId ? `?provider=${providerId}` : "",
      },
      reason: "favorite",
    };
    if (!tokenStore.access) {
      navigate("/login", {
        state: loginState,
      });
      return;
    }
    try {
      if (favorited) {
        await api.delete(
          `/favorites/vod?providerId=${resolvedProvider}&vodId=${vodId}`,
        );
        api.invalidate("/favorites");
        setFavorited(false);
      } else {
        await api.post<Favorite>("/favorites", {
          providerId: resolvedProvider,
          vodId,
          title: detail.name,
          cover: detail.cover ?? undefined,
          remarks: detail.remarks ?? undefined,
        });
        api.invalidate("/favorites");
        setFavorited(true);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        navigate("/login", { state: loginState });
      }
    }
  }

  function playEpisode(epIndex: number) {
    const params = new URLSearchParams();
    params.set("provider", resolvedProvider);
    params.set("source", "0");
    params.set("ep", String(epIndex));
    navigate(`/play/${encodeURIComponent(vodId)}?${params.toString()}`);
  }

  if (loading) {
    return <div className="grid-loading">加载中…</div>;
  }
  if (error || !detail) {
    return (
      <div className="detail-error">
        <p className="error-line">{error || "未找到影片"}</p>
        <Link className="back-link" to="/">
          <ChevronLeft size={16} /> 返回首页
        </Link>
      </div>
    );
  }

  return (
    <div className="detail-page">
      <div
        className="detail-hero"
        style={{
          backgroundImage: detail.cover
            ? `linear-gradient(90deg, rgba(10,12,15,.98) 8%, rgba(10,12,15,.7) 50%, rgba(10,12,15,.96) 100%), url(${mediaImageUrl(detail.cover)})`
            : undefined,
        }}
      >
        <div className="detail-hero-inner">
          <img
            className="detail-cover"
            src={mediaImageUrl(detail.cover) || FALLBACK}
            alt={detail.name}
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).src = FALLBACK;
            }}
          />
          <div className="detail-info">
            <Link className="detail-topline" to="/">
              <ChevronLeft size={15} /> 返回首页
            </Link>
            <h1>{detail.name}</h1>
            <div className="detail-tags">
              {detail.score && detail.score !== "0.0" ? (
                <span className="tag-score">{detail.score} 分</span>
              ) : null}
              {episodeCount ? <span className="tag">{episodeCount} 集</span> : null}
              {[detail.year, detail.area, detail.typeName, detail.lang]
                .filter(Boolean)
                .map((t) => (
                  <span key={t} className="tag">
                    {t}
                  </span>
                ))}
              {detail.remarks ? <span className="tag">{detail.remarks}</span> : null}
            </div>
            {detail.director ? (
              <p className="detail-line">
                <span>导演</span>
                {detail.director}
              </p>
            ) : null}
            {detail.actor ? (
              <p className="detail-line">
                <span>主演</span>
                {detail.actor}
              </p>
            ) : null}
            <div className="detail-actions">
              <button
                className="detail-play"
                onClick={() => playEpisode(0)}
                disabled={!currentSource || officialEpisodesLoading}
              >
                <Play size={18} fill="currentColor" /> 播放
              </button>
              <button
                className={`detail-fav ${favorited ? "active" : ""}`}
                onClick={toggleFavorite}
              >
                <Star size={18} fill={favorited ? "currentColor" : "none"} />
                {favorited ? "已收藏" : "收藏"}
              </button>
            </div>
          </div>
        </div>
      </div>

      {detail.content ? (
        <section className="detail-section">
          <h3 className="section-title">简介</h3>
          <p className="detail-content">{detail.content}</p>
        </section>
      ) : null}

      {/* 播放源切换 */}
      {officialEpisodesLoading ? (
        <section className="detail-section">
          <h3 className="section-title">正在核验官方播放页</h3>
          <p className="detail-content">
            正在同步腾讯、哔哩哔哩、优酷、芒果和爱奇艺的官方选集。
          </p>
        </section>
      ) : currentSource ? (
        <section className="detail-section">
          <div className="ep-header">
            <h3 className="section-title">
              选集
              {currentSource?.episodes.length ? (
                <span>{currentSource.episodes.length}</span>
              ) : null}
            </h3>
            {(detail?.playSources.length ?? 0) > 1 && currentSource.from === "legacy" ? (
              <div className="source-tabs">
                {(detail?.playSources ?? []).map((s, i) => (
                  <button
                    key={`${s.from}-${i}`}
                    className={`source-tab ${i === activeSource ? "active" : ""}`}
                    onClick={() => setActiveSource(i)}
                  >
                    {`线路${i + 1}`}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="ep-grid">
            {currentSource?.episodes.map((ep) => (
              <button
                key={ep.index}
                className="ep-cell"
                onClick={() => playEpisode(ep.index)}
                title={ep.name}
              >
                {ep.name}
              </button>
            ))}
          </div>
        </section>
      ) : (
        <section className="detail-section">
          <EmptyState
            icon={<ListVideo size={28} />}
            title="暂无可播放剧集"
            description="可以先收藏，稍后再回来查看更新。"
          />
        </section>
      )}
    </div>
  );
}

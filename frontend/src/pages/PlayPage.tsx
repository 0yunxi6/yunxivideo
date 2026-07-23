import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams, useNavigate, Link } from "react-router-dom";
import {
  ChevronLeft,
  ListVideo,
  RefreshCw,
  SkipBack,
  SkipForward,
} from "lucide-react";
import { api, ApiError, tokenStore } from "../api";
import type {
  DetailResult,
  EpisodeResolveResult,
  MediaDetail,
  OfficialEpisodeListResult,
  ParseSource,
  PlaySource,
} from "../types";
import { EmptyState } from "../components/EmptyState";
import { rememberPlaySource } from "../utils/playRoute";

const DETAIL_CACHE_TTL_MS = 30 * 60_000;
const RESOLVE_CACHE_TTL_MS = 5 * 60_000;
const SOURCES_CACHE_TTL_MS = 10 * 60_000;
const OFFICIAL_EPISODES_CACHE_TTL_MS = 60 * 60_000;
const PREFERRED_SOURCE_KEY = "vip-parse-source";
const PREFERRED_SOURCE_VERSION_KEY = "vip-parse-source-version";
const PREFERRED_SOURCE_VERSION = "20260713-xmflv-default";

const resolveCache = new Map<
  string,
  { expiresAt: number; value: EpisodeResolveResult }
>();

function readResolveCache(key: string): EpisodeResolveResult | null {
  const cached = resolveCache.get(key);
  if (!cached) return null;
  if (cached.expiresAt <= Date.now()) {
    resolveCache.delete(key);
    return null;
  }
  return cached.value;
}

function writeResolveCache(key: string, value: EpisodeResolveResult) {
  resolveCache.set(key, {
    expiresAt: Date.now() + RESOLVE_CACHE_TTL_MS,
    value,
  });
}

function readIndex(value: string | null): number {
  const parsed = Number(value ?? "0");
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
}

export function PlayPage() {
  const { vodId = "" } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const providerId = searchParams.get("provider") ?? undefined;
  const sourceIndex = readIndex(searchParams.get("source"));
  const epIndex = readIndex(searchParams.get("ep"));

  const [detail, setDetail] = useState<MediaDetail | null>(null);
  const [resolvedProvider, setResolvedProvider] = useState("");
  const [officialEpisodes, setOfficialEpisodes] =
    useState<OfficialEpisodeListResult | null>(null);
  const [officialEpisodesLoading, setOfficialEpisodesLoading] = useState(false);
  const [resolved, setResolved] = useState<EpisodeResolveResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [parseSources, setParseSources] = useState<ParseSource[]>([]);
  const [manualSourceId, setManualSourceId] = useState<string | null>(() => {
    try {
      if (localStorage.getItem(PREFERRED_SOURCE_VERSION_KEY) !== PREFERRED_SOURCE_VERSION) {
        localStorage.removeItem(PREFERRED_SOURCE_KEY);
        localStorage.setItem(PREFERRED_SOURCE_VERSION_KEY, PREFERRED_SOURCE_VERSION);
        return null;
      }
      return localStorage.getItem(PREFERRED_SOURCE_KEY);
    } catch {
      return null;
    }
  });
  const [iframeReloadKey, setIframeReloadKey] = useState(0);
  const lastSavedRef = useRef(0);

  // 拉详情
  useEffect(() => {
    let active = true;
    const q = providerId ? `?providerId=${providerId}` : "";
    const path = `/catalog/detail/${encodeURIComponent(vodId)}${q}`;
    setOfficialEpisodes(null);
    setOfficialEpisodesLoading(false);
    const cached = api.peek<DetailResult>(path, false, undefined, "local");
    if (!cached) {
      setLoading(true);
      setResolved(null);
      setError("");
    }
    if (cached) {
      setDetail(cached.detail);
      setResolvedProvider(cached.providerId);
    }
    (async () => {
      try {
        const res = await api.get<DetailResult>(path, false, {
          ttlMs: DETAIL_CACHE_TTL_MS,
          storage: "local",
        });
        if (!active) return;
        setDetail(res.detail);
        setResolvedProvider(res.providerId);
      } catch (err) {
        if (active) {
          setDetail(null);
          setResolved(null);
          setError(err instanceof ApiError ? err.message : "加载失败");
          setLoading(false);
        }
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
    if (!cached) {
      setLoading(true);
      setResolved(null);
      setError("");
    }

    (async () => {
      try {
        const result = await api.get<OfficialEpisodeListResult>(path, false, {
          ttlMs: OFFICIAL_EPISODES_CACHE_TTL_MS,
          storage: "session",
        });
        if (active) setOfficialEpisodes(result);
      } catch {
        if (active) {
          setOfficialEpisodes({
            title: detail.name,
            platform: null,
            episodes: [],
          });
        }
      } finally {
        if (active) setOfficialEpisodesLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [detail]);

  // 拉可用解析源（用于手动换源）
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const list = await api.get<ParseSource[]>("/sources", false, {
          ttlMs: SOURCES_CACHE_TTL_MS,
          storage: "session",
        });
        if (active) setParseSources(list.filter((s) => s.enabled));
      } catch {
        /* 换源能力可用即可，失败不阻塞播放 */
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const source = useMemo<PlaySource | null>(() => {
    if (!officialEpisodes?.episodes.length) return null;
    return {
      from: officialEpisodes.platform ?? "official",
      isDirect: false,
      episodes: officialEpisodes.episodes,
    };
  }, [officialEpisodes]);
  const episode = source?.episodes[epIndex];

  // 动态标题（利于分享与浏览器标签辨识）
  useEffect(() => {
    if (detail?.name) {
      const ep = episode?.name ? ` ${episode.name}` : "";
      document.title = `${detail.name}${ep} · 云栖 Video`;
    }
    return () => {
      document.title = "云栖 Video · 在线观影";
    };
  }, [detail?.name, episode?.name]);

  useEffect(() => {
    if (!detail || officialEpisodesLoading || !officialEpisodes) return;
    if (episode) return;
    setResolved(null);
    setLoading(false);
    setError("当前线路或分集不可用，请切换线路或返回详情页");
  }, [detail, episode, officialEpisodes, officialEpisodesLoading]);

  // 解析当前分集
  useEffect(() => {
    if (!episode) return;
    let active = true;
    const resolveKey = [
      detail?.name ?? "",
      source?.from ?? "",
      epIndex,
      episode.name,
      episode.url,
    ].join("|");
    const cached = readResolveCache(resolveKey);
    if (cached) {
      setResolved(cached);
      setLoading(false);
      setError("");
      return;
    }
    setLoading(true);
    setError("");
    setResolved(null);
    (async () => {
      try {
        const res = await api.post<EpisodeResolveResult>(
          "/resolve/episode",
          {
            url: episode.url,
            title: detail?.name,
            episodeName: episode.name,
            episodeIndex: epIndex,
            sourceFrom: source?.from,
          },
          false,
        );
        writeResolveCache(resolveKey, res);
        if (active) setResolved(res);
      } catch (err) {
        if (active) setError(err instanceof ApiError ? err.message : "解析失败");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [detail?.name, epIndex, episode, source?.from]);

  // 记录/更新观看进度（节流）
  const saveProgress = useCallback(
    (positionSec = 0, durationSec = 0) => {
      if (!detail || !resolvedProvider || !tokenStore.access) return;
      rememberPlaySource(resolvedProvider, vodId, sourceIndex);
      const now = Date.now();
      if (now - lastSavedRef.current < 15_000) return;
      lastSavedRef.current = now;
      api
        .post("/history", {
          providerId: resolvedProvider,
          vodId,
          title: detail.name,
          cover: detail.cover ?? undefined,
          episodeIndex: epIndex,
          episodeName: episode?.name,
          positionSec: positionSec || undefined,
          durationSec: durationSec || undefined,
        })
        .then(() => api.invalidate("/history"))
        .catch(() => {});
    },
    [detail, resolvedProvider, vodId, sourceIndex, epIndex, episode],
  );

  useEffect(() => {
    if (resolved) saveProgress();
  }, [resolved, saveProgress]);

  const goEpisode = useCallback(
    (nextEp: number) => {
      const next = new URLSearchParams(searchParams);
      next.set("ep", String(nextEp));
      setSearchParams(next);
    },
    [searchParams, setSearchParams],
  );

  const hasPrev = epIndex > 0;
  const hasNext = !!source && epIndex < source.episodes.length - 1;

  // 键盘快捷键：← 上一集 / → 下一集（输入框聚焦时不拦截）
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (target?.isContentEditable) return;
      if (e.key === "ArrowLeft" && hasPrev) {
        e.preventDefault();
        goEpisode(epIndex - 1);
      } else if (e.key === "ArrowRight" && hasNext) {
        e.preventDefault();
        goEpisode(epIndex + 1);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasPrev, hasNext, epIndex, goEpisode]);

  function pickParseSource(id: string) {
    setManualSourceId(id);
    try {
      localStorage.setItem(PREFERRED_SOURCE_KEY, id);
      localStorage.setItem(PREFERRED_SOURCE_VERSION_KEY, PREFERRED_SOURCE_VERSION);
    } catch {
      /* ignore */
    }
    setIframeReloadKey((k) => k + 1);
  }

  const officialPlatformLabels: Record<string, string> = {
    tencent: "腾讯官方URL解析",
    bilibili: "哔哩哔哩官方URL解析",
    youku: "优酷官方URL解析",
    mgtv: "芒果TV官方URL解析",
    iqiyi: "爱奇艺官方URL解析",
  };
  const playbackLabel =
    officialPlatformLabels[resolved?.parseTargetPlatform ?? ""] ?? "解析源播放";
  const playbackHint =
    "已将官方平台页面交给解析线路处理；禁止使用采集源或媒体直链播放。";

  // 当前生效的解析源（手动选择优先）
  const activeSource = useMemo(() => {
    if (manualSourceId) {
      const found = parseSources.find((s) => s.id === manualSourceId);
      if (found) return found;
    }
    return parseSources.find((s) => s.id === resolved?.sourceId) ?? null;
  }, [manualSourceId, parseSources, resolved?.sourceId]);

  // iframe 地址。
  // fongmi 拒绝被直接 iframe 嵌入（X-Frame-Options），必须经后端代理中转；
  // 其它解析源允许直接嵌入，直连即可（避免无谓的服务端中转）。
  const iframePlayUrl = useMemo(() => {
    const target = resolved?.parseTargetUrl;
    const isFongmi = (prefix?: string) => /fongmi\.cc/i.test(prefix ?? "");
    if (activeSource && target) {
      if (isFongmi(activeSource.urlPrefix)) {
        return `/api/resolve/proxy?videoUrl=${encodeURIComponent(
          target,
        )}&sourceId=${encodeURIComponent(activeSource.id)}`;
      }
      return activeSource.urlPrefix + encodeURIComponent(target);
    }
    return resolved?.parseProxyUrl || resolved?.parsePlayUrl;
  }, [activeSource, resolved]);

  return (
    <div className="play-page">
      <div className="play-top">
        <button
          className="back-link"
          onClick={() => navigate(`/detail/${vodId}?provider=${resolvedProvider}`)}
        >
          <ChevronLeft size={16} /> 返回
        </button>
        <div className="play-heading">
          <h2 className="play-title">
            {detail?.name || "正在准备播放"}
            {episode ? <span className="play-ep"> · {episode.name}</span> : null}
          </h2>
          <div className="play-meta-line">
            {source ? <span>线路 {sourceIndex + 1}</span> : null}
            {source?.episodes.length ? <span>{source.episodes.length} 集</span> : null}
            {resolved ? <span>{playbackLabel}</span> : null}
          </div>
        </div>
      </div>

      <div className="play-stage">
        {loading ? (
          <div className="play-loading">解析中…</div>
        ) : error ? (
          <div className="play-loading error-line">{error}</div>
        ) : resolved ? (
          <iframe
            key={`${iframePlayUrl}-${iframeReloadKey}`}
            className="play-iframe"
            title="解析播放器"
            src={iframePlayUrl}
            allow="autoplay; encrypted-media; fullscreen"
            referrerPolicy="no-referrer"
          />
        ) : (
          <div className="play-loading">无可播放内容</div>
        )}
      </div>

      {resolved ? (
        <div className="play-hint">
          <strong>{playbackLabel}</strong>
          <span>{playbackHint}</span>
        </div>
      ) : null}

      {/* 换解析源：某条片子默认源解析不出来时，手动换一个再试 */}
      {resolved && parseSources.length > 1 ? (
        <div className="parse-switch">
          <div className="parse-switch-head">
            <span>换解析源</span>
            <button
              type="button"
              className="parse-reload"
              onClick={() => setIframeReloadKey((k) => k + 1)}
              title="重新加载当前解析源"
            >
              <RefreshCw size={14} /> 重新加载
            </button>
          </div>
          <div className="parse-source-tabs">
            {parseSources.map((s, i) => (
              <button
                key={s.id}
                type="button"
                className={`parse-source-tab ${
                  activeSource?.id === s.id ? "active" : ""
                }`}
                onClick={() => pickParseSource(s.id)}
                title={s.name}
              >
                {s.name?.replace(/^默认/, "云栖") || `解析源${i + 1}`}
              </button>
            ))}
          </div>
          <p className="parse-switch-tip">
            黑屏或转圈太久？换一个解析源通常就能播。
          </p>
        </div>
      ) : null}

      {/* 上/下集 + 线路 */}
      <div className="play-controls">
        <button
          className="pc-btn"
          disabled={!hasPrev}
          onClick={() => goEpisode(epIndex - 1)}
        >
          <SkipBack size={16} /> 上一集
        </button>
        <button
          className="pc-btn"
          disabled={!hasNext}
          onClick={() => goEpisode(epIndex + 1)}
        >
          <SkipForward size={16} /> 下一集
        </button>
        {(detail?.playSources.length ?? 0) > 1 && source?.from === "legacy" ? (
          <div className="source-tabs">
            {(detail?.playSources ?? []).map((s, i) => (
              <button
                key={`${s.from}-${i}`}
                className={`source-tab ${i === sourceIndex ? "active" : ""}`}
                onClick={() => undefined}
              >
                线路{i + 1}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {/* 选集 */}
      {source ? (
        <section className="detail-section">
          <h3 className="section-title">
            选集
            <span>{source.episodes.length}</span>
          </h3>
          <div className="ep-grid">
            {source.episodes.map((ep) => (
              <button
                key={ep.index}
                className={`ep-cell ${ep.index === epIndex ? "active" : ""}`}
                onClick={() => goEpisode(ep.index)}
                title={ep.name}
              >
                {ep.name}
              </button>
            ))}
          </div>
        </section>
      ) : !loading ? (
        <EmptyState
          icon={<ListVideo size={28} />}
          title="暂无可播放剧集"
          description="返回详情页看看其他线路或稍后再试。"
        />
      ) : null}

      <Link
        className="back-home"
        to={`/detail/${vodId}?provider=${resolvedProvider}`}
      >
        查看详情
      </Link>
    </div>
  );
}

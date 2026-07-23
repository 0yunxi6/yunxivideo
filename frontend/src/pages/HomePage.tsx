import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ChevronDown,
  Grid3X3,
  RefreshCw,
  SearchX,
} from "lucide-react";
import { api, ApiError } from "../api";
import type {
  HomeResult,
  MediaCategory,
  MediaItem,
  MediaListResult,
} from "../types";
import { MediaCard } from "../components/MediaCard";
import { MediaGridSkeleton } from "../components/MediaGridSkeleton";
import { HeroBanner } from "../components/HeroBanner";
import { HomeRow } from "../components/HomeRow";
import { EmptyState } from "../components/EmptyState";

const INLINE_CATEGORY_COUNT = 12;
const HOME_PATH = "/catalog/home?art=hd-v2";
const CATEGORY_PATH = "/catalog/categories";
const HOME_CACHE_TTL_MS = 30 * 60_000;
const LIST_CACHE_TTL_MS = 15 * 60_000;
const CHANNEL_CACHE_VERSION = "v2";
const CHANNEL_TITLES: Record<string, string> = {
  movie: "电影",
  series: "剧集",
  variety: "综艺",
  animation: "动漫",
  documentary: "纪录片",
};

function buildCatalogListPath(typeId: string, search: string, nextPage: number) {
  const params = new URLSearchParams();
  if (typeId) params.set("typeId", typeId);
  if (search) params.set("keyword", search);
  params.set("page", String(nextPage));
  return `/catalog/list?${params.toString()}`;
}

function buildChannelPath(channel: string) {
  return `/catalog/channel/${encodeURIComponent(channel)}?cache=${CHANNEL_CACHE_VERSION}`;
}

export function HomePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeType = searchParams.get("type") ?? "";
  const keyword = searchParams.get("q") ?? "";
  const activeChannel = searchParams.get("channel") ?? "";
  // 无分类无搜索 = 首页聚合模式
  const isHome = !activeType && !keyword && !activeChannel;
  const initialHome = isHome
    ? api.peek<HomeResult>(HOME_PATH, false, undefined, "local")
    : undefined;
  const initialCategoryResult =
    initialHome ??
    api.peek<{
      providerId: string;
      categories: MediaCategory[];
    }>(CATEGORY_PATH, false, undefined, "local");
  const initialList = !isHome
    ? api.peek<MediaListResult>(
        activeChannel
          ? buildChannelPath(activeChannel)
          : buildCatalogListPath(activeType, keyword, 1),
        false,
        undefined,
        "local",
      )
    : undefined;

  const [providerId, setProviderId] = useState<string>(
    initialHome?.providerId ??
      initialCategoryResult?.providerId ??
      initialList?.providerId ??
      "",
  );
  const [categories, setCategories] = useState<MediaCategory[]>(
    initialHome?.categories ?? initialCategoryResult?.categories ?? [],
  );
  const [error, setError] = useState("");
  const [showAllCategories, setShowAllCategories] = useState(false);

  // 首页聚合数据
  const [home, setHome] = useState<HomeResult | null>(initialHome ?? null);
  const [homeLoading, setHomeLoading] = useState(isHome && !initialHome);

  // 分类/搜索网格数据
  const [items, setItems] = useState<MediaItem[]>(initialList?.list ?? []);
  const [page, setPage] = useState(initialList?.page ?? 1);
  const [pageCount, setPageCount] = useState(initialList?.pageCount ?? 1);
  const [gridLoading, setGridLoading] = useState(!isHome && !initialList);

  // 加载首页聚合
  useEffect(() => {
    if (!isHome) return;
    let active = true;
    const cached = api.peek<HomeResult>(HOME_PATH, false, undefined, "local");
    if (cached) {
      setHome(cached);
      setProviderId(cached.providerId);
      setCategories(cached.categories);
    }
    setHomeLoading(!cached);
    setError("");
    (async () => {
      try {
        const res = await api.get<HomeResult>(HOME_PATH, false, {
          ttlMs: HOME_CACHE_TTL_MS,
          storage: "local",
        });
        if (!active) return;
        setHome(res);
        setProviderId(res.providerId);
        setCategories(res.categories);
      } catch (err) {
        if (active)
          setError(err instanceof ApiError ? err.message : "加载失败，请确认内容源可用");
      } finally {
        if (active) setHomeLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [isHome]);

  // 确保分类导航存在（搜索/分类模式直接进入时）
  useEffect(() => {
    if (categories.length > 0) return;
    (async () => {
      try {
        const cached = api.peek<{
          providerId: string;
          categories: MediaCategory[];
        }>(CATEGORY_PATH, false, undefined, "local");
        if (cached) {
          setProviderId((p) => p || cached.providerId);
          setCategories(cached.categories);
          return;
        }
        const res = await api.get<{
          providerId: string;
          categories: MediaCategory[];
        }>(CATEGORY_PATH, false, {
          ttlMs: HOME_CACHE_TTL_MS,
          storage: "local",
        });
        setProviderId((p) => p || res.providerId);
        setCategories(res.categories);
      } catch {
        /* 忽略 */
      }
    })();
  }, [categories.length]);

  const buildListPath = useCallback(
    (nextPage: number) =>
      activeChannel
        ? buildChannelPath(activeChannel)
        : buildCatalogListPath(activeType, keyword, nextPage),
    [activeChannel, activeType, keyword],
  );

  // 加载分类/搜索网格
  const fetchPage = useCallback(
    async (nextPage: number, replace: boolean) => {
      const path = buildListPath(nextPage);
      const cached = replace
        ? api.peek<MediaListResult>(path, false, undefined, "local")
        : undefined;
      if (cached) {
        setProviderId(cached.providerId);
        setPageCount(cached.pageCount);
        setPage(cached.page);
        setItems(cached.list);
      }

      setGridLoading(!cached);
      setError("");
      try {
        const res = await api.get<MediaListResult>(path, false, {
          ttlMs: LIST_CACHE_TTL_MS,
          storage: "local",
        });
        setProviderId(res.providerId);
        setPageCount(res.pageCount);
        setPage(res.page);
        setItems((prev) => (replace ? res.list : [...prev, ...res.list]));
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "加载失败");
      } finally {
        setGridLoading(false);
      }
    },
    [buildListPath],
  );

  useEffect(() => {
    if (isHome) return;
    const cached = api.peek<MediaListResult>(
      buildListPath(1),
      false,
      undefined,
      "local",
    );
    if (!cached) {
      setItems([]);
      setPage(1);
    }
    fetchPage(1, true);
  }, [isHome, buildListPath, fetchPage]);

  function selectType(typeId: string) {
    const next = new URLSearchParams();
    if (typeId) next.set("type", typeId);
    setSearchParams(next, { replace: true });
    setShowAllCategories(false);
  }

  function clearSearch() {
    setSearchParams(new URLSearchParams(), { replace: true });
  }

  const hasMore = page < pageCount;
  const activeCategory = categories.find((cat) => cat.typeId === activeType);
  const inlineCategories = categories.slice(0, INLINE_CATEGORY_COUNT);
  const activeCategoryHidden =
    activeCategory &&
    !inlineCategories.some((cat) => cat.typeId === activeCategory.typeId);
  const hasMoreCategories = categories.length > INLINE_CATEGORY_COUNT;
  const resultTitle = keyword
    ? `“${keyword}” 的搜索结果`
    : activeChannel
      ? `${CHANNEL_TITLES[activeChannel] ?? "内容"}频道`
      : activeCategory?.typeName ?? "推荐";
  return (
    <div className="home-page">
      {isHome ? (
        homeLoading && !home ? (
          <div className="hero hero-banner hero-skeleton skeleton-box" />
        ) : home ? (
          <HeroBanner items={home.banner} providerId={home.providerId} />
        ) : (
          <div className="hero hero-banner hero-skeleton skeleton-box" />
        )
      ) : null}

      {/* 分类标签栏 */}
      {!keyword && !activeChannel ? (
        <section className="category-dock">
          <div className="category-dock-head">
            <strong>{activeCategory?.typeName ?? "推荐"}</strong>
            {hasMoreCategories ? (
              <button
                className={`cat-more ${showAllCategories ? "active" : ""}`}
                type="button"
                onClick={() => setShowAllCategories((v) => !v)}
                aria-expanded={showAllCategories}
              >
                <Grid3X3 size={16} />
                全部分类
                <ChevronDown size={15} />
              </button>
            ) : null}
          </div>

          <nav className="cat-bar" aria-label="影片分类">
            <button
              className={`cat-chip ${activeType === "" ? "active" : ""}`}
              onClick={() => selectType("")}
            >
              推荐
            </button>
            {inlineCategories.map((cat) => (
              <button
                key={cat.typeId}
                className={`cat-chip ${activeType === cat.typeId ? "active" : ""}`}
                onClick={() => selectType(cat.typeId)}
              >
                {cat.typeName}
              </button>
            ))}
            {activeCategoryHidden ? (
              <button className="cat-chip active" onClick={() => selectType(activeCategory.typeId)}>
                {activeCategory.typeName}
              </button>
            ) : null}
          </nav>

          {showAllCategories ? (
            <div className="category-panel">
              <button
                className={`category-panel-item ${activeType === "" ? "active" : ""}`}
                onClick={() => selectType("")}
              >
                推荐
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.typeId}
                  className={`category-panel-item ${
                    activeType === cat.typeId ? "active" : ""
                  }`}
                  onClick={() => selectType(cat.typeId)}
                >
                  {cat.typeName}
                </button>
              ))}
            </div>
          ) : null}
        </section>
      ) : (
        <div className="result-head">
          <div>
            <span>{keyword ? "搜索" : "频道"}</span>
            <h2>{resultTitle}</h2>
          </div>
          <button className="ghost-btn" onClick={clearSearch}>
            返回推荐
          </button>
        </div>
      )}

      {error ? (
        <div className="error-line page-error">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => (isHome ? window.location.reload() : fetchPage(1, true))}
          >
            <RefreshCw size={14} />
            重试
          </button>
        </div>
      ) : null}

      {/* ===== 首页聚合模式 ===== */}
      {isHome ? (
        homeLoading && !home ? (
          <>
            <MediaGridSkeleton count={12} />
          </>
        ) : home ? (
          <>
            {home.blocks.map((block) => (
              <HomeRow
                key={block.typeId}
                block={block}
                providerId={home.providerId}
              />
            ))}
          </>
        ) : (
          <MediaGridSkeleton count={14} />
        )
      ) : (
        /* ===== 分类 / 搜索网格模式 ===== */
        <>
          {gridLoading && items.length === 0 ? (
            <MediaGridSkeleton />
          ) : (
            <div className="media-grid catalog-result-grid">
              {items.map((item, i) => (
                <MediaCard
                  key={`${item.vodId}-${i}`}
                  item={item}
                  providerId={providerId}
                />
              ))}
            </div>
          )}

          {gridLoading && items.length > 0 ? (
            <div className="grid-loading">加载中…</div>
          ) : null}

          {!gridLoading && items.length === 0 && !error ? (
            <EmptyState
              icon={<SearchX size={28} />}
              title="没有找到内容"
              description="换个关键词，或回到推荐继续浏览。"
              action={
                <button className="ghost-btn" onClick={clearSearch}>
                  查看推荐
                </button>
              }
            />
          ) : null}

          {hasMore && !gridLoading ? (
            <div className="load-more-wrap">
              <button
                className="load-more"
                onClick={() => fetchPage(page + 1, false)}
              >
                加载更多
              </button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

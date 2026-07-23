import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronLeft, ChevronRight, Play } from "lucide-react";
import type { MediaItem } from "../types";
import { mediaImageUrl, posterFallback } from "../utils/posterFallback";

const FALLBACK =
  "data:image/svg+xml;charset=utf-8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="100%" height="100%" fill="#171a1f"/></svg>`,
  );

const CURATED_HERO_ART: Record<string, string> = {
  第五立面: "/hero/wide/diwu-limian.webp",
  "二龙湖·村暖花开3": "/hero/wide/erlonghu-cunnuan-huakai-3.webp",
  野狗骨头: "/hero/wide/yegou-gutou.webp",
  扁豆爱焖面: "/hero/wide/biandou-ai-men-mian.webp",
  种墨园: "/hero/wide/zhongmoyuan.webp",
  小芳: "/hero/wide/xiaofang.webp",
  百花杀: "/hero/wide/baihua-sha.webp",
  九个弹孔: "/hero/wide/jiuge-dankong.webp",
  灿如繁星: "/hero/wide/canru-fanxing.webp",
  雀骨: "/hero/wide/quegu.webp",
};

type HeroArtKind = "unknown" | "landscape" | "portrait" | "square";
type HeroArtQuality = "unknown" | "low" | "standard" | "hd";

interface HeroArtMeta {
  kind: HeroArtKind;
  quality: HeroArtQuality;
}

function heroArtwork(item: MediaItem): string {
  return (
    CURATED_HERO_ART[item.name] ||
    item.horizontalCover ||
    item.backdrop ||
    item.heroCover ||
    item.cover ||
    FALLBACK
  );
}

function thumbnailArtwork(item: MediaItem): string {
  return (
    CURATED_HERO_ART[item.name] ||
    item.horizontalCover ||
    item.backdrop ||
    item.heroCover ||
    item.cover ||
    FALLBACK
  );
}

function classifyArtwork(width: number, height: number): HeroArtKind {
  if (!width || !height) return "unknown";
  const ratio = width / height;
  if (ratio >= 1.4) return "landscape";
  if (ratio <= 0.9) return "portrait";
  return "square";
}

function classifyArtworkQuality(width: number): HeroArtQuality {
  if (!width) return "unknown";
  if (width >= 1920) return "hd";
  if (width >= 1100) return "standard";
  return "low";
}

export function HeroBanner({
  items,
  providerId,
}: {
  items: MediaItem[];
  providerId: string;
}) {
  const slides = items.slice(0, 7);
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [artMeta, setArtMeta] = useState<Record<string, HeroArtMeta>>({});
  const [brokenArtwork, setBrokenArtwork] = useState<Set<string>>(() => new Set());
  const navigate = useNavigate();
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (active >= slides.length) setActive(0);
  }, [active, slides.length]);

  useEffect(() => {
    if (paused || slides.length <= 1) return;
    timer.current = window.setInterval(() => {
      setActive((current) => {
        for (let step = 1; step <= slides.length; step += 1) {
          const next = (current + step) % slides.length;
          if (!brokenArtwork.has(slides[next].vodId)) return next;
        }
        return current;
      });
    }, 6500);
    return () => {
      if (timer.current) window.clearInterval(timer.current);
    };
  }, [brokenArtwork, paused, slides]);

  useEffect(() => {
    if (slides.length <= 1) return;
    const next = slides[(active + 1) % slides.length];
    const preload = new Image();
    preload.src = mediaImageUrl(heroArtwork(next), next.name);
  }, [active, slides]);

  if (slides.length === 0) return null;

  const current = slides[active] ?? slides[0];
  const artwork = heroArtwork(current);
  const artworkUrl = mediaImageUrl(artwork, current.name);
  const currentArtMeta = artMeta[current.vodId] ?? {
    kind: "unknown",
    quality: "unknown",
  };
  const detailUrl = `/detail/${current.vodId}?provider=${providerId}`;

  function selectRelative(direction: -1 | 1) {
    setActive((index) => (index + direction + slides.length) % slides.length);
  }

  function rememberArtworkKind(event: SyntheticEvent<HTMLImageElement>) {
    const image = event.currentTarget;
    const nextMeta = {
      kind: classifyArtwork(image.naturalWidth, image.naturalHeight),
      quality: classifyArtworkQuality(image.naturalWidth),
    };
    setArtMeta((previous) => {
      const existing = previous[current.vodId];
      return existing?.kind === nextMeta.kind && existing.quality === nextMeta.quality
        ? previous
        : { ...previous, [current.vodId]: nextMeta };
    });
  }

  function skipBrokenArtwork() {
    setBrokenArtwork((previous) => {
      const nextBroken = new Set(previous).add(current.vodId);
      setActive((index) => {
        for (let step = 1; step <= slides.length; step += 1) {
          const next = (index + step) % slides.length;
          if (!nextBroken.has(slides[next].vodId)) return next;
        }
        return index;
      });
      return nextBroken;
    });
  }

  return (
    <section
      className={`hero hero-banner hero-art-${currentArtMeta.kind} hero-quality-${currentArtMeta.quality}`}
      aria-label="精选内容轮播"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          selectRelative(event.key === "ArrowLeft" ? -1 : 1);
        }
      }}
    >
      <div className="hero-bg" aria-hidden="true">
        <img
          key={`${current.vodId}-ambient`}
          className="hero-bg-ambient"
          src={artworkUrl}
          alt=""
          decoding="async"
          draggable={false}
        />
        <img
          key={current.vodId}
          className="hero-bg-img"
          src={artworkUrl}
          alt=""
          decoding="async"
          fetchPriority="high"
          draggable={false}
          sizes="100vw"
          onLoad={rememberArtworkKind}
          onError={skipBrokenArtwork}
        />
      </div>
      <div className="hero-shade" aria-hidden="true" />

      <div className="hero-body">
        <div className="hero-text" aria-live="polite">
          <span className="hero-kicker">精选推荐</span>
          <h1 className="hero-title">{current.name}</h1>
          <p className="hero-desc">
            {current.remarks || "口碑内容正在热播，打开即可继续观看。"}
          </p>
          <div className="hero-meta-pills">
            {[current.year, current.area, current.typeName]
              .filter(Boolean)
              .map((meta) => (
                <span key={meta}>{meta}</span>
              ))}
          </div>
          <button className="hero-btn" type="button" onClick={() => navigate(detailUrl)}>
            <Play size={18} fill="currentColor" />
            立即观看
          </button>
        </div>

        <button
          className="hero-poster-card"
          type="button"
          aria-label={`查看 ${current.name}`}
          onClick={() => navigate(detailUrl)}
        >
          <img
            key={`${current.vodId}-poster`}
            src={artworkUrl}
            alt={current.name}
            decoding="async"
            draggable={false}
            onError={(event) => {
              event.currentTarget.src = posterFallback(current.name, 480, 720);
            }}
          />
        </button>

        <div className="hero-thumbs" role="tablist" aria-label="切换推荐内容">
          {slides.map((item, index) => (
            <button
              key={item.vodId}
              className={`hero-thumb ${index === active ? "active" : ""}`}
              type="button"
              role="tab"
              aria-selected={index === active}
              onMouseEnter={() => setActive(index)}
              onClick={() => setActive(index)}
              title={item.name}
            >
              <img
                src={mediaImageUrl(thumbnailArtwork(item), item.name)}
                alt=""
                loading={index < 3 ? "eager" : "lazy"}
                decoding="async"
                onError={(event) => {
                  event.currentTarget.src = posterFallback(item.name, 360, 202);
                }}
              />
              <span className="hero-thumb-name">{item.name}</span>
              {index === active ? <span className="hero-thumb-progress" /> : null}
            </button>
          ))}
        </div>

        <div className="hero-controls">
          <button type="button" onClick={() => selectRelative(-1)} aria-label="上一项">
            <ChevronLeft size={21} />
          </button>
          <span>{String(active + 1).padStart(2, "0")} / {String(slides.length).padStart(2, "0")}</span>
          <button type="button" onClick={() => selectRelative(1)} aria-label="下一项">
            <ChevronRight size={21} />
          </button>
        </div>

        <div className="hero-dots" aria-label="轮播进度">
          {slides.map((item, index) => (
            <button
              key={`${item.vodId}-dot`}
              type="button"
              className={index === active ? "active" : ""}
              onClick={() => setActive(index)}
              aria-label={`切换到 ${item.name}`}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

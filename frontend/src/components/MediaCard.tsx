import { memo } from "react";
import { Link } from "react-router-dom";
import { Play } from "lucide-react";
import { api } from "../api";
import type { DetailResult, MediaItem } from "../types";
import { LazyImage } from "./LazyImage";

const DETAIL_PREFETCH_TTL_MS = 30 * 60_000;
const prefetchedDetails = new Set<string>();

// 角标文案 → 类别（决定颜色）
function badgeKind(remarks: string | null): "free" | "vip" | "ex" | "normal" {
  if (!remarks) return "normal";
  if (/限免|免费/.test(remarks)) return "free";
  if (/VIP|会员|付费/i.test(remarks)) return "vip";
  if (/独播|独家|首播/.test(remarks)) return "ex";
  return "normal";
}

// 右下角的更新信息（更新至xx集 / 全xx集 / HD …）
function cornerInfo(remarks: string | null): string | null {
  if (!remarks) return null;
  if (/(更新|全|第|集|期|HD|完结|已完结|高清|TC|蓝光)/.test(remarks)) {
    return remarks;
  }
  return null;
}

// 右上角标签（限免/独播/VIP 这类短标）
function topBadge(remarks: string | null): string | null {
  if (!remarks) return null;
  const m = remarks.match(/限免中|限免|独播|独家|首播|VIP|会员|预告/);
  return m ? m[0] : null;
}

export const MediaCard = memo(function MediaCard({
  item,
  providerId,
  layout = "portrait",
}: {
  item: MediaItem;
  providerId?: string;
  layout?: "landscape" | "portrait";
}) {
  const to = providerId
    ? `/detail/${item.vodId}?provider=${providerId}`
    : `/detail/${item.vodId}`;

  const top = topBadge(item.remarks);
  const corner = cornerInfo(item.remarks);
  const kind = badgeKind(item.remarks);
  const detailPath = `/catalog/detail/${encodeURIComponent(item.vodId)}${
    providerId ? `?providerId=${providerId}` : ""
  }`;

  function prefetchDetail() {
    if (prefetchedDetails.has(detailPath)) return;
    if (api.peek<DetailResult>(detailPath, false, undefined, "local")) {
      prefetchedDetails.add(detailPath);
      return;
    }
    prefetchedDetails.add(detailPath);
    const run = () => {
      void api
        .get<DetailResult>(detailPath, false, {
          ttlMs: DETAIL_PREFETCH_TTL_MS,
          storage: "local",
        })
        .catch(() => {
          prefetchedDetails.delete(detailPath);
        });
    };
    if ("requestIdleCallback" in window) {
      window.requestIdleCallback(run, { timeout: 1200 });
      return;
    }
    setTimeout(run, 120);
  }

  return (
    <Link
      className={`media-card media-card-${layout}`}
      to={to}
      title={item.name}
      onMouseEnter={prefetchDetail}
      onFocus={prefetchDetail}
    >
      <div className="media-poster">
        <LazyImage src={item.cover} alt={item.name} />
        {top ? <span className={`corner-badge badge-${kind}`}>{top}</span> : null}
        {corner ? <span className="corner-info">{corner}</span> : null}
        {item.score && item.score !== "0.0" ? (
          <span className="corner-score">{item.score}</span>
        ) : null}
        <div className="media-hover">
          <span className="media-play">
            <Play size={21} fill="currentColor" />
          </span>
          <em>立即观看</em>
        </div>
      </div>
      <div className="media-meta">
        <strong className="media-name">{item.name}</strong>
        <span className="media-sub">
          {[item.typeName, item.year, item.area].filter(Boolean).join(" · ") ||
            "　"}
        </span>
        {item.remarks ? <span className="media-remarks">{item.remarks}</span> : null}
      </div>
    </Link>
  );
});

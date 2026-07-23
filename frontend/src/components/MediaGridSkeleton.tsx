/** 海报网格骨架屏：加载时占位，避免空白闪烁 */
export function MediaGridSkeleton({
  count = 18,
  className = "",
}: {
  count?: number;
  className?: string;
}) {
  return (
    <div className={`media-grid ${className}`.trim()} aria-hidden="true">
      {Array.from({ length: count }).map((_, i) => (
        <div className="media-card skeleton-card" key={i}>
          <div className="media-poster skeleton-box" />
          <div className="media-meta">
            <div className="skeleton-line skeleton-line-lg" />
            <div className="skeleton-line skeleton-line-sm" />
          </div>
        </div>
      ))}
    </div>
  );
}

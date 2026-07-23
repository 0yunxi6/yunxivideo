import { useEffect, useMemo, useState } from "react";
import { mediaImageUrl, posterFallback } from "../utils/posterFallback";

interface LazyImageProps {
  src: string | null | undefined;
  alt?: string;
  className?: string;
}

export function LazyImage({ src, alt = "", className = "" }: LazyImageProps) {
  const fallback = useMemo(() => posterFallback(alt), [alt]);
  const resolvedSrc = mediaImageUrl(src, alt) || fallback;
  const [loaded, setLoaded] = useState(false);
  const [usingFallback, setUsingFallback] = useState(resolvedSrc === fallback);

  useEffect(() => {
    setLoaded(false);
    setUsingFallback(resolvedSrc === fallback);
  }, [resolvedSrc, fallback]);

  return (
    <img
      className={`lazy-img ${loaded ? "loaded" : "is-loading"}${usingFallback ? " is-fallback" : ""} ${className}`.trim()}
      src={resolvedSrc}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onLoad={() => setLoaded(true)}
      onError={(e) => {
        const image = e.currentTarget;
        if (usingFallback) {
          setLoaded(true);
          return;
        }
        setUsingFallback(true);
        setLoaded(false);
        image.src = fallback;
      }}
    />
  );
}

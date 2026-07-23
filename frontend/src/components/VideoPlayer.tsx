import { useEffect, useRef } from "react";

type HlsConstructor = typeof import("hls.js").default;
type HlsInstance = InstanceType<HlsConstructor>;

interface VideoPlayerProps {
  src: string;
  format: "hls" | "mp4" | "other";
  // 起播位置（秒），用于续播
  startAt?: number;
  onTimeUpdate?: (positionSec: number, durationSec: number) => void;
  onEnded?: () => void;
  onError?: (message: string) => void;
}

/**
 * HTML5 视频播放器。
 * - hls 格式：优先用浏览器原生 HLS（Safari），否则用 hls.js
 * - mp4/other：直接交给 <video>
 */
export function VideoPlayer({
  src,
  format,
  startAt = 0,
  onTimeUpdate,
  onEnded,
  onError,
}: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const seekedRef = useRef(false);
  const errorReportedRef = useRef(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    seekedRef.current = false;
    errorReportedRef.current = false;
    let hls: HlsInstance | null = null;
    let active = true;

    const reportError = (message: string) => {
      if (!active || errorReportedRef.current) return;
      errorReportedRef.current = true;
      onError?.(message);
    };

    const seekToStart = () => {
      if (!seekedRef.current && startAt > 0 && startAt < (video.duration || Infinity)) {
        video.currentTime = startAt;
      }
      seekedRef.current = true;
    };

    const isHls = format === "hls" || src.split("?")[0].toLowerCase().endsWith(".m3u8");

    if (isHls && !video.canPlayType("application/vnd.apple.mpegurl")) {
      import("hls.js").then(({ default: Hls }) => {
        if (!active || !Hls.isSupported()) return;
        hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          capLevelToPlayerSize: false,
          ignoreDevicePixelRatio: true,
          testBandwidth: false,
          abrEwmaDefaultEstimate: 8_000_000,
          startFragPrefetch: true,
          maxBufferLength: 60,
          maxMaxBufferLength: 180,
          maxBufferSize: 120_000_000,
          maxStarvationDelay: 8,
          maxLoadingDelay: 8,
          fragLoadingMaxRetry: 8,
          levelLoadingMaxRetry: 6,
        });
        hls.loadSource(src);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          seekToStart();
          void video.play().catch(() => {});
        });
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (data.fatal) {
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
              hls?.startLoad();
            } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              hls?.recoverMediaError();
            }
            window.setTimeout(() => {
              if (!video.paused || video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
                return;
              }
              reportError(data.details || data.type || "Video load failed");
            }, 2500);
          }
        });
      });
    } else {
      // 原生 HLS（Safari）或普通 mp4
      video.src = src;
      video.addEventListener("loadedmetadata", seekToStart, { once: true });
      void video.play().catch(() => {});
    }

    const handleTime = () => {
      onTimeUpdate?.(Math.floor(video.currentTime), Math.floor(video.duration || 0));
    };
    const handleEnded = () => onEnded?.();
    const handleError = () => {
      reportError(video.error?.message || "Video load failed");
    };

    video.addEventListener("timeupdate", handleTime);
    video.addEventListener("ended", handleEnded);
    video.addEventListener("error", handleError);

    return () => {
      active = false;
      video.removeEventListener("timeupdate", handleTime);
      video.removeEventListener("ended", handleEnded);
      video.removeEventListener("error", handleError);
      if (hls) {
        hls.destroy();
      } else {
        video.removeAttribute("src");
        video.load();
      }
    };
    // src 变化即重建
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, format, onError]);

  return (
    <video
      ref={videoRef}
      className="video-player"
      controls
      playsInline
      preload="metadata"
    />
  );
}

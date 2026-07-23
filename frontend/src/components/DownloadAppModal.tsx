import { useCallback, useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  RefreshCw,
  Smartphone,
  X,
} from "lucide-react";
import { ApiError } from "../api";
import type { AppDownload } from "../types";
import { FALLBACK_APP_DOWNLOAD } from "../utils/appDownloadFallback";

type DownloadResponse =
  | AppDownload
  | {
      success?: boolean;
      data?: AppDownload;
      message?: string | string[];
    };

const DOWNLOAD_INFO_TTL_MS = 10 * 60_000;

let downloadInfoCache:
  | {
      expiresAt: number;
      value: AppDownload;
    }
  | null = null;
let downloadInfoPromise: Promise<AppDownload> | null = null;

function formatSize(bytes: number): string {
  if (!bytes) return "";
  const mb = bytes / 1024 / 1024;
  return `${mb.toFixed(1)} MB`;
}

function formatDate(value: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

function toAbsoluteDownloadUrl(downloadUrl: string): string {
  if (/^https?:\/\//i.test(downloadUrl)) return downloadUrl;
  return `${window.location.origin}${downloadUrl}`;
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const input = document.createElement("textarea");
  input.value = text;
  input.style.position = "fixed";
  input.style.left = "-9999px";
  document.body.appendChild(input);
  input.focus();
  input.select();
  document.execCommand("copy");
  document.body.removeChild(input);
}

function readMessage(message?: string | string[]): string {
  if (Array.isArray(message)) return message.join("；");
  return message ?? "获取下载信息失败";
}

function normalizeDownloadInfo(payload: DownloadResponse): AppDownload {
  const data = "data" in payload && payload.data ? payload.data : payload;
  if (!("downloadUrl" in data) || !data.downloadUrl) {
    throw new ApiError(500, "下载信息不完整");
  }
  return {
    ...data,
    changelog: Array.isArray(data.changelog) ? data.changelog : [],
  };
}

function readDownloadInfoCache(): AppDownload | null {
  if (!downloadInfoCache) return null;
  if (downloadInfoCache.expiresAt <= Date.now()) {
    downloadInfoCache = null;
    return null;
  }
  return downloadInfoCache.value;
}

async function fetchDownloadInfo(): Promise<AppDownload> {
  const cached = readDownloadInfoCache();
  if (cached) return cached;
  if (downloadInfoPromise) return downloadInfoPromise;

  downloadInfoPromise = (async () => {
    try {
      const res = await fetch("/api/app-download");
      let json: DownloadResponse;
      try {
        json = (await res.json()) as DownloadResponse;
      } catch {
        throw new ApiError(res.status, "下载接口响应异常");
      }

      if (!res.ok || ("success" in json && json.success === false)) {
        throw new ApiError(
          res.status,
          readMessage("message" in json ? json.message : undefined),
        );
      }

      const info = normalizeDownloadInfo(json);
      downloadInfoCache = {
        expiresAt: Date.now() + DOWNLOAD_INFO_TTL_MS,
        value: info,
      };
      return info;
    } catch {
      const info = FALLBACK_APP_DOWNLOAD;
      downloadInfoCache = {
        expiresAt: Date.now() + DOWNLOAD_INFO_TTL_MS,
        value: info,
      };
      return info;
    }
  })().finally(() => {
    downloadInfoPromise = null;
  });

  return downloadInfoPromise;
}

/**
 * 下载 App 弹窗：展示版本、更新说明、二维码、复制链接与直接下载入口。
 */
export function DownloadAppModal({ onClose }: { onClose: () => void }) {
  const [info, setInfo] = useState<AppDownload | null>(() =>
    readDownloadInfoCache(),
  );
  const [loading, setLoading] = useState(() => !readDownloadInfoCache());
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const absUrl = info ? toAbsoluteDownloadUrl(info.downloadUrl) : "";

  const loadInfo = useCallback(async () => {
    const cached = readDownloadInfoCache();
    if (cached) {
      setInfo(cached);
      setLoading(false);
      setError("");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const data = await fetchDownloadInfo();
      setInfo(data);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "获取下载信息失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInfo();
  }, [loadInfo]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const landingUrl =
    typeof window !== "undefined" ? `${window.location.origin}/download` : "";

  useEffect(() => {
    if (!info || !canvasRef.current) return;
    QRCode.toCanvas(canvasRef.current, landingUrl, {
      width: 190,
      margin: 1,
      color: { dark: "#0b0d12", light: "#ffffff" },
    }).catch(() => {
      setError("二维码生成失败，可复制链接下载");
    });
  }, [info, landingUrl]);

  async function copyDownloadLink() {
    if (!absUrl) return;
    try {
      await copyText(absUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setError("复制失败，请手动打开下载链接");
    }
  }

  return (
    <div className="modal-mask" onClick={onClose}>
      <div
        className="download-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="download-app-title"
        onClick={(e) => e.stopPropagation()}
      >
        <button className="modal-close" onClick={onClose} aria-label="关闭">
          <X size={20} />
        </button>

        <div className="dl-head">
          <span className="dl-icon">
            <Smartphone size={22} />
          </span>
          <div>
            <h3 id="download-app-title">下载云栖 Video App</h3>
            <p>Android 客户端</p>
          </div>
        </div>

        {error ? (
          <div className="error-line dl-error">
            <span>{error}</span>
            {!info ? (
              <button type="button" onClick={loadInfo}>
                <RefreshCw size={14} />
                重试
              </button>
            ) : null}
          </div>
        ) : null}

        {loading ? (
          <div className="dl-loading">加载中…</div>
        ) : info ? (
          <div className="dl-body">
            <div className="dl-qr">
              <canvas ref={canvasRef} />
              <span>微信 / 手机扫码下载</span>
            </div>

            <div className="dl-info">
              <div className="dl-meta">
                <span className="dl-ver">v{info.versionName}</span>
                {info.fileSize ? (
                  <span className="dl-size">{formatSize(info.fileSize)}</span>
                ) : null}
                {info.publishedAt ? (
                  <span className="dl-size">{formatDate(info.publishedAt)}</span>
                ) : null}
              </div>

              <div className="dl-file">
                <span>安装包</span>
                <strong>{info.fileName}</strong>
              </div>

              {info.changelog.length > 0 ? (
                <ul className="dl-changelog">
                  {info.changelog.map((item, index) => (
                    <li key={index}>{item}</li>
                  ))}
                </ul>
              ) : null}

              <div className="dl-actions">
                <a className="dl-btn" href={absUrl} download={info.fileName}>
                  <Download size={18} /> 下载 APK
                </a>
                <button
                  className="dl-copy"
                  type="button"
                  onClick={copyDownloadLink}
                >
                  {copied ? <Check size={17} /> : <Copy size={17} />}
                  {copied ? "已复制" : "复制链接"}
                </button>
              </div>

              <a
                className="dl-open"
                href={absUrl}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={15} />
                在浏览器中打开
              </a>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

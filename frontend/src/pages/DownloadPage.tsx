import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  ArrowLeft,
  BadgeCheck,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileArchive,
  Laptop,
  LoaderCircle,
  MonitorUp,
  QrCode as QrCodeIcon,
  ShieldCheck,
  Smartphone,
  TabletSmartphone,
} from "lucide-react";
import { Logo } from "../components/Logo";
import type { AppDownload } from "../types";
import { FALLBACK_APP_DOWNLOAD } from "../utils/appDownloadFallback";

type DownloadResponse =
  | AppDownload
  | { success?: boolean; data?: AppDownload; message?: string | string[] };

type PlatformId = "windows" | "android" | "macos" | "ios";

function detectPlatform(): PlatformId {
  if (typeof navigator === "undefined") return "windows";
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes("android")) return "android";
  if (/iphone|ipad|ipod/.test(ua)) return "ios";
  if (ua.includes("mac os")) return "macos";
  return "windows";
}

function isEmbeddedBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent.toLowerCase();
  return ua.includes("micromessenger") || /\bqq\//.test(ua) || ua.includes("qqbrowser");
}

function formatSize(bytes?: number): string {
  if (!bytes) return "";
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

function absoluteUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${window.location.origin}${path}`;
}

function normalize(payload: DownloadResponse): AppDownload {
  const data = "data" in payload && payload.data ? payload.data : payload;
  if (!("downloadUrl" in data) || !data.downloadUrl) {
    throw new Error("下载信息不完整");
  }
  return {
    ...data,
    changelog: Array.isArray(data.changelog) ? data.changelog : [],
  };
}

async function copyText(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const input = document.createElement("textarea");
  input.value = value;
  input.style.position = "fixed";
  input.style.left = "-9999px";
  document.body.appendChild(input);
  input.select();
  document.execCommand("copy");
  input.remove();
}

const PLATFORM_OPTIONS = [
  { id: "windows" as const, label: "Windows", icon: Laptop, note: "Windows 10 及以上" },
  { id: "android" as const, label: "Android", icon: Smartphone, note: "Android 7.0 及以上" },
  { id: "macos" as const, label: "macOS", icon: MonitorUp, note: "版本筹备中" },
  { id: "ios" as const, label: "iPhone / iPad", icon: TabletSmartphone, note: "版本筹备中" },
];

export function DownloadPage() {
  const initialPlatform = useMemo(detectPlatform, []);
  const embeddedBrowser = useMemo(isEmbeddedBrowser, []);
  const [activePlatform, setActivePlatform] = useState<PlatformId>(initialPlatform);
  const [info, setInfo] = useState<AppDownload | null>(null);
  const [loading, setLoading] = useState(true);
  const [showGuide, setShowGuide] = useState(false);
  const [copied, setCopied] = useState(false);
  const qrRef = useRef<HTMLCanvasElement>(null);
  const platformTabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/app-download");
      if (!response.ok) throw new Error("版本接口不可用");
      setInfo(normalize((await response.json()) as DownloadResponse));
    } catch {
      setInfo(FALLBACK_APP_DOWNLOAD);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    document.title = "下载云栖 Video · Windows 与 Android 客户端";
  }, []);

  const apkUrl = info ? absoluteUrl(info.downloadUrl) : "";
  const desktop = info?.desktop;
  const setupUrl = desktop ? absoluteUrl(desktop.setupUrl) : "";
  const portableUrl = desktop ? absoluteUrl(desktop.portableUrl) : "";

  useEffect(() => {
    if (activePlatform !== "android" || !apkUrl || !qrRef.current) return;
    QRCode.toCanvas(qrRef.current, absoluteUrl("/download"), {
      width: 176,
      margin: 1,
      color: { dark: "#111419", light: "#ffffff" },
    }).catch(() => undefined);
  }, [activePlatform, apkUrl]);

  function handleApkDownload(event: React.MouseEvent) {
    if (!embeddedBrowser) return;
    event.preventDefault();
    setShowGuide(true);
  }

  async function copyDownloadLink() {
    if (!apkUrl) return;
    await copyText(apkUrl);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  const versionLabel = info ? `v${info.versionName}` : "";
  const publishedAt = formatDate(info?.publishedAt);
  const visibleNotes = info?.changelog.slice(0, 8) ?? [];

  return (
    <div className="download-page">
      <header className="download-header">
        <a className="download-brand" href="/" aria-label="返回云栖视频首页">
          <Logo size={34} />
          <span>
            <strong>云栖视频</strong>
            <em>客户端中心</em>
          </span>
        </a>
        <a className="download-back" href="/">
          <ArrowLeft size={16} />
          返回首页
        </a>
      </header>

      <main className="download-main">
        <section className="download-intro">
          <div>
            <span className="download-kicker">
              <BadgeCheck size={15} /> 官方客户端
            </span>
            <h1>下载云栖 Video</h1>
            <p>选择你的设备，获取对应安装包。登录同一账号后，观看记录与收藏会自动同步。</p>
          </div>
          <div className="download-release-meta" aria-label="当前版本信息">
            {loading ? (
              <LoaderCircle className="download-spin" size={20} />
            ) : (
              <>
                <strong>{versionLabel}</strong>
                {publishedAt ? <span>{publishedAt} 发布</span> : null}
              </>
            )}
          </div>
        </section>

        <section className="download-workspace" aria-label="客户端安装包">
          <div className="download-platform-tabs" role="tablist" aria-label="选择设备平台">
            {PLATFORM_OPTIONS.map((platform, index) => {
              const Icon = platform.icon;
              const available = platform.id === "android" || (platform.id === "windows" && Boolean(desktop));
              return (
                <button
                  key={platform.id}
                  ref={(node) => {
                    platformTabRefs.current[index] = node;
                  }}
                  id={`download-tab-${platform.id}`}
                  className={activePlatform === platform.id ? "active" : ""}
                  type="button"
                  role="tab"
                  aria-selected={activePlatform === platform.id}
                  aria-controls="download-platform-panel"
                  tabIndex={activePlatform === platform.id ? 0 : -1}
                  onClick={() => setActivePlatform(platform.id)}
                  onKeyDown={(event) => {
                    let nextIndex = index;
                    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                      nextIndex = (index + 1) % PLATFORM_OPTIONS.length;
                    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                      nextIndex = (index - 1 + PLATFORM_OPTIONS.length) % PLATFORM_OPTIONS.length;
                    } else if (event.key === "Home") {
                      nextIndex = 0;
                    } else if (event.key === "End") {
                      nextIndex = PLATFORM_OPTIONS.length - 1;
                    } else {
                      return;
                    }
                    event.preventDefault();
                    setActivePlatform(PLATFORM_OPTIONS[nextIndex].id);
                    platformTabRefs.current[nextIndex]?.focus();
                  }}
                >
                  <Icon size={20} />
                  <span>
                    <strong>{platform.label}</strong>
                    <em>{platform.note}</em>
                  </span>
                  <small className={available ? "available" : "coming"}>
                    {available ? "可下载" : "筹备中"}
                  </small>
                </button>
              );
            })}
          </div>

          <div
            className="download-platform-panel"
            id="download-platform-panel"
            role="tabpanel"
            aria-labelledby={`download-tab-${activePlatform}`}
          >
            {loading ? (
              <div className="download-loading">
                <LoaderCircle className="download-spin" size={24} />
                正在读取最新安装包
              </div>
            ) : activePlatform === "windows" ? (
              <div className="download-platform-content">
                <div className="download-panel-heading">
                  <span className="download-panel-icon"><Laptop size={25} /></span>
                  <div>
                    <h2>Windows 客户端</h2>
                    <p>支持 Windows 10 / 11 64 位系统</p>
                  </div>
                </div>
                {desktop ? (
                  <div className="download-windows-layout">
                    <div className="download-package-list">
                      <a className="download-package primary" href={setupUrl} download={desktop.setupFileName}>
                        <span className="download-package-icon"><Download size={21} /></span>
                        <span className="download-package-copy">
                          <strong>安装版</strong>
                          <em>自动创建快捷方式，适合日常使用</em>
                          <small>{desktop.setupFileName}</small>
                        </span>
                        <span className="download-package-action">
                          {formatSize(desktop.setupFileSize)}
                          <Download size={17} />
                        </span>
                      </a>
                      <a className="download-package" href={portableUrl} download={desktop.portableFileName}>
                        <span className="download-package-icon"><FileArchive size={21} /></span>
                        <span className="download-package-copy">
                          <strong>便携版</strong>
                          <em>无需安装，下载后直接运行</em>
                          <small>{desktop.portableFileName}</small>
                        </span>
                        <span className="download-package-action">
                          {formatSize(desktop.portableFileSize)}
                          <Download size={17} />
                        </span>
                      </a>
                    </div>
                    <figure className="download-product-preview" aria-label="云栖视频 Windows 客户端界面预览">
                      <img
                        src="/client-preview.png"
                        alt="云栖视频 Windows 客户端首页"
                        loading="lazy"
                      />
                    </figure>
                  </div>
                ) : (
                  <div className="download-unavailable">Windows 安装包正在更新，请稍后再试。</div>
                )}
              </div>
            ) : activePlatform === "android" ? (
              <div className="download-platform-content">
                <div className="download-panel-heading">
                  <span className="download-panel-icon"><Smartphone size={25} /></span>
                  <div>
                    <h2>Android 客户端</h2>
                    <p>支持 Android 7.0 及以上系统</p>
                  </div>
                </div>
                <div className="download-android-layout">
                  <div className="download-qr">
                    <canvas ref={qrRef} />
                    <span><QrCodeIcon size={15} /> 手机扫码打开本页</span>
                  </div>
                  <div className="download-android-copy">
                    <strong>{info?.fileName}</strong>
                    <p>下载 APK 后，根据系统提示完成安装。微信或 QQ 内请先选择“在浏览器中打开”。</p>
                    <div className="download-android-actions">
                      <a className="download-primary-action" href={apkUrl} download={info?.fileName} onClick={handleApkDownload}>
                        <Download size={18} />
                        下载 APK
                        <em>{formatSize(info?.fileSize)}</em>
                      </a>
                      <button type="button" onClick={() => void copyDownloadLink()}>
                        {copied ? <Check size={17} /> : <Copy size={17} />}
                        {copied ? "已复制" : "复制链接"}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="download-coming-panel">
                {activePlatform === "macos" ? <MonitorUp size={34} /> : <TabletSmartphone size={34} />}
                <h2>{activePlatform === "macos" ? "macOS 客户端" : "iPhone / iPad 客户端"}</h2>
                <p>该平台版本正在适配与测试。现在可直接使用网页版，账号数据无需迁移。</p>
                <a href="/">使用网页版</a>
              </div>
            )}
          </div>
        </section>

        <section className="download-support-grid">
          <div className="download-support-copy">
            <span><ShieldCheck size={18} /> 安装说明</span>
            <h2>来自云栖的官方构建</h2>
            <p>请只从本页面下载安装包。Windows 首次运行或 Android 安装时，系统可能要求确认安装来源。</p>
            <div className="download-trust-row">
              <span><CheckCircle2 size={15} /> 官方发布</span>
              <span><CheckCircle2 size={15} /> 无捆绑安装</span>
              <span><CheckCircle2 size={15} /> 账号数据同步</span>
            </div>
          </div>

          <div className="download-release-notes">
            <div className="download-notes-head">
              <div>
                <span>版本记录</span>
                <h2>本次更新 {versionLabel}</h2>
              </div>
              {formatSize(info?.fileSize) ? <em>{formatSize(info?.fileSize)}</em> : null}
            </div>
            {visibleNotes.length ? (
              <ul>
                {visibleNotes.map((note, index) => (
                  <li key={`${index}-${note}`}><Check size={15} /> <span>{note}</span></li>
                ))}
              </ul>
            ) : (
              <p className="download-no-notes">当前版本暂无更新说明。</p>
            )}
            {info && info.changelog.length > visibleNotes.length ? (
              <details>
                <summary>查看其余 {info.changelog.length - visibleNotes.length} 项</summary>
                <ul>
                  {info.changelog.slice(visibleNotes.length).map((note, index) => (
                    <li key={`${index}-${note}`}><Check size={15} /> <span>{note}</span></li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        </section>
      </main>

      <footer className="download-footer">
        <span>© 云栖 Video</span>
        <span>Windows · Android · Web</span>
      </footer>

      {showGuide ? (
        <div className="download-browser-guide" onClick={() => setShowGuide(false)}>
          <div role="dialog" aria-modal="true" aria-label="浏览器下载提示" onClick={(event) => event.stopPropagation()}>
            <strong>请在浏览器中打开</strong>
            <p>点击右上角菜单，选择“在浏览器中打开”，即可下载安装包。</p>
            <button type="button" onClick={() => setShowGuide(false)}>知道了</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

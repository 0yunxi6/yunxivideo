import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  Clock3,
  Compass,
  Download,
  Heart,
  ImageOff,
  KeyRound,
  LogOut,
  Mail,
  Play,
  RotateCcw,
  Save,
  Settings,
  ShieldCheck,
  Sparkles,
  User as UserIcon,
} from "lucide-react";
import { useAuth } from "../auth-context";
import { api, ApiError } from "../api";
import type { Favorite, PlayHistory, PublicUser } from "../types";
import { Avatar } from "../components/Avatar";
import { mediaImageUrl, posterFallback } from "../utils/posterFallback";
import { buildHistoryPlayPath } from "../utils/playRoute";

const MAX_AVATAR_FILE_SIZE = 4 * 1024 * 1024;
const MAX_AVATAR_DATA_LENGTH = 460_000;
const AVATAR_OUTPUT_SIZE = 512;
const USER_LIST_CACHE_TTL_MS = 60_000;
const SUPPORTED_AVATAR_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);
type ProfileTab = "watched" | "favorites" | "profile" | "security" | "apps";

function formatStat(value: number | null): string {
  return value === null ? "--" : String(value);
}

function progressPct(item: PlayHistory): number {
  if (!item.durationSec) return 0;
  return Math.min(100, Math.round((item.positionSec / item.durationSec) * 100));
}

function formatRelativeTime(value: string): string {
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return "最近观看";

  const diff = Math.max(0, Date.now() - time);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (diff < minute) return "刚刚";
  if (diff < hour) return `${Math.max(1, Math.floor(diff / minute))} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 7 * day) return `${Math.floor(diff / day)} 天前`;

  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(time));
}

function getPlayPath(item: PlayHistory): string {
  return buildHistoryPlayPath(item);
}

function getDetailPath(item: Favorite): string {
  const params = new URLSearchParams();
  params.set("provider", item.providerId);
  return `/detail/${encodeURIComponent(item.vodId)}?${params.toString()}`;
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("头像读取失败"));
    };
    image.src = url;
  });
}

async function buildAvatarDataUrl(file: File): Promise<string> {
  const image = await loadImage(file);
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (!width || !height) {
    throw new Error("图片尺寸异常，请换一张头像");
  }

  const canvas = document.createElement("canvas");
  canvas.width = AVATAR_OUTPUT_SIZE;
  canvas.height = AVATAR_OUTPUT_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("当前浏览器不支持头像处理");
  }

  const side = Math.min(width, height);
  const sx = Math.round((width - side) / 2);
  const sy = Math.round((height - side) / 2);

  ctx.fillStyle = "#10151d";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(
    image,
    sx,
    sy,
    side,
    side,
    0,
    0,
    AVATAR_OUTPUT_SIZE,
    AVATAR_OUTPUT_SIZE,
  );

  let quality = 0.88;
  let dataUrl = canvas.toDataURL("image/jpeg", quality);
  while (dataUrl.length > MAX_AVATAR_DATA_LENGTH && quality > 0.52) {
    quality -= 0.08;
    dataUrl = canvas.toDataURL("image/jpeg", quality);
  }
  if (dataUrl.length > MAX_AVATAR_DATA_LENGTH) {
    throw new Error("头像压缩后仍然过大，请换一张更小的图片");
  }
  return dataUrl;
}

export function ProfilePage() {
  const { user, setUser, logout, isAdmin } = useAuth();
  const navigate = useNavigate();
  const fileRef = useRef<HTMLInputElement>(null);

  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [bio, setBio] = useState(user?.bio ?? "");
  const [avatar, setAvatar] = useState(user?.avatar ?? "");
  const [processingAvatar, setProcessingAvatar] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState("");
  const [profileErr, setProfileErr] = useState("");

  const [oldPwd, setOldPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [savingPwd, setSavingPwd] = useState(false);
  const [pwdMsg, setPwdMsg] = useState("");
  const [pwdErr, setPwdErr] = useState("");

  const [historyItems, setHistoryItems] = useState<PlayHistory[] | null>(
    () => api.peek<PlayHistory[]>("/history") ?? null,
  );
  const [favoriteItems, setFavoriteItems] = useState<Favorite[] | null>(
    () => api.peek<Favorite[]>("/favorites") ?? null,
  );
  const [activeTab, setActiveTab] = useState<ProfileTab>("watched");

  useEffect(() => {
    if (!user) return;
    setDisplayName(user.displayName ?? "");
    setBio(user.bio ?? "");
    setAvatar(user.avatar ?? "");
    setProfileMsg("");
    setProfileErr("");
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const cachedHistory = api.peek<PlayHistory[]>("/history");
    const cachedFavorites = api.peek<Favorite[]>("/favorites");

    if (cachedHistory) setHistoryItems(cachedHistory);
    if (cachedFavorites) setFavoriteItems(cachedFavorites);

    (async () => {
      const [history, favorites] = await Promise.allSettled([
        api.get<PlayHistory[]>("/history", true, {
          ttlMs: USER_LIST_CACHE_TTL_MS,
        }),
        api.get<Favorite[]>("/favorites", true, {
          ttlMs: USER_LIST_CACHE_TTL_MS,
        }),
      ]);
      if (!active) return;
      setHistoryItems(history.status === "fulfilled" ? history.value : null);
      setFavoriteItems(favorites.status === "fulfilled" ? favorites.value : null);
    })();

    return () => {
      active = false;
    };
  }, [user]);

  if (!user) return null;

  const originalDisplayName = user.displayName ?? "";
  const originalBio = user.bio ?? "";
  const originalAvatar = user.avatar ?? "";
  const cleanDisplayName = displayName.trim();
  const cleanBio = bio.trim();
  const hasProfileChanges =
    cleanDisplayName !== originalDisplayName ||
    cleanBio !== originalBio ||
    avatar !== originalAvatar;
  const visibleName = cleanDisplayName || user.email;
  const statusText = hasProfileChanges ? "有未保存更改" : "资料已同步";
  const historyCount = historyItems?.length ?? null;
  const favoriteCount = favoriteItems?.length ?? null;
  const historyLoading = historyItems === null;
  const favoritesLoading = favoriteItems === null;
  const profileCompletion = Math.round(
    (((cleanDisplayName ? 1 : 0) + (cleanBio ? 1 : 0) + (avatar ? 1 : 0)) / 3) *
      100,
  );
  const watchedItems = (historyItems ?? []).slice(0, 18);
  const favoriteTabItems = (favoriteItems ?? []).slice(0, 18);
  const continueItem = watchedItems[0];
  const olderHistory = continueItem ? watchedItems.slice(1) : watchedItems;
  const heroBio =
    cleanBio || "还没有写个性签名。给主页加一句话，让这里更像你的观影空间。";
  const tabs: Array<{
    id: ProfileTab;
    label: string;
    count?: number | null;
  }> = [
    { id: "watched", label: "看过", count: historyCount },
    { id: "favorites", label: "收藏", count: favoriteCount },
    { id: "profile", label: "资料" },
    { id: "security", label: "安全" },
    { id: "apps", label: "应用" },
  ];

  async function pickAvatar(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setProfileMsg("");
    setProfileErr("");

    if (!SUPPORTED_AVATAR_TYPES.has(file.type)) {
      setProfileErr("请选择 JPG、PNG 或 WebP 头像");
      return;
    }
    if (file.size > MAX_AVATAR_FILE_SIZE) {
      setProfileErr("头像原图请小于 4MB");
      return;
    }

    setProcessingAvatar(true);
    try {
      const dataUrl = await buildAvatarDataUrl(file);
      setAvatar(dataUrl);
      setProfileMsg("头像已更新，保存资料后生效");
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : "头像处理失败");
    } finally {
      setProcessingAvatar(false);
    }
  }

  function clearAvatar() {
    setAvatar("");
    setProfileErr("");
    setProfileMsg("头像已移除，保存资料后生效");
  }

  function resetProfile() {
    setDisplayName(originalDisplayName);
    setBio(originalBio);
    setAvatar(originalAvatar);
    setProfileMsg("");
    setProfileErr("");
  }

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    setProfileMsg("");
    setProfileErr("");
    try {
      const updated = await api.patch<PublicUser>("/auth/profile", {
        displayName: cleanDisplayName,
        bio: cleanBio,
        avatar,
      });
      api.invalidate("/auth/me");
      setUser(updated);
      setProfileMsg("资料已保存");
    } catch (err) {
      setProfileErr(err instanceof ApiError ? err.message : "保存失败");
    } finally {
      setSavingProfile(false);
    }
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    setPwdMsg("");
    setPwdErr("");
    if (!oldPwd || !newPwd || !confirmPwd) {
      setPwdErr("请完整填写密码信息");
      return;
    }
    if (newPwd.length < 8) {
      setPwdErr("新密码至少 8 位");
      return;
    }
    if (newPwd !== confirmPwd) {
      setPwdErr("两次输入的新密码不一致");
      return;
    }

    setSavingPwd(true);
    try {
      await api.put("/auth/password", {
        oldPassword: oldPwd,
        newPassword: newPwd,
      });
      setPwdMsg("密码已修改");
      setOldPwd("");
      setNewPwd("");
      setConfirmPwd("");
    } catch (err) {
      setPwdErr(err instanceof ApiError ? err.message : "修改失败");
    } finally {
      setSavingPwd(false);
    }
  }

  async function onLogout() {
    await logout();
    navigate("/login", { replace: true });
  }

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const lastIndex = tabs.length - 1;
    let nextIndex: number | null = null;

    if (event.key === "ArrowRight") nextIndex = index === lastIndex ? 0 : index + 1;
    if (event.key === "ArrowLeft") nextIndex = index === 0 ? lastIndex : index - 1;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = lastIndex;
    if (nextIndex === null) return;

    event.preventDefault();
    const nextTab = tabs[nextIndex];
    setActiveTab(nextTab.id);
    requestAnimationFrame(() => document.getElementById(`profile-tab-${nextTab.id}`)?.focus());
  }

  return (
    <div className="profile-page">
      <div className="profile-topbar profile-topbar-compact">
        <div>
          <h1>我的主页</h1>
          <p>管理观看记录、收藏和账号信息。</p>
        </div>
        <Link className="profile-discover-link" to="/">
          发现内容 <ArrowRight size={16} />
        </Link>
      </div>

      <section className="profile-cover profile-member-cover">
        <div className="profile-cover-glow" />
        <div className="profile-member-card">
          <div className="profile-member-user">
            <button
              className="avatar-edit"
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={processingAvatar}
              aria-label="更换头像"
              title="更换头像"
            >
              <Avatar src={avatar} name={visibleName} size={84} />
              <span className="avatar-cam">
                <Camera size={15} />
              </span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              onChange={pickAvatar}
            />

            <div className="profile-id">
              <h2>
                {visibleName}
                {isAdmin ? <em className="rail-badge">管理员</em> : null}
              </h2>
              <p className="profile-mail">
                <Mail size={14} /> {user.email}
              </p>
              <p className="profile-bio">{heroBio}</p>
            </div>
          </div>

          <div className="profile-member-level" aria-label="个人主页状态">
            <strong>{formatStat(historyCount)}</strong>
            <span>看过</span>
          </div>

          <div className="profile-member-benefits">
            <div>
              <span>主页状态</span>
              <strong>{statusText}</strong>
              <small>头像、签名和记录会同步到个人主页</small>
            </div>
            <div>
              <span>观看记录</span>
              <strong>看过 {formatStat(historyCount)} 部</strong>
              <small>收藏 {formatStat(favoriteCount)} 部</small>
            </div>
            <div>
              <span>账号资料</span>
              <strong>{isAdmin ? "管理员" : "普通用户"}</strong>
              <small>资料、安全和应用独立管理</small>
            </div>
          </div>
        </div>

        <div className="profile-stats">
          <Link className="profile-stat profile-stat-history" to="/history">
            <Clock3 size={18} />
            <span>观看记录</span>
            <strong>{formatStat(historyCount)}</strong>
          </Link>
          <Link className="profile-stat profile-stat-favorites" to="/favorites">
            <Heart size={18} />
            <span>我的收藏</span>
            <strong>{formatStat(favoriteCount)}</strong>
          </Link>
          <div className="profile-stat">
            <ShieldCheck size={18} />
            <span>账号身份</span>
            <strong>{isAdmin ? "管理" : "普通"}</strong>
          </div>
        </div>
      </section>

      <nav className="profile-tabs" role="tablist" aria-label="个人主页内容">
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            id={`profile-tab-${tab.id}`}
            className="profile-tab"
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            aria-controls={`profile-panel-${tab.id}`}
            tabIndex={activeTab === tab.id ? 0 : -1}
            onClick={() => setActiveTab(tab.id)}
            onKeyDown={(event) => moveTab(event, index)}
          >
            {tab.label}
            {tab.count !== undefined ? <span>{formatStat(tab.count)}</span> : null}
          </button>
        ))}
      </nav>

      <section
        className="profile-tab-panel"
        id={`profile-panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`profile-tab-${activeTab}`}
      >
        {activeTab === "watched" ? (
          <>
            <div className="profile-tab-toolbar">
              <div>
                <h3>看过</h3>
                <p>从最近一次播放继续观看。</p>
              </div>
              <div className="profile-tab-actions">
                <Link to="/history">全部记录</Link>
              </div>
            </div>

            {continueItem ? (
              <Link className="profile-continue-card" to={getPlayPath(continueItem)}>
                <img
                  src={mediaImageUrl(continueItem.cover, continueItem.title) || posterFallback(continueItem.title)}
                  alt={continueItem.title}
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.src = posterFallback(continueItem.title);
                  }}
                />
                <div className="profile-continue-info">
                  <span>{formatRelativeTime(continueItem.playedAt)}</span>
                  <strong>{continueItem.title}</strong>
                  <p>
                    {continueItem.episodeName
                      ? `看到 ${continueItem.episodeName}`
                      : "已开始观看"}
                  </p>
                  <div className="profile-progress">
                    <span style={{ width: `${progressPct(continueItem)}%` }} />
                  </div>
                </div>
                <span className="profile-play-pill">
                  <Play size={16} fill="currentColor" /> 续播
                </span>
              </Link>
            ) : historyLoading ? (
              <div className="profile-empty-panel profile-sync-panel">
                <Clock3 size={24} />
                <strong>正在同步观看记录</strong>
                <span>稍等一下，主页会自动展示最近播放。</span>
              </div>
            ) : (
              <div className="profile-empty-panel">
                <Clock3 size={24} />
                <strong>还没有看过内容</strong>
                <span>开始播放后，最近观看会出现在这里。</span>
                <Link to="/" className="profile-empty-action">
                  去首页看看 <ArrowRight size={14} />
                </Link>
              </div>
            )}

            {olderHistory.length > 0 || historyLoading ? (
              <div className="profile-tab-subhead">
                <h4>更早</h4>
                {olderHistory.length > 0 ? <Link to="/history">全部记录</Link> : null}
              </div>
            ) : null}

            {olderHistory.length > 0 ? (
              <div className="profile-watch-grid">
                {olderHistory.map((item) => (
                  <Link
                    className="profile-watch-tile"
                    key={item.id}
                    to={getPlayPath(item)}
                  >
                    <span className="profile-watch-cover">
                      <img
                        src={mediaImageUrl(item.cover, item.title) || posterFallback(item.title)}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        onError={(e) => {
                          e.currentTarget.src = posterFallback(item.title);
                        }}
                      />
                      <em>{item.episodeName || `第 ${item.episodeIndex + 1} 集`}</em>
                    </span>
                    <strong>{item.title}</strong>
                    <span>
                      看到 {Math.max(1, progressPct(item))}% ·{" "}
                      {formatRelativeTime(item.playedAt)}
                    </span>
                  </Link>
                ))}
              </div>
            ) : historyLoading ? (
              <div className="profile-watch-grid">
                {Array.from({ length: 8 }).map((_, index) => (
                  <div
                    className="profile-watch-tile profile-watch-skeleton"
                    key={index}
                  >
                    <i />
                    <b />
                    <span />
                  </div>
                ))}
              </div>
            ) : null}
          </>
        ) : null}

        {activeTab === "favorites" ? (
          <>
            <div className="profile-tab-toolbar">
              <div>
                <h3>收藏</h3>
                <p>集中查看你想看的影片。</p>
              </div>
              <div className="profile-tab-actions">
                <Link to="/favorites">全部收藏</Link>
              </div>
            </div>

            {favoriteTabItems.length > 0 ? (
              <div className="profile-fav-grid profile-tab-fav-grid">
                {favoriteTabItems.map((item) => (
                  <Link
                    className="profile-fav-card"
                    key={item.id}
                    to={getDetailPath(item)}
                  >
                    <img
                      src={mediaImageUrl(item.cover, item.title) || posterFallback(item.title)}
                      alt={item.title}
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        e.currentTarget.src = posterFallback(item.title);
                      }}
                    />
                    <strong>{item.title}</strong>
                    <span>{item.remarks || "已收藏"}</span>
                  </Link>
                ))}
              </div>
            ) : favoritesLoading ? (
              <div className="profile-fav-grid profile-tab-fav-grid">
                {Array.from({ length: 8 }).map((_, index) => (
                  <div className="profile-fav-card profile-fav-skeleton" key={index}>
                    <i />
                    <b />
                    <span />
                  </div>
                ))}
              </div>
            ) : (
              <div className="profile-empty-panel">
                <Heart size={24} />
                <strong>暂无收藏内容</strong>
                <span>收藏的影片会显示在这里。</span>
                <Link to="/" className="profile-empty-action">
                  去收藏影片 <ArrowRight size={14} />
                </Link>
              </div>
            )}
          </>
        ) : null}

        {activeTab === "profile" ? (
          <div className="profile-tab-grid profile-settings-grid">
            <section className="profile-card profile-card-main">
              <div className="profile-card-head">
                <h3>
                  <UserIcon size={18} /> 主页资料
                </h3>
                <span>{statusText}</span>
              </div>
              <form onSubmit={saveProfile} className="profile-form">
                <label className="auth-field">
                  <span>昵称</span>
                  <input
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    maxLength={40}
                    placeholder="给自己起个名字"
                  />
                </label>
                <label className="auth-field">
                  <span>个性签名</span>
                  <textarea
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    maxLength={120}
                    placeholder="一句话介绍自己"
                    rows={4}
                  />
                </label>
                {profileErr ? <div className="auth-error" role="alert">{profileErr}</div> : null}
                {profileMsg ? <div className="ok-line" role="status">{profileMsg}</div> : null}
                <div className="profile-form-actions">
                  <button
                    className="profile-soft-btn"
                    type="button"
                    onClick={resetProfile}
                    disabled={!hasProfileChanges || savingProfile}
                  >
                    <RotateCcw size={16} />
                    还原
                  </button>
                  <button
                    className="auth-submit"
                    type="submit"
                    disabled={savingProfile || processingAvatar || !hasProfileChanges}
                  >
                    <Save size={16} /> {savingProfile ? "保存中..." : "保存主页"}
                  </button>
                </div>
              </form>
            </section>

            <section className="profile-card profile-completion-card">
              <h3>
                <Sparkles size={18} /> 主页完成度
              </h3>
              <div className="profile-completion-meter">
                <span style={{ width: `${profileCompletion}%` }} />
              </div>
              <p>
                {profileCompletion === 100
                  ? "主页资料已经很完整。"
                  : "补齐昵称、头像和个性签名，让主页更有辨识度。"}
              </p>
              <div className="profile-completion-list">
                <span className={cleanDisplayName ? "done" : ""}>昵称</span>
                <span className={avatar ? "done" : ""}>头像</span>
                <span className={cleanBio ? "done" : ""}>签名</span>
              </div>
              <div className="profile-avatar-actions">
                <button
                  className="profile-soft-btn"
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={processingAvatar}
                >
                  <Camera size={16} />
                  {processingAvatar ? "处理中" : "更换头像"}
                </button>
                <button
                  className="profile-soft-btn"
                  type="button"
                  onClick={clearAvatar}
                  disabled={!avatar || processingAvatar}
                >
                  <ImageOff size={16} />
                  移除
                </button>
              </div>
            </section>
          </div>
        ) : null}

        {activeTab === "security" ? (
          <div className="profile-tab-grid profile-security-grid">
            <section className="profile-card">
              <h3>
                <ShieldCheck size={18} /> 账号安全
              </h3>
              <form onSubmit={changePassword} className="profile-form">
                <label className="auth-field">
                  <span>原密码</span>
                  <input
                    type="password"
                    value={oldPwd}
                    onChange={(e) => setOldPwd(e.target.value)}
                    autoComplete="current-password"
                  />
                </label>
                <label className="auth-field">
                  <span>新密码</span>
                  <input
                    type="password"
                    value={newPwd}
                    onChange={(e) => setNewPwd(e.target.value)}
                    autoComplete="new-password"
                    placeholder="至少 8 位"
                  />
                </label>
                <label className="auth-field">
                  <span>确认新密码</span>
                  <input
                    type="password"
                    value={confirmPwd}
                    onChange={(e) => setConfirmPwd(e.target.value)}
                    autoComplete="new-password"
                  />
                </label>
                {pwdErr ? <div className="auth-error" role="alert">{pwdErr}</div> : null}
                {pwdMsg ? <div className="ok-line" role="status">{pwdMsg}</div> : null}
                <button className="auth-submit" type="submit" disabled={savingPwd}>
                  <KeyRound size={16} />
                  {savingPwd ? "提交中..." : "修改密码"}
                </button>
              </form>
            </section>

            <section className="profile-card profile-account-card">
              <h3>
                <CheckCircle2 size={18} /> 账号状态
              </h3>
              <div className="profile-account-row">
                <span>登录邮箱</span>
                <strong>{user.email}</strong>
              </div>
              <div className="profile-account-row">
                <span>账号角色</span>
                <strong>{isAdmin ? "管理员" : "普通用户"}</strong>
              </div>
              <div className="profile-account-row">
                <span>资料状态</span>
                <strong>{statusText}</strong>
              </div>
              <button className="profile-logout" type="button" onClick={onLogout}>
                <LogOut size={18} /> 退出登录
              </button>
            </section>
          </div>
        ) : null}

        {activeTab === "apps" ? (
          <div className="profile-tab-grid profile-app-grid">
            <section className="profile-card profile-download-card">
              <div>
                <h3>
                  <Download size={18} /> 移动端同步
                </h3>
                <p>安装 Android 版，移动端播放、收藏与历史记录会跟随账号同步。</p>
              </div>
              <Link
                className="profile-primary-btn"
                to="/download"
              >
                <Download size={16} />
                前往下载中心
              </Link>
            </section>

            <section className="profile-card profile-shortcut-card">
              <h3>
                <Settings size={18} /> 常用入口
              </h3>
              <Link to="/" className="profile-shortcut-link">
                <Compass size={16} />
                浏览片库
                <ArrowRight size={14} />
              </Link>
              <Link to="/history" className="profile-shortcut-link">
                <Clock3 size={16} />
                观看记录
                <ArrowRight size={14} />
              </Link>
              <Link to="/favorites" className="profile-shortcut-link">
                <Heart size={16} />
                我的收藏
                <ArrowRight size={14} />
              </Link>
            </section>
          </div>
        ) : null}
      </section>

    </div>
  );
}

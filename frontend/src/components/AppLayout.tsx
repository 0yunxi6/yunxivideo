import { useEffect, useState, type FormEvent } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Clapperboard,
  Clock3,
  Crown,
  Download,
  Film,
  Home,
  LogIn,
  Search,
  Settings,
  Sparkles,
  Star,
  Tv,
  User as UserIcon,
} from "lucide-react";
import { useAuth } from "../auth-context";
import { Logo } from "./Logo";
import { Avatar } from "./Avatar";
import { AuthDialog } from "./AuthDialog";

const channelLinks = [
  { label: "精选", to: "/", icon: Sparkles },
  { label: "电影", to: "/?channel=movie", channel: "movie", icon: Film },
  { label: "剧集", to: "/?channel=series", channel: "series", icon: Tv },
  { label: "综艺", to: "/?channel=variety", channel: "variety", icon: Clapperboard },
  { label: "动漫", to: "/?channel=animation", channel: "animation", icon: Crown },
  { label: "纪录片", to: "/?channel=documentary", channel: "documentary", icon: Film },
];

const primaryLinks = [
  { label: "首页", shortLabel: "首页", to: "/", icon: Home, end: true },
  { label: "继续观看", shortLabel: "观看", to: "/history", icon: Clock3 },
  { label: "我的收藏", shortLabel: "收藏", to: "/favorites", icon: Star },
];

export function AppLayout() {
  const location = useLocation();
  if (location.pathname.startsWith("/admin")) {
    return (
      <main className="admin-route-shell">
        <Outlet />
      </main>
    );
  }

  return <PublicAppLayout />;
}

function PublicAppLayout() {
  const { user, isAdmin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [showAuth, setShowAuth] = useState(false);
  const currentQuery = new URLSearchParams(location.search).get("q") ?? "";
  const [layoutSearch, setLayoutSearch] = useState(currentQuery);
  const displayName = user?.displayName || user?.email || "未登录";
  const accountId = user?.email || user?.id || "";
  const activeChannel = new URLSearchParams(location.search).get("channel") ?? "";
  const activeType = new URLSearchParams(location.search).get("type") ?? "";
  // Only the true hero homepage (no search/channel/category) should get the
  // full-bleed treatment. Those modes render a normal grid with no hero, so
  // keeping is-home-route would drop the content-area top padding and slide
  // content under the fixed header.
  const isHomeRoute =
    location.pathname === "/" && !currentQuery && !activeChannel && !activeType;

  useEffect(() => {
    setLayoutSearch(currentQuery);
  }, [currentQuery]);

  function submitLayoutSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = layoutSearch.trim();
    if (!q) return;
    navigate(`/?q=${encodeURIComponent(q)}`);
  }

  return (
    <div className={`app-shell${isHomeRoute ? " is-home-route" : ""}`}>
      <aside className="desktop-rail" aria-label="站点导航">
        <button
          className="brand-block rail-brand"
          type="button"
          onClick={() => navigate("/")}
          aria-label="回到首页"
        >
          <span className="brand-mark">
            <Logo size={38} />
          </span>
          <span className="brand-copy">
            <span className="brand-name">云栖视频</span>
            <span className="brand-sub">YUNQI</span>
          </span>
        </button>

        <div className="desktop-rail-scroll">
          <nav className="rail-nav rail-primary" aria-label="主导航">
            {primaryLinks.map(({ label, to, icon: Icon, end }) => (
              <NavLink key={to} to={to} end={end} className="rail-item">
                <Icon size={18} />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>

          <div className="rail-divider" />

          <nav className="rail-channel-nav" aria-label="内容频道">
            <span className="rail-group-label">频道</span>
            {channelLinks.map(({ label, to, channel, icon: Icon }) => (
              <Link
                key={label}
                to={to}
                className={`rail-channel-link ${
                  (label === "精选" && !activeChannel) || activeChannel === channel
                    ? "active"
                    : ""
                }`}
              >
                <Icon size={17} />
                <span>{label}</span>
              </Link>
            ))}
          </nav>
        </div>

        <div className="desktop-rail-foot">
          <Link className="rail-foot-link" to="/download">
            <Download size={17} />
            <span>客户端</span>
          </Link>
          {isAdmin ? (
            <NavLink className="rail-foot-link" to="/admin">
              <Settings size={17} />
              <span>后台</span>
            </NavLink>
          ) : null}
        </div>
      </aside>

      <header className="top-shell">
        <div className="top-main">
          <button
            className="brand-block mobile-brand"
            type="button"
            onClick={() => navigate("/")}
            aria-label="回到首页"
          >
            <span className="brand-mark">
              <Logo size={38} />
            </span>
            <span className="brand-copy">
              <span className="brand-name">云栖视频</span>
              <span className="brand-sub">YUNQI</span>
            </span>
          </button>

          <nav className="top-shortcuts" aria-label="快捷导航">
            {primaryLinks.map(({ label, shortLabel, to, icon: Icon, end }) => (
              <NavLink key={to} to={to} end={end} className="top-shortcut">
                <Icon size={17} />
                <span>{shortLabel}</span>
                <span className="sr-only">{label}</span>
              </NavLink>
            ))}
            {isAdmin ? (
              <NavLink to="/admin" className="top-shortcut">
                <Settings size={18} />
                <span>后台</span>
              </NavLink>
            ) : null}
          </nav>

          <form className="layout-search" onSubmit={submitLayoutSearch}>
            <Search size={18} />
            <input
              aria-label="搜索影视内容"
              autoComplete="off"
              value={layoutSearch}
              onChange={(e) => setLayoutSearch(e.target.value)}
              placeholder="搜索片名、演员或节目"
            />
            <button type="submit">搜索</button>
          </form>

          <div className="top-actions">
            <Link
              className="rail-download"
              to="/download"
              aria-label="前往客户端下载页"
            >
              <Download size={16} />
              <span>下载客户端</span>
            </Link>
            {user ? (
              <button
                className="rail-user"
                type="button"
                title="个人中心"
                onClick={() => navigate("/profile")}
              >
                <Avatar src={user.avatar} name={displayName} size={34} />
                <span className="rail-user-copy">
                  <span className="rail-user-name">{displayName}</span>
                  <span className="rail-user-id">ID: {accountId}</span>
                </span>
                {isAdmin ? <em className="rail-badge">管理员</em> : null}
              </button>
            ) : (
              <button
                className="rail-user rail-login"
                type="button"
                onClick={() => setShowAuth(true)}
              >
                <span className="rail-login-icon">
                  <LogIn size={17} />
                </span>
                <span className="rail-user-copy">
                  <span className="rail-user-name">登录</span>
                </span>
              </button>
            )}
          </div>
        </div>

        <nav className="channel-strip" aria-label="内容频道">
          {channelLinks.map(({ label, to, channel, icon: Icon }) => (
            <Link
              key={label}
              to={to}
              className={`channel-link ${
                (label === "精选" && !activeChannel) || activeChannel === channel
                  ? "active"
                  : ""
              }`}
            >
              <Icon size={16} />
              {label}
            </Link>
          ))}
        </nav>
      </header>

      <main className="content-area">
        <Outlet />
      </main>

      <nav className="mobile-tabbar" aria-label="底部导航">
        {primaryLinks.map(({ shortLabel, to, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className="tab-item">
            <Icon size={20} />
            <span>{shortLabel}</span>
          </NavLink>
        ))}
        <NavLink className="tab-item" to="/download">
          <Download size={20} />
          <span>下载</span>
        </NavLink>
        {user ? (
          <NavLink to="/profile" className="tab-item">
            <UserIcon size={20} />
            <span>我的</span>
          </NavLink>
        ) : (
          <button className="tab-item tab-button" onClick={() => setShowAuth(true)}>
            <LogIn size={20} />
            <span>登录</span>
          </button>
        )}
      </nav>

      {showAuth ? <AuthDialog onClose={() => setShowAuth(false)} /> : null}
    </div>
  );
}

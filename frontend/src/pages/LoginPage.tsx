import { useState, type FormEvent } from "react";
import { useNavigate, useLocation, Link } from "react-router-dom";
import { ArrowLeft, Eye, EyeOff, LockKeyhole, Mail } from "lucide-react";
import { useAuth } from "../auth-context";
import { ApiError } from "../api";
import { Logo } from "../components/Logo";

interface AuthRedirectState {
  from?: {
    pathname?: string;
    search?: string;
    hash?: string;
  };
  reason?: "play" | "favorite";
}

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectState = (location.state as AuthRedirectState | null) ?? null;
  const from = redirectState?.from;
  const fromPath = `${from?.pathname ?? "/"}${from?.search ?? ""}${from?.hash ?? ""}`;
  const isPlayGate =
    redirectState?.reason === "play" || from?.pathname?.startsWith("/play");
  const helperText =
    redirectState?.reason === "favorite"
      ? "登录后可以把喜欢的内容收进片单，换设备也能找回来。"
      : isPlayGate
        ? "片库可以先随便逛，开始播放前登录一下就好。"
        : "登录后继续观看、同步收藏和播放记录。";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      navigate(fromPath, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "登录失败，请重试");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-wrap">
        <section className="auth-panel" aria-label="登录提示">
          <Link className="auth-back" to="/">
            <ArrowLeft size={16} />
            继续浏览
          </Link>
          <div className="auth-brand-large">
            <Logo size={42} />
            <div>
              <strong>云栖 Video</strong>
              <span>先看内容，再决定播放</span>
            </div>
          </div>
          <div className="auth-panel-copy">
            <h1>{isPlayGate ? "登录后继续播放" : "欢迎回来"}</h1>
            <p>{helperText}</p>
          </div>
          <div className="auth-note-list">
            <span>浏览片库无需登录</span>
            <span>播放、收藏和历史会同步到账号</span>
            <span>登录后自动回到刚才的位置</span>
          </div>
        </section>

        <form className="auth-card" onSubmit={onSubmit}>
          <div className="auth-card-head">
            <div className="auth-brand">
              <Logo size={30} />
              <span>云栖 Video</span>
            </div>
            <h2>账号登录</h2>
            <p>输入账号密码，马上回到刚才要看的内容。</p>
          </div>

          <label className="auth-field">
            <span>账号</span>
            <div className="auth-input-wrap">
              <Mail size={17} />
              <input
                type="text"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="邮箱或用户名"
                required
              />
            </div>
          </label>

          <label className="auth-field">
            <span>密码</span>
            <div className="auth-input-wrap">
              <LockKeyhole size={17} />
              <input
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="请输入密码"
                required
              />
              <button
                className="auth-eye"
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "隐藏密码" : "显示密码"}
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </label>

          {error ? <div className="auth-error">{error}</div> : null}

          <button
            className="auth-submit"
            type="submit"
            disabled={submitting || !email.trim() || !password}
          >
            {submitting ? "登录中…" : "登录并继续"}
          </button>

          <p className="auth-switch">
            还没有账号？
            <Link to="/register" state={redirectState}>
              注册一个
            </Link>
          </p>
        </form>
      </div>
    </div>
  );
}

import { useState, type FormEvent } from "react";
import { useNavigate, Link, useLocation } from "react-router-dom";
import {
  ArrowLeft,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { useAuth } from "../auth-context";
import { api, ApiError } from "../api";
import type { AuthResult } from "../types";
import { Logo } from "../components/Logo";

interface AuthRedirectState {
  from?: { pathname?: string; search?: string; hash?: string };
  reason?: "play" | "favorite";
}

export function RegisterPage() {
  const { register, completeAuth } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectState = (location.state as AuthRedirectState | null) ?? null;
  const from = redirectState?.from;
  const fromPath = `${from?.pathname ?? "/"}${from?.search ?? ""}${from?.hash ?? ""}`;

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [verificationEmail, setVerificationEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const passwordReady = password.length >= 8;
  const canSubmit = email.trim() && passwordReady && confirmPassword && password === confirmPassword && !submitting;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (password !== confirmPassword) {
      setError("两次输入的密码不一致");
      return;
    }
    setSubmitting(true);
    try {
      const result = await register(email.trim(), password, displayName.trim() || undefined);
      setVerificationEmail(result.email);
      setNotice("验证码已发送到邮箱，请在 10 分钟内完成验证。");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "注册失败，请重试");
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmEmail(event: FormEvent) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const result = await api.post<AuthResult>(
        "/auth/email-verification/confirm",
        { email: verificationEmail, code: code.trim() },
        false,
      );
      completeAuth(result);
      navigate(fromPath, { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "验证失败，请重试");
    } finally {
      setSubmitting(false);
    }
  }

  async function resendCode() {
    setError("");
    setSubmitting(true);
    try {
      await api.post("/auth/email-verification/request", { email: verificationEmail }, false);
      setNotice("新的验证码已发送，请查收邮箱。");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "发送失败，请稍后再试");
    } finally {
      setSubmitting(false);
    }
  }

  const verifying = Boolean(verificationEmail);
  return (
    <div className="auth-shell">
      <div className="auth-wrap">
        <section className="auth-panel" aria-label="注册提示">
          <Link className="auth-back" to="/"><ArrowLeft size={16} />继续浏览</Link>
          <div className="auth-brand-large"><Logo size={42} /><div><strong>云栖 Video</strong><span>收藏、历史和播放进度跟着账号走</span></div></div>
          <div className="auth-panel-copy">
            <h1>{verifying ? "验证邮箱，完成注册" : "创建账号，继续观看"}</h1>
            <p>{verifying ? "验证成功后自动登录并回到刚才的位置。" : "先验证邮箱归属，账号和同步数据才会启用。"}</p>
          </div>
          <div className="auth-note-list"><span>浏览片库无需登录</span><span>播放、收藏和历史自动同步</span><span>邮箱仅用于账号验证与找回密码</span></div>
        </section>

        {verifying ? (
          <form className="auth-card" onSubmit={confirmEmail}>
            <div className="auth-card-head"><div className="auth-brand"><Logo size={30} /><span>云栖 Video</span></div><h2>验证邮箱</h2><p>验证码已发送至 {verificationEmail}</p></div>
            <label className="auth-field"><span>6 位验证码</span><div className="auth-input-wrap"><ShieldCheck size={17} /><input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="输入验证码" required /></div></label>
            {notice ? <div className="auth-rules"><span className="ok">{notice}</span></div> : null}
            {error ? <div className="auth-error">{error}</div> : null}
            <button className="auth-submit" type="submit" disabled={submitting || code.length !== 6}>{submitting ? "验证中…" : "验证并继续"}</button>
            <p className="auth-switch"><button type="button" className="auth-link-button" onClick={resendCode} disabled={submitting}>重新发送验证码</button><button type="button" className="auth-link-button" onClick={() => { setVerificationEmail(""); setCode(""); setNotice(""); }}>修改邮箱</button></p>
          </form>
        ) : (
          <form className="auth-card" onSubmit={onSubmit}>
            <div className="auth-card-head"><div className="auth-brand"><Logo size={30} /><span>云栖 Video</span></div><h2>注册账号</h2><p>只需要邮箱和密码，验证后即可启用。</p></div>
            <label className="auth-field"><span>邮箱</span><div className="auth-input-wrap"><Mail size={17} /><input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required /></div></label>
            <label className="auth-field"><span>昵称（可选）</span><div className="auth-input-wrap"><UserRound size={17} /><input type="text" autoComplete="nickname" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="怎么称呼你" maxLength={40} /></div></label>
            <label className="auth-field"><span>密码</span><div className="auth-input-wrap"><LockKeyhole size={17} /><input type={showPassword ? "text" : "password"} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="至少 8 位" minLength={8} required /><button className="auth-eye" type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? "隐藏密码" : "显示密码"}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></label>
            <label className="auth-field"><span>确认密码</span><div className="auth-input-wrap"><LockKeyhole size={17} /><input type={showPassword ? "text" : "password"} autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="再输入一次" minLength={8} required /></div></label>
            <div className="auth-rules"><span className={passwordReady ? "ok" : ""}>至少 8 位</span><span className={password && password === confirmPassword ? "ok" : ""}>两次输入一致</span></div>
            {error ? <div className="auth-error">{error}</div> : null}
            <button className="auth-submit" type="submit" disabled={!canSubmit}>{submitting ? "注册中…" : "注册并发送验证码"}</button>
            <p className="auth-switch">已有账号？ <Link to="/login" state={redirectState}>去登录</Link></p>
          </form>
        )}
      </div>
    </div>
  );
}

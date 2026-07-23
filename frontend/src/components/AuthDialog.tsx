import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowLeft, Check, KeyRound, LoaderCircle, Mail, QrCode, RefreshCw, ShieldCheck, X } from "lucide-react";
import QRCode from "qrcode";
import { api, ApiError } from "../api";
import { useAuth } from "../auth-context";
import type { AuthResult } from "../types";

type Mode = "password" | "qr" | "reset";
type QrSession = {
  sessionId: string;
  challenge: string;
  expiresAt: string;
  qrContent: string;
};
type QrPoll =
  | { status: "pending" | "expired" | "cancelled" | "consumed" }
  | ({ status: "confirmed" } & AuthResult);

export function AuthDialog({ onClose }: { onClose: () => void }) {
  const { login, completeAuth } = useAuth();
  const [mode, setMode] = useState<Mode>("qr");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [qrSession, setQrSession] = useState<QrSession | null>(null);
  const [qrImage, setQrImage] = useState("");
  const [qrState, setQrState] = useState("正在生成二维码");
  const [resetSent, setResetSent] = useState(false);
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");

  const secondsLeft = useMemo(() => {
    if (!qrSession) return 0;
    return Math.max(0, Math.ceil((Date.parse(qrSession.expiresAt) - Date.now()) / 1000));
  }, [qrSession]);

  async function createQr() {
    setQrSession(null);
    setQrImage("");
    setQrState("正在生成二维码");
    setError("");
    try {
      const session = await api.post<QrSession>("/auth/qr/session", {}, false);
      setQrSession(session);
      setQrImage(
        await QRCode.toDataURL(session.qrContent, {
          width: 224,
          margin: 2,
          color: { dark: "#16181d", light: "#ffffff" },
          errorCorrectionLevel: "M",
        }),
      );
      setQrState("等待手机确认");
    } catch (cause) {
      setQrState("二维码生成失败");
      setError(cause instanceof ApiError ? cause.message : "暂时无法生成二维码");
    }
  }

  useEffect(() => {
    if (mode === "qr") void createQr();
  }, [mode]);

  useEffect(() => {
    if (mode !== "qr" || !qrSession) return;
    let active = true;
    const timer = window.setInterval(async () => {
      if (!active) return;
      try {
        const result = await api.get<QrPoll>(
          `/auth/qr/session/${encodeURIComponent(qrSession.sessionId)}?challenge=${encodeURIComponent(qrSession.challenge)}`,
          false,
          false,
        );
        if (!active) return;
        if (result.status === "confirmed") {
          completeAuth(result);
          setQrState("登录成功");
          window.setTimeout(onClose, 350);
          return;
        }
        if (result.status === "expired") setQrState("二维码已过期");
        else if (result.status === "cancelled") setQrState("已取消登录");
        else setQrState("等待手机确认");
      } catch {
        setQrState("网络不稳定，正在重试");
      }
    }, 1800);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [mode, qrSession, completeAuth, onClose]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!email.trim() || !password) return;
    setSubmitting(true);
    setError("");
    try {
      await login(email.trim(), password);
      onClose();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "登录失败，请稍后再试");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-overlay" role="presentation" onMouseDown={onClose}>
      <section
        className="auth-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <button className="icon-button auth-close" onClick={onClose} aria-label="关闭">
          <X size={20} />
        </button>
        <div className="auth-brand-panel">
          <span className="auth-brand-kicker">YUNQI VIDEO</span>
          <h2 id="auth-title">回到你的片单</h2>
          <p>观看进度、收藏和历史将在网页、电脑与 Android 端保持一致。</p>
          <div className="auth-benefits">
            <span><Check size={16} /> 多端同步</span>
            <span><Check size={16} /> 官方页面解析</span>
            <span><Check size={16} /> 无手机号成本</span>
          </div>
        </div>
        <div className="auth-main-panel">
          <div className="auth-tabs" role="tablist">
            <button className={mode === "qr" ? "active" : ""} onClick={() => setMode("qr")}>
              <QrCode size={17} /> 安卓扫码
            </button>
            <button className={mode !== "qr" ? "active" : ""} onClick={() => setMode("password")}>
              <KeyRound size={17} /> 邮箱密码
            </button>
          </div>

          {mode === "qr" ? (
            <div className="auth-qr-pane">
              <div className={`qr-frame ${qrState.includes("成功") ? "success" : ""}`}>
                {qrImage ? <img src={qrImage} alt="云栖视频登录二维码" /> : <LoaderCircle className="spin" size={30} />}
              </div>
              <strong>{qrState}</strong>
              <p>打开云栖视频 Android 端，在“我的”中点击扫一扫</p>
              {qrState.includes("过期") || qrState.includes("失败") ? (
                <button className="text-command" onClick={() => void createQr()}>
                  <RefreshCw size={15} /> 刷新二维码
                </button>
              ) : qrSession ? <small>{secondsLeft} 秒后过期</small> : null}
            </div>
          ) : mode === "reset" ? (
            <form
              className="auth-form reset-form"
              onSubmit={async (event) => {
                event.preventDefault();
                setSubmitting(true);
                setError("");
                try {
                  if (!resetSent) {
                    await api.post("/auth/password-reset/request", { email: email.trim() }, false);
                    setResetSent(true);
                  } else {
                    await api.post(
                      "/auth/password-reset/confirm",
                      { email: email.trim(), code: resetCode, newPassword },
                      false,
                    );
                    setMode("password");
                    setPassword("");
                    setResetSent(false);
                    setResetCode("");
                    setNewPassword("");
                  }
                } catch (cause) {
                  setError(cause instanceof ApiError ? cause.message : "操作失败，请稍后再试");
                } finally {
                  setSubmitting(false);
                }
              }}
            >
              <button type="button" className="reset-back" onClick={() => setMode("password")}>
                <ArrowLeft size={15} /> 返回密码登录
              </button>
              <div className="reset-heading">
                <ShieldCheck size={24} />
                <div><strong>重置密码</strong><span>{resetSent ? "验证码已发送，有效期 10 分钟" : "使用注册邮箱验证身份"}</span></div>
              </div>
              <label>
                <span>邮箱</span>
                <div className="auth-input"><Mail size={17} /><input type="email" autoComplete="email" value={email} disabled={resetSent} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" /></div>
              </label>
              {resetSent ? (
                <>
                  <label>
                    <span>验证码</span>
                    <div className="auth-input"><ShieldCheck size={17} /><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={resetCode} onChange={(e) => setResetCode(e.target.value.replace(/\D/g, ""))} placeholder="6 位验证码" /></div>
                  </label>
                  <label>
                    <span>新密码</span>
                    <div className="auth-input"><KeyRound size={17} /><input type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="至少 8 位，包含字母和数字" /></div>
                  </label>
                </>
              ) : null}
              {error ? <p className="auth-error">{error}</p> : null}
              <button className="auth-submit" disabled={submitting || !email || (resetSent && (resetCode.length !== 6 || newPassword.length < 8))}>
                {submitting ? <LoaderCircle className="spin" size={18} /> : null}
                {resetSent ? "确认重置" : "发送验证码"}
              </button>
            </form>
          ) : (
            <form className="auth-form" onSubmit={submit}>
              <label>
                <span>邮箱</span>
                <div className="auth-input"><Mail size={17} /><input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" /></div>
              </label>
              <label>
                <span>密码</span>
                <div className="auth-input"><KeyRound size={17} /><input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="输入账号密码" /></div>
              </label>
              {error ? <p className="auth-error">{error}</p> : null}
              <button className="auth-submit" disabled={submitting || !email || !password}>
                {submitting ? <LoaderCircle className="spin" size={18} /> : null}
                登录
              </button>
              <div className="auth-form-links">
                <a href="/register">创建账号</a>
                <button type="button" onClick={() => { setMode("reset"); setError(""); }}>忘记密码</button>
              </div>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}

import {
  Bot,
  ChevronRight,
  Loader2,
  LogIn,
  MessageCircle,
  Play,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import { useAuth } from "../auth-context";
import type {
  AgentAction,
  AgentChatResponse,
  AgentMessageDto,
} from "../types";

interface AgentMessage extends AgentMessageDto {
  id: string;
  actions?: AgentAction[];
  suggestions?: string[];
  pending?: boolean;
}

const STORAGE_KEY = "yunqi-agent-messages-v1";

const starterPrompts = [
  "帮我播放仙逆140集",
  "这部好看吗",
  "继续看上次的",
  "推荐一部下饭剧",
];

function uid(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function readStoredMessages(): AgentMessage[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AgentMessage[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item) =>
          (item.role === "user" || item.role === "assistant") &&
          typeof item.content === "string",
      )
      .slice(-18);
  } catch {
    return [];
  }
}

function sanitizeInternalPath(path?: string) {
  if (!path || !path.startsWith("/") || path.startsWith("//")) return "";
  return path;
}

function actionIcon(action: AgentAction) {
  if (action.type === "navigate") return <Play size={15} fill="currentColor" />;
  return <ChevronRight size={15} />;
}

export function YunqiAgent() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<AgentMessage[]>(() => [
    {
      id: "hello",
      role: "assistant",
      content:
        "我在呢。想看哪部片、哪一集，或者想先查查口碑，都可以直接告诉我。",
    },
    ...readStoredMessages(),
  ]);
  const listRef = useRef<HTMLDivElement | null>(null);
  const autoRunRef = useRef(new Set<string>());

  const compactHistory = useMemo<AgentMessageDto[]>(() => {
    return messages
      .filter((item) => !item.pending)
      .slice(-8)
      .map((item) => ({ role: item.role, content: item.content }));
  }, [messages]);

  useEffect(() => {
    const restorable = messages.filter((item) => item.id !== "hello").slice(-18);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(restorable));
    } catch {
      /* ignore */
    }
  }, [messages]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.scrollTo({
      top: listRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages, open]);

  function runAction(action: AgentAction) {
    const path = sanitizeInternalPath(action.path);
    if (!path) return;
    navigate(path);
    setOpen(false);
  }

  function scheduleAutoRun(actions: AgentAction[]) {
    const action = actions.find((item) => item.autoRun && item.path);
    const path = sanitizeInternalPath(action?.path);
    if (!action || !path || autoRunRef.current.has(path)) return;
    autoRunRef.current.add(path);
    window.setTimeout(() => runAction(action), 700);
  }

  async function sendMessage(text: string) {
    const content = text.trim();
    if (!content || loading) return;
    setInput("");
    setOpen(true);

    const userMessage: AgentMessage = {
      id: uid("user"),
      role: "user",
      content,
    };
    const pendingId = uid("assistant");
    const pending: AgentMessage = {
      id: pendingId,
      role: "assistant",
      content: "我查一下。",
      pending: true,
    };
    setMessages((prev) => [...prev, userMessage, pending]);
    setLoading(true);

    try {
      const res = await api.post<AgentChatResponse>("/agent/chat", {
        message: content,
        history: compactHistory,
        context: {
          path: `${location.pathname}${location.search}`,
          title: document.title,
        },
      });
      const reply: AgentMessage = {
        id: uid("assistant"),
        role: "assistant",
        content: res.reply,
        actions: res.actions,
        suggestions: res.suggestions,
      };
      setMessages((prev) => prev.filter((item) => item.id !== pendingId).concat(reply));
      scheduleAutoRun(res.actions ?? []);
    } catch (err) {
      const isUnauthorized = err instanceof ApiError && err.status === 401;
      const reply: AgentMessage = {
        id: uid("assistant"),
        role: "assistant",
        content: isUnauthorized
          ? "先登录一下，我才能按你的账号权限播放、继续观看和管理收藏。登录后回来告诉我片名就行。"
          : err instanceof ApiError
            ? err.message
            : "我这边刚刚没连上，稍后再试一次。",
        actions: isUnauthorized
          ? [
              {
                type: "navigate",
                label: "去登录",
                path: "/login",
              },
            ]
          : [],
        suggestions: isUnauthorized
          ? ["先帮我查口碑", "帮我播放仙逆140集", "推荐一部下饭剧"]
          : ["重试一次", "换个片名", "帮我播放仙逆140集"],
      };
      setMessages((prev) => prev.filter((item) => item.id !== pendingId).concat(reply));
    } finally {
      setLoading(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendMessage(input);
  }

  function sendStarter(text: string) {
    void sendMessage(text);
  }

  return (
    <div className={`yunqi-agent ${open ? "open" : ""}`}>
      {open ? (
        <section className="yunqi-panel" aria-label="云栖助手">
          <header className="yunqi-head">
            <span className="yunqi-mark">
              <Bot size={18} />
            </span>
              <span className="yunqi-title-wrap">
              <strong>云栖</strong>
              <span>{user ? "在线陪你找片" : "可聊天、查片和播放"}</span>
            </span>
            <button
              className="yunqi-icon-btn"
              type="button"
              onClick={() => setOpen(false)}
              aria-label="关闭云栖"
            >
              <X size={18} />
            </button>
          </header>

          <div className="yunqi-messages" ref={listRef}>
            {messages.map((message) => (
              <article
                className={`yunqi-message ${message.role} ${
                  message.pending ? "pending" : ""
                }`}
                key={message.id}
              >
                <div className="yunqi-bubble">
                  {message.pending ? (
                    <Loader2 className="yunqi-spin" size={15} />
                  ) : null}
                  <span>{message.content}</span>
                </div>
                {message.actions?.length ? (
                  <div className="yunqi-actions">
                    {message.actions.map((action) => {
                      const path = sanitizeInternalPath(action.path);
                      return (
                        <button
                          type="button"
                          key={`${action.type}-${action.label}-${action.path ?? ""}`}
                          onClick={() => runAction(action)}
                          disabled={!path}
                        >
                          {actionIcon(action)}
                          <span>{action.label}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
                {message.suggestions?.length ? (
                  <div className="yunqi-suggestions" aria-label="云栖建议">
                    {message.suggestions.map((suggestion) => (
                      <button
                        type="button"
                        key={`${message.id}-${suggestion}`}
                        onClick={() => sendStarter(suggestion)}
                        disabled={loading}
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                ) : null}
              </article>
            ))}
          </div>

          <div className="yunqi-starters">
            {starterPrompts.map((prompt) => (
              <button
                type="button"
                key={prompt}
                onClick={() => sendStarter(prompt)}
                disabled={loading}
              >
                {prompt}
              </button>
            ))}
          </div>

          <form className="yunqi-input" onSubmit={submit}>
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="问片名、评分，或直接说要播放哪一集"
              disabled={loading}
            />
            <button type="submit" disabled={loading || !input.trim()}>
              {loading ? <Loader2 className="yunqi-spin" size={18} /> : <Send size={18} />}
            </button>
          </form>
        </section>
      ) : null}

      <button
        className="yunqi-fab"
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label="打开云栖助手"
      >
        {user ? <Sparkles size={20} /> : <LogIn size={20} />}
        <span>云栖</span>
        <MessageCircle size={17} />
      </button>
    </div>
  );
}

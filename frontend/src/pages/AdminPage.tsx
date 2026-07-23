import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Copy,
  ClipboardCheck,
  Database,
  Edit3,
  FileText,
  Filter,
  Gauge,
  Heart,
  Home,
  History,
  KeyRound,
  Layers3,
  ListChecks,
  ListVideo,
  MonitorCheck,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Shield,
  Signal,
  Star,
  Trash2,
  Users,
  Wrench,
  X,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import { useAuth } from "../auth-context";
import { Avatar } from "../components/Avatar";
import type {
  AdminAuditLog,
  AdminAuditLogsResult,
  AdminActivity,
  AdminManagedUser,
  AdminOverview,
  AdminPlatform,
  AdminProvider,
  AdminRecentFavorite,
  AdminRecentHistory,
  AdminUsersResult,
  ParseSource,
  PublicUser,
  Role,
  AuditAction,
  AuditStatus,
  SourceCheckResult,
  SourceQualityLevel,
} from "../types";

type AdminView =
  | "dashboard"
  | "users"
  | "providers"
  | "sources"
  | "platforms"
  | "activity"
  | "health"
  | "diagnostics"
  | "audit"
  | "loginLogs";
type StatusFilter = "all" | "active" | "disabled";
type RoleFilter = "all" | Role;
type ResourceStatusFilter = "all" | "enabled" | "disabled";
type ResourceKind = "providers" | "sources" | "platforms";
type SourceDiagnosisFilter =
  | "all"
  | "unchecked"
  | "ok"
  | "failed"
  | "clear"
  | "unknown"
  | "slow";
type SourceSortKey = "sortOrder" | "quality" | "responseMs" | "status" | "updatedAt";
type DiagnosticSeverity = "high" | "medium" | "low" | "ok";
type AuditActionFilter = "all" | AuditAction;
type AuditStatusFilter = "all" | AuditStatus;
type ResourcePageSize = 10 | 20 | 50;

interface DiagnosticAdvice {
  title: string;
  desc: string;
  severity: DiagnosticSeverity;
  view: AdminView;
  actionLabel: string;
}

interface DiagnosticScoreBreakdown {
  label: string;
  value: string;
  score: number;
  max: number;
  desc: string;
  ok: boolean;
  view: AdminView;
}

interface AdminMenuItem {
  id: AdminView;
  label: string;
  desc: string;
  group: string;
  icon: LucideIcon;
}

const adminMenu: AdminMenuItem[] = [
  {
    id: "dashboard",
    label: "控制台",
    desc: "核心指标与资源概览",
    group: "工作台",
    icon: Gauge,
  },
  {
    id: "users",
    label: "用户管理",
    desc: "账号、角色与状态",
    group: "系统管理",
    icon: Users,
  },
  {
    id: "providers",
    label: "内容源管理",
    desc: "采集接口配置",
    group: "资源管理",
    icon: Database,
  },
  {
    id: "sources",
    label: "解析源管理",
    desc: "解析入口与可用性",
    group: "资源管理",
    icon: ListVideo,
  },
  {
    id: "platforms",
    label: "平台白名单",
    desc: "站点域名与识别色",
    group: "资源管理",
    icon: Shield,
  },
  {
    id: "activity",
    label: "运营动态",
    desc: "播放、收藏与热度",
    group: "运营监控",
    icon: Activity,
  },
  {
    id: "health",
    label: "系统状态",
    desc: "服务健康与资源启用率",
    group: "运营监控",
    icon: MonitorCheck,
  },
  {
    id: "diagnostics",
    label: "诊断中心",
    desc: "巡检评分与处理建议",
    group: "系统工具",
    icon: Wrench,
  },
  {
    id: "audit",
    label: "操作日志",
    desc: "后台动作审计追踪",
    group: "系统工具",
    icon: History,
  },
  {
    id: "loginLogs",
    label: "登录日志",
    desc: "账号登录与失败追踪",
    group: "系统工具",
    icon: KeyRound,
  },
];

const emptyProviderForm = {
  id: "",
  name: "",
  apiUrl: "",
  sortOrder: "0",
  enabled: true,
};

const emptySourceForm = {
  id: "",
  name: "",
  urlPrefix: "",
  badge: "",
  sortOrder: "0",
  enabled: true,
};

const emptyPlatformForm = {
  id: "",
  name: "",
  domain: "",
  color: "#2f80ed",
  sortOrder: "0",
  enabled: true,
};

const resourceLabels: Record<ResourceKind, string> = {
  providers: "内容源",
  sources: "解析源",
  platforms: "平台",
};

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("zh-CN").format(value);
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatFullDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
}

function formatDuration(seconds: number) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}小时${m}分`;
  return `${m}分钟`;
}

function sortOrder(value: string) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 0;
}

function userName(user: { email: string; displayName: string | null }) {
  return user.displayName || user.email;
}

function pct(value: number, total: number) {
  if (total <= 0) return 0;
  return Math.round((value / total) * 100);
}

function enabledCount<T extends { enabled: boolean }>(items: T[]) {
  return items.filter((item) => item.enabled).length;
}

function paginateItems<T>(items: T[], page: number, pageSize: number) {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(pageCount, Math.max(1, page));
  const start = (safePage - 1) * pageSize;
  return {
    page: safePage,
    pageCount,
    total: items.length,
    items: items.slice(start, start + pageSize),
  };
}

const auditActionLabels: Record<AuditAction, string> = {
  CREATE: "新增",
  UPDATE: "修改",
  DELETE: "删除",
  CHECK: "检查",
  LOGIN: "登录",
  EXPORT: "导出",
};

const auditStatusLabels: Record<AuditStatus, string> = {
  SUCCESS: "成功",
  FAILED: "失败",
};

const clearQualityLevels = new Set<SourceQualityLevel>(["hd", "fhd", "uhd"]);

function filterByStatus<T extends { enabled: boolean }>(
  items: T[],
  status: ResourceStatusFilter,
) {
  if (status === "enabled") return items.filter((item) => item.enabled);
  if (status === "disabled") return items.filter((item) => !item.enabled);
  return items;
}

function StatusPill({
  active,
  activeText = "启用",
  inactiveText = "停用",
}: {
  active: boolean;
  activeText?: string;
  inactiveText?: string;
}) {
  return (
    <span className={active ? "admin-status ok" : "admin-status muted"}>
      {active ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
      {active ? activeText : inactiveText}
    </span>
  );
}

function RolePill({ role }: { role: Role }) {
  return (
    <span className={role === "ADMIN" ? "admin-status warn" : "admin-status"}>
      <Shield size={13} />
      {role === "ADMIN" ? "管理员" : "普通用户"}
    </span>
  );
}

function CheckPill({ result }: { result?: SourceCheckResult }) {
  if (!result) {
    return <span className="admin-status muted">未检查</span>;
  }
  return (
    <span className={result.ok ? "admin-status ok" : "admin-status danger"} title={result.message}>
      {result.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
      {result.ok ? "可用" : "异常"}
    </span>
  );
}

function QualityPill({ result }: { result?: SourceCheckResult }) {
  const quality = result?.quality;
  if (!quality) {
    return (
      <span className="admin-quality-badge unknown">
        <Signal size={13} />
        未诊断
      </span>
    );
  }
  return (
    <span className={`admin-quality-badge ${quality.level}`}>
      <Signal size={13} />
      {quality.label}
    </span>
  );
}

function confidenceText(confidence: SourceCheckResult["quality"]["confidence"]) {
  if (confidence === "high") return "高可信";
  if (confidence === "medium") return "中可信";
  return "低可信";
}

function qualityHints(result?: SourceCheckResult) {
  if (!result?.quality) return [];
  return [...result.quality.resolutionHints, ...result.quality.playableHints].slice(0, 3);
}

function qualityRank(result?: SourceCheckResult) {
  if (!result?.quality) return -1;
  const ranks: Record<SourceQualityLevel, number> = {
    unknown: 0,
    sd: 1,
    hd: 2,
    fhd: 3,
    uhd: 4,
  };
  return ranks[result.quality.level];
}

function sourceDiagnosisMatch(
  item: ParseSource,
  result: SourceCheckResult | undefined,
  filter: SourceDiagnosisFilter,
) {
  if (filter === "all") return true;
  if (filter === "unchecked") return !result;
  if (filter === "ok") return Boolean(result?.ok);
  if (filter === "failed") return Boolean(result && !result.ok);
  if (filter === "clear") return Boolean(result && clearQualityLevels.has(result.quality.level));
  if (filter === "unknown") return Boolean(result && result.ok && result.quality.level === "unknown");
  if (filter === "slow") return Boolean(result && result.responseMs >= 3000);
  return item.enabled;
}

function sortSources(
  items: ParseSource[],
  results: Record<string, SourceCheckResult>,
  sortKey: SourceSortKey,
) {
  const sorted = [...items];
  sorted.sort((left, right) => {
    const leftResult = results[left.id];
    const rightResult = results[right.id];
    if (sortKey === "quality") {
      return qualityRank(rightResult) - qualityRank(leftResult);
    }
    if (sortKey === "responseMs") {
      return (rightResult?.responseMs ?? -1) - (leftResult?.responseMs ?? -1);
    }
    if (sortKey === "status") {
      return Number(Boolean(leftResult?.ok)) - Number(Boolean(rightResult?.ok));
    }
    if (sortKey === "updatedAt") {
      return new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime();
    }
    return left.sortOrder - right.sortOrder || left.name.localeCompare(right.name, "zh-CN");
  });
  return sorted;
}

function sourceCheckReport(results: SourceCheckResult[]) {
  if (results.length === 0) return "暂无解析源检查结果";
  return results
    .map((result, index) => {
      const hints = [...result.quality.resolutionHints, ...result.quality.playableHints];
      return [
        `${index + 1}. ${result.name}`,
        `状态：${result.ok ? "可用" : "异常"}${result.statusCode ? ` / HTTP ${result.statusCode}` : ""}`,
        `清晰度：${result.quality.label} / ${result.quality.score}分 / ${confidenceText(result.quality.confidence)}`,
        `耗时：${result.responseMs}ms`,
        `依据：${hints.length > 0 ? hints.join("、") : "暂无清晰度特征"}`,
        `检查地址：${result.checkedUrl}`,
      ].join("\n");
    })
    .join("\n\n");
}

function resourceRate(enabled: number, total: number) {
  return total <= 0 ? 0 : Math.round((enabled / total) * 100);
}

function severityText(severity: DiagnosticSeverity) {
  if (severity === "high") return "高";
  if (severity === "medium") return "中";
  if (severity === "low") return "低";
  return "正常";
}

function buildDiagnosticAdvices(overview: AdminOverview): DiagnosticAdvice[] {
  const { metrics, health } = overview;
  const advices: DiagnosticAdvice[] = [];
  const resourceTotal =
    metrics.providersTotal + metrics.sourcesTotal + metrics.platformsTotal;
  const resourceEnabled =
    metrics.providersEnabled + metrics.sourcesEnabled + metrics.platformsEnabled;
  const resourcePercent = resourceRate(resourceEnabled, resourceTotal);

  if (health.api !== "up") {
    advices.push({
      title: "API 服务异常",
      desc: "后台接口当前不可用，建议优先检查服务进程、端口监听和运行日志。",
      severity: "high",
      view: "health",
      actionLabel: "查看状态",
    });
  }

  if (health.database !== "up") {
    advices.push({
      title: "数据库连接异常",
      desc: "数据读写能力可能受影响，请检查数据库容器、连接串和账号权限。",
      severity: "high",
      view: "health",
      actionLabel: "查看状态",
    });
  }

  if (metrics.sourcesTotal === 0) {
    advices.push({
      title: "缺少解析源配置",
      desc: "前台播放解析会缺少可用入口，建议至少配置一个启用状态的解析源。",
      severity: "high",
      view: "sources",
      actionLabel: "去配置",
    });
  } else if (metrics.sourcesEnabled === 0) {
    advices.push({
      title: "解析源全部停用",
      desc: "当前所有解析源都处于停用状态，前台解析能力会受影响。",
      severity: "high",
      view: "sources",
      actionLabel: "处理解析源",
    });
  } else if (metrics.sourcesEnabled < metrics.sourcesTotal) {
    advices.push({
      title: "存在停用解析源",
      desc: `${metrics.sourcesTotal - metrics.sourcesEnabled} 个解析源未启用，可进入解析源管理做检查或恢复。`,
      severity: "medium",
      view: "sources",
      actionLabel: "查看解析源",
    });
  }

  if (metrics.providersTotal === 0) {
    advices.push({
      title: "缺少内容源配置",
      desc: "影视库没有可用采集接口，前台首页和搜索可能无法稳定展示内容。",
      severity: "high",
      view: "providers",
      actionLabel: "去配置",
    });
  } else if (metrics.providersEnabled === 0) {
    advices.push({
      title: "内容源全部停用",
      desc: "当前所有内容源均未启用，建议恢复至少一个稳定采集接口。",
      severity: "high",
      view: "providers",
      actionLabel: "处理内容源",
    });
  } else if (metrics.providersEnabled < metrics.providersTotal) {
    advices.push({
      title: "存在停用内容源",
      desc: `${metrics.providersTotal - metrics.providersEnabled} 个内容源未启用，可按接口质量决定是否恢复。`,
      severity: "low",
      view: "providers",
      actionLabel: "查看内容源",
    });
  }

  if (metrics.platformsTotal === 0) {
    advices.push({
      title: "平台白名单为空",
      desc: "建议维护常用站点域名，便于前台识别视频平台并展示统一标识。",
      severity: "medium",
      view: "platforms",
      actionLabel: "去配置",
    });
  } else if (metrics.platformsEnabled < metrics.platformsTotal) {
    advices.push({
      title: "存在停用平台",
      desc: `${metrics.platformsTotal - metrics.platformsEnabled} 个平台白名单未启用，请确认是否为主动下线。`,
      severity: "low",
      view: "platforms",
      actionLabel: "查看平台",
    });
  }

  if (metrics.disabledUsers > 0) {
    advices.push({
      title: "存在停用用户",
      desc: `${metrics.disabledUsers} 个账号处于停用状态，可在用户管理中复核账号状态。`,
      severity: "low",
      view: "users",
      actionLabel: "查看用户",
    });
  }

  if (resourceTotal > 0 && resourcePercent < 70) {
    advices.push({
      title: "资源启用率偏低",
      desc: `当前资源启用率为 ${resourcePercent}%，建议优先恢复核心内容源和解析源。`,
      severity: "medium",
      view: "health",
      actionLabel: "查看资源",
    });
  }

  if (advices.length === 0) {
    return [
      {
        title: "系统巡检正常",
        desc: "服务连接、用户状态和资源启用情况暂未发现需要优先处理的问题。",
        severity: "ok",
        view: "health",
        actionLabel: "查看状态",
      },
    ];
  }

  return advices;
}

function diagnosticsScore(overview: AdminOverview) {
  return buildDiagnosticScoreBreakdown(overview).reduce(
    (total, item) => total + item.score,
    0,
  );
}

function diagnosticsGrade(score: number) {
  if (score >= 90) return "优秀";
  if (score >= 80) return "良好";
  if (score >= 70) return "关注";
  if (score >= 60) return "预警";
  return "风险";
}

function diagnosticsTone(score: number) {
  if (score >= 85) return "ok";
  if (score >= 70) return "warn";
  return "danger";
}

function buildDiagnosticScoreBreakdown(overview: AdminOverview): DiagnosticScoreBreakdown[] {
  const { metrics, health } = overview;
  const resourceTotal =
    metrics.providersTotal + metrics.sourcesTotal + metrics.platformsTotal;
  const resourceEnabled =
    metrics.providersEnabled + metrics.sourcesEnabled + metrics.platformsEnabled;
  const serviceScore =
    (health.api === "up" ? 20 : 0) + (health.database === "up" ? 20 : 0);
  const providerScore =
    metrics.providersTotal <= 0
      ? 0
      : Math.round((metrics.providersEnabled / metrics.providersTotal) * 15);
  const sourceScore =
    metrics.sourcesTotal <= 0
      ? 0
      : Math.round((metrics.sourcesEnabled / metrics.sourcesTotal) * 20);
  const platformScore =
    metrics.platformsTotal <= 0
      ? 0
      : Math.round((metrics.platformsEnabled / metrics.platformsTotal) * 10);
  const resourceScore = providerScore + sourceScore + platformScore;
  const accountScore =
    metrics.totalUsers <= 0
      ? 15
      : Math.max(
          0,
          15 - Math.min(15, Math.round((metrics.disabledUsers / metrics.totalUsers) * 15)),
        );

  return [
    {
      label: "服务可用性",
      value: `${serviceScore}/40`,
      score: serviceScore,
      max: 40,
      desc:
        health.api === "up" && health.database === "up"
          ? "API 与数据库连接正常"
          : "服务连接存在异常",
      ok: serviceScore === 40,
      view: "health",
    },
    {
      label: "资源完整度",
      value: `${resourceScore}/45`,
      score: resourceScore,
      max: 45,
      desc: `启用 ${resourceEnabled}/${resourceTotal}，内容源 / 解析源 / 平台`,
      ok: resourceTotal > 0 && resourceEnabled === resourceTotal,
      view: "health",
    },
    {
      label: "账号健康度",
      value: `${accountScore}/15`,
      score: accountScore,
      max: 15,
      desc:
        metrics.disabledUsers > 0
          ? `可用 ${metrics.activeUsers}/${metrics.totalUsers}，${metrics.disabledUsers} 个停用`
          : `可用 ${metrics.activeUsers}/${metrics.totalUsers}，暂无停用账号`,
      ok: metrics.disabledUsers === 0,
      view: "users",
    },
  ];
}

function diagnosticsReport(overview: AdminOverview, advices: DiagnosticAdvice[]) {
  const { metrics, health } = overview;
  const breakdown = buildDiagnosticScoreBreakdown(overview);
  return [
    "后台系统巡检报告",
    `检查时间：${formatFullDate(health.checkedAt)}`,
    `综合评分：${diagnosticsScore(overview)}分`,
    `评分等级：${diagnosticsGrade(diagnosticsScore(overview))}`,
    `API服务：${health.api === "up" ? "正常" : "异常"}`,
    `数据库：${health.database === "up" ? "正常" : "异常"}`,
    `内容源：${metrics.providersEnabled}/${metrics.providersTotal}`,
    `解析源：${metrics.sourcesEnabled}/${metrics.sourcesTotal}`,
    `平台白名单：${metrics.platformsEnabled}/${metrics.platformsTotal}`,
    `用户状态：${metrics.activeUsers} 可用 / ${metrics.disabledUsers} 停用`,
    "",
    "评分构成：",
    ...breakdown.map(
      (item) => `${item.label}：${item.score}/${item.max} 分（${item.desc}）`,
    ),
    "",
    "处理建议：",
    ...advices.map(
      (item, index) =>
        `${index + 1}. [${severityText(item.severity)}] ${item.title} - ${item.desc}`,
    ),
  ].join("\n");
}

async function copyText(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "readonly");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(textarea);
  if (!ok) throw new Error("copy failed");
}

function AdminCard({
  className = "",
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return <section className={`admin-card ${className}`.trim()}>{children}</section>;
}

function PageHeader({
  icon: Icon,
  title,
  desc,
  action,
}: {
  icon: LucideIcon;
  title: string;
  desc: string;
  action?: ReactNode;
}) {
  return (
    <div className="admin-page-head">
      <div className="admin-page-title">
        <span>
          <Icon size={18} />
        </span>
        <div>
          <h2>{title}</h2>
          <p>{desc}</p>
        </div>
      </div>
      {action ? <div className="admin-page-actions">{action}</div> : null}
    </div>
  );
}

function SectionTitle({
  title,
  desc,
  action,
}: {
  title: string;
  desc?: string;
  action?: ReactNode;
}) {
  return (
    <div className="admin-section-head">
      <div>
        <h3>{title}</h3>
        {desc ? <p>{desc}</p> : null}
      </div>
      {action}
    </div>
  );
}

function MetricTile({
  icon,
  label,
  value,
  helper,
  tone = "default",
}: {
  icon: ReactNode;
  label: string;
  value: string | number;
  helper: string;
  tone?: "default" | "green" | "orange" | "blue";
}) {
  return (
    <div className={`admin-metric-tile ${tone}`}>
      <div className="admin-metric-icon">{icon}</div>
      <div>
        <span>{label}</span>
        <strong>{value}</strong>
        <em>{helper}</em>
      </div>
    </div>
  );
}

function AdminSidebar({
  activeView,
  onChange,
  overview,
  user,
  onGoHome,
  onGoProfile,
}: {
  activeView: AdminView;
  onChange: (view: AdminView) => void;
  overview: AdminOverview | null;
  user: PublicUser | null;
  onGoHome: () => void;
  onGoProfile: () => void;
}) {
  const groups = useMemo(() => {
    return adminMenu.reduce<Record<string, AdminMenuItem[]>>((acc, item) => {
      acc[item.group] = [...(acc[item.group] ?? []), item];
      return acc;
    }, {});
  }, []);
  const displayName = user ? userName(user) : "管理员";

  return (
    <aside className="admin-console-side">
      <div className="admin-console-brand">
        <div className="admin-console-mark">云</div>
        <div>
          <strong>云栖后台</strong>
          <span>管理控制台</span>
        </div>
      </div>

      <nav className="admin-console-menu" aria-label="后台菜单">
        {Object.entries(groups).map(([group, items]) => (
          <div className="admin-menu-group" key={group}>
            <span>{group}</span>
            {items.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={activeView === item.id ? "active" : ""}
                  onClick={() => onChange(item.id)}
                >
                  <Icon size={17} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="admin-console-aside-foot">
        <button className="admin-side-profile" type="button" onClick={onGoProfile}>
          <Avatar src={user?.avatar} name={displayName} size={36} />
          <span>
            <strong>{displayName}</strong>
            <em>{user?.role === "ADMIN" ? "系统管理员" : "后台用户"}</em>
          </span>
        </button>
        <div className="admin-side-metric">
          <span>资源启用率</span>
          <strong>
            {overview
              ? `${overview.metrics.providersEnabled + overview.metrics.sourcesEnabled + overview.metrics.platformsEnabled}/${overview.metrics.providersTotal + overview.metrics.sourcesTotal + overview.metrics.platformsTotal}`
              : "-"}
          </strong>
        </div>
        <button className="admin-side-action" type="button" onClick={onGoHome}>
          <Home size={15} />
          返回前台
        </button>
      </div>
    </aside>
  );
}

function AdminTopbar({
  activeView,
  overview,
  refreshing,
  onRefresh,
  user,
  onGoHome,
  onGoProfile,
}: {
  activeView: AdminView;
  overview: AdminOverview | null;
  refreshing: boolean;
  onRefresh: () => void;
  user: PublicUser | null;
  onGoHome: () => void;
  onGoProfile: () => void;
}) {
  const active = adminMenu.find((item) => item.id === activeView) ?? adminMenu[0];
  const displayName = user ? userName(user) : "管理员";
  return (
    <header className="admin-console-top">
      <div className="admin-breadcrumb">
        <span>后台管理</span>
        <ChevronRight size={14} />
        <strong>{active.group}</strong>
        <ChevronRight size={14} />
        <strong>{active.label}</strong>
      </div>
      <div className="admin-top-tools">
        {overview ? (
          <span className="admin-top-health">
            <i className={overview.health.database === "up" ? "ok" : "bad"} />
            数据库{overview.health.database === "up" ? "正常" : "异常"}
          </span>
        ) : null}
        <button className="admin-btn ghost" type="button" onClick={onRefresh}>
          <RefreshCw size={15} className={refreshing ? "spin" : ""} />
          刷新
        </button>
        <button className="admin-btn ghost admin-home-btn" type="button" onClick={onGoHome}>
          <Home size={15} />
          返回前台
        </button>
        <button className="admin-user-chip" type="button" onClick={onGoProfile}>
          <Avatar src={user?.avatar} name={displayName} size={26} />
          <span>{displayName}</span>
        </button>
      </div>
    </header>
  );
}

function DashboardView({
  overview,
  onRefresh,
  refreshing,
  onNavigate,
}: {
  overview: AdminOverview;
  onRefresh: () => void;
  refreshing: boolean;
  onNavigate: (view: AdminView) => void;
}) {
  const { metrics, health } = overview;
  return (
    <div className="admin-stack">
      <PageHeader
        icon={Gauge}
        title="控制台"
        desc="核心业务数据、服务健康和资源启用情况。"
        action={
          <button className="admin-btn primary" type="button" onClick={onRefresh}>
            <RefreshCw size={15} className={refreshing ? "spin" : ""} />
            刷新数据
          </button>
        }
      />

      <div className="admin-metrics-grid">
        <MetricTile
          icon={<Users size={20} />}
          label="用户总数"
          value={formatNumber(metrics.totalUsers)}
          helper={`今日新增 ${metrics.newUsersToday}，昨日 ${metrics.newUsersYesterday}`}
          tone="blue"
        />
        <MetricTile
          icon={<PlayCircle size={20} />}
          label="播放记录"
          value={formatNumber(metrics.playsTotal)}
          helper={`今日 ${metrics.playsToday}，近7天 ${metrics.playsLast7Days}`}
          tone="orange"
        />
        <MetricTile
          icon={<Heart size={20} />}
          label="收藏总量"
          value={formatNumber(metrics.favoritesTotal)}
          helper={`活跃会话 ${metrics.activeSessions}`}
          tone="green"
        />
        <MetricTile
          icon={<Layers3 size={20} />}
          label="资源配置"
          value={`${metrics.providersEnabled + metrics.sourcesEnabled + metrics.platformsEnabled}/${metrics.providersTotal + metrics.sourcesTotal + metrics.platformsTotal}`}
          helper={`内容源 ${metrics.providersEnabled}/${metrics.providersTotal}，解析源 ${metrics.sourcesEnabled}/${metrics.sourcesTotal}`}
        />
      </div>

      <div className="admin-dashboard-grid">
        <AdminCard>
          <SectionTitle title="系统健康" desc={`检查时间 ${formatFullDate(health.checkedAt)}`} />
          <div className="admin-health-grid">
            <HealthTile label="API 服务" ok={health.api === "up"} value="在线" />
            <HealthTile
              label="数据库"
              ok={health.database === "up"}
              value={health.database === "up" ? "已连接" : "不可用"}
            />
            <HealthTile label="运行时长" ok value={formatDuration(health.uptimeSec)} />
          </div>
        </AdminCard>

        <AdminCard>
          <SectionTitle title="账号结构" desc="可用账号、停用账号与管理员占比" />
          <div className="admin-ratio-list">
            <RatioRow
              label="可用用户"
              value={metrics.activeUsers}
              total={Math.max(metrics.totalUsers, 1)}
            />
            <RatioRow
              label="停用用户"
              value={metrics.disabledUsers}
              total={Math.max(metrics.totalUsers, 1)}
            />
            <RatioRow
              label="管理员"
              value={metrics.adminUsers}
              total={Math.max(metrics.totalUsers, 1)}
            />
          </div>
        </AdminCard>
      </div>

      <div className="admin-quick-grid">
        <QuickEntry
          icon={Users}
          title="用户管理"
          desc={`${metrics.activeUsers} 个可用账号`}
          onClick={() => onNavigate("users")}
        />
        <QuickEntry
          icon={Database}
          title="内容源"
          desc={`${metrics.providersEnabled}/${metrics.providersTotal} 个启用`}
          onClick={() => onNavigate("providers")}
        />
        <QuickEntry
          icon={ListVideo}
          title="解析源"
          desc={`${metrics.sourcesEnabled}/${metrics.sourcesTotal} 个启用`}
          onClick={() => onNavigate("sources")}
        />
        <QuickEntry
          icon={Shield}
          title="平台白名单"
          desc={`${metrics.platformsEnabled}/${metrics.platformsTotal} 个启用`}
          onClick={() => onNavigate("platforms")}
        />
        <QuickEntry
          icon={Wrench}
          title="诊断中心"
          desc={`${diagnosticsScore(overview)} 分巡检评分`}
          onClick={() => onNavigate("diagnostics")}
        />
        <QuickEntry
          icon={History}
          title="操作日志"
          desc={`${overview.recentAuditLogs.length} 条最近动作`}
          onClick={() => onNavigate("audit")}
        />
        <QuickEntry
          icon={KeyRound}
          title="登录日志"
          desc="成功与失败登录追踪"
          onClick={() => onNavigate("loginLogs")}
        />
      </div>

      <div className="admin-dashboard-grid">
        <LatestUsers users={overview.latestUsers} />
        <RecentHistoryList items={overview.recentHistory} compact />
      </div>

      <RecentAuditList items={overview.recentAuditLogs} onMore={() => onNavigate("audit")} />

      <FavoriteLeaders items={overview.favoriteLeaders} />
    </div>
  );
}

function HealthTile({
  label,
  ok,
  value,
}: {
  label: string;
  ok: boolean;
  value: string;
}) {
  return (
    <div className="admin-health-tile">
      <span>{label}</span>
      <strong>{value}</strong>
      <StatusPill active={ok} activeText="正常" inactiveText="异常" />
    </div>
  );
}

function RatioRow({
  label,
  value,
  total,
}: {
  label: string;
  value: number;
  total: number;
}) {
  const percent = pct(value, total);
  return (
    <div className="admin-ratio-row">
      <div>
        <span>{label}</span>
        <strong>{formatNumber(value)}</strong>
      </div>
      <div className="admin-ratio-track">
        <i style={{ width: `${Math.min(100, percent)}%` }} />
      </div>
      <em>{percent}%</em>
    </div>
  );
}

function QuickEntry({
  icon: Icon,
  title,
  desc,
  onClick,
}: {
  icon: LucideIcon;
  title: string;
  desc: string;
  onClick: () => void;
}) {
  return (
    <button className="admin-quick-entry" type="button" onClick={onClick}>
      <span>
        <Icon size={18} />
      </span>
      <div>
        <strong>{title}</strong>
        <em>{desc}</em>
      </div>
      <ChevronRight size={16} />
    </button>
  );
}

function LatestUsers({
  users,
}: {
  users: AdminOverview["latestUsers"];
}) {
  return (
    <AdminCard>
      <SectionTitle title="最新用户" desc="最近注册账号" />
      <div className="admin-mini-list">
        {users.length === 0 ? <EmptyLine text="暂无用户" /> : null}
        {users.map((user) => (
          <div className="admin-mini-item" key={user.id}>
            <div>
              <strong>{user.displayName || user.email}</strong>
              <span>{user.email}</span>
            </div>
            <div className="admin-mini-meta">
              <RolePill role={user.role} />
              <span>{formatDate(user.createdAt)}</span>
            </div>
          </div>
        ))}
      </div>
    </AdminCard>
  );
}

function RecentHistoryList({
  items,
  compact = false,
}: {
  items: AdminRecentHistory[];
  compact?: boolean;
}) {
  return (
    <AdminCard>
      <SectionTitle title="最近播放" desc="用户观看行为" />
      <div className={compact ? "admin-mini-list" : "admin-timeline"}>
        {items.length === 0 ? <EmptyLine text="暂无播放记录" /> : null}
        {items.map((item) => (
          <div className="admin-mini-item" key={item.id}>
            <div>
              <strong>{item.title}</strong>
              <span>
                {userName(item.user)}
                {item.episodeName ? ` / ${item.episodeName}` : ""}
              </span>
            </div>
            <div className="admin-mini-meta">
              {typeof item.positionSec === "number" && item.durationSec ? (
                <span>{Math.round((item.positionSec / item.durationSec) * 100)}%</span>
              ) : null}
              <span>{formatDate(item.playedAt)}</span>
            </div>
          </div>
        ))}
      </div>
    </AdminCard>
  );
}

function RecentAuditList({
  items,
  onMore,
}: {
  items: AdminAuditLog[];
  onMore: () => void;
}) {
  return (
    <AdminCard>
      <SectionTitle
        title="最近操作"
        desc="后台配置变更和解析源检查记录"
        action={
          <button className="admin-btn ghost" type="button" onClick={onMore}>
            查看全部
            <ChevronRight size={14} />
          </button>
        }
      />
      <div className="admin-audit-mini-list">
        {items.length === 0 ? <EmptyLine text="暂无操作日志" /> : null}
        {items.map((item) => (
          <div className="admin-audit-mini" key={item.id}>
            <span className={`admin-audit-action ${item.action.toLowerCase()}`}>
              {auditActionLabels[item.action]}
            </span>
            <div>
              <strong>{item.message}</strong>
              <em>
                {item.module} / {item.operator?.displayName || item.operatorEmail || "系统"} /{" "}
                {formatDate(item.createdAt)}
              </em>
            </div>
            <span className={item.status === "SUCCESS" ? "admin-status ok" : "admin-status danger"}>
              {auditStatusLabels[item.status]}
            </span>
          </div>
        ))}
      </div>
    </AdminCard>
  );
}

function FavoriteLeaders({ items }: { items: AdminOverview["favoriteLeaders"] }) {
  return (
    <AdminCard>
      <SectionTitle title="收藏排行" desc="按收藏次数聚合的内容热度" />
      <div className="admin-leader-grid">
        {items.length === 0 ? <EmptyLine text="暂无收藏数据" /> : null}
        {items.map((item, index) => (
          <div className="admin-leader" key={`${item.providerId}-${item.vodId}`}>
            <span>{index + 1}</span>
            <div>
              <strong>{item.title}</strong>
              <em>{item.count} 次收藏</em>
            </div>
          </div>
        ))}
      </div>
    </AdminCard>
  );
}

function UserManagement({
  onError,
  onChanged,
}: {
  onError: (message: string) => void;
  onChanged: () => void;
}) {
  const [draftQuery, setDraftQuery] = useState("");
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<RoleFilter>("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [page, setPage] = useState(1);
  const [refreshIndex, setRefreshIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<AdminUsersResult | null>(null);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      page: String(page),
      pageSize: "12",
    });
    if (query) params.set("q", query);
    if (role !== "all") params.set("role", role);
    if (status !== "all") params.set("status", status);

    setLoading(true);
    api
      .get<AdminUsersResult>(`/admin/users?${params.toString()}`)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((error) => {
        if (active) onError(getErrorMessage(error, "用户列表加载失败"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [onError, page, query, refreshIndex, role, status]);

  async function patchUser(user: AdminManagedUser, patch: Partial<AdminManagedUser>) {
    try {
      onError("");
      await api.patch(`/admin/users/${user.id}`, patch);
      setRefreshIndex((value) => value + 1);
      onChanged();
    } catch (error) {
      onError(getErrorMessage(error, "用户更新失败"));
    }
  }

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    setPage(1);
    setQuery(draftQuery.trim());
  }

  function resetFilters() {
    setDraftQuery("");
    setQuery("");
    setRole("all");
    setStatus("all");
    setPage(1);
  }

  return (
    <div className="admin-stack">
      <PageHeader
        icon={Users}
        title="用户管理"
        desc="账号查询、角色调整、状态控制与使用数据。"
      />

      <AdminCard className="admin-query-card">
        <form className="admin-query-form" onSubmit={submitSearch}>
          <label>
            <span>关键字</span>
            <div className="admin-input with-icon">
              <Search size={15} />
              <input
                value={draftQuery}
                onChange={(event) => setDraftQuery(event.target.value)}
                placeholder="邮箱或昵称"
              />
            </div>
          </label>
          <label>
            <span>角色</span>
            <select
              value={role}
              onChange={(event) => {
                setPage(1);
                setRole(event.target.value as RoleFilter);
              }}
            >
              <option value="all">全部角色</option>
              <option value="ADMIN">管理员</option>
              <option value="USER">普通用户</option>
            </select>
          </label>
          <label>
            <span>状态</span>
            <select
              value={status}
              onChange={(event) => {
                setPage(1);
                setStatus(event.target.value as StatusFilter);
              }}
            >
              <option value="all">全部状态</option>
              <option value="active">可用</option>
              <option value="disabled">停用</option>
            </select>
          </label>
          <div className="admin-query-actions">
            <button className="admin-btn primary" type="submit">
              <Search size={15} />
              查询
            </button>
            <button className="admin-btn ghost" type="button" onClick={resetFilters}>
              <RotateCcw size={15} />
              重置
            </button>
          </div>
        </form>
      </AdminCard>

      <AdminCard className="admin-card-table">
        <div className="admin-table-title">
          <div>
            <strong>用户列表</strong>
            <span>共 {formatNumber(data?.total ?? 0)} 个账号</span>
          </div>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-data-table">
            <thead>
              <tr>
                <th>用户</th>
                <th>角色</th>
                <th>状态</th>
                <th>使用数据</th>
                <th>注册时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6}>加载中...</td>
                </tr>
              ) : null}
              {!loading && data?.items.length === 0 ? (
                <tr>
                  <td colSpan={6}>没有符合条件的用户</td>
                </tr>
              ) : null}
              {data?.items.map((user) => (
                <tr key={user.id} className={!user.isActive ? "is-muted" : ""}>
                  <td>
                    <div className="admin-user-cell">
                      <strong>{user.displayName || "未设置昵称"}</strong>
                      <span>{user.email}</span>
                    </div>
                  </td>
                  <td>
                    <select
                      value={user.role}
                      onChange={(event) =>
                        patchUser(user, { role: event.target.value as Role })
                      }
                    >
                      <option value="USER">普通用户</option>
                      <option value="ADMIN">管理员</option>
                    </select>
                  </td>
                  <td>
                    <StatusPill active={user.isActive} activeText="可用" inactiveText="停用" />
                  </td>
                  <td>
                    <div className="admin-counts">
                      <span>{user.counts.history} 播放</span>
                      <span>{user.counts.favorites} 收藏</span>
                      <span>{user.counts.activeSessions} 会话</span>
                    </div>
                  </td>
                  <td>{formatFullDate(user.createdAt)}</td>
                  <td>
                    <button
                      className={user.isActive ? "admin-icon-btn danger" : "admin-icon-btn ok"}
                      type="button"
                      onClick={() => patchUser(user, { isActive: !user.isActive })}
                    >
                      {user.isActive ? <PauseCircle size={15} /> : <PlayCircle size={15} />}
                      {user.isActive ? "停用" : "启用"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="admin-pagination">
          <span>
            第 {data?.page ?? page} / {data?.pageCount ?? 1} 页
          </span>
          <div>
            <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              上一页
            </button>
            <button
              type="button"
              disabled={Boolean(data && page >= data.pageCount)}
              onClick={() => setPage(page + 1)}
            >
              下一页
            </button>
          </div>
        </div>
      </AdminCard>
    </div>
  );
}

function ProvidersView({
  overview,
  onChanged,
  onError,
}: {
  overview: AdminOverview;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const [form, setForm] = useState(emptyProviderForm);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<ResourceStatusFilter>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<ResourcePageSize>(10);
  const items = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return filterByStatus(overview.resources.providers, status).filter((item) => {
      if (!keyword) return true;
      return `${item.name} ${item.apiUrl}`.toLowerCase().includes(keyword);
    });
  }, [overview.resources.providers, query, status]);
  const pageData = paginateItems(items, page, pageSize);

  useEffect(() => {
    setPage(1);
  }, [pageSize, query, status]);

  useEffect(() => {
    if (pageData.page !== page) setPage(pageData.page);
  }, [page, pageData.page]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const payload = {
      name: form.name.trim(),
      apiUrl: form.apiUrl.trim(),
      enabled: form.enabled,
      sortOrder: sortOrder(form.sortOrder),
    };
    const saved = await saveResource(
      form.id ? `/providers/${form.id}` : "/providers",
      payload,
      Boolean(form.id),
      "内容源保存失败",
      onError,
      onChanged,
    );
    if (saved) setForm(emptyProviderForm);
  }

  return (
    <ResourcePageShell
      icon={Database}
      title="内容源管理"
      desc="维护 MacCMS / 苹果CMS 采集接口。"
      kind="providers"
      total={overview.resources.providers.length}
      enabled={enabledCount(overview.resources.providers)}
      query={query}
      status={status}
      onQuery={setQuery}
      onStatus={setStatus}
    >
      <AdminCard>
        <ResourceHeader
          title={form.id ? "编辑内容源" : "新增内容源"}
          desc="排序值越小越靠前。"
        />
        <form className="admin-resource-form" onSubmit={submit}>
          <label>
            <span>名称</span>
            <input
              value={form.name}
              onChange={(event) =>
                setForm((value) => ({ ...value, name: event.target.value }))
              }
              placeholder="资源站名称"
              required
            />
          </label>
          <label className="admin-form-wide">
            <span>采集接口</span>
            <input
              value={form.apiUrl}
              onChange={(event) =>
                setForm((value) => ({ ...value, apiUrl: event.target.value }))
              }
              placeholder="https://example.com/api.php/provide/vod/"
              required
            />
          </label>
          <ResourceFormControls
            sortValue={form.sortOrder}
            enabled={form.enabled}
            editing={Boolean(form.id)}
            onSort={(value) => setForm((draft) => ({ ...draft, sortOrder: value }))}
            onEnabled={(enabled) => setForm((draft) => ({ ...draft, enabled }))}
            onCancel={() => setForm(emptyProviderForm)}
          />
        </form>
      </AdminCard>

      <AdminCard className="admin-card-table">
        <ResourceTableHeader title="内容源列表" count={items.length} />
        <ProviderTable
          items={pageData.items}
          onEdit={(item) =>
            setForm({
              id: item.id,
              name: item.name,
              apiUrl: item.apiUrl,
              sortOrder: String(item.sortOrder),
              enabled: item.enabled,
            })
          }
          onChanged={onChanged}
          onError={onError}
        />
        <ResourcePagination
          page={pageData.page}
          pageCount={pageData.pageCount}
          total={pageData.total}
          pageSize={pageSize}
          onPage={setPage}
          onPageSize={(value) => setPageSize(value)}
        />
      </AdminCard>
    </ResourcePageShell>
  );
}

function SourcesView({
  overview,
  onChanged,
  onError,
}: {
  overview: AdminOverview;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const [form, setForm] = useState(emptySourceForm);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<ResourceStatusFilter>("all");
  const [diagnosis, setDiagnosis] = useState<SourceDiagnosisFilter>("all");
  const [sortKey, setSortKey] = useState<SourceSortKey>("sortOrder");
  const [testUrl, setTestUrl] = useState("https://v.qq.com/");
  const [sourceFormOpen, setSourceFormOpen] = useState(false);
  const [checking, setChecking] = useState<Record<string, boolean>>({});
  const [checkResults, setCheckResults] = useState<Record<string, SourceCheckResult>>({});
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<ResourcePageSize>(10);

  const items = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    const filtered = filterByStatus(overview.resources.sources, status).filter((item) => {
      const result = checkResults[item.id];
      if (!sourceDiagnosisMatch(item, result, diagnosis)) return false;
      if (!keyword) return true;
      return `${item.name} ${item.urlPrefix} ${item.badge ?? ""}`
        .toLowerCase()
        .includes(keyword);
    });
    return sortSources(filtered, checkResults, sortKey);
  }, [overview.resources.sources, query, status, diagnosis, sortKey, checkResults]);
  const pageData = paginateItems(items, page, pageSize);

  useEffect(() => {
    setPage(1);
  }, [diagnosis, pageSize, query, sortKey, status]);

  useEffect(() => {
    if (pageData.page !== page) setPage(pageData.page);
  }, [page, pageData.page]);

  const checkedList = overview.resources.sources
    .map((item) => checkResults[item.id])
    .filter((item): item is SourceCheckResult => Boolean(item));
  const okCount = checkedList.filter((item) => item.ok).length;
  const failedCount = checkedList.filter((item) => !item.ok).length;
  const clearCount = checkedList.filter((item) =>
    clearQualityLevels.has(item.quality.level),
  ).length;
  const unknownQualityCount = checkedList.filter(
    (item) => item.ok && item.quality.level === "unknown",
  ).length;
  const slowCount = checkedList.filter((item) => item.responseMs >= 3000).length;
  const sourceIds = overview.resources.sources.map((item) => item.id);
  const checkingAll = sourceIds.some((id) => checking[id]);
  const averageQuality =
    checkedList.length === 0
      ? 0
      : Math.round(
          checkedList.reduce((total, item) => total + item.quality.score, 0) /
            checkedList.length,
        );

  async function copyReport() {
    try {
      await copyText(sourceCheckReport(checkedList));
      onError("");
    } catch {
      onError("复制检查报告失败，请确认浏览器允许剪贴板权限。");
    }
  }

  function resetSourceView() {
    setQuery("");
    setStatus("all");
    setDiagnosis("all");
    setSortKey("sortOrder");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const payload = {
      name: form.name.trim(),
      urlPrefix: form.urlPrefix.trim(),
      badge: form.badge.trim() || undefined,
      enabled: form.enabled,
      sortOrder: sortOrder(form.sortOrder),
    };
    const saved = await saveResource(
      form.id ? `/sources/${form.id}` : "/sources",
      payload,
      Boolean(form.id),
      "解析源保存失败",
      onError,
      onChanged,
    );
    if (saved) {
      setForm(emptySourceForm);
      setSourceFormOpen(false);
    }
  }

  async function checkOne(sourceId: string) {
    try {
      onError("");
      setChecking((value) => ({ ...value, [sourceId]: true }));
      const result = await api.post<SourceCheckResult>(
        `/sources/${sourceId}/check`,
        makeCheckPayload(testUrl),
      );
      setCheckResults((value) => ({ ...value, [sourceId]: result }));
    } catch (error) {
      onError(getErrorMessage(error, "解析源检查失败"));
    } finally {
      setChecking((value) => ({ ...value, [sourceId]: false }));
    }
  }

  async function checkAll() {
    const sources = overview.resources.sources;
    if (sources.length === 0 || checkingAll) return;
    try {
      onError("");
      setChecking((value) =>
        sources.reduce<Record<string, boolean>>(
          (acc, id) => {
            acc[id.id] = true;
            return acc;
          },
          { ...value },
        ),
      );
      const results = await api.post<SourceCheckResult[]>(
        "/sources/check-all",
        makeCheckPayload(testUrl),
      );
      setCheckResults((value) => {
        const next = { ...value };
        for (const result of results) {
          next[result.sourceId] = result;
        }
        return next;
      });
    } catch (error) {
      onError(getErrorMessage(error, "批量检查失败"));
    } finally {
      setChecking((value) => {
        const next = { ...value };
        for (const id of sourceIds) next[id] = false;
        return next;
      });
    }
  }

  return (
    <ResourcePageShell
      icon={ListVideo}
      title="解析源管理"
      desc="维护第三方解析入口，并检查解析源连通状态。"
      kind="sources"
      total={overview.resources.sources.length}
      enabled={enabledCount(overview.resources.sources)}
      query={query}
      status={status}
      onQuery={setQuery}
      onStatus={setStatus}
      extraAction={
        <>
          <button
            className="admin-btn ghost"
            type="button"
            onClick={() => {
              setForm(emptySourceForm);
              setSourceFormOpen((value) => !value);
            }}
          >
            {sourceFormOpen ? <X size={15} /> : <Plus size={15} />}
            {sourceFormOpen ? "收起新增" : "新增解析源"}
          </button>
          <button
            className="admin-btn ghost"
            type="button"
            onClick={copyReport}
            disabled={checkedList.length === 0}
          >
            <Copy size={15} />
            复制报告
          </button>
          <button
            className="admin-btn primary"
            type="button"
            onClick={checkAll}
            disabled={checkingAll || overview.resources.sources.length === 0}
          >
            <ClipboardCheck size={15} className={checkingAll ? "spin" : ""} />
            {checkingAll ? "检查中" : "全部检查"}
          </button>
        </>
      }
    >
      <AdminCard className="admin-source-ops-card">
        <div className="admin-source-ops">
          <label>
            <span>
              <Filter size={14} />
              诊断筛选
            </span>
            <select
              value={diagnosis}
              onChange={(event) => setDiagnosis(event.target.value as SourceDiagnosisFilter)}
            >
              <option value="all">全部诊断</option>
              <option value="unchecked">未检查</option>
              <option value="ok">可用</option>
              <option value="failed">异常</option>
              <option value="clear">高清以上</option>
              <option value="unknown">清晰度未识别</option>
              <option value="slow">慢响应</option>
            </select>
          </label>
          <label>
            <span>
              <ListChecks size={14} />
              排序方式
            </span>
            <select value={sortKey} onChange={(event) => setSortKey(event.target.value as SourceSortKey)}>
              <option value="sortOrder">默认排序</option>
              <option value="quality">清晰度优先</option>
              <option value="responseMs">响应最慢优先</option>
              <option value="status">异常优先</option>
              <option value="updatedAt">最近更新</option>
            </select>
          </label>
          <div className="admin-source-ops-hint">
            <AlertTriangle size={15} />
            <span>检查结果仅保存在当前页面会话，刷新后可重新检查。</span>
          </div>
          <button className="admin-btn ghost" type="button" onClick={resetSourceView}>
            <RotateCcw size={15} />
            重置视图
          </button>
        </div>
      </AdminCard>

      {sourceFormOpen || form.id ? (
      <AdminCard className="admin-source-form-card">
        <ResourceHeader
          title={form.id ? "编辑解析源" : "新增解析源"}
          desc="URL 前缀会拼接编码后的播放地址。"
        />
        <form className="admin-resource-form source" onSubmit={submit}>
          <label>
            <span>名称</span>
            <input
              value={form.name}
              onChange={(event) =>
                setForm((value) => ({ ...value, name: event.target.value }))
              }
              placeholder="解析源名称"
              required
            />
          </label>
          <label className="admin-form-wide">
            <span>解析前缀</span>
            <input
              value={form.urlPrefix}
              onChange={(event) =>
                setForm((value) => ({ ...value, urlPrefix: event.target.value }))
              }
              placeholder="https://parser.example.com/?url="
              required
            />
          </label>
          <label>
            <span>标签</span>
            <input
              value={form.badge}
              onChange={(event) =>
                setForm((value) => ({ ...value, badge: event.target.value }))
              }
              placeholder="稳"
              maxLength={10}
            />
          </label>
          <ResourceFormControls
            sortValue={form.sortOrder}
            enabled={form.enabled}
            editing={Boolean(form.id)}
            onSort={(value) => setForm((draft) => ({ ...draft, sortOrder: value }))}
            onEnabled={(enabled) => setForm((draft) => ({ ...draft, enabled }))}
            onCancel={() => {
              setForm(emptySourceForm);
              setSourceFormOpen(false);
            }}
          />
        </form>
      </AdminCard>
      ) : null}

      <AdminCard className="admin-check-card">
        <SectionTitle
          title="解析源检查"
          desc="检测解析源连通性，并从响应内容识别播放器特征与清晰度。"
        />
        <div className="admin-check-row">
          <label>
            <span>测试地址</span>
            <input
              value={testUrl}
              onChange={(event) => setTestUrl(event.target.value)}
              placeholder="https://v.qq.com/"
            />
          </label>
          <div className="admin-check-stat">
            <span>最近检查</span>
            <strong>
              {checkedList.length === 0
                ? "未执行"
                : `${okCount}/${checkedList.length} 可用`}
            </strong>
          </div>
          <div className="admin-check-stat">
            <span>高清以上</span>
            <strong>
              {checkedList.length === 0
                ? "未诊断"
                : `${clearCount}/${checkedList.length}`}
            </strong>
          </div>
          <div className="admin-check-stat">
            <span>平均质量分</span>
            <strong>{checkedList.length === 0 ? "-" : `${averageQuality} 分`}</strong>
          </div>
        </div>
        <div className="admin-diagnosis-strip">
          <button type="button" onClick={() => setDiagnosis("failed")}>
            <span>异常源</span>
            <strong>{failedCount}</strong>
          </button>
          <button type="button" onClick={() => setDiagnosis("slow")}>
            <span>慢响应</span>
            <strong>{slowCount}</strong>
          </button>
          <button type="button" onClick={() => setDiagnosis("unknown")}>
            <span>未识别</span>
            <strong>{unknownQualityCount}</strong>
          </button>
          <button type="button" onClick={() => setDiagnosis("clear")}>
            <span>高清以上</span>
            <strong>{clearCount}</strong>
          </button>
        </div>
      </AdminCard>

      <AdminCard className="admin-card-table">
        <ResourceTableHeader title="解析源列表" count={items.length} />
        <SourceTable
          items={pageData.items}
          checking={checking}
          checkResults={checkResults}
          onCheck={checkOne}
          onEdit={(item) => {
            setSourceFormOpen(true);
            setForm({
              id: item.id,
              name: item.name,
              urlPrefix: item.urlPrefix,
              badge: item.badge || "",
              sortOrder: String(item.sortOrder),
              enabled: item.enabled,
            });
          }}
          onChanged={onChanged}
          onError={onError}
        />
        <ResourcePagination
          page={pageData.page}
          pageCount={pageData.pageCount}
          total={pageData.total}
          pageSize={pageSize}
          onPage={setPage}
          onPageSize={(value) => setPageSize(value)}
        />
      </AdminCard>
    </ResourcePageShell>
  );
}

function PlatformsView({
  overview,
  onChanged,
  onError,
}: {
  overview: AdminOverview;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const [form, setForm] = useState(emptyPlatformForm);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<ResourceStatusFilter>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<ResourcePageSize>(10);
  const items = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return filterByStatus(overview.resources.platforms, status).filter((item) => {
      if (!keyword) return true;
      return `${item.name} ${item.domain}`.toLowerCase().includes(keyword);
    });
  }, [overview.resources.platforms, query, status]);
  const pageData = paginateItems(items, page, pageSize);

  useEffect(() => {
    setPage(1);
  }, [pageSize, query, status]);

  useEffect(() => {
    if (pageData.page !== page) setPage(pageData.page);
  }, [page, pageData.page]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const payload = {
      name: form.name.trim(),
      domain: form.domain.trim(),
      color: form.color,
      enabled: form.enabled,
      sortOrder: sortOrder(form.sortOrder),
    };
    const saved = await saveResource(
      form.id ? `/platforms/${form.id}` : "/platforms",
      payload,
      Boolean(form.id),
      "平台保存失败",
      onError,
      onChanged,
    );
    if (saved) setForm(emptyPlatformForm);
  }

  return (
    <ResourcePageShell
      icon={Shield}
      title="平台白名单"
      desc="管理可解析平台域名，供后端安全校验使用。"
      kind="platforms"
      total={overview.resources.platforms.length}
      enabled={enabledCount(overview.resources.platforms)}
      query={query}
      status={status}
      onQuery={setQuery}
      onStatus={setStatus}
    >
      <AdminCard>
        <ResourceHeader
          title={form.id ? "编辑平台" : "新增平台"}
          desc="域名只填写主域名，不需要协议。"
        />
        <form className="admin-resource-form platform" onSubmit={submit}>
          <label>
            <span>平台名称</span>
            <input
              value={form.name}
              onChange={(event) =>
                setForm((value) => ({ ...value, name: event.target.value }))
              }
              placeholder="腾讯视频"
              required
            />
          </label>
          <label>
            <span>域名</span>
            <input
              value={form.domain}
              onChange={(event) =>
                setForm((value) => ({ ...value, domain: event.target.value }))
              }
              placeholder="v.qq.com"
              required
            />
          </label>
          <label>
            <span>颜色</span>
            <input
              type="color"
              value={form.color}
              onChange={(event) =>
                setForm((value) => ({ ...value, color: event.target.value }))
              }
              aria-label="平台颜色"
            />
          </label>
          <ResourceFormControls
            sortValue={form.sortOrder}
            enabled={form.enabled}
            editing={Boolean(form.id)}
            onSort={(value) => setForm((draft) => ({ ...draft, sortOrder: value }))}
            onEnabled={(enabled) => setForm((draft) => ({ ...draft, enabled }))}
            onCancel={() => setForm(emptyPlatformForm)}
          />
        </form>
      </AdminCard>

      <AdminCard className="admin-card-table">
        <ResourceTableHeader title="平台列表" count={items.length} />
        <PlatformTable
          items={pageData.items}
          onEdit={(item) =>
            setForm({
              id: item.id,
              name: item.name,
              domain: item.domain,
              color: item.color,
              sortOrder: String(item.sortOrder),
              enabled: item.enabled,
            })
          }
          onChanged={onChanged}
          onError={onError}
        />
        <ResourcePagination
          page={pageData.page}
          pageCount={pageData.pageCount}
          total={pageData.total}
          pageSize={pageSize}
          onPage={setPage}
          onPageSize={(value) => setPageSize(value)}
        />
      </AdminCard>
    </ResourcePageShell>
  );
}

function ResourcePageShell({
  icon,
  title,
  desc,
  kind,
  total,
  enabled,
  query,
  status,
  onQuery,
  onStatus,
  extraAction,
  children,
}: {
  icon: LucideIcon;
  title: string;
  desc: string;
  kind: ResourceKind;
  total: number;
  enabled: number;
  query: string;
  status: ResourceStatusFilter;
  onQuery: (value: string) => void;
  onStatus: (value: ResourceStatusFilter) => void;
  extraAction?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="admin-stack">
      <PageHeader
        icon={icon}
        title={title}
        desc={desc}
        action={
          <div className="admin-page-actions">
            <span className="admin-summary-chip">
              {enabled}/{total} 启用
            </span>
            {extraAction}
          </div>
        }
      />
      <AdminCard className="admin-query-card">
        <div className="admin-query-form">
          <label>
            <span>关键字</span>
            <div className="admin-input with-icon">
              <Search size={15} />
              <input
                value={query}
                onChange={(event) => onQuery(event.target.value)}
                placeholder={`搜索${resourceLabels[kind]}`}
              />
            </div>
          </label>
          <label>
            <span>状态</span>
            <select
              value={status}
              onChange={(event) => onStatus(event.target.value as ResourceStatusFilter)}
            >
              <option value="all">全部状态</option>
              <option value="enabled">启用</option>
              <option value="disabled">停用</option>
            </select>
          </label>
          <div className="admin-query-actions">
            <button className="admin-btn ghost" type="button" onClick={() => onQuery("")}>
              <RotateCcw size={15} />
              清空
            </button>
          </div>
        </div>
      </AdminCard>
      {children}
    </div>
  );
}

function ResourceHeader({ title, desc }: { title: string; desc: string }) {
  return (
    <div className="admin-resource-head">
      <div>
        <h3>{title}</h3>
        <p>{desc}</p>
      </div>
    </div>
  );
}

function ResourceFormControls({
  sortValue,
  enabled,
  editing,
  onSort,
  onEnabled,
  onCancel,
}: {
  sortValue: string;
  enabled: boolean;
  editing: boolean;
  onSort: (value: string) => void;
  onEnabled: (value: boolean) => void;
  onCancel: () => void;
}) {
  return (
    <div className="admin-form-controls">
      <label>
        <span>排序</span>
        <input
          className="sort-input"
          type="number"
          min="0"
          value={sortValue}
          onChange={(event) => onSort(event.target.value)}
        />
      </label>
      <label className="admin-switch">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => onEnabled(event.target.checked)}
        />
        <span>启用</span>
      </label>
      <button className="admin-btn primary" type="submit">
        <Plus size={15} />
        {editing ? "保存" : "新增"}
      </button>
      {editing ? (
        <button className="admin-btn ghost" type="button" onClick={onCancel}>
          <X size={15} />
          取消
        </button>
      ) : null}
    </div>
  );
}

function ResourceTableHeader({ title, count }: { title: string; count: number }) {
  return (
    <div className="admin-table-title">
      <div>
        <strong>{title}</strong>
        <span>{count} 条记录</span>
      </div>
    </div>
  );
}

function ResourcePagination({
  page,
  pageCount,
  total,
  pageSize,
  onPage,
  onPageSize,
}: {
  page: number;
  pageCount: number;
  total: number;
  pageSize: ResourcePageSize;
  onPage: (page: number) => void;
  onPageSize: (pageSize: ResourcePageSize) => void;
}) {
  return (
    <div className="admin-pagination resource">
      <span>
        第 {page} / {pageCount} 页，共 {formatNumber(total)} 条
      </span>
      <div className="admin-pagination-controls">
        <label>
          每页
          <select
            value={pageSize}
            onChange={(event) => onPageSize(Number(event.target.value) as ResourcePageSize)}
          >
            <option value={10}>10 条</option>
            <option value={20}>20 条</option>
            <option value={50}>50 条</option>
          </select>
        </label>
        <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          上一页
        </button>
        <button type="button" disabled={page >= pageCount} onClick={() => onPage(page + 1)}>
          下一页
        </button>
      </div>
    </div>
  );
}

async function saveResource(
  path: string,
  payload: unknown,
  editing: boolean,
  fallback: string,
  onError: (message: string) => void,
  onChanged: () => void,
) {
  try {
    onError("");
    if (editing) await api.patch(path, payload);
    else await api.post(path, payload);
    onChanged();
    return true;
  } catch (error) {
    onError(getErrorMessage(error, fallback));
    return false;
  }
}

function ProviderTable({
  items,
  onEdit,
  onChanged,
  onError,
}: {
  items: AdminProvider[];
  onEdit: (item: AdminProvider) => void;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  return (
    <div className="admin-table-wrap">
      <table className="admin-data-table">
        <thead>
          <tr>
            <th>名称</th>
            <th>采集接口</th>
            <th>排序</th>
            <th>状态</th>
            <th>更新时间</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <tr>
              <td colSpan={6}>暂无内容源</td>
            </tr>
          ) : null}
          {items.map((item) => (
            <tr key={item.id} className={!item.enabled ? "is-muted" : ""}>
              <td>{item.name}</td>
              <td className="url-cell">{item.apiUrl}</td>
              <td>{item.sortOrder}</td>
              <td>
                <StatusPill active={item.enabled} />
              </td>
              <td>{formatFullDate(item.updatedAt)}</td>
              <td>
                <ResourceActions
                  enabled={item.enabled}
                  onEdit={() => onEdit(item)}
                  onToggle={() =>
                    toggleResource(`/providers/${item.id}`, item.enabled, onError, onChanged)
                  }
                  onDelete={() => deleteResource(`/providers/${item.id}`, onError, onChanged)}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SourceTable({
  items,
  checking,
  checkResults,
  onCheck,
  onEdit,
  onChanged,
  onError,
}: {
  items: ParseSource[];
  checking: Record<string, boolean>;
  checkResults: Record<string, SourceCheckResult>;
  onCheck: (id: string) => void;
  onEdit: (item: ParseSource) => void;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  return (
    <div className="admin-table-wrap">
      <table className="admin-data-table">
        <thead>
          <tr>
            <th>名称</th>
            <th>解析前缀</th>
            <th>标签</th>
            <th>状态</th>
            <th>检查结果</th>
            <th>清晰度</th>
            <th>耗时</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <tr>
              <td colSpan={8}>暂无解析源</td>
            </tr>
          ) : null}
          {items.map((item) => {
            const result = checkResults[item.id];
            const busy = checking[item.id];
            const hints = qualityHints(result);
            return (
              <tr key={item.id} className={!item.enabled ? "is-muted" : ""}>
                <td>
                  <div className="admin-user-cell">
                    <strong>{item.name}</strong>
                    <span>{formatFullDate(item.updatedAt)}</span>
                  </div>
                </td>
                <td className="url-cell" title={item.urlPrefix}>
                  {item.urlPrefix}
                </td>
                <td>{item.badge || "-"}</td>
                <td>
                  <StatusPill active={item.enabled} />
                </td>
                <td>
                  <div className="admin-check-cell">
                    <CheckPill result={result} />
                    {result ? (
                      <span title={`${result.message}；${result.checkedUrl}`}>
                        {result.message}
                      </span>
                    ) : null}
                  </div>
                </td>
                <td>
                  <div className="admin-quality-cell">
                    <QualityPill result={result} />
                    {result ? (
                      <>
                        <span>
                          {result.quality.score} 分 · {confidenceText(result.quality.confidence)}
                        </span>
                        <em title={hints.join(" / ")}>
                          {hints.length > 0 ? hints.join(" / ") : "暂无清晰度特征"}
                        </em>
                      </>
                    ) : null}
                  </div>
                </td>
                <td>{result ? `${result.responseMs}ms` : "-"}</td>
                <td>
                  <div className="admin-row-actions">
                    <button
                      className="admin-icon-btn"
                      type="button"
                      onClick={() => onCheck(item.id)}
                      disabled={busy}
                    >
                      <ClipboardCheck size={14} className={busy ? "spin" : ""} />
                      检查
                    </button>
                    <ResourceActions
                      enabled={item.enabled}
                      onEdit={() => onEdit(item)}
                      onToggle={() =>
                        toggleResource(`/sources/${item.id}`, item.enabled, onError, onChanged)
                      }
                      onDelete={() => deleteResource(`/sources/${item.id}`, onError, onChanged)}
                    />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function PlatformTable({
  items,
  onEdit,
  onChanged,
  onError,
}: {
  items: AdminPlatform[];
  onEdit: (item: AdminPlatform) => void;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  return (
    <div className="admin-table-wrap">
      <table className="admin-data-table">
        <thead>
          <tr>
            <th>平台</th>
            <th>域名</th>
            <th>颜色</th>
            <th>排序</th>
            <th>状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <tr>
              <td colSpan={6}>暂无平台</td>
            </tr>
          ) : null}
          {items.map((item) => (
            <tr key={item.id} className={!item.enabled ? "is-muted" : ""}>
              <td>{item.name}</td>
              <td className="url-cell">{item.domain}</td>
              <td>
                <span className="color-swatch" style={{ background: item.color }} />
                {item.color}
              </td>
              <td>{item.sortOrder}</td>
              <td>
                <StatusPill active={item.enabled} />
              </td>
              <td>
                <ResourceActions
                  enabled={item.enabled}
                  onEdit={() => onEdit(item)}
                  onToggle={() =>
                    toggleResource(`/platforms/${item.id}`, item.enabled, onError, onChanged)
                  }
                  onDelete={() => deleteResource(`/platforms/${item.id}`, onError, onChanged)}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ResourceActions({
  enabled,
  onEdit,
  onToggle,
  onDelete,
}: {
  enabled: boolean;
  onEdit: () => void;
  onToggle: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="admin-row-actions">
      <button className="admin-icon-btn" type="button" onClick={onEdit} title="编辑">
        <Edit3 size={14} />
      </button>
      <button
        className={enabled ? "admin-icon-btn" : "admin-icon-btn ok"}
        type="button"
        onClick={onToggle}
        title={enabled ? "停用" : "启用"}
      >
        {enabled ? <PauseCircle size={14} /> : <PlayCircle size={14} />}
      </button>
      <button className="admin-icon-btn danger" type="button" onClick={onDelete} title="删除">
        <Trash2 size={14} />
      </button>
    </div>
  );
}

async function toggleResource(
  path: string,
  enabled: boolean,
  onError: (message: string) => void,
  onChanged: () => void,
) {
  try {
    onError("");
    await api.patch(path, { enabled: !enabled });
    onChanged();
  } catch (error) {
    onError(getErrorMessage(error, "状态切换失败"));
  }
}

async function deleteResource(
  path: string,
  onError: (message: string) => void,
  onChanged: () => void,
) {
  if (!window.confirm("确认删除这条配置？")) return;
  try {
    onError("");
    await api.delete(path);
    onChanged();
  } catch (error) {
    onError(getErrorMessage(error, "删除失败"));
  }
}

function ActivityView({ overview }: { overview: AdminOverview }) {
  const [draftQuery, setDraftQuery] = useState("");
  const [draftUser, setDraftUser] = useState("");
  const [query, setQuery] = useState("");
  const [user, setUser] = useState("");
  const [channel, setChannel] = useState("all");
  const [range, setRange] = useState("all");
  const [pageSize, setPageSize] = useState(12);
  const [historyPage, setHistoryPage] = useState(1);
  const [favoritePage, setFavoritePage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [activity, setActivity] = useState<AdminActivity | null>(null);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      q: query,
      user,
      channel,
      range,
      historyPage: String(historyPage),
      favoritePage: String(favoritePage),
      pageSize: String(pageSize),
    });
    setLoading(true);
    api
      .get<AdminActivity>(`/admin/activity?${params.toString()}`)
      .then((result) => {
        if (active) setActivity(result);
      })
      .catch(() => {
        if (active) setActivity(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [channel, favoritePage, historyPage, pageSize, query, range, user]);

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    setHistoryPage(1);
    setFavoritePage(1);
    setQuery(draftQuery.trim());
    setUser(draftUser.trim());
  }

  function resetFilters() {
    setDraftQuery("");
    setDraftUser("");
    setQuery("");
    setUser("");
    setChannel("all");
    setRange("all");
    setPageSize(12);
    setHistoryPage(1);
    setFavoritePage(1);
  }

  function changeRange(value: string) {
    setRange(value);
    setHistoryPage(1);
    setFavoritePage(1);
  }

  function changeChannel(value: string) {
    setChannel(value);
    setHistoryPage(1);
    setFavoritePage(1);
  }

  function changePageSize(value: number) {
    setPageSize(value);
    setHistoryPage(1);
    setFavoritePage(1);
  }

  const historyTotal = activity?.history.total ?? overview.metrics.playsTotal;
  const favoriteTotal = activity?.favorites.total ?? overview.metrics.favoritesTotal;

  return (
    <div className="admin-stack">
      <PageHeader
        icon={Activity}
        title="运营动态"
        desc="播放记录、收藏行为和内容热度，支持分类筛选与分页追踪。"
        action={
          <button className="admin-btn ghost" type="button" onClick={resetFilters}>
            <RotateCcw size={15} />
            重置筛选
          </button>
        }
      />

      <div className="admin-status-grid admin-activity-stats">
        <MetricTile
          icon={<PlayCircle size={20} />}
          label="播放记录"
          value={formatNumber(historyTotal)}
          helper={
            activity
              ? `网页端 ${activity.stats.webHistoryTotal}，移动端 ${activity.stats.mobileHistoryTotal}`
              : `今日 ${overview.metrics.playsToday}，近7天 ${overview.metrics.playsLast7Days}`
          }
          tone="blue"
        />
        <MetricTile
          icon={<Heart size={20} />}
          label="收藏记录"
          value={formatNumber(favoriteTotal)}
          helper={
            activity
              ? `网页端 ${activity.stats.webFavoriteTotal}，移动端 ${activity.stats.mobileFavoriteTotal}`
              : "当前筛选范围"
          }
          tone="green"
        />
        <MetricTile
          icon={<Users size={20} />}
          label="播放用户"
          value={formatNumber(activity?.stats.historyUsers ?? 0)}
          helper="有播放行为的账号"
        />
        <MetricTile
          icon={<Star size={20} />}
          label="收藏用户"
          value={formatNumber(activity?.stats.favoriteUsers ?? 0)}
          helper="有收藏行为的账号"
          tone="orange"
        />
      </div>

      <AdminCard>
        <form className="admin-query-form activity" onSubmit={submitSearch}>
          <label className="admin-search">
            <Search size={16} />
            <input
              value={draftQuery}
              onChange={(event) => setDraftQuery(event.target.value)}
              placeholder="搜索片名、分集、内容源、影片ID"
            />
          </label>
          <label>
            <span>用户</span>
            <input
              className="admin-query-input"
              value={draftUser}
              onChange={(event) => setDraftUser(event.target.value)}
              placeholder="账号或昵称"
            />
          </label>
          <label>
            <span>终端分类</span>
            <select value={channel} onChange={(event) => changeChannel(event.target.value)}>
              <option value="all">全部终端</option>
              <option value="web">网页端</option>
              <option value="mobile">移动端</option>
            </select>
          </label>
          <label>
            <span>时间范围</span>
            <select value={range} onChange={(event) => changeRange(event.target.value)}>
              <option value="all">全部时间</option>
              <option value="today">今天</option>
              <option value="7d">近7天</option>
              <option value="30d">近30天</option>
            </select>
          </label>
          <label>
            <span>每页条数</span>
            <select value={pageSize} onChange={(event) => changePageSize(Number(event.target.value))}>
              <option value={8}>8 条</option>
              <option value={12}>12 条</option>
              <option value={20}>20 条</option>
              <option value={30}>30 条</option>
            </select>
          </label>
          <div className="admin-query-actions">
            <button className="admin-btn primary" type="submit">
              <Search size={15} />
              查询
            </button>
          </div>
        </form>
      </AdminCard>

      <ActivityTable
        kind="history"
        title="播放记录"
        loading={loading}
        result={activity?.history}
        fallbackItems={overview.recentHistory}
        page={historyPage}
        onPage={setHistoryPage}
      />
      <ActivityTable
        kind="favorite"
        title="收藏记录"
        loading={loading}
        result={activity?.favorites}
        fallbackItems={[]}
        page={favoritePage}
        onPage={setFavoritePage}
      />

      <FavoriteLeaders items={overview.favoriteLeaders} />
    </div>
  );
}

function ActivityTable({
  kind,
  title,
  loading,
  result,
  fallbackItems,
  page,
  onPage,
}: {
  kind: "history" | "favorite";
  title: string;
  loading: boolean;
  result:
    | {
        total: number;
        page: number;
        pageSize: number;
        pageCount: number;
        items: AdminRecentHistory[] | AdminRecentFavorite[];
      }
    | undefined;
  fallbackItems: AdminRecentHistory[] | AdminRecentFavorite[];
  page: number;
  onPage: (page: number) => void;
}) {
  const items = result?.items ?? fallbackItems;
  const total = result?.total ?? fallbackItems.length;
  const pageCount = result?.pageCount ?? 1;
  return (
    <AdminCard className="admin-card-table">
      <ResourceTableHeader title={title} count={total} />
      <div className="admin-table-wrap">
        <table className="admin-data-table activity">
          <thead>
            <tr>
              <th>内容</th>
              <th>类型</th>
              <th>终端</th>
              <th>用户</th>
              <th>{kind === "history" ? "进度" : "备注"}</th>
              <th>内容源</th>
              <th>影片ID</th>
              <th>时间</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={8}>数据加载中...</td>
              </tr>
            ) : null}
            {!loading && items.length === 0 ? (
              <tr>
                <td colSpan={8}>暂无{title}</td>
              </tr>
            ) : null}
            {!loading
              ? items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div className="admin-activity-title">
                        <strong>{item.title}</strong>
                        <span>
                          {kind === "history" && "episodeName" in item && item.episodeName
                            ? item.episodeName
                            : kind === "favorite"
                              ? "收藏内容"
                              : "-"}
                        </span>
                      </div>
                    </td>
                    <td>
                      <span className={kind === "history" ? "admin-status ok" : "admin-status warn"}>
                        {kind === "history" ? "播放" : "收藏"}
                      </span>
                    </td>
                    <td>
                      <span className={item.channel === "MOBILE" ? "admin-channel mobile" : "admin-channel web"}>
                        {activityChannelText(item.channel)}
                      </span>
                    </td>
                    <td>{userName(item.user)}</td>
                    <td>{activityProgress(kind, item)}</td>
                    <td>{activityProvider(item)}</td>
                    <td className="admin-activity-id" title={item.sourceUrl || item.vodId}>
                      {item.sourceUrl || item.vodId}
                    </td>
                    <td>{formatDateTime(kind === "history" && "playedAt" in item ? item.playedAt : (item as AdminRecentFavorite).createdAt)}</td>
                  </tr>
                ))
              : null}
          </tbody>
        </table>
      </div>
      <ActivityPagination page={page} pageCount={pageCount} total={total} onPage={onPage} />
    </AdminCard>
  );
}

function activityProgress(
  kind: "history" | "favorite",
  item: AdminRecentHistory | AdminRecentFavorite,
) {
  if (kind === "favorite") {
    return (item as AdminRecentFavorite).remarks || "-";
  }
  const history = item as AdminRecentHistory;
  const details = [
    history.quality && history.quality !== "auto" ? history.quality : "",
    history.playCount ? `${history.playCount}次` : "",
  ].filter(Boolean);
  if (history.durationSec && history.durationSec > 0) {
    const percent = Math.min(100, Math.round(((history.positionSec ?? 0) / history.durationSec) * 100));
    return details.length ? `${percent}% · ${details.join(" · ")}` : `${percent}%`;
  }
  if (history.positionSec) {
    return details.length ? `${history.positionSec} 秒 · ${details.join(" · ")}` : `${history.positionSec} 秒`;
  }
  return details.length ? details.join(" · ") : "-";
}

function activityChannelText(channel?: "WEB" | "MOBILE") {
  return channel === "MOBILE" ? "移动端" : "网页端";
}

function activityProvider(item: AdminRecentHistory | AdminRecentFavorite) {
  return item.platformLabel || item.providerId || "-";
}

function ActivityPagination({
  page,
  pageCount,
  total,
  onPage,
}: {
  page: number;
  pageCount: number;
  total: number;
  onPage: (page: number) => void;
}) {
  return (
    <div className="admin-pagination">
      <span>
        第 {page} / {pageCount} 页，共 {formatNumber(total)} 条
      </span>
      <div>
        <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          上一页
        </button>
        <button type="button" disabled={page >= pageCount} onClick={() => onPage(page + 1)}>
          下一页
        </button>
      </div>
    </div>
  );
}

function AuditLogView({
  onError,
  mode = "audit",
}: {
  onError: (message: string) => void;
  mode?: "audit" | "login";
}) {
  const isLoginMode = mode === "login";
  const [draftQuery, setDraftQuery] = useState("");
  const [query, setQuery] = useState("");
  const [module, setModule] = useState("all");
  const [action, setAction] = useState<AuditActionFilter>(isLoginMode ? "LOGIN" : "all");
  const [status, setStatus] = useState<AuditStatusFilter>("all");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<AdminAuditLogsResult | null>(null);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({
      page: String(page),
      pageSize: "12",
    });
    if (query) params.set("q", query);
    if (module !== "all") params.set("module", module);
    if (action !== "all") params.set("action", action);
    if (status !== "all") params.set("status", status);

    setLoading(true);
    api
      .get<AdminAuditLogsResult>(`/admin/audit-logs?${params.toString()}`)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((error) => {
        if (active) onError(getErrorMessage(error, "操作日志加载失败"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [action, module, onError, page, query, status]);

  const modules = useMemo(() => {
    const names = new Set<string>();
    data?.items.forEach((item) => names.add(item.module));
    data?.stats.byModule.forEach((item) => names.add(item.module));
    return [...names];
  }, [data]);

  const successCount = data?.items.filter((item) => item.status === "SUCCESS").length ?? 0;
  const failedCount = data?.items.filter((item) => item.status === "FAILED").length ?? 0;
  const checkCount = data?.stats.byAction.find((item) => item.action === "CHECK")?.count ?? 0;

  function submitSearch(event: FormEvent) {
    event.preventDefault();
    setPage(1);
    setQuery(draftQuery.trim());
  }

  function resetFilters() {
    setDraftQuery("");
    setQuery("");
    setModule("all");
    setAction(isLoginMode ? "LOGIN" : "all");
    setStatus("all");
    setPage(1);
  }

  return (
    <div className="admin-stack">
      <PageHeader
        icon={isLoginMode ? KeyRound : History}
        title={isLoginMode ? "登录日志" : "操作日志"}
        desc={
          isLoginMode
            ? "追踪账号登录成功、失败、访问环境和异常来源。"
            : "记录后台配置变更、解析源检查和关键管理动作。"
        }
        action={
          <button className="admin-btn ghost" type="button" onClick={resetFilters}>
            <RotateCcw size={15} />
            重置筛选
          </button>
        }
      />

      <div className="admin-status-grid admin-audit-stats">
        <MetricTile
          icon={<History size={20} />}
          label="日志总数"
          value={formatNumber(data?.total ?? 0)}
          helper={isLoginMode ? "登录记录范围" : "当前筛选范围"}
          tone="blue"
        />
        <MetricTile
          icon={<CheckCircle2 size={20} />}
          label="成功记录"
          value={successCount}
          helper={isLoginMode ? "当前页成功登录" : "当前页成功动作"}
          tone="green"
        />
        <MetricTile
          icon={<AlertTriangle size={20} />}
          label="异常记录"
          value={failedCount}
          helper={isLoginMode ? "当前页失败登录" : "当前页失败动作"}
          tone="orange"
        />
        <MetricTile
          icon={<ClipboardCheck size={20} />}
          label={isLoginMode ? "登录动作" : "检查动作"}
          value={isLoginMode ? data?.total ?? 0 : checkCount}
          helper={isLoginMode ? "LOGIN 审计记录" : "解析源巡检相关"}
        />
      </div>

      <AdminCard>
        <form
          className={isLoginMode ? "admin-query-form audit login" : "admin-query-form audit"}
          onSubmit={submitSearch}
        >
          <label className="admin-search">
            <Search size={16} />
            <input
              value={draftQuery}
              onChange={(event) => setDraftQuery(event.target.value)}
              placeholder={isLoginMode ? "搜索账号、IP、登录结果" : "搜索操作内容、对象、操作者"}
            />
          </label>
          {isLoginMode ? null : (
            <label>
              <span>模块</span>
              <select value={module} onChange={(event) => setModule(event.target.value)}>
                <option value="all">全部模块</option>
                {modules.map((item) => (
                  <option value={item} key={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
          )}
          {isLoginMode ? (
            <div className="admin-filter-lock">
              <span>动作</span>
              <strong>登录</strong>
              <em>固定 LOGIN</em>
            </div>
          ) : (
            <label>
              <span>动作</span>
              <select
                value={action}
                onChange={(event) => setAction(event.target.value as AuditActionFilter)}
              >
                <option value="all">全部动作</option>
                {Object.entries(auditActionLabels).map(([value, label]) => (
                  <option value={value} key={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            <span>状态</span>
            <select
              value={status}
              onChange={(event) => setStatus(event.target.value as AuditStatusFilter)}
            >
              <option value="all">全部状态</option>
              <option value="SUCCESS">成功</option>
              <option value="FAILED">失败</option>
            </select>
          </label>
          <div className="admin-query-actions">
            <button className="admin-btn primary" type="submit">
              <Search size={15} />
              查询
            </button>
          </div>
        </form>
      </AdminCard>

      <AdminCard className="admin-card-table">
        <ResourceTableHeader
          title={isLoginMode ? "登录日志列表" : "操作日志列表"}
          count={data?.total ?? 0}
        />
        <AuditLogTable items={data?.items ?? []} loading={loading} />
        <div className="admin-pagination">
          <span>
            第 {data?.page ?? page} / {data?.pageCount ?? 1} 页，共{" "}
            {formatNumber(data?.total ?? 0)} 条
          </span>
          <div>
            <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>
              上一页
            </button>
            <button
              type="button"
              disabled={Boolean(data && page >= data.pageCount)}
              onClick={() => setPage(page + 1)}
            >
              下一页
            </button>
          </div>
        </div>
      </AdminCard>
    </div>
  );
}

function AuditLogTable({
  items,
  loading,
}: {
  items: AdminAuditLog[];
  loading: boolean;
}) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  return (
    <div className="admin-table-wrap">
      <table className="admin-data-table audit">
        <thead>
          <tr>
            <th>时间</th>
            <th>模块</th>
            <th>动作</th>
            <th>状态</th>
            <th>操作者</th>
            <th>IP</th>
            <th>内容</th>
            <th>对象</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {loading ? (
            <tr>
              <td colSpan={9}>日志加载中...</td>
            </tr>
          ) : null}
          {!loading && items.length === 0 ? (
            <tr>
              <td colSpan={9}>暂无操作日志</td>
            </tr>
          ) : null}
          {!loading
            ? items.map((item) => {
                const expanded = expandedId === item.id;
                return (
                  <tr key={item.id} className={expanded ? "is-expanded" : ""}>
                    <td>{formatDateTime(item.createdAt)}</td>
                    <td>{item.module}</td>
                    <td>
                      <span className={`admin-audit-action ${item.action.toLowerCase()}`}>
                        {auditActionLabels[item.action]}
                      </span>
                    </td>
                    <td>
                      <span
                        className={
                          item.status === "SUCCESS" ? "admin-status ok" : "admin-status danger"
                        }
                      >
                        {auditStatusLabels[item.status]}
                      </span>
                    </td>
                    <td>
                      <div className="admin-audit-operator">
                        <Avatar
                          src={item.operator?.avatar}
                          name={item.operator?.displayName || item.operatorEmail || "系统"}
                          size={24}
                        />
                        <span>{item.operator?.displayName || item.operatorEmail || "系统"}</span>
                      </div>
                    </td>
                    <td className="admin-ip-cell">{item.ip || "-"}</td>
                    <td className="url-cell" title={item.message}>
                      {item.message}
                      {expanded ? <AuditDetail detail={item.detail} /> : null}
                    </td>
                    <td>{item.targetName || item.targetId || "-"}</td>
                    <td>
                      <button
                        className="admin-icon-btn"
                        type="button"
                        onClick={() => setExpandedId(expanded ? null : item.id)}
                      >
                        <FileText size={14} />
                        {expanded ? "收起" : "详情"}
                      </button>
                    </td>
                  </tr>
                );
              })
            : null}
        </tbody>
      </table>
    </div>
  );
}

function AuditDetail({ detail }: { detail: unknown }) {
  if (!detail || typeof detail !== "object") return null;
  return (
    <pre className="admin-audit-detail">
      {JSON.stringify(detail, null, 2)}
    </pre>
  );
}

function DiagnosticsView({
  overview,
  onNavigate,
}: {
  overview: AdminOverview;
  onNavigate: (view: AdminView) => void;
}) {
  const [copyState, setCopyState] = useState("复制巡检报告");
  const advices = useMemo(() => buildDiagnosticAdvices(overview), [overview]);
  const score = diagnosticsScore(overview);
  const scoreTone = diagnosticsTone(score);
  const scoreBreakdown = useMemo(() => buildDiagnosticScoreBreakdown(overview), [overview]);
  const { metrics, health } = overview;
  const resourceEnabled =
    metrics.providersEnabled + metrics.sourcesEnabled + metrics.platformsEnabled;
  const resourceTotal =
    metrics.providersTotal + metrics.sourcesTotal + metrics.platformsTotal;
  const resourcePercent = resourceRate(resourceEnabled, resourceTotal);
  const lostScore = Math.max(0, 100 - score);
  const resourceRows = [
    {
      label: "内容源",
      desc: "采集接口可用配置",
      enabled: metrics.providersEnabled,
      total: metrics.providersTotal,
      icon: Database,
      view: "providers" as AdminView,
    },
    {
      label: "解析源",
      desc: "播放解析入口配置",
      enabled: metrics.sourcesEnabled,
      total: metrics.sourcesTotal,
      icon: ListVideo,
      view: "sources" as AdminView,
    },
    {
      label: "平台白名单",
      desc: "前台平台识别规则",
      enabled: metrics.platformsEnabled,
      total: metrics.platformsTotal,
      icon: Shield,
      view: "platforms" as AdminView,
    },
  ];

  async function copyReport() {
    try {
      await copyText(diagnosticsReport(overview, advices));
      setCopyState("已复制");
      window.setTimeout(() => setCopyState("复制巡检报告"), 1600);
    } catch {
      setCopyState("复制失败");
      window.setTimeout(() => setCopyState("复制巡检报告"), 1600);
    }
  }

  return (
    <div className="admin-stack">
      <PageHeader
        icon={Wrench}
        title="诊断中心"
        desc="参考运维后台常用巡检能力，聚合服务、账号和资源配置风险。"
        action={
          <button className="admin-btn primary" type="button" onClick={copyReport}>
            <ClipboardList size={15} />
            {copyState}
          </button>
        }
      />

      <div className="admin-diagnostics-grid">
        <AdminCard className="admin-score-card">
          <div className="admin-score-head">
            <SectionTitle title="综合巡检" desc={`检查时间 ${formatFullDate(health.checkedAt)}`} />
            <span className={`admin-score-badge ${scoreTone}`}>
              {diagnosticsGrade(score)}
            </span>
          </div>
          <div className="admin-score-panel">
            <div className="admin-score-meter">
              <div
                className={`admin-score-ring ${scoreTone}`}
                style={{
                  background: `conic-gradient(${scoreTone === "ok" ? "#16a34a" : scoreTone === "warn" ? "#d97706" : "#dc2626"} ${score * 3.6}deg, #e5e7eb 0deg)`,
                }}
                aria-label={`综合评分 ${score} 分`}
              >
                <span>{score}</span>
                <em>综合评分</em>
              </div>
              <div className="admin-score-scale" aria-hidden="true">
                <span>0</span>
                <span>60</span>
                <span>80</span>
                <span>100</span>
              </div>
            </div>
            <div className="admin-score-copy">
              <strong>{score >= 85 ? "运行良好" : score >= 70 ? "需要关注" : "建议立即处理"}</strong>
              <span>
                服务 {health.api === "up" && health.database === "up" ? "正常" : "存在异常"}，
                资源启用率 {resourcePercent}%，
                {lostScore > 0 ? `当前扣分 ${lostScore} 分` : "未发现扣分项"}
              </span>
              <div className="admin-score-summary">
                <div>
                  <small>评分口径</small>
                  <b>服务 40 / 资源 45 / 账号 15</b>
                </div>
                <div>
                  <small>待处理</small>
                  <b>{advices.filter((item) => item.severity !== "ok").length} 项</b>
                </div>
              </div>
              <button className="admin-btn ghost" type="button" onClick={() => onNavigate("health")}>
                查看系统状态
                <ChevronRight size={14} />
              </button>
            </div>
          </div>

          <div className="admin-score-breakdown">
            {scoreBreakdown.map((item) => (
              <button
                className={item.ok ? "admin-score-row ok" : "admin-score-row warn"}
                key={item.label}
                type="button"
                onClick={() => onNavigate(item.view)}
              >
                <span>
                  <b>{item.label}</b>
                  <em>{item.desc}</em>
                </span>
                <strong>{item.value}</strong>
                <i>
                  <u style={{ width: `${Math.max(0, Math.min(100, (item.score / item.max) * 100))}%` }} />
                </i>
              </button>
            ))}
          </div>

          <div className="admin-inspection-grid">
            <InspectionTile
              icon={Server}
              label="API 服务"
              value={health.api === "up" ? "在线" : "异常"}
              ok={health.api === "up"}
              desc="后台接口可访问"
            />
            <InspectionTile
              icon={Database}
              label="数据库"
              value={health.database === "up" ? "已连接" : "不可用"}
              ok={health.database === "up"}
              desc="核心数据读写"
            />
            <InspectionTile
              icon={Users}
              label="账号状态"
              value={`${metrics.activeUsers}/${metrics.totalUsers}`}
              ok={metrics.totalUsers === 0 || metrics.disabledUsers === 0}
              desc={metrics.disabledUsers > 0 ? `${metrics.disabledUsers} 个停用` : "无停用账号"}
            />
            <InspectionTile
              icon={ListChecks}
              label="资源完整度"
              value={`${metrics.providersEnabled + metrics.sourcesEnabled + metrics.platformsEnabled}/${metrics.providersTotal + metrics.sourcesTotal + metrics.platformsTotal}`}
              ok={
                resourceRate(
                  metrics.providersEnabled + metrics.sourcesEnabled + metrics.platformsEnabled,
                  metrics.providersTotal + metrics.sourcesTotal + metrics.platformsTotal,
                ) >= 70
              }
              desc="内容源 / 解析源 / 平台"
            />
          </div>
        </AdminCard>

        <AdminCard>
          <SectionTitle title="待处理建议" desc="按影响程度自动排序" />
          <div className="admin-advice-list">
            {advices.map((advice) => (
              <div className={`admin-advice-item ${advice.severity}`} key={advice.title}>
                <div>
                  <span className={`admin-severity ${advice.severity}`}>
                    {severityText(advice.severity)}
                  </span>
                  <strong>{advice.title}</strong>
                  <p>{advice.desc}</p>
                </div>
                <button
                  className="admin-icon-btn"
                  type="button"
                  onClick={() => onNavigate(advice.view)}
                >
                  {advice.actionLabel}
                  <ChevronRight size={14} />
                </button>
              </div>
            ))}
          </div>
        </AdminCard>
      </div>

      <div className="admin-diagnostics-grid compact">
        <AdminCard>
          <SectionTitle title="配置完整度" desc="按资源模块查看启用比例" />
          <div className="admin-config-health">
            {resourceRows.map((item) => (
              <ConfigHealthRow key={item.label} item={item} onNavigate={onNavigate} />
            ))}
          </div>
        </AdminCard>

        <AdminCard>
          <SectionTitle title="快捷运维" desc="常用后台处理入口" />
          <div className="admin-ops-grid">
            <QuickEntry
              icon={ListVideo}
              title="解析源检查"
              desc="连通性与清晰度检查"
              onClick={() => onNavigate("sources")}
            />
            <QuickEntry
              icon={Database}
              title="内容源配置"
              desc="维护采集接口"
              onClick={() => onNavigate("providers")}
            />
            <QuickEntry
              icon={Users}
              title="账号复核"
              desc={`${metrics.disabledUsers} 个停用账号`}
              onClick={() => onNavigate("users")}
            />
            <QuickEntry
              icon={MonitorCheck}
              title="系统状态"
              desc={health.database === "up" ? "数据库正常" : "数据库异常"}
              onClick={() => onNavigate("health")}
            />
          </div>
        </AdminCard>
      </div>
    </div>
  );
}

function InspectionTile({
  icon: Icon,
  label,
  value,
  ok,
  desc,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  ok: boolean;
  desc: string;
}) {
  return (
    <div className={ok ? "admin-inspection-tile ok" : "admin-inspection-tile warn"}>
      <span>
        <Icon size={16} />
        {label}
      </span>
      <strong>{value}</strong>
      <em>{desc}</em>
    </div>
  );
}

function ConfigHealthRow({
  item,
  onNavigate,
}: {
  item: {
    label: string;
    desc: string;
    enabled: number;
    total: number;
    icon: LucideIcon;
    view: AdminView;
  };
  onNavigate: (view: AdminView) => void;
}) {
  const Icon = item.icon;
  const percent = resourceRate(item.enabled, item.total);
  return (
    <button className="admin-config-row" type="button" onClick={() => onNavigate(item.view)}>
      <span className="admin-config-icon">
        <Icon size={16} />
      </span>
      <span className="admin-config-main">
        <strong>{item.label}</strong>
        <em>{item.desc}</em>
        <i className="admin-ratio-track">
          <b style={{ width: `${percent}%` }} />
        </i>
      </span>
      <span className="admin-config-count">
        {item.enabled}/{item.total}
      </span>
      <ChevronRight size={15} />
    </button>
  );
}

function HealthView({ overview }: { overview: AdminOverview }) {
  const { metrics, health } = overview;
  const resourceItems = [
    {
      label: "内容源",
      enabled: metrics.providersEnabled,
      total: metrics.providersTotal,
      icon: Database,
    },
    {
      label: "解析源",
      enabled: metrics.sourcesEnabled,
      total: metrics.sourcesTotal,
      icon: ListVideo,
    },
    {
      label: "平台白名单",
      enabled: metrics.platformsEnabled,
      total: metrics.platformsTotal,
      icon: Shield,
    },
  ];

  return (
    <div className="admin-stack">
      <PageHeader
        icon={MonitorCheck}
        title="系统状态"
        desc="API、数据库、资源启用率和运行时长。"
      />

      <div className="admin-dashboard-grid">
        <AdminCard>
          <SectionTitle title="服务状态" desc={`检查时间 ${formatFullDate(health.checkedAt)}`} />
          <div className="admin-health-grid">
            <HealthTile label="API 服务" ok={health.api === "up"} value="在线" />
            <HealthTile
              label="数据库"
              ok={health.database === "up"}
              value={health.database === "up" ? "已连接" : "不可用"}
            />
            <HealthTile label="运行时长" ok value={formatDuration(health.uptimeSec)} />
          </div>
        </AdminCard>

        <AdminCard>
          <SectionTitle title="资源启用率" desc="后台配置项状态分布" />
          <div className="admin-resource-health">
            {resourceItems.map((item) => {
              const Icon = item.icon;
              const percent = pct(item.enabled, Math.max(item.total, 1));
              return (
                <div className="admin-resource-health-row" key={item.label}>
                  <span>
                    <Icon size={16} />
                    {item.label}
                  </span>
                  <strong>
                    {item.enabled}/{item.total}
                  </strong>
                  <div className="admin-ratio-track">
                    <i style={{ width: `${percent}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </AdminCard>
      </div>

      <AdminCard>
        <SectionTitle title="运行摘要" desc="当前后台服务聚合指标" />
        <div className="admin-status-grid">
          <MetricTile
            icon={<Server size={20} />}
            label="服务运行"
            value={formatDuration(health.uptimeSec)}
            helper="NestJS API"
            tone="blue"
          />
          <MetricTile
            icon={<FileText size={20} />}
            label="播放记录"
            value={formatNumber(metrics.playsTotal)}
            helper={`今日 ${metrics.playsToday}`}
            tone="orange"
          />
          <MetricTile
            icon={<ListChecks size={20} />}
            label="启用资源"
            value={metrics.providersEnabled + metrics.sourcesEnabled + metrics.platformsEnabled}
            helper="内容源 / 解析源 / 平台"
            tone="green"
          />
        </div>
      </AdminCard>
    </div>
  );
}

function EmptyLine({ text }: { text: string }) {
  return <div className="admin-empty">{text}</div>;
}

function makeCheckPayload(testUrl: string) {
  const trimmed = testUrl.trim();
  return trimmed ? { testUrl: trimmed } : {};
}

export function AdminPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [activeView, setActiveView] = useState<AdminView>("dashboard");
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  async function loadOverview(showSpinner = false) {
    try {
      if (showSpinner) setRefreshing(true);
      setError("");
      const result = await api.get<AdminOverview>("/admin/overview");
      setOverview(result);
    } catch (err) {
      setError(getErrorMessage(err, "后台数据加载失败"));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    loadOverview();
  }, []);

  return (
    <section className="admin-console">
      <AdminSidebar
        activeView={activeView}
        onChange={setActiveView}
        overview={overview}
        user={user}
        onGoHome={() => navigate("/")}
        onGoProfile={() => navigate("/profile")}
      />
      <div className="admin-console-main">
        <AdminTopbar
          activeView={activeView}
          overview={overview}
          refreshing={refreshing}
          onRefresh={() => loadOverview(true)}
          user={user}
          onGoHome={() => navigate("/")}
          onGoProfile={() => navigate("/profile")}
        />

        <div className="admin-console-body">
          {error ? <div className="admin-alert">{error}</div> : null}

          {loading ? (
            <AdminCard className="admin-loading">
              <RefreshCw size={18} className="spin" />
              后台数据加载中...
            </AdminCard>
          ) : null}

          {!loading && !overview ? (
            <AdminCard className="admin-loading">
              <XCircle size={18} />
              暂时无法加载后台数据
            </AdminCard>
          ) : null}

          {overview && activeView === "dashboard" ? (
            <DashboardView
              overview={overview}
              onRefresh={() => loadOverview(true)}
              refreshing={refreshing}
              onNavigate={setActiveView}
            />
          ) : null}

          {overview && activeView === "users" ? (
            <UserManagement onError={setError} onChanged={() => loadOverview(true)} />
          ) : null}

          {overview && activeView === "providers" ? (
            <ProvidersView
              overview={overview}
              onChanged={() => loadOverview(true)}
              onError={setError}
            />
          ) : null}

          {overview && activeView === "sources" ? (
            <SourcesView
              overview={overview}
              onChanged={() => loadOverview(true)}
              onError={setError}
            />
          ) : null}

          {overview && activeView === "platforms" ? (
            <PlatformsView
              overview={overview}
              onChanged={() => loadOverview(true)}
              onError={setError}
            />
          ) : null}

          {overview && activeView === "activity" ? <ActivityView overview={overview} /> : null}

          {overview && activeView === "health" ? <HealthView overview={overview} /> : null}

          {overview && activeView === "diagnostics" ? (
            <DiagnosticsView overview={overview} onNavigate={setActiveView} />
          ) : null}

          {overview && activeView === "audit" ? <AuditLogView onError={setError} /> : null}

          {overview && activeView === "loginLogs" ? (
            <AuditLogView onError={setError} mode="login" />
          ) : null}
        </div>
      </div>
    </section>
  );
}

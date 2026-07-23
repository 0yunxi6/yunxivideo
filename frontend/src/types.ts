export type Role = "USER" | "ADMIN";

export interface PublicUser {
  id: string;
  email: string;
  displayName: string | null;
  avatar: string | null;
  bio: string | null;
  role: Role;
  isEmailVerified: boolean;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface AuthResult extends AuthTokens {
  user: PublicUser;
}

export interface RegistrationResult {
  email: string;
  verificationRequired: true;
}

// ===== 影视库 =====
export interface ContentProvider {
  id: string;
  name: string;
}

export interface MediaCategory {
  typeId: string;
  typeName: string;
}

export interface MediaItem {
  vodId: string;
  name: string;
  cover: string | null;
  heroCover?: string | null;
  backdrop?: string | null;
  horizontalCover?: string | null;
  remarks: string | null;
  year: string | null;
  area: string | null;
  typeName: string | null;
  score: string | null;
}

export interface MediaListResult {
  page: number;
  pageCount: number;
  total: number;
  list: MediaItem[];
  providerId: string;
}

export interface HomeBlock {
  typeId: string;
  typeName: string;
  items: MediaItem[];
}

export interface HomeResult {
  providerId: string;
  categories: MediaCategory[];
  banner: MediaItem[];
  blocks: HomeBlock[];
}

export interface Episode {
  index: number;
  name: string;
  url: string;
}

export type OfficialPlatform =
  | "tencent"
  | "bilibili"
  | "youku"
  | "mgtv"
  | "iqiyi";

export interface OfficialEpisode extends Episode {
  platform: OfficialPlatform;
  cover: string | null;
  episodeNumber: number;
  totalEpisodes: number;
}

export interface OfficialEpisodeListResult {
  title: string;
  platform: OfficialPlatform | null;
  episodes: OfficialEpisode[];
}

export interface PlaySource {
  from: string;
  isDirect: boolean;
  episodes: Episode[];
}

export interface MediaDetail extends MediaItem {
  actor: string | null;
  director: string | null;
  lang: string | null;
  content: string | null;
  playSources: PlaySource[];
}

export interface DetailResult {
  providerId: string;
  detail: MediaDetail;
}

export type EpisodeResolveResult = {
  type: "parse";
  playUrl: string;
  format: "hls" | "mp4" | "other";
  proxyUrl: string;
  parsePlayUrl: string;
  parseProxyUrl: string;
  videoHost: string;
  parseTargetUrl?: string;
  parseTargetHost?: string;
  parseTargetPlatform?:
    | "tencent"
    | "bilibili"
    | "youku"
    | "mgtv"
    | "iqiyi";
  sourceId: string;
};

// ===== 收藏 / 历史 =====
export interface Favorite {
  id: string;
  providerId: string;
  vodId: string;
  title: string;
  cover: string | null;
  remarks: string | null;
  createdAt: string;
}

export interface PlayHistory {
  id: string;
  providerId: string;
  vodId: string;
  title: string;
  cover: string | null;
  episodeIndex: number;
  episodeName: string | null;
  positionSec: number;
  durationSec: number;
  playedAt: string;
}

// ===== 管理端 =====
export interface AdminProvider extends ContentProvider {
  apiUrl: string;
  enabled: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface ParseSource {
  id: string;
  name: string;
  urlPrefix: string;
  badge?: string | null;
  enabled: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export type SourceQualityLevel = "unknown" | "sd" | "hd" | "fhd" | "uhd";
export type SourceQualityConfidence = "low" | "medium" | "high";

export interface SourceQualityCheck {
  level: SourceQualityLevel;
  label: string;
  score: number;
  confidence: SourceQualityConfidence;
  playableHints: string[];
  resolutionHints: string[];
  contentType: string;
  contentLength: number | null;
  sampleBytes: number;
}

export interface SourceCheckResult {
  sourceId: string;
  name: string;
  ok: boolean;
  statusCode: number | null;
  responseMs: number;
  checkedAt: string;
  checkedUrl: string;
  message: string;
  quality: SourceQualityCheck;
}

export interface AdminPlatform {
  id: string;
  name: string;
  domain: string;
  color: string;
  enabled: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminManagedUser extends PublicUser {
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  counts: {
    history: number;
    favorites: number;
    activeSessions: number;
  };
}

export interface AdminUsersResult {
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  items: AdminManagedUser[];
}

export interface AdminRecentHistory {
  id: string;
  title: string;
  episodeName: string | null;
  providerId: string;
  vodId: string;
  positionSec?: number;
  durationSec?: number;
  playedAt: string;
  channel?: "WEB" | "MOBILE";
  platformLabel?: string | null;
  playCount?: number | null;
  quality?: string | null;
  sourceUrl?: string | null;
  user: {
    email: string;
    displayName: string | null;
  };
}

export interface AdminRecentFavorite {
  id: string;
  title: string;
  providerId: string;
  vodId: string;
  remarks: string | null;
  createdAt: string;
  channel?: "WEB" | "MOBILE";
  platformLabel?: string | null;
  sourceUrl?: string | null;
  user: {
    email: string;
    displayName: string | null;
  };
}

export interface AdminFavoriteLeader {
  providerId: string;
  vodId: string;
  title: string;
  count: number;
}

export type AuditAction = "CREATE" | "UPDATE" | "DELETE" | "CHECK" | "LOGIN" | "EXPORT";
export type AuditStatus = "SUCCESS" | "FAILED";

export interface AdminAuditLog {
  id: string;
  action: AuditAction;
  module: string;
  targetId: string | null;
  targetName: string | null;
  status: AuditStatus;
  message: string;
  detail: unknown;
  operatorId: string | null;
  operatorEmail: string | null;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  operator: Pick<PublicUser, "id" | "email" | "displayName" | "avatar"> | null;
}

export interface AdminAuditLogsResult {
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  items: AdminAuditLog[];
  stats: {
    byAction: Array<{ action: AuditAction; count: number }>;
    byModule: Array<{ module: string; count: number }>;
  };
}

export interface AdminMetrics {
  totalUsers: number;
  activeUsers: number;
  disabledUsers: number;
  adminUsers: number;
  newUsersToday: number;
  newUsersYesterday: number;
  playsTotal: number;
  playsToday: number;
  playsLast7Days: number;
  favoritesTotal: number;
  activeSessions: number;
  providersTotal: number;
  providersEnabled: number;
  sourcesTotal: number;
  sourcesEnabled: number;
  platformsTotal: number;
  platformsEnabled: number;
}

export interface AdminHealth {
  api: "up" | "down";
  database: "up" | "down";
  uptimeSec: number;
  checkedAt: string;
}

export interface AdminOverview {
  metrics: AdminMetrics;
  health: AdminHealth;
  resources: {
    providers: AdminProvider[];
    sources: ParseSource[];
    platforms: AdminPlatform[];
  };
  latestUsers: Array<
    Pick<AdminManagedUser, "id" | "email" | "displayName" | "role" | "isActive" | "createdAt">
  >;
  recentHistory: AdminRecentHistory[];
  favoriteLeaders: AdminFavoriteLeader[];
  recentAuditLogs: AdminAuditLog[];
}

export interface AdminActivity {
  filters: {
    q: string;
    user: string;
    channel: "all" | "web" | "mobile";
    range: string;
    pageSize: number;
  };
  stats: {
    historyTotal: number;
    favoriteTotal: number;
    historyUsers: number;
    favoriteUsers: number;
    webHistoryTotal: number;
    mobileHistoryTotal: number;
    webFavoriteTotal: number;
    mobileFavoriteTotal: number;
  };
  history: {
    total: number;
    page: number;
    pageSize: number;
    pageCount: number;
    items: AdminRecentHistory[];
  };
  favorites: {
    total: number;
    page: number;
    pageSize: number;
    pageCount: number;
    items: AdminRecentFavorite[];
  };
}

// ===== App 下载 =====
export interface AppDownload {
  versionName: string;
  versionCode: number;
  downloadUrl: string;
  fileName: string;
  fileSize: number;
  desktop?: {
    versionName: string;
    setupUrl: string;
    setupFileName: string;
    setupFileSize: number;
    portableUrl: string;
    portableFileName: string;
    portableFileSize: number;
  };
  changelog: string[];
  publishedAt: string;
}

// ===== 云栖 Agent =====
export type AgentMessageRole = "user" | "assistant";

export interface AgentMessageDto {
  role: AgentMessageRole;
  content: string;
}

export type AgentActionType = "navigate" | "openDetail" | "search" | "favorite";

export interface AgentAction {
  type: AgentActionType;
  label: string;
  path?: string;
  autoRun?: boolean;
  payload?: Record<string, unknown>;
}

export interface AgentToolResult {
  name: string;
  summary: string;
}

export interface AgentChatResponse {
  reply: string;
  actions: AgentAction[];
  suggestions: string[];
  toolResults?: AgentToolResult[];
}

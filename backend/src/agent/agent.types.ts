import type { MediaDetail, MediaItem } from '../catalog/catalog.types';

export type AgentActionType = 'navigate' | 'openDetail' | 'search' | 'favorite';

export interface AgentAction {
  type: AgentActionType;
  label: string;
  path?: string;
  autoRun?: boolean;
  payload?: Record<string, unknown>;
}

export interface AgentChatResponse {
  reply: string;
  actions: AgentAction[];
  suggestions: string[];
  toolResults?: AgentToolResult[];
}

export interface AgentToolResult {
  name: string;
  summary: string;
}

export interface CatalogSearchResult {
  providerId: string;
  items: MediaItem[];
}

export interface MediaDetailSummary {
  providerId: string;
  detail: MediaDetail;
  totalEpisodes: number;
}

export interface WebResearchSource {
  title: string;
  url: string;
  snippet: string;
}

export interface WebResearchResult {
  query: string;
  sources: WebResearchSource[];
}

// 归一化后的影视数据结构（屏蔽 MacCMS 原始字段的杂乱）

export interface MediaCategory {
  typeId: string;
  typeName: string;
  parentId: string; // type_pid，"0" 表示顶级分类
}

export interface MediaItem {
  vodId: string;
  name: string;
  cover: string | null;
  heroCover: string | null;
  backdrop: string | null;
  horizontalCover: string | null;
  remarks: string | null; // 「更新至20集」「HD」等
  year: string | null;
  area: string | null;
  typeName: string | null;
  score: string | null;
}

export interface Episode {
  index: number;
  name: string; // 「第01集」
  url: string; // m3u8 直链 或 原站页面链接
}

export interface PlaySource {
  from: string; // 播放源标识（如 m3u8、qq）
  isDirect: boolean; // 是否为可直接播放的直链源（m3u8/mp4）
  episodes: Episode[];
}

export interface MediaDetail extends MediaItem {
  actor: string | null;
  director: string | null;
  lang: string | null;
  content: string | null; // 简介（已去 HTML 标签）
  playSources: PlaySource[];
}

export interface MediaListResult {
  page: number;
  pageCount: number;
  total: number;
  list: MediaItem[];
}

// ===== 首页聚合（仿腾讯视频：轮播 + 多分类区块）=====
export interface HomeBlock {
  typeId: string;
  typeName: string;
  items: MediaItem[];
}

export interface HomeResult {
  providerId: string;
  categories: MediaCategory[];
  banner: MediaItem[]; // 顶部轮播
  blocks: HomeBlock[]; // 多个分类区块，每块一行
}


// ===== MacCMS 原始响应（部分字段，宽松类型）=====
export interface MacCmsVod {
  vod_id: number | string;
  vod_name?: string;
  vod_pic?: string;
  vod_pic_thumb?: string;
  vod_pic_slide?: string;
  vod_pic_screenshot?: string;
  vod_remarks?: string;
  vod_year?: string;
  vod_area?: string;
  vod_lang?: string;
  vod_actor?: string;
  vod_director?: string;
  vod_content?: string;
  vod_score?: string;
  type_id?: number | string;
  type_name?: string;
  vod_play_from?: string;
  vod_play_url?: string;
}

export interface MacCmsClass {
  type_id: number | string;
  type_pid?: number | string;
  type_name: string;
}

export interface MacCmsResponse {
  code?: number;
  msg?: string;
  page?: number | string;
  pagecount?: number;
  limit?: number | string;
  total?: number;
  list?: MacCmsVod[];
  class?: MacCmsClass[];
}

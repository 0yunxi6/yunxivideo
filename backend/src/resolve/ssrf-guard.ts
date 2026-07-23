import { promises as dns } from 'node:dns';
import { isIP } from 'node:net';

/**
 * SSRF 防护工具。
 *
 * 代理端点会按用户提供的 URL 发起服务端请求，必须严格校验，
 * 否则攻击者可借此访问内网服务、云元数据端点（169.254.169.254）等。
 *
 * 策略：
 *  1. 仅允许 http/https
 *  2. 解析主机名对应 IP，拒绝任何私有/保留/环回/链路本地地址
 *  3. （解析视频源场景）主机必须命中受支持平台域名白名单
 */

/** 判断一个 IP 字符串是否属于私有/保留范围 */
export function isPrivateIp(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) {
    return isPrivateIpv4(ip);
  }
  if (version === 6) {
    return isPrivateIpv6(ip);
  }
  // 无法识别一律视为不安全
  return true;
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 环回
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 169 && b === 254) return true; // 链路本地 + 云元数据
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a >= 224) return true; // 组播 + 保留
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const addr = ip.toLowerCase().split('%')[0];
  if (addr === '::1' || addr === '::') return true; // 环回 / 未指定
  if (addr.startsWith('fe80')) return true; // 链路本地
  if (addr.startsWith('fc') || addr.startsWith('fd')) return true; // 唯一本地 fc00::/7
  // IPv4 映射地址 ::ffff:a.b.c.d
  const mapped = addr.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) {
    return isPrivateIpv4(mapped[1]);
  }
  return false;
}

export interface UrlValidationOptions {
  /** 允许的平台域名白名单（小写）。为空则跳过域名校验。 */
  allowedDomains?: string[];
}

export interface ValidatedUrl {
  url: URL;
  host: string;
}

/**
 * 校验目标 URL 是否可安全地由服务端请求。
 * 失败抛出带原因的 Error，调用方转成 4xx。
 */
export async function assertSafeUrl(
  rawUrl: string,
  options: UrlValidationOptions = {},
): Promise<ValidatedUrl> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('URL 格式不正确');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('仅支持 http/https 协议');
  }

  const host = url.hostname.toLowerCase();

  // 域名白名单（按平台域名后缀匹配）
  if (options.allowedDomains && options.allowedDomains.length > 0) {
    const matched = options.allowedDomains.some(
      (domain) => host === domain || host.endsWith(`.${domain}`),
    );
    if (!matched) {
      throw new Error('该链接所属站点不在支持范围内');
    }
  }

  // 若 host 本身就是 IP，直接判私有；否则解析后逐一校验
  if (isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error('禁止访问内网/保留地址');
    }
  } else {
    let resolved: string[];
    try {
      const records = await dns.lookup(host, { all: true });
      resolved = records.map((r) => r.address);
    } catch {
      throw new Error('域名解析失败');
    }
    if (resolved.length === 0) {
      throw new Error('域名解析失败');
    }
    if (resolved.some((ip) => isPrivateIp(ip))) {
      throw new Error('目标解析到内网/保留地址，已拒绝');
    }
  }

  return { url, host };
}

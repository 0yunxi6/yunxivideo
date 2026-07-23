import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from './env.validation';

/**
 * 类型安全的配置访问封装。其余模块注入此服务，
 * 而不是直接读裸 ConfigService，避免到处写魔法字符串 key。
 */
@Injectable()
export class AppConfigService {
  constructor(private readonly config: ConfigService<Env, true>) {}

  private get<T extends keyof Env>(key: T): Env[T] {
    return this.config.get(key, { infer: true });
  }

  get nodeEnv() {
    return this.get('NODE_ENV');
  }

  get isProduction() {
    return this.nodeEnv === 'production';
  }

  get port() {
    return this.get('PORT');
  }

  get corsOrigins(): string[] {
    return this.get('CORS_ORIGINS') as unknown as string[];
  }

  get jwtAccessSecret() {
    return this.get('JWT_ACCESS_SECRET');
  }

  get jwtAccessTtl() {
    return this.get('JWT_ACCESS_TTL');
  }

  get jwtRefreshSecret() {
    return this.get('JWT_REFRESH_SECRET');
  }

  get jwtRefreshTtl() {
    return this.get('JWT_REFRESH_TTL');
  }

  get adminEmail() {
    return this.get('ADMIN_EMAIL');
  }

  get adminPassword() {
    return this.get('ADMIN_PASSWORD');
  }

  get smtp() {
    return {
      host: this.get('SMTP_HOST') ?? '',
      port: this.get('SMTP_PORT'),
      secure: this.get('SMTP_SECURE'),
      user: this.get('SMTP_USER') ?? '',
      password: this.get('SMTP_PASSWORD') ?? '',
      from: this.get('SMTP_FROM') ?? '',
    };
  }

  get publicAppUrl() {
    return this.get('PUBLIC_APP_URL').replace(/\/$/, '');
  }

  get throttleTtl() {
    return this.get('THROTTLE_TTL');
  }

  get throttleLimit() {
    return this.get('THROTTLE_LIMIT');
  }

  get resolveProxyTimeout() {
    return this.get('RESOLVE_PROXY_TIMEOUT');
  }

  get deepseekApiKey() {
    return this.get('DEEPSEEK_API_KEY') ?? '';
  }

  get deepseekBaseUrl() {
    return this.get('DEEPSEEK_BASE_URL');
  }

  get deepseekModel() {
    return this.get('DEEPSEEK_MODEL');
  }

  get agentWebSearchEnabled() {
    return this.get('AGENT_WEB_SEARCH_ENABLED');
  }
}

import { Injectable, Logger } from '@nestjs/common';

type EndpointMetric = {
  requests: number;
  errors: number;
  totalMs: number;
  maxMs: number;
  lastStatus: number;
  lastAt: string;
};

@Injectable()
export class MetricsService {
  private readonly logger = new Logger(MetricsService.name);
  private readonly startedAt = Date.now();
  private readonly endpoints = new Map<string, EndpointMetric>();
  private inflight = 0;

  record(method: string, path: string, status: number, durationMs: number) {
    const key = `${method} ${path}`;
    const current = this.endpoints.get(key) ?? {
      requests: 0,
      errors: 0,
      totalMs: 0,
      maxMs: 0,
      lastStatus: 0,
      lastAt: '',
    };
    current.requests += 1;
    current.errors += status >= 400 ? 1 : 0;
    current.totalMs += durationMs;
    current.maxMs = Math.max(current.maxMs, durationMs);
    current.lastStatus = status;
    current.lastAt = new Date().toISOString();
    this.endpoints.set(key, current);
    if (durationMs >= 1_500) {
      this.logger.warn(`${key} ${status} ${durationMs}ms`);
    }
  }

  begin() {
    this.inflight += 1;
  }

  end() {
    this.inflight = Math.max(0, this.inflight - 1);
  }

  snapshot() {
    const endpoints = [...this.endpoints.entries()]
      .map(([key, metric]) => ({
        endpoint: key,
        requests: metric.requests,
        errors: metric.errors,
        errorRate: metric.requests ? Number((metric.errors / metric.requests).toFixed(4)) : 0,
        averageMs: metric.requests ? Math.round(metric.totalMs / metric.requests) : 0,
        maxMs: metric.maxMs,
        lastStatus: metric.lastStatus,
        lastAt: metric.lastAt,
      }))
      .sort((a, b) => b.requests - a.requests || b.maxMs - a.maxMs);
    return {
      startedAt: new Date(this.startedAt).toISOString(),
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1_000),
      inflight: this.inflight,
      process: {
        rssBytes: process.memoryUsage().rss,
        heapUsedBytes: process.memoryUsage().heapUsed,
      },
      endpoints,
    };
  }
}

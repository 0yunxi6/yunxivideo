import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, catchError, tap, throwError } from 'rxjs';
import type { Request, Response } from 'express';
import { MetricsService } from './metrics.service';

@Injectable()
export class MetricsInterceptor implements NestInterceptor {
  constructor(private readonly metrics: MetricsService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const startedAt = Date.now();
    const path = request.route?.path
      ? `${request.baseUrl}${request.route.path}`
      : request.path;
    this.metrics.begin();
    const record = (status: number) => {
      this.metrics.record(request.method, path, status, Date.now() - startedAt);
      this.metrics.end();
    };
    return next.handle().pipe(
      tap(() => record(response.statusCode)),
      catchError((error: { getStatus?: () => number }) => {
        record(error.getStatus?.() ?? 500);
        return throwError(() => error);
      }),
    );
  }
}

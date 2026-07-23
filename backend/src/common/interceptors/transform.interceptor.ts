import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

export interface ApiResponse<T> {
  success: true;
  data: T;
  timestamp: string;
}

/**
 * 统一成功响应外壳：{ success, data, timestamp }。
 * 流式/代理等需要原样返回的端点应跳过此拦截器（用 @SkipResponseWrapper）。
 */
export const SKIP_WRAPPER_KEY = 'skipResponseWrapper';

@Injectable()
export class TransformInterceptor<T>
  implements NestInterceptor<T, ApiResponse<T> | T>
{
  intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Observable<ApiResponse<T> | T> {
    const handler = context.getHandler();
    // 同时检查方法级与类级 @SkipResponseWrapper（移动端 controller 整类跳过包装）
    const skip =
      Reflect.getMetadata(SKIP_WRAPPER_KEY, handler) ||
      Reflect.getMetadata(SKIP_WRAPPER_KEY, context.getClass());

    if (skip) {
      return next.handle();
    }

    return next.handle().pipe(
      map((data: T) => ({
        success: true as const,
        data,
        timestamp: new Date().toISOString(),
      })),
    );
  }
}

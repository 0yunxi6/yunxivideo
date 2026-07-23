import { SetMetadata } from '@nestjs/common';
import { SKIP_WRAPPER_KEY } from '../interceptors/transform.interceptor';

/**
 * 标记某个端点跳过统一响应外壳，原样返回（用于流式/代理响应）。
 */
export const SkipResponseWrapper = () => SetMetadata(SKIP_WRAPPER_KEY, true);

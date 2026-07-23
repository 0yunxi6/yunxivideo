import {
  createParamDecorator,
  ExecutionContext,
} from '@nestjs/common';
import { Role } from '@prisma/client';

export interface AuthUser {
  userId: string;
  email: string;
  role: Role;
}

/**
 * 从请求中取出已认证用户。配合全局 JwtAuthGuard 注入的 request.user。
 * 示例: foo(@CurrentUser() user: AuthUser)
 */
export const CurrentUser = createParamDecorator(
  (data: keyof AuthUser | undefined, ctx: ExecutionContext) => {
    const request = ctx.switchToHttp().getRequest();
    const user = request.user as AuthUser | undefined;
    if (!user) {
      return undefined;
    }
    return data ? user[data] : user;
  },
);

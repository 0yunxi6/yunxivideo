import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppConfigModule } from './config/app-config.module';
import { AppConfigService } from './config/app-config.service';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { RolesGuard } from './auth/guards/roles.guard';
import { SourcesModule } from './sources/sources.module';
import { PlatformsModule } from './platforms/platforms.module';
import { ProvidersModule } from './providers/providers.module';
import { CatalogModule } from './catalog/catalog.module';
import { ResolveModule } from './resolve/resolve.module';
import { HistoryModule } from './history/history.module';
import { FavoritesModule } from './favorites/favorites.module';
import { MobileModule } from './mobile/mobile.module';
import { HealthModule } from './health/health.module';
import { AgentModule } from './agent/agent.module';
import { AdminModule } from './admin/admin.module';
import { AuditModule } from './audit/audit.module';
import { TransformInterceptor } from './common/interceptors/transform.interceptor';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { MetricsModule } from './metrics/metrics.module';
import { MetricsInterceptor } from './metrics/metrics.interceptor';

@Module({
  imports: [
    AppConfigModule,
    PrismaModule,
    // 全局限流，配置来自 env
    ThrottlerModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        throttlers: [
          {
            ttl: config.throttleTtl * 1000,
            limit: config.throttleLimit,
          },
        ],
      }),
    }),
    AuthModule,
    SourcesModule,
    PlatformsModule,
    ProvidersModule,
    CatalogModule,
    ResolveModule,
    HistoryModule,
    FavoritesModule,
    MobileModule,
    HealthModule,
    AgentModule,
    AuditModule,
    AdminModule,
    MetricsModule,
  ],
  providers: [
    // 全局限流守卫
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // 全局 JWT 认证（@Public() 跳过）
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // 全局角色守卫（@Roles() 生效）
    { provide: APP_GUARD, useClass: RolesGuard },
    // 统一响应外壳
    { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
    { provide: APP_INTERCEPTOR, useClass: MetricsInterceptor },
    // 统一异常处理
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}

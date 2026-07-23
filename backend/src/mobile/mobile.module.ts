import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { CatalogModule } from '../catalog/catalog.module';
import { SourcesModule } from '../sources/sources.module';
import { PlatformsModule } from '../platforms/platforms.module';
import { ResolveModule } from '../resolve/resolve.module';
import { MobileAuthService } from './mobile-auth.service';
import { MobileContentService } from './mobile-content.service';
import { MobileUserService } from './mobile-user.service';
import { MobileAuthController } from './mobile-auth.controller';
import {
  MobileContentController,
  MobileUserDataController,
} from './mobile-content.controller';

/**
 * 移动端模块：服务 Android 原生客户端。
 * 复用 catalog（内容）、sources/platforms（解析线路与平台）、User 表与 JWT 密钥（认证）。
 */
@Module({
  imports: [
    JwtModule.register({}),
    CatalogModule,
    SourcesModule,
    PlatformsModule,
    ResolveModule,
  ],
  controllers: [
    MobileAuthController,
    MobileContentController,
    MobileUserDataController,
  ],
  providers: [MobileAuthService, MobileContentService, MobileUserService],
})
export class MobileModule {}

import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { join } from 'node:path';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module';
import { AppConfigService } from './config/app-config.service';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // 用 Nest 内置 logger；生产可换结构化日志
    logger: ['error', 'warn', 'log'],
    // 关闭默认 body parser，下面手动放大上限（内联头像 data URI 可达数百 KB）
    bodyParser: false,
  });

  // 放大请求体上限：默认 100kb 会导致内联头像（base64 data URI）保存失败
  app.useBodyParser('json', { limit: '6mb' });
  app.useBodyParser('urlencoded', { extended: true, limit: '6mb' });

  const config = app.get(AppConfigService);
  const logger = new Logger('Bootstrap');

  // 所有路由统一前缀 /api
  app.setGlobalPrefix('api');

  // ===== 安全中间件 =====
  app.use(
    helmet({
      // 代理解析页需要被本站 iframe 嵌入，放开跨源嵌入策略
      crossOriginResourcePolicy: false,
      crossOriginEmbedderPolicy: false,
      contentSecurityPolicy: false,
    }),
  );
  app.use(compression());
  app.use(cookieParser());

  // ===== 静态托管：下载目录（APK 等）=====
  // 访问 /downloads/<file>。生产可改用 Nginx/对象存储托管大文件。
  app.useStaticAssets(join(process.cwd(), 'public'), {
    setHeaders(res, path) {
      if (path.endsWith('.apk')) {
        res.setHeader(
          'Content-Type',
          'application/vnd.android.package-archive',
        );
        res.setHeader('Cache-Control', 'public, max-age=300');
      }
    },
  });

  // CORS 白名单（含 Android WebView 的 appassets 源；原生 HTTP 无 Origin 直接放行）
  const corsOrigins = config.corsOrigins;
  app.enableCors({
    origin(origin, callback) {
      if (
        !origin ||
        origin === 'https://appassets.androidplatform.net' ||
        corsOrigins.includes(origin)
      ) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  // ===== 全局校验 =====
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // 剔除 DTO 未声明的字段
      forbidNonWhitelisted: true, // 出现未知字段直接报错
      transform: true, // 自动转换为 DTO 类型
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // 优雅关闭：触发 OnModuleDestroy（断开数据库等）
  app.enableShutdownHooks();

  // ===== Swagger（仅非生产环境暴露）=====
  if (!config.isProduction) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('云栖 Video API')
      .setDescription('前后端分离版后端接口文档')
      .setVersion('1.0.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);
    logger.log('Swagger 文档: /api/docs');
  }

  await app.listen(config.port, '0.0.0.0');
  logger.log(`后端已启动: http://127.0.0.1:${config.port}/api`);
}

void bootstrap();

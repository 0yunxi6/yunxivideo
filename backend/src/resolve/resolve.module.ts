import { Module } from '@nestjs/common';
import { ResolveService } from './resolve.service';
import { ResolveController } from './resolve.controller';
import { SourcesModule } from '../sources/sources.module';
import { PlatformsModule } from '../platforms/platforms.module';

@Module({
  imports: [SourcesModule, PlatformsModule],
  controllers: [ResolveController],
  providers: [ResolveService],
  exports: [ResolveService],
})
export class ResolveModule {}

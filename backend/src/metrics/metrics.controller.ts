import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Roles } from '../auth/decorators/roles.decorator';
import { MetricsService } from './metrics.service';

@ApiTags('运行指标')
@ApiBearerAuth()
@Controller('metrics')
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Get()
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: '查看进程内接口性能和错误率' })
  snapshot() {
    return this.metrics.snapshot();
  }
}

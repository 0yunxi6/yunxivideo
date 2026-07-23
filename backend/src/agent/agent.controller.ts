import { Body, Controller, Post, Req } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import type { JwtPayload } from '../auth/strategies/jwt.strategy';
import { AppConfigService } from '../config/app-config.service';
import { AgentChatDto } from './dto/agent-chat.dto';
import { AgentService } from './agent.service';

@ApiTags('前台云栖 Agent')
@ApiBearerAuth()
@Controller('agent')
export class AgentController {
  constructor(
    private readonly agentService: AgentService,
    private readonly jwt: JwtService,
    private readonly config: AppConfigService,
  ) {}

  @Public()
  @Post('chat')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: '云栖前台助手对话与受控操作' })
  async chat(@Req() req: Request, @Body() dto: AgentChatDto) {
    return this.agentService.chat(await this.readOptionalUser(req), dto);
  }

  private async readOptionalUser(req: Request): Promise<AuthUser | undefined> {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) return undefined;

    try {
      const payload = await this.jwt.verifyAsync<JwtPayload>(header.slice(7), {
        secret: this.config.jwtAccessSecret,
      });
      return {
        userId: payload.sub,
        email: payload.email,
        role: payload.role,
      };
    } catch {
      return undefined;
    }
  }
}

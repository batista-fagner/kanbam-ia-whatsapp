import { Body, Controller, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AdminGuard } from '../auth/admin.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { SalesPromptService } from './sales-prompt.service';

@UseGuards(JwtAuthGuard)
@Controller('instance/sales-prompt')
export class SalesPromptController {
  constructor(private readonly service: SalesPromptService) {}

  @Get('status')
  status(@CurrentUser('tenantId') tenantId: string) {
    return this.service.status(tenantId);
  }

  @Get()
  get(@CurrentUser('tenantId') tenantId: string) {
    return this.service.get(tenantId);
  }

  @Put()
  save(@CurrentUser('tenantId') tenantId: string, @Body() body: { sections?: Record<string, string> }) {
    return this.service.saveDraft(tenantId, body?.sections);
  }

  @Post('activate')
  activate(@CurrentUser('tenantId') tenantId: string) {
    return this.service.activate(tenantId);
  }

  @Post('revert')
  revert(@CurrentUser('tenantId') tenantId: string) {
    return this.service.revert(tenantId);
  }
}

@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('admin/sales-prompt')
export class SalesPromptAdminController {
  constructor(private readonly service: SalesPromptService) {}

  @Put(':tenantId/locked')
  setLocked(@Param('tenantId') tenantId: string, @Body() body: { content: string }) {
    return this.service.setLocked(tenantId, body?.content);
  }
}

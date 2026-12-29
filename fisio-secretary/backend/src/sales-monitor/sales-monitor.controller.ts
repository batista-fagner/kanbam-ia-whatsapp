import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AdminGuard } from '../auth/admin.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { SalesMonitorService } from './sales-monitor.service';
import type { BoardColumn } from './sales-monitor.rules';

// "Sinais de compra": visão só da equipe Convert Hair (admin). O cliente nunca acessa.
@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('admin/sales-monitor')
export class SalesMonitorController {
  constructor(private readonly monitor: SalesMonitorService) {}

  @Get('board')
  board(@Query('tenantId', new ParseUUIDPipe({ optional: true })) tenantId?: string, @Query('month') month?: string) { return this.monitor.board(tenantId ?? null, month); }

  @Get('pending')
  pending() { return this.monitor.pending(); }

  @Get('clients')
  clients() { return this.monitor.clients(); }

  @Put('clients/:id')
  saveClient(@Param('id', ParseUUIDPipe) id: string, @Body() body: { enabled?: boolean; commissionPct?: number; segment?: string; backfillDays?: number }) { return this.monitor.saveClient(id, body); }

  @Get('cards/:id')
  card(@Param('id', ParseUUIDPipe) id: string) { return this.monitor.card(id); }

  @Post('cards/:id/move')
  move(@Param('id', ParseUUIDPipe) id: string, @Body() body: { to: BoardColumn; amount?: number; saleDate?: string; items?: string }, @CurrentUser('email') user: string) { return this.monitor.move(id, body.to, user, body); }

  @Patch('cards/:id')
  edit(@Param('id', ParseUUIDPipe) id: string, @Body() body: { notes?: string; followUpOn?: string }, @CurrentUser('email') user: string) { return this.monitor.edit(id, user, body); }

  @Post('cards/:id/ignore')
  ignore(@Param('id', ParseUUIDPipe) id: string, @CurrentUser('email') user: string) { return this.monitor.ignore(id, user); }

  @Post('cards/:id/send')
  send(@Param('id', ParseUUIDPipe) id: string, @Body() body: { text: string }, @CurrentUser('email') user: string) { return this.monitor.send(id, body.text, user); }

  @Post('alerts/:id/dismiss')
  dismiss(@Param('id', ParseUUIDPipe) id: string, @Body() body: { knownPhone?: boolean }, @CurrentUser('email') user: string) { return this.monitor.dismissAlert(id, user, body?.knownPhone === true); }
}

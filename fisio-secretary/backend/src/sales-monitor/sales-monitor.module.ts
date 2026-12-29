import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HttpModule } from '@nestjs/axios';
import { AuthModule } from '../auth/auth.module';
import { LeadsModule } from '../leads/leads.module';
import { SalesMonitorAi } from './sales-monitor.ai';
import { SalesMonitorAlerts } from './sales-monitor.alerts';
import { SalesMonitorController } from './sales-monitor.controller';
import { SalesMonitorReader } from './sales-monitor.reader';
import { SalesMonitorService } from './sales-monitor.service';

@Module({
  imports: [ConfigModule, HttpModule, AuthModule, LeadsModule],
  providers: [SalesMonitorAi, SalesMonitorAlerts, SalesMonitorReader, SalesMonitorService],
  controllers: [SalesMonitorController],
})
export class SalesMonitorModule {}

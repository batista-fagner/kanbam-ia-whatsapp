import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EvolutionController } from './evolution.controller';
import { InstanceController } from './instance.controller';
import { AdminController } from './admin.controller';
import { OpsController } from './ops.controller';
import { MonolithTestController } from './monolith-test.controller';
import { InboxController } from './inbox.controller';
import { EvolutionService } from './evolution.service';
import { MessageQueueService } from './message-queue.service';
import { WhatsappConfigService } from './whatsapp-config.service';
import { ConnectionMonitorService } from './connection-monitor.service';
import { UazapiProvider } from './providers/uazapi.provider';
import { MetaProvider } from './providers/meta.provider';
import { WhatsappConfig } from '../common/entities/whatsapp-config.entity';
import { TokenUsage } from '../common/entities/token-usage.entity';
import { Lead } from '../common/entities/lead.entity';
import { Message } from '../common/entities/message.entity';
import { Conversation } from '../common/entities/conversation.entity';
import { BillingEvent } from '../common/entities/billing-event.entity';
import { MediaSendError } from '../common/entities/media-send-error.entity';
import { ClientExtraCharge } from '../common/entities/client-extra-charge.entity';
import { ToolExpense } from '../common/entities/tool-expense.entity';
import { PromptModule } from '../common/entities/prompt-module.entity';
import { LeadsModule } from '../leads/leads.module';
import { AuthModule } from '../auth/auth.module';
import { AiModule } from '../ai/ai.module';
import { CalendarModule } from '../calendar/calendar.module';
import { AudioModule } from '../audio/audio.module';
import { MediaModule } from '../media/media.module';
import { AppointmentsModule } from '../appointments/appointments.module';
import { AgentsModule } from '../agents/agents.module';
import { PromptModulesModule } from '../prompt-modules/prompt-modules.module';
import { FollowupModule } from '../followup/followup.module';
import { Followup } from '../common/entities/followup.entity';
import { FinanceiroWhatsappModule } from '../financeiro-whatsapp/financeiro-whatsapp.module';
import { GroupMonitorModule } from '../group-monitor/group-monitor.module';
import { TenantScheduleModule } from '../schedule/schedule.module';
import { AgendaModule } from '../agenda/agenda.module';
import { FormsModule } from '../forms/forms.module';
import { PaymentsModule } from '../payments/payments.module';

@Module({
  imports: [
    HttpModule,
    ConfigModule,
    TypeOrmModule.forFeature([WhatsappConfig, TokenUsage, Lead, Message, Conversation, BillingEvent, PromptModule, MediaSendError, ClientExtraCharge, ToolExpense, Followup]),
    LeadsModule,
    AuthModule,
    AiModule,
    CalendarModule,
    AudioModule,
    MediaModule,
    AppointmentsModule,
    AgentsModule,
    PromptModulesModule,
    FollowupModule,
    FinanceiroWhatsappModule,
    GroupMonitorModule,
    TenantScheduleModule,
    AgendaModule,
    FormsModule,
    PaymentsModule,
  ],
  controllers: [EvolutionController, InstanceController, AdminController, OpsController, MonolithTestController, InboxController],
  providers: [
    UazapiProvider,
    MetaProvider,
    WhatsappConfigService,
    {
      provide: 'WHATSAPP_PROVIDER',
      useFactory: (config: ConfigService, uazapi: UazapiProvider, meta: MetaProvider) => {
        const provider = config.get('WHATSAPP_PROVIDER') ?? 'uazapi';
        return provider === 'meta' ? meta : uazapi;
      },
      inject: [ConfigService, UazapiProvider, MetaProvider],
    },
    EvolutionService,
    MessageQueueService,
    ConnectionMonitorService,
  ],
  exports: [EvolutionService],
})
export class EvolutionModule {}

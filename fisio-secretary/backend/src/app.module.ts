import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { Lead } from './common/entities/lead.entity';
import { Conversation } from './common/entities/conversation.entity';
import { Message } from './common/entities/message.entity';
import { LeadStageHistory } from './common/entities/lead-stage-history.entity';
import { Campaign } from './common/entities/campaign.entity';
import { WhatsappConfig } from './common/entities/whatsapp-config.entity';
import { MediaFile } from './common/entities/media-file.entity';
import { PriceConfig } from './common/entities/price-config.entity';
import { Appointment } from './common/entities/appointment.entity';
import { DeletedLead } from './common/entities/deleted-lead.entity';
import { User } from './common/entities/user.entity';
import { Followup } from './common/entities/followup.entity';
import { TokenUsage } from './common/entities/token-usage.entity';
import { ImplantacaoPayment } from './common/entities/implantacao-payment.entity';
import { PromptTemplate } from './common/entities/prompt-template.entity';
import { Agent } from './common/entities/agent.entity';
import { PromptModule as PromptModuleEntity } from './common/entities/prompt-module.entity';
import { CheckoutSettings } from './common/entities/checkout-settings.entity';
import { BillingEvent } from './common/entities/billing-event.entity';
import { MediaSendError } from './common/entities/media-send-error.entity';
import { OnboardingSettings } from './common/entities/onboarding-settings.entity'
import { ClientExtraCharge } from './common/entities/client-extra-charge.entity';
import { ToolExpense } from './common/entities/tool-expense.entity';
import { OnboardingForm } from './common/entities/onboarding-form.entity';
import { ClientForm } from './common/entities/client-form.entity';
import { AgendaProfessional } from './common/entities/agenda-professional.entity';
import { AgendaServiceEntity } from './common/entities/agenda-service.entity';
import { AgendaProfessionalService } from './common/entities/agenda-professional-service.entity';
import { GeneratedPrompt } from './common/entities/generated-prompt.entity';
import { FinanceiroWhatsappMessage } from './common/entities/financeiro-whatsapp-message.entity';
import { GroupMessage } from './common/entities/group-message.entity';
import { GroupDailyReport } from './common/entities/group-daily-report.entity';
import { GroupMonitorSettings } from './common/entities/group-monitor-settings.entity';
import { TenantSchedule } from './common/entities/tenant-schedule.entity';
import { ScheduleBlock } from './common/entities/schedule-block.entity';
import { InitialSchema1780170753448 } from './migrations/1780170753448-InitialSchema';
import { CreateOnboardingForms1785800000000 } from './migrations/1785800000000-CreateOnboardingForms';
import { CreateGeneratedPrompts1785900000000 } from './migrations/1785900000000-CreateGeneratedPrompts';
import { CreateFinanceiroWhatsappMessages1786000000000 } from './migrations/1786000000000-CreateFinanceiroWhatsappMessages';
import { CreateMediaSendErrors1786700000000 } from './migrations/1786700000000-CreateMediaSendErrors';
import { CreateOnboardingSettings1786800000000 } from './migrations/1786800000000-CreateOnboardingSettings';
import { AddClientOriginAndImplantacaoAmount1786900000000 } from './migrations/1786900000000-AddClientOriginAndImplantacaoAmount';
import { AddClientTestChurnAndExtraCharges1787000000000 } from './migrations/1787000000000-AddClientTestChurnAndExtraCharges';
import { CreateToolExpenses1787100000000 } from './migrations/1787100000000-CreateToolExpenses';
import { CreateGroupMessages1787200000000 } from './migrations/1787200000000-CreateGroupMessages';
import { CreateGroupDailyReports1787300000000 } from './migrations/1787300000000-CreateGroupDailyReports';
import { CreateGroupMonitorSettings1787400000000 } from './migrations/1787400000000-CreateGroupMonitorSettings';
import { AddAwaitingClientResponseToGroupDailyReports1787500000000 } from './migrations/1787500000000-AddAwaitingClientResponseToGroupDailyReports';
import { AddPdfReportGroupJidToGroupMonitorSettings1787600000000 } from './migrations/1787600000000-AddPdfReportGroupJidToGroupMonitorSettings';
import { CreateTenantSchedule1787700000000 } from './migrations/1787700000000-CreateTenantSchedule';
import { AddArchivedAtToWhatsappConfig1787800000000 } from './migrations/1787800000000-AddArchivedAtToWhatsappConfig';
import { AddBubbleModeToWhatsappConfig1787900000000 } from './migrations/1787900000000-AddBubbleModeToWhatsappConfig';
import { CreateClientForms1788000000000 } from './migrations/1788000000000-CreateClientForms';
import { CreateAgendaPro1788100000000 } from './migrations/1788100000000-CreateAgendaPro';
import { AddPriceConfigSizeProducts1788200000000 } from './migrations/1788200000000-AddPriceConfigSizeProducts';
import { AddTestOnlyPhoneToWhatsappConfig1788300000000 } from './migrations/1788300000000-AddTestOnlyPhoneToWhatsappConfig';
import { AddLeadForeignKeyIndexes1788400000000 } from './migrations/1788400000000-AddLeadForeignKeyIndexes';
import { AddConversationLastReadAt1788500000000 } from './migrations/1788500000000-AddConversationLastReadAt';
import { AddAutoFollowupActiveSince1788600000000 } from './migrations/1788600000000-AddAutoFollowupActiveSince';
import { TenantConstraints1780170997907 } from './migrations/1780170997907-TenantConstraints';
import { ClientManagement1780184764189 } from './migrations/1780184764189-ClientManagement';
import { AddBillingDay1780200000000 } from './migrations/1780200000000-AddBillingDay';
import { AddStripePaymentFields1780210000000 } from './migrations/1780210000000-AddStripePaymentFields';
import { CreateFollowups1780300000000 } from './migrations/1780300000000-CreateFollowups';
import { CreateTokenUsage1780400000000 } from './migrations/1780400000000-CreateTokenUsage';
import { CreateImplantacaoPayments1780500000000 } from './migrations/1780500000000-CreateImplantacaoPayments';
import { AddMediaCaption1780600000000 } from './migrations/1780600000000-AddMediaCaption';
import { AddAutoFollowup1780700000000 } from './migrations/1780700000000-AddAutoFollowup';
import { AddAppointmentReminder1780800000000 } from './migrations/1780800000000-AddAppointmentReminder';
import { AddMediaLimitPerDay1780900000000 } from './migrations/1780900000000-AddMediaLimitPerDay';
import { CreatePromptTemplates1781000000000 } from './migrations/1781000000000-CreatePromptTemplates';
import { CreateAgents1781100000000 } from './migrations/1781100000000-CreateAgents';
import { AddMultiAgentEnabled1781200000000 } from './migrations/1781200000000-AddMultiAgentEnabled';
import { AddLeadCurrentAgent1781300000000 } from './migrations/1781300000000-AddLeadCurrentAgent';
import { AddDeactivationKeyword1782917553913 } from './migrations/1782917553913-AddDeactivationKeyword';
import { AddActivationKeyword1783278000312 } from './migrations/1783278000312-AddActivationKeyword';
import { AddFollowupLimitPerDay1782932396574 } from './migrations/1782932396574-AddFollowupLimitPerDay';
import { AddAgentCapabilities1783000000000 } from './migrations/1783000000000-AddAgentCapabilities';
import { AddAgentCanvasPosition1784000000000 } from './migrations/1784000000000-AddAgentCanvasPosition';
import { AddTokenUsageEngine1784100000000 } from './migrations/1784100000000-AddTokenUsageEngine';
import { AddPromptModules1784200000000 } from './migrations/1784200000000-AddPromptModules';
import { AddPromptModuleMediaCatalog1784300000000 } from './migrations/1784300000000-AddPromptModuleMediaCatalog';
import { AddPromptModuleDateTable1784400000000 } from './migrations/1784400000000-AddPromptModuleDateTable';
import { CreateCheckoutSettings1784700000000 } from './migrations/1784700000000-CreateCheckoutSettings';
import { AddPlanoEnabled1784800000000 } from './migrations/1784800000000-AddPlanoEnabled';
// Estas 17 já rodaram em produção via CLI (npm run migration:run), mas nunca tinham
// sido registradas aqui no array de boot — um deploy do zero ficaria sem esse schema.
// Idempotente: TypeORM pula qualquer uma já marcada como aplicada.
import { AddPlanValue1784557763106 } from './migrations/1784557763106-AddPlanValue';
import { AddLastPixTxid1784561485405 } from './migrations/1784561485405-AddLastPixTxid';
import { CreateBillingEvents1784567469499 } from './migrations/1784567469499-CreateBillingEvents';
import { BillingEventsNullableTenant1784573592794 } from './migrations/1784573592794-BillingEventsNullableTenant';
import { AddFollowupCadence1784775618371 } from './migrations/1784775618371-AddFollowupCadence';
import { AddImplantacaoEmail1784900000000 } from './migrations/1784900000000-AddImplantacaoEmail';
import { IncreaseMediaLimitTo1001785000000 } from './migrations/1785000000000-IncreaseMediaLimitTo100';
import { AddMessageMediaUrl1785100000000 } from './migrations/1785100000000-AddMessageMediaUrl';
import { AddNotificationPhone1785300000000 } from './migrations/1785300000000-AddNotificationPhone';
import { AddAutoFollowupEnabled1785788276436 } from './migrations/1785788276436-AddAutoFollowupEnabled';
import { AddLastPixQrCodeAndCode1786000000000 } from './migrations/1786000000000-AddLastPixQrCodeAndCode';
import { AddLastPixValue1786100000000 } from './migrations/1786100000000-AddLastPixValue';
import { ChangeLastPixSentAtToTimestamp1786200000000 } from './migrations/1786200000000-ChangeLastPixSentAtToTimestamp';
import { AddSchedulingHandoffEnabled1786300000000 } from './migrations/1786300000000-AddSchedulingHandoffEnabled';
import { CreatePriceConfigs1786400000000 } from './migrations/1786400000000-CreatePriceConfigs';
import { AddLeadAvatarUrl1786500000000 } from './migrations/1786500000000-AddLeadAvatarUrl';
import { AddAppointmentReminderHoursBefore1786600000000 } from './migrations/1786600000000-AddAppointmentReminderHoursBefore';
import { EvolutionModule } from './evolution/evolution.module';
import { LeadsModule } from './leads/leads.module';
import { CalendarModule } from './calendar/calendar.module';
import { BulkMessageModule } from './bulk-message/bulk-message.module';
import { MediaModule } from './media/media.module';
import { AppointmentsModule } from './appointments/appointments.module';
import { AuthModule } from './auth/auth.module';
import { BillingModule } from './billing/billing.module';
import { PaymentsModule } from './payments/payments.module';
import { OnboardingModule } from './onboarding/onboarding.module';
import { FollowupModule } from './followup/followup.module';
import { TemplatesModule } from './templates/templates.module';
import { AgentsModule } from './agents/agents.module';
import { PromptModulesModule } from './prompt-modules/prompt-modules.module';
import { FormsModule } from './forms/forms.module';
import { PromptDraftsModule } from './prompt-drafts/prompt-drafts.module';
import { QueueModule } from './queue/queue.module';
import { FinanceiroWhatsappModule } from './financeiro-whatsapp/financeiro-whatsapp.module';
import { GroupMonitorModule } from './group-monitor/group-monitor.module';
import { SalesReportModule } from './sales-report/sales-report.module';
import { SalesReport } from './common/entities/sales-report.entity';
import { CreateSalesReports1788700000000 } from './migrations/1788700000000-CreateSalesReports';
import { AddReplyDelaySeconds1788800000000 } from './migrations/1788800000000-AddReplyDelaySeconds';
import { CreateTrinksIntegration1788900000000 } from './migrations/1788900000000-CreateTrinksIntegration';
import { AgendaIntegration } from './common/entities/agenda-integration.entity';
import { TrafficReportModule } from './traffic-report/traffic-report.module';
import { TrafficReportClient } from './common/entities/traffic-report-client.entity';
import { TrafficReport } from './common/entities/traffic-report.entity';
import { CreateTrafficReports1789000000000 } from './migrations/1789000000000-CreateTrafficReports';
import { InstagramModule } from './instagram/instagram.module';
import { InstagramAccount } from './common/entities/instagram-account.entity';
import { InstagramAutomation } from './common/entities/instagram-automation.entity';
import { InstagramEvent } from './common/entities/instagram-event.entity';
import { CreateInstagramAutomation1789100000000 } from './migrations/1789100000000-CreateInstagramAutomation';
import { SalesPrompt } from './common/entities/sales-prompt.entity';
import { CreateSalesPrompts1789400000000 } from './migrations/1789400000000-CreateSalesPrompts';
import { GroupMessagesTrafficGroups1789500000000 } from './migrations/1789500000000-GroupMessagesTrafficGroups';
import { AddTrafficClientToWhatsappConfig1789600000000 } from './migrations/1789600000000-AddTrafficClientToWhatsappConfig';
import { AddNonNaturalNotificationPhone1789700000000 } from './migrations/1789700000000-AddNonNaturalNotificationPhone';
import { CreateSalesMonitor1789800000000 } from './migrations/1789800000000-CreateSalesMonitor';
import { SalesMonitorModule } from './sales-monitor/sales-monitor.module';
import { SalesPromptModule } from './sales-prompt/sales-prompt.module';
import { TenantScheduleModule } from './schedule/schedule.module';
import { AgendaModule } from './agenda/agenda.module';
import { PricingModule } from './pricing/pricing.module';

@Module({
  imports: [
    // ENV_FILE permite trocar o arquivo de ambiente (ex: .env.development no dev isolado).
    ConfigModule.forRoot({ isGlobal: true, envFilePath: process.env.ENV_FILE || '.env' }),
    // Registrado UMA única vez aqui — nunca repetir ScheduleModule.forRoot() em
    // outro módulo. Chamar mais de uma vez faz o Nest rodar o bootstrap do
    // agendador 2x, duplicando TODO @Cron() do app (ex: cobrança e follow-up
    // disparando 2x por dia — bug real encontrado em 2026-08-03).
    ScheduleModule.forRoot(),
    // Conexão Redis/BullMQ compartilhada (@Global) — mesma regra do ScheduleModule:
    // registrada só aqui, os módulos de domínio apenas declaram suas filas.
    QueueModule,
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url: config.get('SUPABASE_DATABASE_URL'),
        // Postgres local (dev) não usa SSL; Supabase (prod) exige. Controlado por DATABASE_SSL.
        ssl: config.get('DATABASE_SSL') === 'false' ? false : { rejectUnauthorized: false },
        entities: [Lead, Conversation, Message, LeadStageHistory, Campaign, WhatsappConfig, MediaFile, Appointment, DeletedLead, User, Followup, TokenUsage, ImplantacaoPayment, PromptTemplate, Agent, PromptModuleEntity, CheckoutSettings, BillingEvent, OnboardingForm, GeneratedPrompt, PriceConfig, FinanceiroWhatsappMessage, MediaSendError, OnboardingSettings, ClientExtraCharge, ToolExpense, GroupMessage, GroupDailyReport, GroupMonitorSettings, TenantSchedule, ScheduleBlock, ClientForm, AgendaProfessional, AgendaServiceEntity, AgendaProfessionalService, SalesReport, AgendaIntegration, TrafficReportClient, TrafficReport, InstagramAccount, InstagramAutomation, InstagramEvent, SalesPrompt],
        // Schema controlado por migrations (item C). NUNCA reativar em produção.
        synchronize: false,
        // Roda migrations pendentes no boot (antes de atender requisições).
        // Classes importadas (não glob) p/ funcionar tanto em ts-node quanto compilado.
        migrations: [InitialSchema1780170753448, TenantConstraints1780170997907, ClientManagement1780184764189, AddBillingDay1780200000000, AddStripePaymentFields1780210000000, CreateFollowups1780300000000, CreateTokenUsage1780400000000, CreateImplantacaoPayments1780500000000, AddMediaCaption1780600000000, AddAutoFollowup1780700000000, AddAppointmentReminder1780800000000, AddMediaLimitPerDay1780900000000, CreatePromptTemplates1781000000000, CreateAgents1781100000000, AddMultiAgentEnabled1781200000000, AddLeadCurrentAgent1781300000000, AddDeactivationKeyword1782917553913, AddFollowupLimitPerDay1782932396574, AddAgentCapabilities1783000000000, AddAgentCanvasPosition1784000000000, AddActivationKeyword1783278000312, AddTokenUsageEngine1784100000000, AddPromptModules1784200000000, AddPromptModuleMediaCatalog1784300000000, AddPromptModuleDateTable1784400000000, CreateCheckoutSettings1784700000000, AddPlanoEnabled1784800000000, CreateOnboardingForms1785800000000, CreateGeneratedPrompts1785900000000, CreateFinanceiroWhatsappMessages1786000000000, AddPlanValue1784557763106, AddLastPixTxid1784561485405, CreateBillingEvents1784567469499, BillingEventsNullableTenant1784573592794, AddFollowupCadence1784775618371, AddImplantacaoEmail1784900000000, IncreaseMediaLimitTo1001785000000, AddMessageMediaUrl1785100000000, AddNotificationPhone1785300000000, AddAutoFollowupEnabled1785788276436, AddLastPixQrCodeAndCode1786000000000, AddLastPixValue1786100000000, ChangeLastPixSentAtToTimestamp1786200000000, AddSchedulingHandoffEnabled1786300000000, CreatePriceConfigs1786400000000, AddLeadAvatarUrl1786500000000, AddAppointmentReminderHoursBefore1786600000000, CreateMediaSendErrors1786700000000, CreateOnboardingSettings1786800000000, AddClientOriginAndImplantacaoAmount1786900000000, AddClientTestChurnAndExtraCharges1787000000000, CreateToolExpenses1787100000000, CreateGroupMessages1787200000000, CreateGroupDailyReports1787300000000, CreateGroupMonitorSettings1787400000000, AddAwaitingClientResponseToGroupDailyReports1787500000000, AddPdfReportGroupJidToGroupMonitorSettings1787600000000, CreateTenantSchedule1787700000000, AddArchivedAtToWhatsappConfig1787800000000, AddBubbleModeToWhatsappConfig1787900000000, CreateClientForms1788000000000, CreateAgendaPro1788100000000, AddPriceConfigSizeProducts1788200000000, AddTestOnlyPhoneToWhatsappConfig1788300000000, AddLeadForeignKeyIndexes1788400000000, AddConversationLastReadAt1788500000000, AddAutoFollowupActiveSince1788600000000, CreateSalesReports1788700000000, AddReplyDelaySeconds1788800000000, CreateTrinksIntegration1788900000000, CreateTrafficReports1789000000000, CreateInstagramAutomation1789100000000, CreateSalesPrompts1789400000000, GroupMessagesTrafficGroups1789500000000, AddTrafficClientToWhatsappConfig1789600000000, AddNonNaturalNotificationPhone1789700000000, CreateSalesMonitor1789800000000],
        migrationsRun: true,
        logging: false,
      }),
    }),
    AuthModule,
    PaymentsModule,
    OnboardingModule,
    BillingModule,
    FormsModule,
    PromptDraftsModule,
    EvolutionModule,
    LeadsModule,
    CalendarModule,
    BulkMessageModule,
    MediaModule,
    AppointmentsModule,
    FollowupModule,
    TemplatesModule,
    AgentsModule,
    PromptModulesModule,
    FinanceiroWhatsappModule,
    TenantScheduleModule,
    AgendaModule,
    PricingModule,
    SalesReportModule,
    TrafficReportModule,
    InstagramModule,
    SalesPromptModule,
    SalesMonitorModule,
  ],
})
export class AppModule {}

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { WhatsappConfig } from '../common/entities/whatsapp-config.entity';
import { UazapiProvider } from './providers/uazapi.provider';
import { resolveReminderHours } from '../appointments/reminder-gate';
import { followupTriggers } from '../common/followup-triggers';
import { canAiWriteFollowup } from '../followup/ai-followup';
import { sanitizeReplyDelay, setReplyDelay } from './reply-delay';

@Injectable()
export class WhatsappConfigService implements OnModuleInit {
  private readonly logger = new Logger(WhatsappConfigService.name);

  constructor(
    @InjectRepository(WhatsappConfig)
    private readonly repo: Repository<WhatsappConfig>,
    private readonly uazapi: UazapiProvider,
    private readonly config: ConfigService,
  ) {}

  // Carrega o tempo de resposta de cada cliente na subida: a fila de mensagens lê de memória.
  async onModuleInit(): Promise<void> {
    try {
      const rows = await this.repo.find({ select: ['id', 'replyDelaySeconds'] });
      for (const r of rows) if (r.replyDelaySeconds != null) setReplyDelay(r.id, r.replyDelaySeconds);
    } catch (err: any) {
      this.logger.warn(`Não carregou o tempo de resposta por cliente (usa os padrões): ${err.message}`);
    }
  }

  async get(): Promise<WhatsappConfig | null> {
    const configs = await this.repo.find({ order: { createdAt: 'DESC' } });
    return configs[0] ?? null;
  }

  // Multi-tenant: tenantId === whatsapp_config.id
  async getByTenant(tenantId: string): Promise<WhatsappConfig | null> {
    if (!tenantId) return null;
    return this.repo.findOne({ where: { id: tenantId } });
  }

  async getTokenByTenant(tenantId: string): Promise<string> {
    const record = await this.getByTenant(tenantId);
    return record?.instanceToken || this.config.get('UAZAPI_TOKEN') || '';
  }

  async listAll(): Promise<WhatsappConfig[]> {
    return this.repo.find({ order: { createdAt: 'DESC' } });
  }

  // Lista do admin: só as colunas da tabela de clientes — sem prompts e QR do PIX,
  // que somam centenas de KB e deixavam a tela lenta.
  async listForAdmin(): Promise<WhatsappConfig[]> {
    return this.repo.find({
      select: {
        id: true, displayName: true, profileName: true, phone: true, connected: true, isActive: true,
        nextPaymentDate: true, billingDay: true, billingPhone: true, agentType: true, paymentMethod: true,
        planStatus: true, planValue: true, createdAt: true, isTest: true, bubbleMode: true, trafficClient: true, testOnlyPhone: true,
        churnedAt: true, churnReason: true, archivedAt: true,
      },
      order: { createdAt: 'DESC' },
    });
  }

  // Cria um tenant NOVO (linha nova em whatsapp_config). NÃO reusa o existente.
  // A instância uazapi é conectada depois, pelo próprio tenant (tela de Settings).
  async createTenant(displayName: string, agentType = 'megahair'): Promise<WhatsappConfig> {
    const record = this.repo.create({
      displayName,
      profileName: displayName,
      agentType,
      isActive: true,
      connected: false,
    });
    return this.repo.save(record);
  }

  async setActive(tenantId: string, isActive: boolean): Promise<WhatsappConfig | null> {
    const record = await this.getByTenant(tenantId);
    if (!record) return null;
    record.isActive = isActive;
    return this.repo.save(record);
  }

  // Admin remove manualmente a tag "PIX em atraso" (ex: cliente pagou por fora / erro no gateway)
  // Confirmação manual de pagamento (botão no Admin). Além de tirar o atraso, avança o
  // vencimento: antes ficava parado e o selo seguia "atrasado" mesmo com a mensalidade paga
  // (bug real DALU 20/11 e Multifesta 23/11/2026, vencimento 19/11 continuava valendo).
  async clearPastDue(tenantId: string): Promise<WhatsappConfig | null> {
    const record = await this.getByTenant(tenantId);
    if (!record) return null;
    record.planStatus = 'active';
    const next = nextDueAfterManualPayment(record.nextPaymentDate as any, record.billingDay, brToday());
    if (next) record.nextPaymentDate = next as any; // 'YYYY-MM-DD' (coluna date) — sem passar por Date/fuso
    return this.repo.save(record);
  }

  async updateBilling(tenantId: string, fields: { nextPaymentDate?: string | null; billingPhone?: string | null; billingDay?: number | null; planValue?: number | null }): Promise<WhatsappConfig | null> {
    const record = await this.getByTenant(tenantId);
    if (!record) return null;
    if ('nextPaymentDate' in fields) record.nextPaymentDate = fields.nextPaymentDate ? new Date(fields.nextPaymentDate) : null;
    if ('billingPhone' in fields) record.billingPhone = fields.billingPhone ?? null;
    if ('billingDay' in fields) record.billingDay = fields.billingDay ?? null;
    if ('planValue' in fields) record.planValue = fields.planValue != null ? String(fields.planValue) : null;
    return this.repo.save(record);
  }

  // Conta de teste do time / lead que nunca pagou — some da tela Financeiro.
  async setTestFlag(tenantId: string, isTest: boolean): Promise<WhatsappConfig | null> {
    const record = await this.getByTenant(tenantId);
    if (!record) return null;
    record.isTest = isTest;
    return this.repo.save(record);
  }

  async setBubbleMode(tenantId: string, bubbleMode: boolean): Promise<WhatsappConfig | null> {
    const record = await this.getByTenant(tenantId);
    if (!record) return null;
    record.bubbleMode = bubbleMode;
    return this.repo.save(record);
  }

  async setTrafficClient(tenantId: string, trafficClient: boolean): Promise<WhatsappConfig | null> {
    const record = await this.getByTenant(tenantId);
    if (!record) return null;
    record.trafficClient = trafficClient;
    return this.repo.save(record);
  }

  // Modo teste da IA: só responde a este número. null/vazio desliga.
  async setTestOnlyPhone(tenantId: string, phone: string | null): Promise<WhatsappConfig | null> {
    const record = await this.getByTenant(tenantId);
    if (!record) return null;
    record.testOnlyPhone = phone;
    return this.repo.save(record);
  }

  // Churn manual — pagou ao menos 1 vez, mas saiu. Prioridade sobre plan_status/is_active
  // na hora de classificar o cliente na tela Financeiro (ver admin.controller.ts).
  async setChurn(tenantId: string, churned: boolean, reason?: string | null): Promise<WhatsappConfig | null> {
    const record = await this.getByTenant(tenantId);
    if (!record) return null;
    record.churnedAt = churned ? new Date() : null;
    record.churnReason = churned ? (reason?.trim() || null) : null;
    return this.repo.save(record);
  }

  // Arquiva clientes em lote: marca archivedAt E suspende a conta (isActive=false), o que já corta
  // login, resposta da IA, lembrete de cobrança e monitor de conexão. O resto (polling de PIX,
  // follow-ups, lembretes de consulta, relatório do grupo) filtra por archivedAt. Idempotente:
  // cliente já arquivado mantém a data original. Devolve só os que mudaram de fato.
  async archive(tenantIds: string[]): Promise<WhatsappConfig[]> {
    const records = await this.repo.find({ where: { id: In(tenantIds), archivedAt: IsNull() } });
    const now = new Date();
    for (const r of records) {
      r.archivedAt = now;
      r.isActive = false;
    }
    return records.length ? this.repo.save(records) : [];
  }

  // Volta pra lista principal, mas continua suspenso: reativar é decisão do admin (botão normal).
  async unarchive(tenantIds: string[]): Promise<WhatsappConfig[]> {
    const records = await this.repo.find({ where: { id: In(tenantIds), archivedAt: Not(IsNull()) } });
    for (const r of records) r.archivedAt = null;
    return records.length ? this.repo.save(records) : [];
  }

  async getActiveToken(): Promise<string> {
    const record = await this.get();
    return record?.instanceToken || this.config.get('UAZAPI_TOKEN') || '';
  }

  // tenantId: quando informado, cria a instância uazapi PARA aquele tenant específico
  // (salva o token na linha dele + webhook /webhooks/uazapi/{tenantId}). Sem tenantId,
  // mantém o comportamento legado (reusa a config mais recente).
  async createNewInstance(name: string, adminField01?: string, adminField02?: string, tenantId?: string): Promise<WhatsappConfig> {
    const result = await this.uazapi.createInstance(name, adminField01, adminField02);

    const instance = result?.instance ?? {};
    const instanceToken = instance.token ?? result?.token;

    if (!instanceToken) {
      throw new Error('uazapi não retornou token da nova instância');
    }

    // Tenant alvo: a linha específica do cliente (multi-tenant) ou a mais recente (legado).
    let record = tenantId ? await this.getByTenant(tenantId) : await this.get();
    if (!record) {
      record = this.repo.create();
    }
    record.instanceToken = instanceToken;
    record.profileName = instance.name ?? name;
    record.profilePicUrl = instance.profilePicUrl ?? null;
    record.connected = false;
    // Salva primeiro para obter o id (= tenantId) antes de montar a URL do webhook.
    record = await this.repo.save(record);

    // Webhook por tenant (Opção A): a URL carrega o tenantId.
    const serverUrl = this.config.get('SERVER_URL') ?? 'http://localhost:3000';
    const webhookUrl = `${serverUrl}/webhooks/uazapi/${record.id}`;

    let webhookConfigured = false;
    try {
      await this.uazapi.configureWebhook(webhookUrl, instanceToken);
      webhookConfigured = true;
      this.logger.log(`Webhook configurado para nova instância "${name}": ${webhookUrl}`);
    } catch (err) {
      this.logger.error(`Erro ao configurar webhook da nova instância "${name}": ${err.message}`);
    }

    record.webhookConfigured = webhookConfigured;
    record.webhookUrl = webhookUrl;
    return this.repo.save(record);
  }

  async setupAfterConnect(tenantId?: string): Promise<WhatsappConfig> {
    // 1. Identifica a instância: tenant específico (multi-tenant) ou mais recente (legado)
    let record = tenantId ? await this.getByTenant(tenantId) : await this.get();
    const token = record?.instanceToken;

    // 2. Busca dados atuais da instância usando o token dela
    const statusData = await this.uazapi.getInstanceStatus(token);
    const instance = statusData?.instance;

    const instanceToken = instance?.token ?? token ?? this.config.get('UAZAPI_TOKEN');
    const profileName = instance?.profileName ?? null;
    const phone = statusData?.status?.jid?.replace('@s.whatsapp.net', '').replace(/:\d+$/, '') ?? null;
    const profilePicUrl = instance?.profilePicUrl ?? null;

    // 3. Salva/atualiza config no banco — primeiro para garantir o id (= tenantId)
    if (!record) {
      record = this.repo.create();
    }
    record.instanceToken = instanceToken;
    record.profileName = profileName;
    record.phone = phone;
    record.profilePicUrl = profilePicUrl;
    record.connected = true;
    record = await this.repo.save(record);

    // 4. Webhook por tenant (Opção A): URL carrega o tenantId (= record.id)
    const serverUrl = this.config.get('SERVER_URL') ?? 'http://localhost:3000';
    const webhookUrl = `${serverUrl}/webhooks/uazapi/${record.id}`;
    const autoConfigureWebhook = this.config.get('WEBHOOK_AUTO_CONFIGURE') !== 'false';

    let webhookConfigured = record.webhookConfigured ?? false;
    // Reconfigura se ainda não configurado OU se a URL salva não tem o tenantId (legado).
    if (autoConfigureWebhook && (!webhookConfigured || record.webhookUrl !== webhookUrl)) {
      try {
        await this.uazapi.configureWebhook(webhookUrl, instanceToken);
        webhookConfigured = true;
        this.logger.log(`Webhook configurado: ${webhookUrl}`);
      } catch (err) {
        this.logger.error(`Erro ao configurar webhook: ${err.message}`);
      }
    }

    record.webhookConfigured = webhookConfigured;
    record.webhookUrl = webhookUrl;
    return this.repo.save(record);
  }

  async markDisconnected(tenantId?: string): Promise<void> {
    const record = tenantId ? await this.getByTenant(tenantId) : await this.get();
    if (record) {
      record.connected = false;
      await this.repo.save(record);
    }
  }

  // Atualiza só a flag `connected` — usado pelo webhook de conexão (evento em tempo real)
  // e pelo cron de fallback (ConnectionMonitorService), sem mexer em mais nada do registro.
  async setConnected(tenantId: string, connected: boolean): Promise<WhatsappConfig | null> {
    const record = await this.getByTenant(tenantId);
    if (!record || record.connected === connected) return record;
    record.connected = connected;
    return this.repo.save(record);
  }

  async updateConfig(
    fields: {
      customPromptMegaHair?: string | null;
      autoFollowupConfig?: Record<string, { enabled?: boolean; idleMinutes?: number; message?: string; days?: number; unit?: string; aiWrite?: boolean }> | null;
      autoFollowupEnabled?: boolean;
      appointmentReminder?: { enabled?: boolean; message?: string; hoursBefore?: number } | null;
      multiAgentEnabled?: boolean;
      deactivationKeyword?: string | null;
      activationKeyword?: string | null;
      promptEngine?: string;
      notificationPhone?: string | null;
      nonNaturalNotificationPhone?: string | null;
      schedulingHandoffEnabled?: boolean;
      followupLimitPerDay?: number;
      replyDelaySeconds?: number | null;
    },
    tenantId?: string,
  ): Promise<WhatsappConfig> {
    let record = tenantId ? await this.getByTenant(tenantId) : await this.get();
    if (!record) record = this.repo.create();
    if ('customPromptMegaHair' in fields) record.customPromptMegaHair = fields.customPromptMegaHair ?? null;
    if ('autoFollowupConfig' in fields) {
      record.autoFollowupConfig = this.sanitizeAutoFollowup(fields.autoFollowupConfig, record.autoFollowupConfig, record.id ?? tenantId);
    }
    if ('autoFollowupEnabled' in fields) {
      const next = !!fields.autoFollowupEnabled;
      // Religar a chave-mestra reinicia o corte de todas as raias ligadas: quem parou
      // enquanto estava desligado não recebe nada ao religar.
      if (next && record.autoFollowupEnabled === false && record.autoFollowupConfig) {
        const now = new Date().toISOString();
        record.autoFollowupConfig = Object.fromEntries(
          Object.entries(record.autoFollowupConfig).map(([k, r]) => [k, r.enabled ? { ...r, activeSince: now } : r]),
        );
      }
      record.autoFollowupEnabled = next;
    }
    if ('followupLimitPerDay' in fields) record.followupLimitPerDay = this.sanitizeFollowupLimit(fields.followupLimitPerDay);
    if ('appointmentReminder' in fields) record.appointmentReminder = this.sanitizeAppointmentReminder(fields.appointmentReminder);
    if ('multiAgentEnabled' in fields) record.multiAgentEnabled = !!fields.multiAgentEnabled;
    if ('deactivationKeyword' in fields) record.deactivationKeyword = this.sanitizeKeyword(fields.deactivationKeyword, 'opa');
    if ('activationKeyword' in fields) record.activationKeyword = this.sanitizeKeyword(fields.activationKeyword, 'volta');
    if ('promptEngine' in fields && (fields.promptEngine === 'legacy' || fields.promptEngine === 'dynamic_modules')) {
      record.promptEngine = fields.promptEngine;
    }
    if ('notificationPhone' in fields) record.notificationPhone = fields.notificationPhone?.trim() || null;
    if ('nonNaturalNotificationPhone' in fields) record.nonNaturalNotificationPhone = fields.nonNaturalNotificationPhone?.trim() || null;
    if ('schedulingHandoffEnabled' in fields) record.schedulingHandoffEnabled = !!fields.schedulingHandoffEnabled;
    if ('replyDelaySeconds' in fields) record.replyDelaySeconds = sanitizeReplyDelay(fields.replyDelaySeconds);
    const saved = await this.repo.save(record);
    if ('replyDelaySeconds' in fields) setReplyDelay(saved.id, saved.replyDelaySeconds);
    // Regras de Alertas mudaram → enfileira os leads/agendamentos que já se encaixam.
    if ('autoFollowupConfig' in fields || 'autoFollowupEnabled' in fields || 'appointmentReminder' in fields || 'followupLimitPerDay' in fields) {
      followupTriggers.emit({ kind: 'config', tenantId: saved.id });
    }
    return saved;
  }

  private sanitizeKeyword(raw: string | null | undefined, fallback: string): string {
    const trimmed = String(raw ?? '').trim().slice(0, 40);
    return trimmed || fallback;
  }

  // `hoursBefore`: antecedência do lembrete em horas. Clamp 1..168 (7 dias); valor
  // ausente/inválido cai em 24 — a antecedência que os tenants já tinham antes de o
  // campo existir, então config antiga continua se comportando igual.
  // `enabled` só vale com mensagem preenchida: sem texto o lembrete nunca sai, e
  // gravar enabled=true com texto vazio deixaria a UI mentindo pro cliente.
  private sanitizeAppointmentReminder(
    raw: { enabled?: boolean; message?: string; hoursBefore?: number } | null | undefined,
  ): WhatsappConfig['appointmentReminder'] {
    if (!raw || typeof raw !== 'object') return null;
    const message = String(raw.message ?? '').slice(0, 1000);
    return { enabled: !!raw.enabled && !!message.trim(), message, hoursBefore: resolveReminderHours(raw.hoursBefore) };
  }

  // Teto diário de follow-ups por número (anti-bloqueio), escolhido pela própria cliente.
  // 1..100; inválido cai no padrão de 40.
  private sanitizeFollowupLimit(raw: unknown): number {
    const n = Math.round(Number(raw));
    if (!Number.isFinite(n) || n < 1) return 40;
    return Math.min(n, 100);
  }

  // Aceita apenas as 3 raias conhecidas; força tipos e limites seguros.
  // `activeSince` é do backend: mantém o da raia que já estava ligada, carimba "agora"
  // na que acabou de ligar e some da desligada. O que vier do cliente é ignorado.
  private sanitizeAutoFollowup(
    raw: Record<string, { enabled?: boolean; idleMinutes?: number; message?: string; days?: number; unit?: string; aiWrite?: boolean }> | null | undefined,
    previous?: WhatsappConfig['autoFollowupConfig'],
    tenantId?: string,
  ): WhatsappConfig['autoFollowupConfig'] {
    // "IA escreve pelo contexto": só grava para quem tem a opção liberada (ai-followup.ts).
    const aiAllowed = !!tenantId && canAiWriteFollowup(tenantId);
    if (!raw || typeof raw !== 'object') return null;
    const STAGES = ['novo_lead', 'lead_frio', 'lead_quente'];
    const now = new Date().toISOString();
    const clean: NonNullable<WhatsappConfig['autoFollowupConfig']> = {};
    for (const stage of STAGES) {
      const cfg = raw[stage];
      if (!cfg || typeof cfg !== 'object') continue;
      const idleMinutes = Math.max(1, Math.floor(Number(cfg.idleMinutes) || 0));
      const message = String(cfg.message ?? '').slice(0, 1000);
      const enabled = !!cfg.enabled;
      const prev = previous?.[stage];
      const rule: NonNullable<WhatsappConfig['autoFollowupConfig']>[string] = { enabled, idleMinutes, message };
      if (aiAllowed && cfg.aiWrite) rule.aiWrite = true;
      if (enabled) rule.activeSince = prev?.enabled && prev.activeSince ? prev.activeSince : now;
      clean[stage] = rule;
    }
    // Pós-venda: dias (1..730) depois de entrar na raia Vendas; a tela deixa escolher em dias
    // ou meses (1 mês = 30 dias) e manda `days`. idleMinutes fica espelhado só para o formato
    // do jsonb continuar igual ao das outras raias.
    const sale = raw.vendas as { enabled?: boolean; days?: number; unit?: string; message?: string; aiWrite?: boolean } | undefined;
    if (sale && typeof sale === 'object') {
      const days = Math.min(730, Math.max(1, Math.round(Number(sale.days) || 0) || 60));
      const unit: 'dias' | 'meses' = sale.unit === 'meses' ? 'meses' : 'dias';
      const message = String(sale.message ?? '').slice(0, 1000);
      const enabled = !!sale.enabled;
      const prev = previous?.vendas;
      const rule: NonNullable<WhatsappConfig['autoFollowupConfig']>[string] = { enabled, days, unit, idleMinutes: days * 1440, message };
      if (aiAllowed && sale.aiWrite) rule.aiWrite = true;
      if (enabled) rule.activeSince = prev?.enabled && prev.activeSince ? prev.activeSince : now;
      clean.vendas = rule;
    }
    return Object.keys(clean).length > 0 ? clean : null;
  }

  async deleteRecord(tenantId?: string): Promise<void> {
    // Limpa apenas os campos da instância WhatsApp, MANTÉM customPromptSofia,
    // customPromptMegaHair e agentType para que sobrevivam a "Remover conexão".
    const record = tenantId ? await this.getByTenant(tenantId) : await this.get();
    if (record) {
      record.instanceToken = null as any;
      record.profileName = null as any;
      record.phone = null as any;
      record.profilePicUrl = null as any;
      record.connected = false;
      record.webhookConfigured = false;
      record.webhookUrl = null as any;
      await this.repo.save(record);
    }
  }

  async deleteTenant(tenantId: string): Promise<void> {
    await this.repo.delete({ id: tenantId });
  }
}

// Data de hoje no fuso de Brasília ('YYYY-MM-DD').
function brToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
}

// Próximo vencimento depois de um pagamento confirmado à mão. O vencimento atual (vencido,
// de hoje ou dos próximos 7 dias — o lembrete sai 2 dias antes e tem quem pague adiantado)
// é o que foi pago, então anda um mês, mantendo o dia de cobrança (ex.: 19). Vencimento mais
// distante não muda. Trabalha só com 'YYYY-MM-DD' para não depender do fuso do servidor.
export function nextDueAfterManualPayment(current: string | Date | null, billingDay: number | null, today: string): string | null {
  if (!current) return null;
  const cur = typeof current === 'string' ? current.slice(0, 10) : current.toISOString().slice(0, 10);
  let [y, m, d] = cur.split('-').map(Number);
  const anchor = billingDay && billingDay >= 1 && billingDay <= 31 ? billingDay : d;
  const limit = addDays(today, 7);
  if (cur > limit) return null;
  let out = cur;
  while (out <= limit) {
    m += 1;
    if (m > 12) { m = 1; y += 1; }
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    out = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(anchor, last)).padStart(2, '0')}`;
  }
  return out;
}

function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

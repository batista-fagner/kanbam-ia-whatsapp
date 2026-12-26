import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';
import { WhatsappConfig } from '../common/entities/whatsapp-config.entity';
import { OnboardingSettings } from '../common/entities/onboarding-settings.entity';
import { GroupMessage } from '../common/entities/group-message.entity';
import { GroupMonitorSettings } from '../common/entities/group-monitor-settings.entity';
import { AiService } from '../ai/ai.service';
import { AudioService } from '../audio/audio.service';
import { UazapiProvider } from '../evolution/providers/uazapi.provider';

// Grupos de cliente que NÃO usa a IA (só compra tráfego pago / marketing) também são
// escutados, pelo nome do grupo no WhatsApp: "Tráfego pago Beatriz", "Marketing Fulana"…
// Entram em group_messages com tenant_id vazio e group_kind='trafego'.
export function isTrafficGroupName(name: string | null | undefined): boolean {
  const n = String(name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return /trafego\s*pago|marketing/.test(n);
}

// Captura e classifica em tempo real as mensagens dos grupos "Projeto <cliente>" (criados
// por OnboardingService.createProjectGroup) e dos grupos de tráfego pago / marketing, recebidas pelo webhook dedicado da instância
// sender (ver GroupMonitorController). O relatório diário (resumo agregado) é gerado à parte
// por group-monitor-report.service.ts (cron 18h) — este service só grava mensagem por
// mensagem e dispara o alerta de risco imediato.
@Injectable()
export class GroupMonitorService {
  private readonly logger = new Logger(GroupMonitorService.name);

  // Dedup de mensagem duplicada (uazapi reenvia webhook às vezes) — mesmo padrão do
  // EvolutionController, escopado só a este fluxo.
  private readonly processedIds = new Set<string>();

  // Cache de LID→telefone por grupo (confirmado em produção 2026-09-14: em grupos com
  // AddressingMode=lid a uazapi manda "sender" como "<lid>@lid", não o telefone real —
  // precisa resolver via POST /group/info. TTL 10min por groupJid pra não bater na API a
  // cada mensagem, mas ainda pegar gente nova entrando no grupo.
  // A mesma consulta traz o nome do grupo, usado para reconhecer grupo de tráfego/marketing.
  private readonly groupInfoCache = new Map<string, { name: string | null; map: Map<string, string>; expiresAt: number }>();

  constructor(
    @InjectRepository(WhatsappConfig) private readonly configRepo: Repository<WhatsappConfig>,
    @InjectRepository(OnboardingSettings) private readonly onboardingSettingsRepo: Repository<OnboardingSettings>,
    @InjectRepository(GroupMessage) private readonly messageRepo: Repository<GroupMessage>,
    @InjectRepository(GroupMonitorSettings) private readonly settingsRepo: Repository<GroupMonitorSettings>,
    private readonly config: ConfigService,
    private readonly http: HttpService,
    private readonly aiService: AiService,
    private readonly uazapiProvider: UazapiProvider,
    private readonly audioService: AudioService,
  ) {}

  // ───────────────────────── Configuração (linha única) ─────────────────────────

  async getSettings(): Promise<GroupMonitorSettings> {
    let settings = await this.settingsRepo.findOne({ where: { id: 1 } });
    if (!settings) {
      settings = await this.settingsRepo.save(this.settingsRepo.create({ id: 1 }));
    }
    return settings;
  }

  async updateSettings(body: { riskAlertPhone?: string | null; pdfReportGroupJid?: string | null }): Promise<GroupMonitorSettings> {
    const settings = await this.getSettings();
    if (body.riskAlertPhone !== undefined) {
      const digits = (body.riskAlertPhone ?? '').replace(/\D/g, '');
      settings.riskAlertPhone = digits || null;
    }
    if (body.pdfReportGroupJid !== undefined) {
      const jid = (body.pdfReportGroupJid ?? '').trim();
      settings.pdfReportGroupJid = jid || null;
    }
    return this.settingsRepo.save(settings);
  }

  // ───────────────────────── Ingestão de mensagem (webhook) ─────────────────────────

  // Chamado fire-and-forget pelo controller (nunca deve derrubar o webhook).
  async ingestMessage(body: any): Promise<void> {
    const message = body?.message;
    if (!message) return;

    const externalId: string | undefined = message.messageid ?? message.id;
    if (externalId) {
      if (this.processedIds.has(externalId)) return;
      this.processedIds.add(externalId);
      setTimeout(() => this.processedIds.delete(externalId), 5 * 60 * 1000);
    }

    // Nomes de campo palpitados pelo formato já usado no fluxo 1:1 (message.messageid,
    // body.chat.phone) — a uazapi nunca mandou um payload de grupo antes (descartado sem
    // logar). Fallback defensivo; ajustar aqui se o teste real (ver plano, passo 1 da
    // verificação) mostrar nomes diferentes.
    const groupJid: string | undefined =
      message.chatid ?? body?.chat?.id ?? message.chat?.id ?? message.key?.remoteJid;
    if (!groupJid) {
      this.logger.warn('[GROUP-MONITOR] Mensagem de grupo sem groupJid identificável — payload: ' + JSON.stringify(body).slice(0, 500));
      return;
    }

    // "Projeto <cliente>" ligado a um cadastro; senão, só fica se o nome do grupo for de
    // tráfego pago / marketing. Qualquer outro grupo em que o número esteja é ignorado.
    const tenant = await this.configRepo.findOne({ where: { onboardingGroupJid: groupJid } });
    const payloadName: string | null = body?.chat?.name ?? message.groupName ?? null;
    let groupName: string | null = tenant ? payloadName : null;
    if (!tenant) {
      groupName = (await this._groupInfo(groupJid)).name ?? payloadName;
      if (!isTrafficGroupName(groupName)) return;
    }
    const groupKind: GroupMessage['groupKind'] = tenant ? 'projeto' : 'trafego';

    const rawSender: string = message.sender ?? message.participant ?? message.key?.participant ?? '';
    const resolvedSender = await this._resolveSenderPhone(rawSender, groupJid);
    const senderPhone = this._normalizePhone(resolvedSender);
    const senderName: string | null = message.senderName ?? message.pushName ?? null;

    const { messageType, content } = await this._extractContent(message);
    if (content === null) return; // tipo não suportado (reação, sticker sem texto, etc)

    const onboardingSettings = await this.onboardingSettingsRepo.findOne({ where: { id: 1 } });
    const teamPhones = onboardingSettings?.teamPhones ?? [];
    // Grupo de tráfego não tem telefone de cadastro: quem não é da equipe é o lado do cliente.
    const senderRole = tenant
      ? this._resolveSenderRole(senderPhone, tenant.billingPhone, teamPhones)
      : !senderPhone ? 'unknown' : teamPhones.some((p) => this._phonesMatch(p, senderPhone)) ? 'team' : 'client';

    const saved = await this.messageRepo.save(this.messageRepo.create({
      tenantId: tenant?.id ?? null,
      groupJid,
      groupName,
      groupKind,
      senderPhone: senderPhone || null,
      senderName,
      senderRole,
      messageType,
      content,
      externalMessageId: externalId ?? null,
    }));

    const label = tenant ? (tenant.displayName ?? tenant.id) : (groupName ?? groupJid);
    this.logger.log(`[GROUP-MONITOR] Mensagem capturada (${groupKind} ${label}, ${senderRole}, ${messageType}): "${content.slice(0, 80)}"`);

    // Classificação de risco em tempo real — não bloqueia a ingestão, roda em paralelo.
    // Mensagem da própria equipe (ou digitada no celular da empresa) nunca é sinal de risco:
    // sem esse filtro o alerta chegava no celular de quem acabou de escrever.
    if (senderRole === 'team' || message.fromMe === true) return;
    this._classifyAndAlert(label, saved).catch((err) =>
      this.logger.error(`[GROUP-MONITOR] Falha na classificação de risco: ${err.message}`));
  }

  // ───────────────────────── Conversa privada (1:1) com cliente cadastrado ─────────────────────────

  // Cache curto da lista de clientes com telefone cadastrado: o número da empresa recebe
  // conversa privada de todo mundo, então não vale uma consulta ao banco por mensagem.
  private clientPhonesCache: { rows: WhatsappConfig[]; expiresAt: number } | null = null;

  private async _clientsWithPhone(): Promise<WhatsappConfig[]> {
    if (this.clientPhonesCache && this.clientPhonesCache.expiresAt > Date.now()) return this.clientPhonesCache.rows;
    const rows = (await this.configRepo.find()).filter((c) => !!c.billingPhone);
    this.clientPhonesCache = { rows, expiresAt: Date.now() + 60 * 1000 };
    return rows;
  }

  // Captura a conversa PRIVADA no número da empresa (BILLING_SENDER_TOKEN), mas só quando o
  // outro lado é um cliente cadastrado (whatsapp_config.billing_phone). Qualquer outro número
  // (prospecto, conhecido, cobrança) é descartado sem salvar nada. Mesmo contrato do grupo:
  // fire-and-forget, nunca derruba o webhook. Salva em group_messages com group_jid
  // "<telefone do cadastro>@s.whatsapp.net" (privado = jid que não termina em @g.us).
  // Mensagens enviadas pela API (cobrança automática, envios do Grok) ficam de fora — o
  // controller já as descarta; só entram as do cliente e as digitadas no celular da empresa.
  async ingestPrivateMessage(body: any): Promise<void> {
    const message = body?.message;
    if (!message || message.isGroup) return;

    const peerRaw: string = body?.chat?.phone ?? (String(message.chatid ?? '').includes('@lid') ? '' : message.chatid) ?? '';
    const peer = this._normalizePhone(String(peerRaw).split('@')[0]);
    if (!peer) return;

    let clients = (await this._clientsWithPhone()).filter((c) => this._phonesMatch(c.billingPhone as string, peer));
    // Mesmo telefone em mais de um cadastro (ex.: contas de teste): vale o que tem grupo de projeto.
    if (clients.length > 1) clients = clients.filter((c) => !!c.onboardingGroupJid);
    if (clients.length === 0) return;
    if (clients.length > 1) {
      this.logger.warn(`[GROUP-MONITOR] Telefone ${peer} está cadastrado em mais de um cliente — conversa privada ignorada.`);
      return;
    }
    const tenant = clients[0];

    const externalId: string | undefined = message.messageid ?? message.id;
    if (externalId) {
      if (this.processedIds.has(externalId)) return;
      this.processedIds.add(externalId);
      setTimeout(() => this.processedIds.delete(externalId), 5 * 60 * 1000);
    }

    const { messageType, content } = await this._extractContent(message);
    if (content === null) return;

    const fromMe = message.fromMe === true;
    const saved = await this.messageRepo.save(this.messageRepo.create({
      tenantId: tenant.id,
      groupJid: `${this._normalizePhone(tenant.billingPhone as string)}@s.whatsapp.net`,
      groupKind: 'privado',
      senderPhone: fromMe ? null : peer,
      senderName: fromMe ? 'Equipe (celular da empresa)' : (message.senderName ?? message.pushName ?? null),
      senderRole: fromMe ? 'team' : 'client',
      messageType,
      content,
      externalMessageId: externalId ?? null,
    }));

    this.logger.log(`[GROUP-MONITOR] Privado capturado (tenant ${tenant.id}, ${saved.senderRole}, ${messageType}): "${content.slice(0, 80)}"`);

    if (!fromMe) {
      this._classifyAndAlert(tenant.displayName ?? tenant.id, saved).catch((err) =>
        this.logger.error(`[GROUP-MONITOR] Falha na classificação de risco (privado): ${err.message}`));
    }
  }

  private async _extractContent(message: any): Promise<{ messageType: GroupMessage['messageType']; content: string | null }> {
    const isAudio = message.type === 'media' && ['audio', 'ptt', 'myaudio'].includes(message.mediaType);
    const isImage = message.type === 'media' && message.mediaType === 'image';
    const isVideo = message.type === 'media' && message.mediaType === 'video';
    const isDocument = message.type === 'media' && message.mediaType === 'document';
    // Legenda da mídia (ex.: link do post do Instagram junto com o print/vídeo).
    const caption = typeof message.text === 'string' ? message.text.trim() : '';

    if (isAudio) {
      return { messageType: 'audio', content: await this._transcribeGroupAudio(message.messageid) };
    }
    if (isImage) {
      return { messageType: 'image', content: caption ? `[imagem] ${caption}` : '[imagem]' };
    }
    if (isVideo) {
      return { messageType: 'other', content: caption ? `[vídeo] ${caption}` : '[vídeo]' };
    }
    if (isDocument) {
      return { messageType: 'other', content: caption ? `[documento] ${caption}` : '[documento]' };
    }
    if (caption) {
      return { messageType: 'text', content: caption };
    }
    return { messageType: 'other', content: null };
  }

  // Mesma ordem do atendimento 1:1: uazapi/OpenAI primeiro e, se vier vazio ou der erro,
  // o Gemini. Sem a reserva, todo áudio de grupo ficava sem texto.
  private async _transcribeGroupAudio(messageId: string): Promise<string> {
    const senderToken = await this._resolveSenderToken();
    let failed = false;
    try {
      const text = (await this.uazapiProvider.transcribeAudio(messageId, senderToken))?.trim();
      if (text) return text;
    } catch (err: any) {
      failed = true;
      this.logger.warn(`[GROUP-MONITOR] Falha ao transcrever áudio: ${err.message}`);
    }
    try {
      const downloaded = await this.uazapiProvider.downloadImageUrl(messageId, senderToken);
      if (downloaded) {
        const res = await firstValueFrom(this.http.get(downloaded.fileURL, { responseType: 'arraybuffer', timeout: 30000 }));
        const text = await this.audioService.transcribeWithGemini(Buffer.from(res.data as ArrayBuffer), downloaded.mimetype || 'audio/ogg');
        if (text) return text;
      }
    } catch (err: any) {
      failed = true;
      this.logger.error(`[GROUP-MONITOR] Reserva Gemini também falhou: ${err.message}`);
    }
    return failed ? '[áudio — falha na transcrição]' : '[áudio sem transcrição]';
  }

  // Resolve "<lid>@lid" pro telefone real via POST /group/info (grupos com
  // AddressingMode=lid não trazem o telefone direto na mensagem — confirmado em
  // produção). Se o sender já vier como telefone normal (@s.whatsapp.net), retorna como
  // está, sem chamada extra. Falha na resolução não quebra a ingestão — cai em 'unknown'.
  private async _resolveSenderPhone(rawSender: string, groupJid: string): Promise<string> {
    if (!rawSender.includes('@lid')) return rawSender;

    return (await this._groupInfo(groupJid)).map.get(rawSender) ?? '';
  }

  private async _groupInfo(groupJid: string): Promise<{ name: string | null; map: Map<string, string> }> {
    const cached = this.groupInfoCache.get(groupJid);
    if (cached && cached.expiresAt > Date.now()) return cached;
    const info = await this._fetchGroupInfo(groupJid);
    this.groupInfoCache.set(groupJid, { ...info, expiresAt: Date.now() + 10 * 60 * 1000 });
    return info;
  }

  private async _fetchGroupInfo(groupJid: string): Promise<{ name: string | null; map: Map<string, string> }> {
    const map = new Map<string, string>();
    let name: string | null = null;
    try {
      const baseUrl = this.config.get<string>('UAZAPI_BASE_URL') ?? '';
      const token = await this._resolveSenderToken();
      const res = await firstValueFrom(
        this.http.post(`${baseUrl}/group/info`, { groupjid: groupJid }, { headers: { token } }),
      );
      name = typeof res.data?.Name === 'string' ? res.data.Name : null;
      const participants: any[] = res.data?.Participants ?? [];
      for (const p of participants) {
        if (p.JID?.includes('@lid') && p.PhoneNumber) map.set(p.JID, p.PhoneNumber);
      }
    } catch (err: any) {
      this.logger.warn(`[GROUP-MONITOR] Falha ao consultar o grupo ${groupJid}: ${err.message}`);
    }
    return { name, map };
  }

  // 'unknown' quando não bate com o telefone de cobrança do cliente nem com a equipe —
  // acontece por ex. quando o número salvo em billingPhone é diferente do que a pessoa usa
  // de fato no grupo (não trava nada, só fica sem role definido no transcript).
  private _resolveSenderRole(senderPhone: string, billingPhone: string | null, teamPhones: string[]): GroupMessage['senderRole'] {
    if (!senderPhone) return 'unknown';
    if (billingPhone && this._phonesMatch(billingPhone, senderPhone)) return 'client';
    if (teamPhones.some((p) => this._phonesMatch(p, senderPhone))) return 'team';
    return 'unknown';
  }

  // Compara dois números BR tolerando o "9º dígito" — confirmado em produção (grupo Kelly
  // Hair): o WhatsApp manda o JID do número antigo do Fagner SEM o 9 (557192867765),
  // enquanto o mesmo número está cadastrado em team_phones COM o 9 (71992867765). Sem essa
  // tolerância, todo número BR de 8 dígitos vs 9 dígitos nunca bateria.
  private _phonesMatch(a: string, b: string): boolean {
    const na = this._normalizePhone(a);
    const nb = this._normalizePhone(b);
    if (na === nb) return true;
    const strip9 = (n: string) => (n.length === 13 && n.startsWith('55') && n[4] === '9' ? n.slice(0, 4) + n.slice(5) : n);
    return strip9(na) === strip9(nb);
  }

  // ───────────────────────── Classificação de risco ─────────────────────────

  private async _classifyAndAlert(clientLabel: string, message: GroupMessage): Promise<void> {
    // Filtro de custo: pula mensagem de texto trivial (sem chamar IA). Áudio sempre roda —
    // costuma ser conteúdo relevante quando alguém se dá ao trabalho de gravar.
    if (message.messageType === 'text' && message.content.replace(/[\p{Emoji}\s.,!?]/gu, '').length < 4) {
      return;
    }

    const recentContext = (await this.messageRepo.find({
      where: { groupJid: message.groupJid },
      order: { createdAt: 'DESC' },
      take: 6,
    })).reverse().slice(0, -1).map((m) => `[${m.senderRole === 'client' ? 'Cliente' : m.senderRole === 'team' ? 'Equipe' : '?'}] ${m.content}`);

    const { risk, reason } = await this.aiService.classifyGroupMessageRisk(message.content, recentContext);
    if (!risk) return;

    message.riskFlagged = true;
    message.riskReason = reason;
    await this.messageRepo.save(message);

    await this._alertRisk(clientLabel, message, reason);
  }

  private async _alertRisk(clientLabel: string, message: GroupMessage, reason: string): Promise<void> {
    const settings = await this.getSettings();
    if (!settings.riskAlertPhone) {
      this.logger.warn(`[GROUP-MONITOR] Risco detectado (${clientLabel}) mas nenhum número de alerta configurado — confira "Relatórios de Grupos" no Admin.`);
      return;
    }
    const text = `🔴 *Sinal de risco detectado*\n\nCliente: *${clientLabel}*\nMotivo: ${reason}\n\nMensagem: "${message.content.slice(0, 300)}"`;
    await this._sendText(settings.riskAlertPhone, text);
  }

  // ───────────────────────── uazapi (mesmo padrão de OnboardingService) ─────────────────────────

  private async _resolveSenderToken(): Promise<string> {
    const envToken = this.config.get<string>('BILLING_SENDER_TOKEN');
    if (envToken) return envToken;
    const senderTenantId = this.config.get<string>('BILLING_SENDER_TENANT_ID');
    if (senderTenantId) {
      const sc = await this.configRepo.findOne({ where: { id: senderTenantId } });
      if (sc?.instanceToken) return sc.instanceToken;
    }
    return this.config.get<string>('UAZAPI_TOKEN') ?? '';
  }

  private async _sendText(numberOrJid: string, text: string): Promise<boolean> {
    const baseUrl = this.config.get<string>('UAZAPI_BASE_URL') ?? '';
    const token = await this._resolveSenderToken();
    try {
      await firstValueFrom(
        this.http.post(`${baseUrl}/send/text`, { number: numberOrJid, text }, { headers: { token } }),
      );
      return true;
    } catch (err: any) {
      this.logger.error(`[GROUP-MONITOR] Falha ao enviar alerta para ${numberOrJid} [HTTP ${err?.response?.status ?? 'N/A'}]: ${err.message}`);
      return false;
    }
  }

  // Envia documento (PDF) em base64 pra um número ou grupo — mesmo endpoint /send/media
  // usado pelo resto do sistema pra mídia, só que com type=document + docName (ver media.txt).
  async sendDocument(numberOrJid: string, pdfBuffer: Buffer, fileName: string, caption?: string): Promise<boolean> {
    const baseUrl = this.config.get<string>('UAZAPI_BASE_URL') ?? '';
    const token = await this._resolveSenderToken();
    try {
      await firstValueFrom(
        this.http.post(
          `${baseUrl}/send/media`,
          {
            number: numberOrJid,
            type: 'document',
            file: `data:application/pdf;base64,${pdfBuffer.toString('base64')}`,
            docName: fileName,
            text: caption ?? '',
          },
          { headers: { token } },
        ),
      );
      return true;
    } catch (err: any) {
      this.logger.error(`[GROUP-MONITOR] Falha ao enviar PDF para ${numberOrJid} [HTTP ${err?.response?.status ?? 'N/A'}]: ${err.message}`);
      return false;
    }
  }

  private _normalizePhone(phone: string): string {
    const digits = String(phone ?? '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('55')) return digits;
    if (digits.length === 10 || digits.length === 11) return `55${digits}`;
    return digits;
  }
}

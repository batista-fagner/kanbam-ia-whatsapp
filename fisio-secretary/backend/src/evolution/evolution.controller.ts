import { bubbleRuleBlockFor, limitReplyBubblesAfterMedia, trimMediaReplyToQuestion } from '../ai/bubble-rule';
import { stripRepeatedGreeting } from './repeated-greeting.util';
import { isAllowedInTestMode } from './test-phone.util';
import { removeQueuedLines } from './inbound-media.util';
import { Controller, Post, Get, Body, Query, Param, Res, Logger, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { MediaSendError } from '../common/entities/media-send-error.entity';
import { GroupMonitorService } from '../group-monitor/group-monitor.service';
import { ScheduleService } from '../schedule/schedule.service';
import { AgendaAiService, AgendaPromptParts, buildLegacyAgendaFormat, syncRawJson } from '../agenda/agenda-ai.service';
import { EvolutionService } from './evolution.service';
import { MessageQueueService } from './message-queue.service';
import { WhatsappConfigService } from './whatsapp-config.service';
import { UazapiProvider } from './providers/uazapi.provider';
import { LeadsService } from '../leads/leads.service';
import { AiService, AiResponse } from '../ai/ai.service';
import { LeadsGateway } from '../leads/leads.gateway';
import { CalendarService } from '../calendar/calendar.service';
import { AudioService } from '../audio/audio.service';
import { MediaService } from '../media/media.service';
import { mediaSendType, mediaDocName } from '../media/media-send-type.util';
import { SIMILAR_MEDIA_TENANT_IDS } from '../media/media-similar-match.util';
import { BLACK_FRIDAY_MEDIA_TENANT_IDS, BLACK_FRIDAY_MEDIA_BLOCKED_REPLY, swapToBlackFriday } from '../media/black-friday-media.util';
import { PIX_KEY_GUARD_TENANT_IDS, PIX_KEY_BLOCKED_REPLY, checkPixKeys } from './pix-key-guard.util';
import { PHOTO_CLAIM_GUARD_TENANT_IDS, checkPhotoClaim } from './photo-claim-guard.util';
import { MEDIA_COLOR_GUARD_TENANT_IDS, MEDIA_COLOR_ASK_REPLY, filterMediaByColor } from '../media/media-color-guard.util';
import { ALEX_HANDOFF_LABEL, ALEX_HANDOFF_TENANT_IDS, AlexHandoffTrigger, NON_NATURAL_LABEL, buildAlexHandoffText, buildNonNaturalHandoffText, isNonNaturalHandoff, normalizeNotifyPhone, shouldNotifyAlexForAiHandoff } from './alex-handoff.util';
import { AppointmentsService } from '../appointments/appointments.service';
import { AgentsService } from '../agents/agents.service';
import { PromptModulesService } from '../prompt-modules/prompt-modules.service';
import { FollowupService } from '../followup/followup.service';
import { FinanceiroWhatsappService } from '../financeiro-whatsapp/financeiro-whatsapp.service';

// Rede de segurança DETERMINÍSTICA (não depende da IA classificar certo) pro STOP
// de follow-up do cliente Marcel (Pro Cleaning, tenant claudia_teste) — "nunca
// devemos enviar follow-up" depois disso é requisito duro, então além da IA marcar
// stage="perdido" (que já pausa nurture, ver abaixo), casa um regex direto na
// mensagem crua. Falso positivo aqui só custa um follow-up a menos (não crítico);
// falso negativo violaria o pedido do cliente — por isso o regex é intencionalmente
// permissivo. Escopado só a esse tenant.
const STOP_FOLLOWUP_TENANT_IDS = ['1ff3f0b3-52d1-4e89-b7bf-552d0556de29'];
const STOP_FOLLOWUP_REGEX = /\bstop\b|\bpare\b|\bparar\b|cancela|n[aã]o\s+tenho\s+interesse|sem\s+interesse/i;

// Handoff por palavra-chave (pedido do Alex, 2026-08-27) — só pro S&A Cabelos
// Naturais, hardcoded, sem UI no frontend. Substitui o handoff por agendamento
// (o módulo Agendamento ainda registra action=schedule pra estágio/calendário,
// mas não é mais ele quem decide encaminhar pro Alex). Match determinístico
// (sem IA) direto na mensagem crua, comparado sem acento — ver
// feedback_keyword_regex_acento na memória sobre \b não casar direito com
// caractere acentuado na borda, por isso aqui é .includes() puro, sem regex.
const PURCHASE_HANDOFF_TENANT_IDS = ['badfc5d9-d522-4253-a788-28b3ebe41753'];

// Só AVISA o número cadastrado em Configurações — a IA continua conversando normalmente.
// Diferente de PURCHASE_HANDOFF_TENANT_IDS acima, que responde texto fixo (com o nome do
// Alex) e desliga a IA do lead. Usa as mesmas palavras-chave. Claudia Ribeiro (2026-09-23).
const PURCHASE_NOTIFY_ONLY_TENANT_IDS = ['ebb0a430-3c61-4957-8efb-e98239d1a562'];
// Sem handoff a IA não silencia, então o lead pode repetir "quero esse" várias vezes —
// 1 aviso por lead a cada 24h pra não encher o WhatsApp do cliente.
const PURCHASE_NOTIFY_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const PURCHASE_HANDOFF_KEYWORDS = [
  'quero comprar', 'vou comprar', 'posso comprar',
  'quero esse', 'quero essa', 'quero este', 'quero esta',
  'vou ficar com esse', 'vou ficar com essa',
  'pode separar', 'separa para mim', 'separa esse', 'separa essa',
  'reserva para mim', 'pode reservar',
  'quero fechar', 'vamos fechar', 'fecho agora', 'pode fechar',
  'ja vou levar', 'vou levar',
  'como faco para comprar', 'onde compro',
  'manda o link', 'me passa o link',
  'manda o pix', 'passa o pix', 'pode me enviar o pix',
  'quero pagar', 'vou fazer o pagamento',
];
function stripAccents(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}
function matchPurchaseHandoffKeyword(text: string): string | null {
  const normalized = stripAccents(text.toLowerCase());
  return PURCHASE_HANDOFF_KEYWORDS.find((k) => normalized.includes(stripAccents(k))) ?? null;
}

// Reconhecimento de imagem (foto de cabelo → identifica textura pra recomendar
// a mídia certa do catálogo) — habilitado tenant a tenant. A conta admin/Cabelô
// principal (2c562828...) foi DESATIVADA em 2026-08-26: o admin relatou que a IA
// reconhece textura/cor mas não a origem do cabelo (Brasileiro/Vietnamita/Indiano)
// — essa origem é rótulo de fornecedor, não uma característica visual confiável,
// então nenhum ajuste de prompt resolve isso de verdade. Ver
// project_lindona_image_origin_limitation. Niltoncabelos também não está
// habilitado (decisão do cliente, 2026-08-06) — ambos usam o fluxo padrão "não
// consigo ver imagens, pergunta a textura por texto".
const IMAGE_ANALYSIS_TENANT_IDS = [
  'd69c3b3a-5b96-4c7d-9bce-ea7c44533d5c', // DALU (2026-10-21) — o roteiro dela pede foto de costas da cliente; pedido do Fagner
  'e624e817-5b6c-4840-b0ea-269eb78afe8d', // alex_teste (sandbox)
  'badfc5d9-d522-4253-a788-28b3ebe41753', // S&A Cabelos Naturais (produção, 2026-08-27)
  '6fac64ce-9189-414a-9ad9-fd2fc102e599', // Tiago Adan (conta de teste p/ demonstração a clientes, 2026-10-09)
  '3ff8efe4-7a7c-44ee-b98b-548e5921b174', // Heline / HE Cabelos (2026-10-14) — cliente manda foto do próprio cabelo pra pedir indicação de cor
  '83a5e1bb-e33a-491c-a2d8-ccf126830ac3', // Studio Simone Trindade (2026-10-22) — a cliente manda foto do cabelo pra IA indicar textura/volume; pedido da Simone
  'b54dae58-f4e9-44cf-a238-8548d4ec3812', // Mayara França (2026-10-27) — foto de referência + foto do cabelo pro orçamento (ver PHOTO_HANDOFF_TENANT_IDS)
];

// Vai pra IA no lugar do texto quando nenhuma transcrição funcionou.
const AUDIO_NOT_TRANSCRIBED = '[a cliente mandou um áudio, mas não deu pra ouvir — peça com carinho pra ela escrever a mensagem]';

// Aviso fixo de foto sem legenda com texto próprio do tenant (o padrão pergunta "liso, ondulado
// ou cacheado", que não serve pra quem não é de cabelo).
const IMAGE_NOT_SEEN_REPLY_BY_TENANT: Record<string, string> = {
  // Mult Festa — loja de festa; texto pedido pela cliente (10/11/2026)
  '69420c85-634c-451d-af45-2ebccf8aa1d3':
    'Recebemos sua imagem! 😊 Obrigada por compartilhar conosco. Vou deixar sua imagem como referência para o atendimento. Me conta, como podemos ajudar você com essa inspiração? ❤️',
};

// Tenants em que a foto sem legenda vai pra IA como "[imagem]" em vez do aviso fixo "não consigo
// ver imagens" — o prompt deles tem regra própria pra foto (ex.: passar pra dona). Fabiana (13/10/2026).
const IMAGE_PLACEHOLDER_TO_AI_TENANT_IDS = [
  'e70ccdef-c21a-4f2f-9082-b71073b04b31', // Fabiana Cavalcanti Mega Hair
];

// Tenants em que o orçamento depende da foto do cabelo da cliente (a dona avalia e passa gramas +
// valor). A IA vê a foto (IMAGE_ANALYSIS_TENANT_IDS): se for o cabelo da cliente, responde,
// encaminha (shouldIgnore) e aqui a dona é avisada no número de Configurações; se for foto de
// referência, segue o atendimento. Se a foto não puder ser baixada pra IA, cai no handoff fixo
// (handlePhotoHandoff). Mayara França (27/10/2026): "antes de passar o orçamento eu peço a foto".
const PHOTO_HANDOFF_TENANT_IDS = [
  'b54dae58-f4e9-44cf-a238-8548d4ec3812', // Mayara França
];
const PHOTO_HANDOFF_REPLY = 'Recebi sua foto! 💕 Agora nossa especialista vai avaliar seu cabelo e já te responde com a quantidade de gramas e o valor certinho, tá bom?';
// Várias fotos seguidas (álbum) chegam em webhooks paralelos: só a primeira faz o handoff.
const PHOTO_HANDOFF_COOLDOWN_MS = 10 * 60 * 1000;

// Tenants em que foto, vídeo e documento recebidos são guardados no R2 e aparecem na
// conversa do card (CRM). Hoje são os mesmos do reconhecimento de foto.
const INBOUND_MEDIA_STORE_TENANT_IDS = IMAGE_ANALYSIS_TENANT_IDS;
// Teto do arquivo baixado do WhatsApp (vídeo grande não trava o servidor).
const MAX_INBOUND_FILE_BYTES = 25 * 1024 * 1024;

// Tenants com respostas mais enxutas (ver limitReplyBubblesAfterMedia): no máximo
// 1 bolha depois de mídia e 2 nas demais respostas. HE Cabelos / Heline — pedido do
// Fagner em 13/10/2026; apertado em 14/10 depois do teste dela ("manda mensagem demais").
// Tenants com trava de saudação repetida (ver repeated-greeting.util): depois da 1ª resposta
// a IA não pode voltar a abrir com "Oooi"/"Eu sou a Lu". DALU — reclamação de 22/10/2026.
const REPEATED_GREETING_GUARD_TENANT_IDS = [
  'd69c3b3a-5b96-4c7d-9bce-ea7c44533d5c', // DALU
];
const REPEATED_GREETING_WINDOW_MS = 24 * 60 * 60 * 1000;

const COMPACT_REPLY_TENANT_IDS = [
  '3ff8efe4-7a7c-44ee-b98b-548e5921b174', // Heline Carvalho / HE Cabelos
  'd69c3b3a-5b96-4c7d-9bce-ea7c44533d5c', // DALU — "nada de texto grande" (Fagner, 27/11/2026): 1 bolha depois de mídia e sem repetir mídia
];

// Marca, na lista de "não encontradas", as mídias barradas pela trava da Black Friday.
const BLACK_FRIDAY_BLOCKED_PREFIX = '[fora da Black Friday] ';

@Controller('webhooks')
export class EvolutionController {
  private readonly logger = new Logger(EvolutionController.name);
  private readonly processedIds = new Set<string>();
  // Rastreia se a última mensagem recebida de um phone foi áudio (para responder em áudio)
  private readonly lastMessageWasAudio = new Map<string, boolean>();
  // Rastreia qual tenant já recebeu notificação de limite de vídeo hoje (chave: tenantId, valor: data BRT)
  private readonly mediaLimitNotifiedDate = new Map<string, string>();
  // URL (R2) da imagem recebida ainda não processada, por queueKey (`tenantId:phone`)
  // — consumida em processMessage() quando o debounce dispara. Só usado pelos
  // tenants em IMAGE_ANALYSIS_TENANT_IDS.
  private readonly pendingImageUrl = new Map<string, string>();
  // Mídias (foto/vídeo/documento) recebidas e já salvas no R2, ainda não gravadas como
  // mensagem — consumidas em processMessage() quando o debounce dispara, uma linha por
  // arquivo (várias fotos seguidas não perdem nenhuma). `queuedLine` é a linha que
  // entrou na fila de debounce, pra não gravar o mesmo texto duas vezes.
  private readonly pendingMedia = new Map<string, Array<{ url: string; type: string; content: string; queuedLine?: string }>>();
  // Último aviso de intenção de compra por lead (chave: leadId) — ver maybeNotifyPurchaseIntent().
  private readonly purchaseNotifiedAt = new Map<string, number>();
  // Último handoff por foto (chave: tenantId:phone) — ver PHOTO_HANDOFF_TENANT_IDS.
  private readonly photoHandoffAt = new Map<string, number>();
  // URL (R2) do ÁUDIO recebido do lead (mensagem de voz) — baixado uma vez em
  // paralelo à transcrição, pra tocar no Kanban. Ver transcribeAndEnqueue().
  private readonly pendingAudioUrl = new Map<string, string>();
  // Usado quando a IA manda action=send_media mas o item não existe no catálogo (nome
  // inventado ou ainda não cadastrado) E a reply é curta/depende da mídia ("olha só esse
  // aqui 😍") — nesse caso a reply não pode ser usada como está. Ver resolveMediaFallback().
  private readonly MEDIA_NOT_FOUND_FALLBACK = 'Ops, ainda não encontrei esse modelo aqui no meu catálogo 😕 Pode me confirmar o nome de novo? Assim já busco certinho pra você!';

  // Bug real (Claudia Ribeiro, 14/09): cliente perguntou sobre manutenção, a IA calculou o
  // preço certinho MAS também pediu pra mandar uma mídia "manutenção" que não existe — o
  // fallback genérico acima jogava fora a resposta inteira (com o preço) por causa só do
  // pedido de mídia mal-sucedido. Agora só usa o fallback genérico quando a reply for curta
  // o bastante pra parecer que depende mesmo da mídia pra fazer sentido (ex: "repara nesse
  // brilho!"); se tiver conteúdo substancial (preço, explicação), manda a reply mesmo sem
  // mídia — perder informação real é pior do que mandar o texto sem o vídeo.
  private resolveMediaFallback(reply: string, notFoundNames: string[]): string {
    // Trava da Black Friday barrou todos os vídeos pedidos (sem versão Black Friday) — a reply
    // da IA fala de um vídeo que não vai sair, então troca pela frase fixa.
    if (notFoundNames.length > 0 && notFoundNames.every((n) => n.startsWith(BLACK_FRIDAY_BLOCKED_PREFIX))) {
      this.logger.warn(`[MEDIA-BF] Só vídeo(s) fora da Black Friday pedido(s): ${notFoundNames.join(', ')} — usando frase fixa`);
      return BLACK_FRIDAY_MEDIA_BLOCKED_REPLY;
    }
    const text = (reply ?? '').replace(/\|\|\|/g, ' ').trim();
    if (text.length >= 80) {
      this.logger.warn(`[MEDIA] Mídia(s) não encontrada(s): ${notFoundNames.join(', ')} — reply mantido (tem conteúdo próprio, ${text.length} chars)`);
      return reply;
    }
    this.logger.warn(`[MEDIA] Mídia(s) não encontrada(s): ${notFoundNames.join(', ')} — usando fallback honesto (reply curta demais pra fazer sentido sem a mídia)`);
    return this.MEDIA_NOT_FOUND_FALLBACK;
  }

  constructor(
    private readonly evolutionService: EvolutionService,
    private readonly messageQueue: MessageQueueService,
    private readonly whatsappConfigService: WhatsappConfigService,
    private readonly uazapiProvider: UazapiProvider,
    private readonly leadsService: LeadsService,
    private readonly aiService: AiService,
    private readonly leadsGateway: LeadsGateway,
    private readonly calendarService: CalendarService,
    private readonly audioService: AudioService,
    private readonly mediaService: MediaService,
    private readonly configService: ConfigService,
    private readonly appointmentsService: AppointmentsService,
    private readonly agentsService: AgentsService,
    private readonly promptModulesService: PromptModulesService,
    private readonly followupService: FollowupService,
    private readonly financeiroWhatsappService: FinanceiroWhatsappService,
    @InjectRepository(MediaSendError)
    private readonly mediaSendErrorRepo: Repository<MediaSendError>,
    private readonly groupMonitorService: GroupMonitorService,
    private readonly scheduleService: ScheduleService,
    private readonly agendaAiService: AgendaAiService,
  ) {}

  // Webhook multi-tenant: a URL carrega o tenantId. Toda instância (incl. legadas
  // já migradas) posta aqui. A rota sem tenantId foi removida — ela resolvia pelo
  // "mais recente" e misturava clientes quando havia 2+ tenants.
  @Post('uazapi/:tenantId')
  async handleUazapiWebhookTenant(@Param('tenantId') tenantId: string, @Body() body: any) {
    return this.handleUazapiWebhook(tenantId, body);
  }

  private async handleUazapiWebhook(tenantId: string, body: any) {
    if (body.EventType === 'connection') return this.handleConnectionEvent(tenantId, body);
    if (body.EventType !== 'messages') return { ok: true };

    const message = body.message;
    if (!message || message.isGroup) return { ok: true };

    // Reação a uma mensagem (ex: 😍 num balão) não é uma mensagem de verdade — ignora,
    // senão a IA responde ao emoji e o cliente reage de novo, entrando num loop de reações.
    if (message.type === 'reaction' || message.messageType === 'reaction' || message.reaction) {
      return { ok: true };
    }

    const rawPhone: string = body.chat?.phone ?? '';
    const phone = rawPhone.replace(/\D/g, '');

    // Mensagem enviada pelo próprio operador via WhatsApp (celular/Web), não pela API:
    // - a palavra configurada em deactivationKeyword (padrão 'opa') desativa a IA daquele lead
    // - a palavra configurada em activationKeyword (padrão 'volta') reativa a IA daquele lead
    // - qualquer outra mensagem é salva como conversa do operador (sincroniza com o card)
    if (message.fromMe && !message.wasSentByApi) {
      const operatorText = (message.text ?? '').trim();
      if (!phone) return { ok: true };

      const messageId: string = message.messageid;
      if (messageId && this.processedIds.has(messageId)) return { ok: true };
      if (messageId) {
        this.processedIds.add(messageId);
        setTimeout(() => this.processedIds.delete(messageId), 5 * 60 * 1000);
      }

      try {
        const { lead, conversation } = await this.leadsService.findOrCreate(phone, tenantId);

        const tenantConfig = await this.whatsappConfigService.getByTenant(tenantId);
        const deactivationKeyword = (tenantConfig?.deactivationKeyword || 'opa').toLowerCase();
        const activationKeyword = (tenantConfig?.activationKeyword || 'volta').toLowerCase();

        // Alguns apps de WhatsApp usados por operadores (multi-atendente) prefixam
        // toda mensagem enviada com uma assinatura, ex: "*Julia da Cabelô.:*\nopa".
        // Por isso comparamos pela última linha não vazia, não pelo texto inteiro.
        const operatorLastLine = operatorText.split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? '';

        if (operatorLastLine.toLowerCase() === deactivationKeyword) {
          await this.leadsService.toggleAi(lead.id, false);
          this.logger.log(`🛑 [DEACTIVATE] Operador assumiu conversa de ${phone} via WhatsApp — IA desativada (palavra: "${deactivationKeyword}")`);
        } else if (operatorLastLine.toLowerCase() === activationKeyword) {
          await this.leadsService.toggleAi(lead.id, true);
          this.logger.log(`✅ [ACTIVATE] IA reativada para ${phone} via WhatsApp (palavra: "${activationKeyword}")`);
        } else if (operatorText) {
          await this.leadsService.saveMessage(conversation.id, 'outbound', 'operator', operatorText, messageId);
          this.logger.log(`📥 [OP-WHATSAPP] ${phone}: ${operatorText.substring(0, 40)}`);
        } else {
          return { ok: true };
        }

        const updatedLead = await this.leadsService.findOne(lead.id);
        this.leadsGateway.emitLeadUpdated(updatedLead);
      } catch (err) {
        this.logger.error(`Erro ao processar msg do operador de ${phone}: ${err.message}`);
      }
      return { ok: true };
    }

    // Mensagens enviadas pela própria IA via API — ignora (echo do que enviamos)
    if (message.wasSentByApi) return { ok: true };

    const rawText: string = message.text;
    const isAudio = message.type === 'media' && ['audio', 'ptt', 'myaudio'].includes(message.mediaType);
    const isImage = message.type === 'media' && message.mediaType === 'image';
    const imageToAi = isImage && !rawText && IMAGE_PLACEHOLDER_TO_AI_TENANT_IDS.includes(tenantId);
    const text: string = (isImage && rawText) ? `[imagem] ${rawText}` : imageToAi ? '[imagem]' : rawText;
    const pushName: string | null = body.chat?.name ?? body.chat?.wa_name ?? message?.senderName ?? null;

    if (!phone) return { ok: true };

    // Reconhecimento de imagem (tenant sandbox, ver IMAGE_ANALYSIS_TENANT_IDS):
    // baixa a foto via uazapi, sobe pro R2 e segue pro fluxo normal (fila de
    // debounce) carregando a URL pra montar conteúdo multimodal em
    // processMessage(). Qualquer falha no meio do caminho cai pro
    // comportamento padrão abaixo (resposta fixa sem legenda / só texto com
    // legenda) — sem regressão pros demais tenants nem pra esse em caso de erro.
    if (isImage && IMAGE_ANALYSIS_TENANT_IDS.includes(tenantId)) {
      const messageId: string = message.messageid;
      if (messageId && this.processedIds.has(messageId)) return { ok: true };
      if (messageId) {
        this.processedIds.add(messageId);
        setTimeout(() => this.processedIds.delete(messageId), 5 * 60 * 1000);
      }

      try {
        const { lead } = await this.leadsService.findOrCreate(phone, tenantId, pushName);
        const tenantToken = await this.whatsappConfigService.getTokenByTenant(tenantId);
        const downloaded = await this.uazapiProvider.downloadImageUrl(messageId, tenantToken);
        if (!downloaded) throw new Error('uazapi não devolveu fileURL');

        const imageResponse = await axios.get(downloaded.fileURL, { responseType: 'arraybuffer' });
        const buffer = Buffer.from(imageResponse.data);
        const imageUrl = await this.mediaService.uploadInboundImage(buffer, tenantId, lead.id, downloaded.mimetype);
        this.logger.log(`🖼️ [IMG-ANALYSIS] Imagem de ${phone} baixada e salva no R2: ${imageUrl}`);

        const captionText = rawText ? `[imagem] ${rawText}` : '[imagem]';
        const queueKey = `${tenantId}:${phone}`;
        this.pendingImageUrl.set(queueKey, imageUrl);
        this.pushPendingMedia(queueKey, { url: imageUrl, type: 'image', content: captionText, queuedLine: captionText });

        this.messageQueue.enqueue(queueKey, captionText, (combinedText) => {
          return this.processMessage(tenantId, phone, combinedText, messageId, pushName).catch((err) => {
            this.logger.error(`❌ [ERRO AO PROCESSAR IMAGEM] ${phone}: ${err.message}`);
          });
        });
        return { ok: true };
      } catch (err) {
        this.logger.error(`[IMG-ANALYSIS] Erro ao baixar/processar imagem de ${phone}: ${err.message} — cai pro fluxo padrão`);
        // Libera o id: sem isso o fluxo padrão abaixo descartava a foto como duplicada.
        if (messageId) this.processedIds.delete(messageId);
        // não retorna — segue pro bloco padrão abaixo
      }
    }

    // Reserva do handoff por foto: a IA não conseguiu ver a imagem (ou o tenant não tem
    // reconhecimento) — resposta fixa + pausa + aviso, em vez de "não consigo ver imagens".
    if (isImage && PHOTO_HANDOFF_TENANT_IDS.includes(tenantId)) {
      const handled = await this.handlePhotoHandoff(tenantId, phone, message, rawText, pushName);
      if (handled) return { ok: true };
    }

    // Vídeo / documento do lead (tenants em INBOUND_MEDIA_STORE_TENANT_IDS): guarda o arquivo
    // no R2 pra aparecer na conversa do card. Com legenda, ela segue pra IA como antes; sem
    // legenda só fica salvo (a IA não responde a vídeo/documento sem texto, como já era).
    // Qualquer falha cai no comportamento padrão (legenda → IA, sem legenda → ignora).
    const isVideo = message.type === 'media' && ['video', 'ptv'].includes(message.mediaType);
    const isDocument = message.type === 'media' && message.mediaType === 'document';
    if ((isVideo || isDocument) && INBOUND_MEDIA_STORE_TENANT_IDS.includes(tenantId)) {
      const messageId: string = message.messageid;
      if (messageId && this.processedIds.has(messageId)) return { ok: true };
      if (messageId) {
        this.processedIds.add(messageId);
        setTimeout(() => this.processedIds.delete(messageId), 5 * 60 * 1000);
      }

      try {
        const { lead, conversation } = await this.leadsService.findOrCreate(phone, tenantId, pushName);
        const tenantToken = await this.whatsappConfigService.getTokenByTenant(tenantId);
        const downloaded = await this.uazapiProvider.downloadImageUrl(messageId, tenantToken);
        if (!downloaded) throw new Error('uazapi não devolveu fileURL');

        const fileResponse = await axios.get(downloaded.fileURL, {
          responseType: 'arraybuffer',
          maxContentLength: MAX_INBOUND_FILE_BYTES,
          maxBodyLength: MAX_INBOUND_FILE_BYTES,
        });
        const fileName: string = downloaded.fileName ?? message.content?.fileName ?? message.fileName ?? 'documento';
        const url = await this.mediaService.uploadInboundFile(Buffer.from(fileResponse.data), tenantId, lead.id, downloaded.mimetype, fileName);
        const type = isVideo ? 'video' : 'document';
        const marker = isVideo ? '[vídeo]' : `[documento: ${fileName}]`;
        const content = rawText ? `${marker} ${rawText}` : marker;
        this.logger.log(`📎 [INBOUND-MEDIA] ${type} de ${phone} salvo no R2: ${url}`);

        if (rawText) {
          const queueKey = `${tenantId}:${phone}`;
          this.pushPendingMedia(queueKey, { url, type, content, queuedLine: rawText });
          this.messageQueue.enqueue(queueKey, rawText, (combinedText) =>
            this.processMessage(tenantId, phone, combinedText, messageId, pushName).catch((err) => {
              this.logger.error(`❌ [ERRO AO PROCESSAR ${type.toUpperCase()}] ${phone}: ${err.message}`);
            }),
          );
        } else {
          await this.leadsService.saveMessage(conversation.id, 'inbound', phone, content, messageId, url, type);
          await this.followupService.resetCadenceOnReply(tenantId, lead);
          this.leadsGateway.emitLeadUpdated(await this.leadsService.findOne(lead.id, tenantId));
        }
        return { ok: true };
      } catch (err) {
        this.logger.error(`[INBOUND-MEDIA] Erro ao salvar ${isVideo ? 'vídeo' : 'documento'} de ${phone}: ${err.message} — cai pro fluxo padrão`);
      }
    }

    // Loja monitorada (Sinais de compra): a foto precisa ficar no histórico — é onde vem o
    // comprovante. Não muda o que a IA recebe nem o que ela responde.
    const keepPhoto = isImage && await this.leadsService.isMonitored(tenantId);

    // Mesmo corte de mensagem antiga e de webhook repetido do fluxo de texto, mais abaixo.
    const isRecent = !message.messageTimestamp || Date.now() - message.messageTimestamp <= 300_000;
    const keptKey = `photo:${message.messageid}`;
    if (keepPhoto && text && isRecent && message.messageid && !this.processedIds.has(message.messageid) && !this.processedIds.has(keptKey)) {
      this.processedIds.add(keptKey);
      setTimeout(() => this.processedIds.delete(keptKey), 5 * 60 * 1000);
      try {
        const { lead } = await this.leadsService.findOrCreate(phone, tenantId, pushName);
        const url = await this.downloadPhoto(tenantId, lead.id, message.messageid);
        if (url) this.pushPendingMedia(`${tenantId}:${phone}`, { url, type: 'image', content: text, queuedLine: text });
      } catch (err) {
        this.logger.error(`[KEEP-PHOTO] Foto de ${phone} não foi salva: ${err.message}`);
      }
    }

    // Imagem sem caption: a IA ainda não lê imagens. No agente MegaHair, pede pra cliente descrever o cabelo.
    // Passa pela fila de debounce (mesma queueKey do fluxo padrão) pra várias imagens
    // mandadas em sequência gerarem só 1 resposta, não 1 por imagem.
    if (isImage && !text) {
      const messageId: string = message.messageid;
      if (messageId && this.processedIds.has(messageId)) return { ok: true };
      if (messageId) {
        this.processedIds.add(messageId);
        setTimeout(() => this.processedIds.delete(messageId), 5 * 60 * 1000);
      }

      try {
        const { lead, conversation } = await this.leadsService.findOrCreate(phone, tenantId, pushName);
        await this.leadsService.saveMessage(conversation.id, 'inbound', phone, '[imagem]', messageId);
        if (keepPhoto && messageId) {
          void this.downloadPhoto(tenantId, lead.id, messageId)
            .then((url) => url ? this.leadsService.attachMedia(conversation.id, messageId, url, 'image') : undefined)
            .catch((err) => this.logger.error(`[KEEP-PHOTO] Foto de ${phone} não foi salva: ${err.message}`));
        }

        const queueKey = `${tenantId}:${phone}`;
        this.messageQueue.enqueue(queueKey, '[imagem]', async () => {
          try {
            // IA desativada (etiqueta/operador assumiu) — só salva a imagem, nunca responde.
            // Mesmo comportamento do fluxo de texto em processMessage().
            const aiEnabled = await this.leadsService.getAiEnabled(lead.id);
            if (!aiEnabled) {
              this.logger.log(`IA desativada para ${phone} — imagem sem legenda ignorada`);
              const updatedLeadPaused = await this.leadsService.findOne(lead.id);
              this.leadsGateway.emitLeadUpdated(updatedLeadPaused);
              return;
            }

            const testCfg = await this.whatsappConfigService.getByTenant(tenantId);
            if (!isAllowedInTestMode(testCfg?.testOnlyPhone, phone)) {
              this.logger.log(`[TEST-ONLY] ${phone} fora do número liberado — imagem sem legenda ignorada`);
              return;
            }

            const reply = IMAGE_NOT_SEEN_REPLY_BY_TENANT[tenantId]
              ?? 'oi! ainda não consigo ver imagens por aqui 😅 vc pode me dizer se o cabelo é liso, ondulado ou cacheado?';
            // Aviso fixo: só UMA vez por conversa. Fotos que chegam com mais de 15s de intervalo
            // passam do debounce separadamente e geravam o mesmo aviso a cada foto.
            if (await this.leadsService.wasOutboundSentRecently(conversation.id, reply, 24)) {
              this.logger.log(`Aviso de imagem já enviado para ${phone} — não repete`);
              const updatedLeadRepeat = await this.leadsService.findOne(lead.id);
              this.leadsGateway.emitLeadUpdated(updatedLeadRepeat);
              return;
            }
            const tenantToken = await this.whatsappConfigService.getTokenByTenant(tenantId);
            await this.evolutionService.sendTextMessage(phone, reply, tenantToken, tenantId);
            await this.leadsService.saveMessage(conversation.id, 'outbound', 'ai', reply);

            const updatedLead = await this.leadsService.findOne(lead.id);
            this.leadsGateway.emitLeadUpdated(updatedLead);
          } catch (err) {
            this.logger.error(`Erro ao responder imagem de ${phone}: ${err.message}`);
          }
        });
      } catch (err) {
        this.logger.error(`Erro ao tratar imagem de ${phone}: ${err.message}`);
      }
      return { ok: true };
    }

    if (!text && !isAudio) return { ok: true };

    // Ignora mensagens antigas — timestamp já em milissegundos na uazapi
    const messageTimestamp: number = message.messageTimestamp;
    if (messageTimestamp) {
      const ageSeconds = (Date.now() - messageTimestamp) / 1000;
      if (ageSeconds > 300) {
        this.logger.warn(`Mensagem ignorada — muito antiga (${Math.round(ageSeconds)}s): ${phone}`);
        return { ok: true };
      }
    }

    // Deduplicação por messageid
    const messageId: string = message.messageid;
    if (this.processedIds.has(messageId)) {
      this.logger.warn(`Webhook duplicado ignorado: ${messageId}`);
      return { ok: true };
    }
    this.processedIds.add(messageId);
    setTimeout(() => this.processedIds.delete(messageId), 5 * 60 * 1000);

    // Chave composta tenant:phone — evita misturar filas de clientes diferentes
    // quando a mesma pessoa fala com dois negócios distintos.
    const queueKey = `${tenantId}:${phone}`;
    this.lastMessageWasAudio.set(queueKey, isAudio);

    if (isAudio) {
      this.transcribeAndEnqueue(tenantId, phone, message, messageId, pushName).catch((err) =>
        this.logger.error(`Erro ao transcrever áudio de ${phone}: ${err.message}`),
      );
      return { ok: true };
    }

    this.logger.log(`Mensagem recebida de ${phone}${pushName ? ` (${pushName})` : ''}: ${text}`);

    this.messageQueue.enqueue(queueKey, text, (combinedText) => {
      this.logger.log(`[PROCESSANDO] messageId=${messageId}, phone=${phone}, texto="${combinedText.substring(0, 40)}..."`);
      return this.processMessage(tenantId, phone, combinedText, messageId, pushName).catch((err) => {
        this.logger.error(`❌ [ERRO AO PROCESSAR] ${phone}: ${err.message}`);
        this.logger.error(`❌ [ERRO AO PROCESSAR] Stack: ${err.stack}`);
      });
    });

    return { ok: true };
  }

  // Evento `connection` do webhook uazapi — dispara em tempo real quando a instância
  // conecta/desconecta (ex: deslogada de outro aparelho). Atualiza o campo `connected`
  // que alimenta o badge do painel admin. O formato exato do payload ainda não foi
  // confirmado na doc do uazapi, então checa os campos mais prováveis defensivamente
  // e loga o corpo bruto pra ajustar se necessário.
  private async handleConnectionEvent(tenantId: string, body: any) {
    const connected =
      body.status?.connected ??
      body.connected ??
      (typeof body.instance?.status === 'string' ? body.instance.status === 'connected' : undefined) ??
      (typeof body.connection === 'string' ? body.connection === 'open' : undefined);

    if (typeof connected !== 'boolean') {
      this.logger.warn(`[CONN-EVENT] Payload de conexão em formato inesperado (tenant ${tenantId}): ${JSON.stringify(body)}`);
      return { ok: true };
    }

    const updated = await this.whatsappConfigService.setConnected(tenantId, connected);
    if (updated) {
      const reason = body.instance?.lastDisconnectReason ?? body.lastDisconnectReason;
      this.logger.warn(`[CONN-EVENT] Tenant ${tenantId} → connected=${connected}${reason ? ` (${reason})` : ''}`);
    }
    return { ok: true };
  }

  private async downloadPhoto(tenantId: string, leadId: string, messageId: string): Promise<string | null> {
    const token = await this.whatsappConfigService.getTokenByTenant(tenantId);
    const downloaded = await this.uazapiProvider.downloadImageUrl(messageId, token);
    if (!downloaded) return null;
    const res = await axios.get(downloaded.fileURL, { responseType: 'arraybuffer', maxContentLength: MAX_INBOUND_FILE_BYTES });
    return this.mediaService.uploadInboundImage(Buffer.from(res.data), tenantId, leadId, downloaded.mimetype);
  }

  private pushPendingMedia(queueKey: string, item: { url: string; type: string; content: string; queuedLine?: string }) {
    const list = this.pendingMedia.get(queueKey) ?? [];
    list.push(item);
    // Teto só pra nunca crescer sem limite se o debounce não disparar.
    this.pendingMedia.set(queueKey, list.slice(-30));
  }

  private async transcribeAndEnqueue(tenantId: string, phone: string, message: any, messageId: string, pushName?: string | null) {
    this.logger.log(`Transcrevendo áudio de ${phone}...`);
    const tenantToken = await this.whatsappConfigService.getTokenByTenant(tenantId);
    let transcribedText = (await this.evolutionService.transcribeAudio(message.messageid, tenantToken).catch((err) => {
      this.logger.warn(`[AUDIO] Transcrição OpenAI/uazapi falhou pra ${phone}: ${err.message}`);
      return '';
    }))?.trim() ?? '';
    if (!transcribedText) transcribedText = await this.transcribeWithGeminiFallback(phone, message.messageid, tenantToken);
    // Nunca manda texto vazio pra IA: sem transcrição ela respondia qualquer coisa
    // (chegou a remarcar agendamento). Com esse aviso ela pede pra cliente escrever.
    if (!transcribedText) transcribedText = AUDIO_NOT_TRANSCRIBED;
    this.logger.log(`Áudio transcrito de ${phone}: "${transcribedText}"`);

    const queueKey = `${tenantId}:${phone}`;
    // Persiste o áudio original (não só a transcrição) pra tocar no Kanban — antes
    // disso o áudio do lead ficava invisível no CRM, só o texto transcrito
    // aparecia. Best-effort: falha aqui nunca deve travar a transcrição/resposta.
    this.downloadAndStoreInboundAudio(tenantId, phone, message.messageid, tenantToken, queueKey).catch((err) =>
      this.logger.warn(`[AUDIO-STORE] Falha ao persistir áudio de ${phone}, seguindo só com a transcrição: ${err.message}`),
    );

    this.messageQueue.enqueue(queueKey, transcribedText, (combinedText) => {
      return this.processMessage(tenantId, phone, combinedText, messageId, pushName).catch((err) =>
        this.logger.error(`Erro ao processar áudio transcrito de ${phone}: ${err.message}`),
      );
    });
  }

  private async transcribeWithGeminiFallback(phone: string, messageId: string, tenantToken: string): Promise<string> {
    try {
      const downloaded = await this.uazapiProvider.downloadImageUrl(messageId, tenantToken);
      if (!downloaded) return '';
      const audioResponse = await axios.get(downloaded.fileURL, { responseType: 'arraybuffer' });
      const text = await this.audioService.transcribeWithGemini(Buffer.from(audioResponse.data), downloaded.mimetype || 'audio/ogg');
      this.logger.warn(`[AUDIO] Transcrição principal veio vazia pra ${phone} — usada a reserva Gemini (${text.length} chars)`);
      return text;
    } catch (err) {
      this.logger.error(`[AUDIO] Reserva Gemini também falhou pra ${phone}: ${err.message}`);
      return '';
    }
  }

  private async downloadAndStoreInboundAudio(tenantId: string, phone: string, messageId: string, tenantToken: string, queueKey: string) {
    const downloaded = await this.uazapiProvider.downloadImageUrl(messageId, tenantToken);
    if (!downloaded) {
      this.logger.warn(`[AUDIO-STORE] uazapi não devolveu fileURL pro áudio de ${phone} (messageId=${messageId}) — não persistido`);
      return;
    }
    const { lead } = await this.leadsService.findOrCreate(phone, tenantId);
    const audioResponse = await axios.get(downloaded.fileURL, { responseType: 'arraybuffer' });
    const buffer = Buffer.from(audioResponse.data);
    const audioUrl = await this.mediaService.uploadLeadAudio(buffer, tenantId, lead.id, downloaded.mimetype || 'audio/ogg');
    this.pendingAudioUrl.set(queueKey, audioUrl);
    this.logger.log(`🎙️ [AUDIO-STORE] Áudio de ${phone} salvo no R2: ${audioUrl}`);
  }

  // Detecta quando a IA está prestes a enviar a mesma resposta pela 3ª vez seguida (loop de repetição).
  // Se detectado, desativa a IA e bloqueia o envio — evita gastar tokens/mensagens num loop infinito.
  private async detectAndBlockLoop(
    conversationId: string,
    leadId: string,
    tenantId: string,
    phone: string,
    reply: string | undefined,
  ): Promise<boolean> {
    const normalized = reply?.trim().toLowerCase();
    if (!normalized) return false;
    const lastReplies = await this.leadsService.getLastAiReplies(conversationId, 2);
    const isLoop = lastReplies.length === 2 && lastReplies.every((r) => r.trim().toLowerCase() === normalized);
    if (isLoop) {
      await this.leadsService.toggleAi(leadId, false, tenantId);
      this.logger.warn(`🔁 [LOOP] Resposta repetida 3x seguidas detectada para ${phone} (tenant ${tenantId}) — IA desativada automaticamente, envio bloqueado`);
      await this.notifyLoopDetected(tenantId, leadId, phone, reply!);
    }
    return isLoop;
  }

  // Envia um alerta via WhatsApp SOMENTE para o número fixo de monitoramento (ADMIN_ALERT_PHONE)
  // quando um loop de repetição é detectado e a IA é desativada automaticamente.
  private async notifyLoopDetected(tenantId: string, leadId: string, phone: string, repeatedReply: string): Promise<void> {
    const adminPhone = this.configService.get<string>('ADMIN_ALERT_PHONE');
    const adminToken = this.configService.get<string>('UAZAPI_TOKEN');
    if (!adminPhone || !adminToken) return;

    try {
      const [lead, tenantConfig] = await Promise.all([
        this.leadsService.findOne(leadId),
        this.whatsappConfigService.getByTenant(tenantId),
      ]);
      const tenantName = tenantConfig?.displayName ?? tenantId;
      const baseUrl = this.configService.get<string>('UAZAPI_BASE_URL') ?? '';
      const alertText = `⚠️ *Loop de repetição detectado!*\n\nLead: *${lead?.name || phone}*\nTenant: *${tenantName}*\nResposta repetida 3x seguidas:\n"${repeatedReply.substring(0, 200)}"\n\nA IA foi desativada automaticamente. Verifique o Kanban.`;
      await axios.post(`${baseUrl}/send/text`, { number: adminPhone, text: alertText }, { headers: { token: adminToken } });
      this.logger.warn(`[LOOP-ALERT] Alerta enviado para ${adminPhone} — lead ${lead?.name || phone} (tenant ${tenantName})`);
    } catch (err) {
      this.logger.error(`[LOOP-ALERT] Falha ao enviar alerta de loop: ${err.message}`);
    }
  }

  private async processMessage(tenantId: string, phone: string, combinedText: string, messageKeyId: string, pushName?: string | null) {
    const { lead, conversation } = await this.leadsService.findOrCreate(phone, tenantId, pushName);

    // Imagem baixada no handler do webhook (ver IMAGE_ANALYSIS_TENANT_IDS)
    // pendente pra este phone — consumida aqui, uma vez, e usada tanto pra
    // persistir a URL na mensagem quanto pro conteúdo multimodal do motor
    // dynamic_modules logo abaixo.
    const queueKey = `${tenantId}:${phone}`;
    const pendingImageUrl = this.pendingImageUrl.get(queueKey);
    if (pendingImageUrl) this.pendingImageUrl.delete(queueKey);
    const pendingAudioUrl = this.pendingAudioUrl.get(queueKey);
    if (pendingAudioUrl) this.pendingAudioUrl.delete(queueKey);
    const storedMedia = this.pendingMedia.get(queueKey) ?? [];
    this.pendingMedia.delete(queueKey);

    // O Gemini (endpoint OpenAI-compatible) rejeita image_url apontando pra uma
    // URL remota (400 sem corpo, testado direto na API) — só aceita a imagem
    // como data URI base64. OpenAI aceita as duas formas, então convertemos
    // aqui pra funcionar com qualquer provedor do failover. A URL do R2 em si
    // (pendingImageUrl) continua sendo usada pra persistir a mensagem/Kanban.
    let imageDataUri: string | undefined;
    if (pendingImageUrl) {
      try {
        const imgResp = await axios.get(pendingImageUrl, { responseType: 'arraybuffer' });
        const mime = imgResp.headers['content-type'] || 'image/jpeg';
        imageDataUri = `data:${mime};base64,${Buffer.from(imgResp.data).toString('base64')}`;
      } catch (err) {
        this.logger.error(`[IMG-ANALYSIS] Falha ao converter imagem pra base64 (${phone}): ${err.message}`);
      }
    }

    if (storedMedia.length === 0) {
      await this.leadsService.saveMessage(
        conversation.id, 'inbound', phone, combinedText, messageKeyId,
        pendingImageUrl ?? pendingAudioUrl,
        pendingImageUrl ? 'image' : pendingAudioUrl ? 'audio' : 'text',
      );
    } else {
      // Cada foto/vídeo/documento vira uma mensagem própria (com o arquivo); o texto que
      // sobrar da junção do debounce vira outra, como antes.
      const remainingText = removeQueuedLines(combinedText, storedMedia.map((m) => m.queuedLine));
      for (const [i, m] of storedMedia.entries()) {
        await this.leadsService.saveMessage(
          conversation.id, 'inbound', phone, m.content, i === 0 && !remainingText ? messageKeyId : undefined, m.url, m.type,
        );
      }
      if (remainingText) {
        await this.leadsService.saveMessage(
          conversation.id, 'inbound', phone, remainingText, messageKeyId,
          pendingAudioUrl, pendingAudioUrl ? 'audio' : 'text',
        );
      }
    }
    await this.leadsService.update(lead.id, { lastMessageAt: new Date() });
    // Lead respondeu → reinicia o relógio de ociosidade da cadência de follow-up
    // (se houver cadência configurada pra raia atual do lead).
    await this.followupService.resetCadenceOnReply(tenantId, lead);

    // STOP determinístico: roda DEPOIS do reset acima (senão o reset re-ativaria
    // a pausa desta mesma mensagem). Ver STOP_FOLLOWUP_REGEX.
    if (STOP_FOLLOWUP_TENANT_IDS.includes(tenantId) && STOP_FOLLOWUP_REGEX.test(combinedText)) {
      await this.leadsService.update(lead.id, { nurturePaused: true } as any, tenantId);
      this.logger.warn(`[FOLLOWUP-STOP] Pedido de parar detectado (regex) — nurture pausado pro lead ${lead.id} (${phone})`);
    }

    // Se IA desativada (etiquetado como inativo), apenas salva e notifica frontend — nunca responde
    const aiEnabled = await this.leadsService.getAiEnabled(lead.id);
    if (!aiEnabled) {
      this.logger.log(`IA desativada para ${phone} — mensagem ignorada (lead etiquetado ou operador assumiu)`);
      const updatedLead = await this.leadsService.findOne(lead.id);
      this.leadsGateway.emitLeadUpdated(updatedLead);
      return;
    }

    // Tenant suspenso pelo admin (inadimplência): não apaga nada e continua salvando
    // as mensagens (o operador consegue ver no Kanban se logar), mas a IA não responde
    // até o admin reativar. Login do painel já é bloqueado separadamente (auth.service/jwt.strategy).
    const tenantConfigForActive = await this.whatsappConfigService.getByTenant(tenantId);
    if (tenantConfigForActive?.isActive === false) {
      this.logger.log(`Tenant ${tenantId} suspenso — mensagem de ${phone} salva, IA não responde`);
      const updatedLead = await this.leadsService.findOne(lead.id);
      this.leadsGateway.emitLeadUpdated(updatedLead);
      return;
    }

    // Modo teste da IA (Admin → cliente): só responde ao número configurado; os demais
    // ficam salvos no Kanban, sem resposta. Ver evolution/test-phone.util.ts.
    if (!isAllowedInTestMode(tenantConfigForActive?.testOnlyPhone, phone)) {
      this.logger.log(`[TEST-ONLY] Tenant ${tenantId} em modo teste — ${phone} fora do número liberado, IA não responde`);
      const updatedLead = await this.leadsService.findOne(lead.id);
      this.leadsGateway.emitLeadUpdated(updatedLead);
      return;
    }

    // Proteção anti-loop/economia de token: com a IA ligada, a cada 100 msgs inbound,
    // desliga a IA e alerta o admin. Se a IA já estiver desligada (operador assumiu),
    // essa checagem é ignorada (aiEnabled já retornou acima).
    const msgCount = await this.leadsService.countInboundMessages(conversation.id);
    if (msgCount > 0 && msgCount % 100 === 0) {
      const adminPhone = this.configService.get<string>('ADMIN_ALERT_PHONE');
      const adminToken = this.configService.get<string>('UAZAPI_TOKEN');
      if (adminPhone && adminToken) {
        const baseUrl = this.configService.get<string>('UAZAPI_BASE_URL') ?? '';
        const tenantName = (await this.whatsappConfigService.getByTenant(tenantId))?.displayName ?? tenantId;
        const alertText = `⚠️ *Conversa muito longa com a IA!*\n\nLead: *${lead.name || phone}*\nTenant: *${tenantName}*\nMensagens: *${msgCount} msgs*\n\nA IA foi desativada automaticamente. Verifique o Kanban.`;
        try {
          await axios.post(`${baseUrl}/send/text`, { number: adminPhone, text: alertText }, { headers: { token: adminToken } });
          this.logger.warn(`[ANTI-LOOP] Alerta enviado ao admin — ${lead.name || phone} (${msgCount} msgs)`);
        } catch (err) {
          this.logger.error(`[ANTI-LOOP] Falha ao enviar alerta: ${err.message}`);
        }
      }
      await this.leadsService.toggleAi(lead.id, false);
      this.logger.warn(`[ANTI-LOOP] IA desligada — lead ${phone} (${msgCount} msgs)`);
      const updatedLead = await this.leadsService.findOne(lead.id);
      this.leadsGateway.emitLeadUpdated(updatedLead);
      return;
    }

    // Lead perdido voltou a falar (sem estar desativado): reinicia como lead_frio
    if (lead.stage === 'perdido') {
      await this.leadsService.updateStage(lead.id, 'lead_frio' as any, 'system');
      lead.stage = 'lead_frio' as any;
      this.logger.log(`Lead ${phone} era perdido — movido para lead_frio ao retornar`);
    }

    // Config + token do tenant — todo envio uazapi DEVE usar o token da instância deste cliente.
    const instanceConfig = tenantConfigForActive;
    const tenantToken = instanceConfig?.instanceToken ?? undefined;

    // Handoff por palavra-chave (ver PURCHASE_HANDOFF_TENANT_IDS) — roda ANTES da
    // IA, determinístico. Se bater, não chama IA nenhuma: responde o handoff,
    // desliga a IA do lead e avisa o número cadastrado em Configurações.
    if (PURCHASE_HANDOFF_TENANT_IDS.includes(tenantId)) {
      const matchedKeyword = matchPurchaseHandoffKeyword(combinedText);
      if (matchedKeyword) {
        this.logger.warn(`[PURCHASE-HANDOFF] "${matchedKeyword}" detectada em "${combinedText.substring(0, 60)}" — encaminhando ${phone} sem IA`);
        const handoffReply = 'Perfeito! Vou deixar tudo encaminhado e o Alex já continua com você pra confirmar certinho, tá bom? 😊';
        await this.evolutionService.sendTextMessage(phone, handoffReply, tenantToken, tenantId, { dynamicTyping: !!instanceConfig?.bubbleMode });
        await this.leadsService.saveMessage(conversation.id, 'outbound', 'ai', handoffReply);
        await this.leadsService.toggleAi(lead.id, false);
        await this.markAlexHandoffLabel(lead, phone, tenantId);
        this.notifyAlexHandoff(lead, pushName ?? null, instanceConfig, tenantToken, tenantId, { source: 'keyword', keyword: matchedKeyword }, combinedText);
        const updatedLead = await this.leadsService.findOne(lead.id);
        this.leadsGateway.emitLeadUpdated(updatedLead);
        return;
      }
    }

    // Só avisa (sem handoff) — a IA segue o fluxo normal abaixo.
    this.maybeNotifyPurchaseIntent(lead, instanceConfig, tenantToken, tenantId, combinedText);

    // Mostra "digitando..." enquanto a IA processa
    void this.evolutionService.sendTypingIndicator(phone, 5000, tenantToken);

    const allMedia = await this.mediaService.listAll(tenantId);

    // Detecta links de Instagram (reel/post) e mapeia para mídia cadastrada
    const reelCodes = MediaService.extractReelCodes(combinedText);
    let extraSystemContext: string | undefined;
    if (reelCodes.length > 0) {
      const matchedMedia = allMedia.find(m =>
        Array.isArray(m.reelCodes) && m.reelCodes.some(c => reelCodes.includes(c)),
      );
      if (matchedMedia) {
        extraSystemContext = `════════ LINK DO INSTAGRAM RECONHECIDO ════════
A cliente enviou um link do Instagram que corresponde à mídia cadastrada:
- Mídia: ${matchedMedia.name}
- ID exato (use em mediaName se for enviar): "${matchedMedia.name}"

Use essa informação: a cliente JÁ definiu qual produto quer (textura e tamanho estão no nome da mídia). NÃO pergunte de novo textura/tamanho. Avance pra qualificação (REGRA #0 — perguntar se ela usa mega hair ou é primeira vez) ou, se ela já passou disso, ofereça enviar essa mídia.
═══════════════════════════════════════════════════`;
        this.logger.log(`📷 [REEL MATCH] ${lead.phone} → mídia "${matchedMedia.name}"`);
      } else {
        extraSystemContext = `════════ LINK DO INSTAGRAM NÃO RECONHECIDO ════════
A cliente enviou um link do Instagram, mas o reel/post NÃO está cadastrado no catálogo da loja. Vc NÃO consegue ver o conteúdo do link.

NUNCA finja que viu o vídeo/foto. Responda pedindo descrição em palavras: "Recebi seu link, linda! Mas aqui no nosso sistema não abre. Me conta: o cabelo que você gostou é ondulado ou cacheado? E mais ou menos qual tamanho em cm? 😊"

Se a REGRA #0 (qualificação) ainda não foi atendida, pergunte ela ANTES de pedir textura/tamanho.
═══════════════════════════════════════════════════`;
        this.logger.log(`📷 [REEL UNKNOWN] ${lead.phone} → codes=${reelCodes.join(',')}`);
      }
    }

    // ── AGENTE ÚNICO + MÓDULOS DINÂMICOS (protótipo, 2026-07) ──────────────
    // Gate por tenant (whatsapp_config.prompt_engine='dynamic_modules') — hoje
    // só ligado pro alex_teste. Mesma resposta JSON, mesmo pós-processamento
    // abaixo; a diferença é que não há handoff/agentId, só o registro de quais
    // módulos foram carregados (persistido pra continuidade no próximo turno).
    let aiResponse: AiResponse | null = null;
    // Agenda com profissionais (tenant_schedules.mode='professionals' + IA autorizada): regras,
    // serviços e horários entram no prompt; null = fluxo de agendamento antigo. Multi-agente fora.
    const agendaParts: AgendaPromptParts | null = instanceConfig?.multiAgentEnabled
      ? null
      : await this.agendaAiService.prepare(tenantId, lead).catch((err) => {
          this.logger.error(`[AGENDA-IA] Falha ao montar a agenda (${phone}): ${err?.message} — seguindo sem agenda`);
          return null;
        });
    if (instanceConfig?.promptEngine === 'dynamic_modules') {
      try {
        const result = await this.promptModulesService.chatForLead(tenantId, lead, combinedText, imageDataUri, !!instanceConfig?.bubbleMode, agendaParts);
        if (result) {
          aiResponse = result.aiResponse;
          // Persiste só o sinal deste turno (freshNames), não a união carregada
          // — o arraste pro turno seguinte é calculado em selectModules e dura
          // 1 turno; guardar a união aqui faria o conjunto crescer sem parar.
          await this.leadsService.update(lead.id, { activeModules: result.freshNames } as any);
          this.logger.log(`[DYNAMIC-MODULES] módulos=[${result.moduleNames.join(',') || '-'}] (${phone})`);
        } else {
          this.logger.warn(`[DYNAMIC-MODULES] Tenant ${tenantId} sem módulos cadastrados — usando fluxo single-prompt`);
        }
      } catch (err) {
        this.logger.error(`[DYNAMIC-MODULES] Erro ao processar (${phone}): ${err?.message} — fallback pro fluxo single-prompt`);
      }
    }

    // ── MULTI-AGENTE ──────────────────────────────────────────────────────
    // O agente atual do lead responde com o MESMO contrato JSON do single-prompt;
    // a resposta cai no MESMO pós-processamento abaixo (loop, tags, agendamento,
    // mídia, envio). Handoff entre agentes é resolvido dentro do chatForLead.
    // Falha ou tenant sem agentes ativos → fallback pro fluxo single-prompt.
    if (!aiResponse && instanceConfig?.multiAgentEnabled) {
      try {
        // Hardcode temporário: tenant da demo de prospecção ativa (claudia_teste@hotmail.com)
        // usa gemini-2.5-pro em vez do default — pedido pontual do usuário, não generalizar.
        // Se o 2.5-pro falhar (ex: instabilidade/desligamento momentâneo do Google),
        // cai pro gemini-3.6-flash (ainda Gemini) ANTES de ir pro OpenAI — pedido do
        // usuário pra não perder qualidade de resposta indo direto pro gpt-4o-mini.
        const isClaudiaTeste = tenantId === '1ff3f0b3-52d1-4e89-b7bf-552d0556de29';
        const modelOverride = isClaudiaTeste ? 'gemini-2.5-pro' : undefined;
        const fallbackModelOverride = isClaudiaTeste ? 'gemini-3.6-flash' : undefined;
        const result = await this.agentsService.chatForLead(tenantId, lead, combinedText, allMedia, extraSystemContext, modelOverride, fallbackModelOverride);
        if (result) {
          aiResponse = result.aiResponse;
          // Persiste o agente atual no lead pra próxima mensagem continuar com ele
          if (result.agentId !== lead.currentAgentId) {
            await this.leadsService.update(lead.id, { currentAgentId: result.agentId } as any);
          }
          if (result.handoffOccurred) {
            this.logger.log(`[MULTI-AGENT] Handoff: ${result.transferredFrom} → ${result.agentName} (${phone})`);
          } else {
            this.logger.log(`[MULTI-AGENT] ${result.agentName} respondeu (${phone})`);
          }
        } else {
          this.logger.warn(`[MULTI-AGENT] Tenant ${tenantId} sem agentes ativos — usando fluxo single-prompt`);
        }
      } catch (err) {
        this.logger.error(`[MULTI-AGENT] Erro ao processar (${phone}): ${err?.message} — fallback pro fluxo single-prompt`);
      }
    }

    if (!aiResponse) {
      // Sem prompt configurado → IA não responde (cada cliente tem seu próprio prompt)
      // Mensagem já foi salva acima (saveMessage inbound) — não salva de novo
      if (instanceConfig?.agentType === 'megahair' && !instanceConfig?.customPromptMegaHair?.trim()) {
        this.logger.warn(`[MEGAHAIR] Prompt não configurado para tenant ${tenantId} — mensagem ignorada`);
        const updatedLead = await this.leadsService.findOne(lead.id);
        this.leadsGateway.emitLeadUpdated(updatedLead);
        return;
      }
      const schedulingHandoffEnabled = instanceConfig?.schedulingHandoffEnabled ?? false;
      // Só carrega a agenda quando a IA pode agendar sozinha — tenant sem agenda
      // configurada (ou desligada) recebe null e o comportamento antigo (09:00 fixo).
      const availabilityBlock = schedulingHandoffEnabled ? null : await this.scheduleService.buildAvailabilityBlock(tenantId);
      // Regra de bolhas colada no prompt do cliente: fica no prefixo estático (antes
      // de JSON/extra/data), então não quebra o cache.
      const megaHairPrompt = instanceConfig?.customPromptMegaHair
        ? (instanceConfig.bubbleMode ? `${instanceConfig.customPromptMegaHair}\n\n${bubbleRuleBlockFor(tenantId)}` : instanceConfig.customPromptMegaHair)
        : undefined;
      aiResponse = await this.aiService.processMessageMegaHair(lead, combinedText, allMedia, megaHairPrompt, extraSystemContext, imageDataUri, schedulingHandoffEnabled, availabilityBlock,
        agendaParts ? { format: buildLegacyAgendaFormat(agendaParts), dynamic: agendaParts.dynamic } : null);
    }

    // Agenda com profissionais: a IA pediu consulta de horários → grava o pedido e chama a IA de
    // novo (mesmo motor, mesma conversa), agora com os HORÁRIOS LIVRES no fim do prompt.
    if (agendaParts && aiResponse.action === 'check_availability') {
      aiResponse = await this.runAgendaSecondPass(tenantId, lead, aiResponse, agendaParts, { instanceConfig, combinedText, imageDataUri, allMedia, extraSystemContext });
    }
    this.logger.log(`IA respondeu [stage=${aiResponse.stage}] [action=${aiResponse.action}] [tags=${JSON.stringify(aiResponse.tags ?? [])}]: ${aiResponse.reply}`);
    // Trava de saudação repetida: se a IA já falou com a cliente nas últimas 24h, corta
    // "Oooi"/"Seja bem-vinda"/"Eu sou a Lu" do começo da resposta antes de enviar.
    if (REPEATED_GREETING_GUARD_TENANT_IDS.includes(tenantId) && aiResponse.reply) {
      const lastAiAt = await this.leadsService.getLastAiReplyAt(conversation.id);
      if (lastAiAt && Date.now() - new Date(lastAiAt).getTime() < REPEATED_GREETING_WINDOW_MS) {
        const cleaned = stripRepeatedGreeting(aiResponse.reply);
        if (cleaned !== aiResponse.reply) {
          this.logger.log(`✂️ [SAUDAÇÃO] Saudação repetida cortada para ${phone}: "${aiResponse.reply.substring(0, 50)}" → "${cleaned.substring(0, 50)}"`);
          aiResponse.reply = cleaned;
        }
      }
    }


    // Trava de "recebi sua foto" sem foto (ver photo-claim-guard.util.ts). Não mexe em resposta
    // que agenda/remarca/cancela: ali o texto acompanha a ação.
    if (PHOTO_CLAIM_GUARD_TENANT_IDS.has(tenantId) && aiResponse.reply && ['none', 'send_media', undefined].includes(aiResponse.action)) {
      const history = await this.leadsService.getInboundTexts(conversation.id, 300);
      const replacement = checkPhotoClaim(aiResponse.reply, combinedText ?? '', history);
      if (replacement) {
        this.logger.warn(`📷 [PHOTO-CLAIM] IA disse que recebeu foto que não chegou (${phone}): "${aiResponse.reply.substring(0, 80)}"`);
        aiResponse.reply = replacement;
        aiResponse.action = 'none';
        aiResponse.mediaName = undefined;
      }
    }

    // Trava de cor (ver media-color-guard.util.ts): foto/vídeo de cabelo só sai depois que a
    // cliente disse a cor que quer, e loiro só para quem falou em loiro/clarear. Mídia de técnica
    // (fita, queratina, tela) passa. Se nada sobrar, a IA pergunta a cor em vez de mandar a mídia.
    if (MEDIA_COLOR_GUARD_TENANT_IDS.has(tenantId) && aiResponse.action === 'send_media' && aiResponse.mediaName) {
      const requested = (Array.isArray(aiResponse.mediaName) ? aiResponse.mediaName : [aiResponse.mediaName]).filter(Boolean) as string[];
      const leadText = `${await this.leadsService.getInboundTexts(conversation.id)}\n${combinedText ?? ''}`;
      const colorCheck = filterMediaByColor(requested, leadText);
      if (colorCheck.blocked.length > 0) {
        this.logger.warn(`🎨 [MEDIA-COLOR] Mídia de cabelo barrada para ${phone} (cor não pedida): ${colorCheck.blocked.join(', ')}`);
        if (colorCheck.allowed.length > 0) {
          aiResponse.mediaName = colorCheck.allowed;
        } else {
          aiResponse.action = 'none';
          aiResponse.mediaName = undefined;
          aiResponse.reply = MEDIA_COLOR_ASK_REPLY;
        }
      }
    }

    // Trava de chave Pix inventada (ver pix-key-guard.util.ts): chave que não está escrita no
    // prompt do tenant não sai. A resposta vira "a equipe te manda", o lead vai pro humano
    // (shouldIgnore, mesmo caminho de encaminhamento de sempre) e a dona é avisada.
    if (PIX_KEY_GUARD_TENANT_IDS.has(tenantId) && aiResponse.reply) {
      const allowedSource = [instanceConfig?.customPromptMegaHair, instanceConfig?.customPromptSofia].filter(Boolean).join('\n');
      const pixCheck = checkPixKeys(aiResponse.reply, allowedSource);
      if (pixCheck.blocked) {
        this.logger.warn(`🛑 [PIX-GUARD] Chave Pix fora do prompt barrada para ${phone}: ${pixCheck.reasons.join('; ')}`);
        aiResponse.reply = PIX_KEY_BLOCKED_REPLY;
        aiResponse.shouldIgnore = true;
        const notifyPhone = instanceConfig?.notificationPhone;
        if (notifyPhone) {
          const who = lead.name || pushName || phone;
          const text = `💳 *Cliente pedindo dados de pagamento*\n\n${who} (${phone}) pediu a chave Pix. A IA não envia chave que não esteja cadastrada no prompt, então passou o atendimento para a equipe.\n\nResponda a cliente com a chave correta.`;
          this.evolutionService.sendTextMessage(notifyPhone, text, tenantToken, tenantId)
            .catch(err => this.logger.error(`[PIX-GUARD] Falha ao avisar a dona (${notifyPhone}): ${err.message}`));
        }
      }
    }

    // CAMADA DE SEGURANÇA: resposta idêntica às 2 últimas (loop) → bloqueia envio e desativa a IA
    if (await this.detectAndBlockLoop(conversation.id, lead.id, tenantId, phone, aiResponse.reply)) {
      const updatedLead = await this.leadsService.findOne(lead.id);
      this.leadsGateway.emitLeadUpdated(updatedLead);
      return;
    }

    // Ações de calendário — roda ANTES do shouldIgnore: a IA pode confirmar um
    // agendamento e já encaminhar pro humano (shouldIgnore=true) na MESMA resposta
    // (ex: "Combinado! ... Vou deixar encaminhado com o Alex"). Se ficasse depois do
    // early-return do shouldIgnore, o agendamento nunca seria criado nesse caso.
    const action = aiResponse.action;

    // Agenda com profissionais: agenda/remarca/cancela de verdade e ajusta o reply ao resultado.
    if (agendaParts) {
      await this.agendaAiService.applyAction(tenantId, lead, aiResponse, agendaParts);
    }

    // Agendamento interno (tabela appointments) — não usa Google Calendar
    if (!agendaParts && action === 'schedule' && aiResponse.appointmentDateTime) {
      try {
        const startDateTime = this.parseBrazilianDateTime(aiResponse.appointmentDateTime);
        // Reconfirma o horário no momento da criação — protege contra corrida (2 clientes
        // fechando o mesmo horário quase ao mesmo tempo) e contra a IA alucinar um horário
        // fora da lista oferecida. Tenant sem agenda ativa: sempre true (comportamento antigo).
        const slotOk = await this.scheduleService.isSlotAvailable(tenantId, startDateTime, lead.id);
        if (!slotOk) {
          const alternatives = await this.scheduleService.nextAvailableSlots(tenantId, 3);
          aiResponse.reply = alternatives.length
            ? `Esse horário acabou de ser preenchido 😕 Tenho livre: ${alternatives.join(', ')}. Qual fica melhor pra vc?`
            : `Esse horário acabou de ser preenchido 😕 Deixa eu verificar outro horário certinho e já te aviso.`;
          aiResponse.stage = 'lead_quente';
          aiResponse.action = 'none';
        } else {
          // Cancela agendamento anterior do mesmo lead antes de criar o novo (reagendamento)
          const canceled = await this.appointmentsService.cancelActiveByLeadId(lead.id);
          if (canceled > 0) {
            this.logger.log(`📅 [MEGAHAIR] ${canceled} agendamento(s) anterior(es) cancelado(s) para ${lead.phone}`);
          }
          const tenantSchedule = await this.scheduleService.getSchedule(tenantId);
          const endDateTime = tenantSchedule.enabled ? new Date(startDateTime.getTime() + tenantSchedule.slotMinutes * 60000) : null;
          await this.appointmentsService.create({
            tenantId,
            leadId: lead.id,
            clientName: lead.name || lead.phone,
            clientPhone: lead.phone,
            service: aiResponse.appointmentService ?? 'mega_hair',
            value: aiResponse.appointmentValue ?? null,
            status: 'agendado',
            startDateTime,
            endDateTime,
          });
          await this.leadsService.update(lead.id, { appointmentAt: startDateTime });
          this.logger.log(`📅 [MEGAHAIR] Agendamento criado para ${lead.phone} em ${startDateTime.toISOString()}`);
        }
      } catch (err: any) {
        this.logger.error(`Erro ao criar agendamento MegaHair: ${err.message}`);
      }
    }

    if (!agendaParts && action === 'cancel' && lead.calendarEventId) {
      await this.calendarService.cancelAppointment(lead.calendarEventId);
      await this.leadsService.update(lead.id, { calendarEventId: null, calendarEventLink: null, appointmentAt: null });
    }

    if (!agendaParts && action === 'reschedule' && aiResponse.appointmentDateTime) {
      const newDateTime = this.parseBrazilianDateTime(aiResponse.appointmentDateTime);
      const { available, conflictingEvent } = await this.calendarService.checkAvailability(newDateTime);

      if (!available) {
        this.logger.warn(`Reagendamento bloqueado — horário ocupado: ${newDateTime.toISOString()}`);
        const busyReply = `Esse horário também está ocupado (${conflictingEvent}). Tem outro horário de preferência? 😊`;
        await this.evolutionService.sendTextMessage(phone, busyReply, tenantToken, tenantId, { dynamicTyping: !!instanceConfig?.bubbleMode });
        await this.leadsService.saveMessage(conversation.id, 'outbound', 'ai', busyReply);
        const updatedLead = await this.leadsService.findOne(lead.id);
        this.leadsGateway.emitLeadUpdated(updatedLead);
        return;
      }

      if (lead.calendarEventId) {
        await this.calendarService.updateAppointment(lead.calendarEventId, newDateTime);
        await this.leadsService.update(lead.id, { appointmentAt: newDateTime });
      } else {
        const event = await this.calendarService.createAppointment({
          leadName: lead.name || lead.phone,
          phone: lead.phone,
          symptoms: lead.symptoms || '',
          startDateTime: newDateTime,
        });
        if (event) {
          await this.leadsService.update(lead.id, { calendarEventId: event.id, calendarEventLink: event.htmlLink, appointmentAt: newDateTime });
        }
      }
    }

    // CAMADA DE SEGURANÇA: Se shouldIgnore=true, não responder e sair
    if (aiResponse.shouldIgnore === true) {
      this.logger.warn(`Lead ${phone} marcado para ignorar. Aplicando etiquetas e não respondendo mais.`);

      // S&A: a IA desligou o lead (pedido de falar com o Alex/humano, produto definido e cliente
      // fechando, ou fora de escopo "vou deixar encaminhado com o Alex"). Mesmo tratamento do
      // encaminhamento por palavra-chave: etiqueta aguardando-alex + aviso ao Alex. Não avisa quando
      // a IA desligou por xingamento/emergência/lixo (ver ALEX_HANDOFF_SKIP_TAGS).
      if (ALEX_HANDOFF_TENANT_IDS.has(tenantId) && isNonNaturalHandoff(aiResponse.tags)) {
        // Pediu produto que não é cabelo natural (sintético etc.): etiqueta própria + aviso no número dedicado.
        await this.markAlexHandoffLabel(lead, phone, tenantId, NON_NATURAL_LABEL);
        this.notifyNonNaturalHandoff(lead, pushName ?? null, instanceConfig, tenantToken, tenantId, combinedText);
      } else if (ALEX_HANDOFF_TENANT_IDS.has(tenantId) && shouldNotifyAlexForAiHandoff(aiResponse.tags)) {
        await this.markAlexHandoffLabel(lead, phone, tenantId);
        this.notifyAlexHandoff(lead, pushName ?? null, instanceConfig, tenantToken, tenantId, { source: 'ia', reply: aiResponse.reply ?? '' }, combinedText);
      }

      // Se a IA pediu pra mandar mídia nesta mesma resposta (ex: último vídeo antes
      // de encaminhar pro humano), envia ANTES de desligar — senão o cliente fica
      // sem vídeo E sem texto (bug: o early-return abaixo pulava o bloco de mídia
      // que só rodava mais adiante no fluxo normal).
      let mediaSentCount = 0;
      let shouldIgnoreFallback: string | null = null;
      if (aiResponse.action === 'send_media' && aiResponse.mediaName) {
        const mediaResult = await this.sendMediaMessages(tenantId, phone, conversation.id, tenantToken, instanceConfig, aiResponse.mediaName);
        mediaSentCount = mediaResult.sentCount;
        if (mediaResult.sentCount === 0 && mediaResult.notFound.length > 0) {
          shouldIgnoreFallback = this.resolveMediaFallback(aiResponse.reply, mediaResult.notFound);
        }
      }

      // Envia a mensagem final UMA VEZ antes de silenciar
      const shouldIgnoreReply = shouldIgnoreFallback ?? aiResponse.reply;
      if (shouldIgnoreReply) {
        if (mediaSentCount > 0) await new Promise(r => setTimeout(r, 500));
        this.logger.log(`📤 [SHOULDIGNORE] Enviando ${shouldIgnoreReply.substring(0, 40)}...`);
        await this.evolutionService.sendTextMessage(phone, shouldIgnoreReply, tenantToken, tenantId, { dynamicTyping: !!instanceConfig?.bubbleMode });
        await this.leadsService.saveMessage(conversation.id, 'outbound', 'ai', shouldIgnoreReply.replace(/\|\|\|/g, '\n\n'));
      }

      // Aplica etiquetas na uazapi e salva no banco
      const tags = aiResponse.tags ?? [];
      if (tags.length > 0) {
        await this.applyTagsToLead(phone, tags, tenantId);
        const existingLabels: string[] = lead.labels ?? [];
        const mergedLabels = Array.from(new Set([...existingLabels, ...tags]));
        await this.leadsService.update(lead.id, { labels: mergedLabels } as any);
      }

      // Atualiza stage e desativa IA permanentemente para nunca mais responder
      const wasAgendado = lead.stage === 'agendado';
      if (aiResponse.stage) {
        await this.leadsService.updateStage(lead.id, aiResponse.stage as any, 'ai');
      }
      if (aiResponse.stage === 'agendado' && !wasAgendado) {
        this.notifyAppointmentScheduled(lead, instanceConfig, tenantToken, tenantId);
      }
      // PHOTO_HANDOFF_TENANT_IDS: todo encaminhamento avisa a dona. O da foto costuma vir no turno
      // SEGUINTE ao da imagem (a IA pede o tamanho antes), então não dá pra exigir imagem no turno.
      if (PHOTO_HANDOFF_TENANT_IDS.includes(tenantId)) {
        if (!aiResponse.stage && ['novo_lead', 'qualificando', 'lead_frio'].includes(lead.stage)) {
          await this.leadsService.updateStage(lead.id, 'lead_quente' as any, 'ai');
        }
        this.notifyPhotoHandoff(lead, pushName ?? null, instanceConfig, tenantToken, tenantId, aiResponse.fields?.symptoms, aiResponse.reply);
      }
      // shouldIgnore=true SEMPRE desativa a IA do lead, inclusive em tenants com
      // schedulingHandoffEnabled. Chegou a ficar "pontual" (IA seguia respondendo
      // depois do handoff) mas isso causou loop de pergunta repetida pós-handoff
      // (ex: Ingrid Hair / Ricardo, lead 5522988310304 — perguntava o nome de novo
      // depois de já ter encaminhado o pedido). Regra agora: só dispare shouldIgnore
      // depois de já ter colhido a informação necessária (isso é responsabilidade do
      // prompt), mas ao disparar, desligue de vez.
      await this.leadsService.toggleAi(lead.id, false);

      const updatedLead = await this.leadsService.findOne(lead.id);
      this.leadsGateway.emitLeadUpdated(updatedLead);
      return;
    }

    // Atualiza contexto e campos do lead
    const updatedContext = aiResponse.success
      ? this.aiService.buildUpdatedContext(lead, combinedText, aiResponse.rawJson!)
      : lead.aiContext;
    const updateData: any = { aiContext: updatedContext };

    if (aiResponse.temperature) updateData.temperature = aiResponse.temperature;
    if (aiResponse.fields) {
      const f = aiResponse.fields;
      if (f.name && f.name !== 'null') updateData.name = f.name;
      if (f.symptoms) updateData.symptoms = f.symptoms;
      if (f.urgency) updateData.urgency = f.urgency;
      if (f.availability) updateData.availability = f.availability;
      if (f.budget) updateData.budget = f.budget;
      if (f.qualificationScore !== undefined) updateData.qualificationScore = f.qualificationScore;
      if (f.qualificationStep !== undefined) updateData.qualificationStep = f.qualificationStep;
    }

    // Score definido pelo stage (IA não retorna score confiável)
    if (aiResponse.stage) {
      const stageScore: Record<string, number> = {
        novo_lead: 0, lead_frio: 20, lead_quente: 75, agendado: 90, vendas: 100, desliza_hair: 100, perdido: 5,
      };
      if (stageScore[aiResponse.stage] !== undefined) {
        updateData.qualificationScore = stageScore[aiResponse.stage];
      }
    }

    await this.leadsService.update(lead.id, updateData);

    // Aplica tags para respostas normais (sem shouldIgnore)
    const normalTags = (aiResponse.tags ?? []).filter(t => t);
    if (normalTags.length > 0) {
      const existingLabels: string[] = lead.labels ?? [];
      const newTags = normalTags.filter(t => !existingLabels.includes(t));
      if (newTags.length > 0) {
        await this.applyTagsToLead(phone, newTags, tenantId);
        const mergedLabels = Array.from(new Set([...existingLabels, ...newTags]));
        await this.leadsService.update(lead.id, { labels: mergedLabels } as any);
      }
    }

    // Salva histórico se o stage mudou — com proteção contra regressão
    if (aiResponse.stage && aiResponse.stage !== lead.stage) {
      const stageOrder: Record<string, number> = {
        novo_lead: 0, lead_frio: 1, lead_quente: 2,
        agendado: 3, vendas: 4, desliza_hair: 5, perdido: 4,
      };
      const currentOrder = stageOrder[lead.stage] ?? 0;
      const newOrder = stageOrder[aiResponse.stage] ?? 0;
      const canRegress = ['lead_frio', 'perdido'].includes(aiResponse.stage);

      if (newOrder >= currentOrder || canRegress) {
        await this.leadsService.updateStage(lead.id, aiResponse.stage as any, 'ai');
        if (aiResponse.stage === 'agendado') {
          this.notifyAppointmentScheduled(lead, instanceConfig, tenantToken, tenantId);
        }
        // stage=perdido (desistiu/pediu pra parar) → pausa follow-up automático.
        // Só pausa a cadência, NÃO desativa a IA — se o lead voltar a escrever,
        // resetCadenceOnReply já limpa a pausa e a Clara responde normal.
        if (aiResponse.stage === 'perdido') {
          await this.leadsService.update(lead.id, { nurturePaused: true } as any, tenantId);
        }
      } else {
        this.logger.warn(`Stage regressivo bloqueado: ${lead.stage} → ${aiResponse.stage}`);
      }
    }

    // Envio de mídia (imagem/vídeo cadastrada no sistema).
    // mediaName pode ser string (1 vídeo) ou array (vários — ex: "todos os lisos").
    let mediaNotFoundFallback: string | null = null;
    if (aiResponse.action === 'send_media' && aiResponse.mediaName) {
      const mediaResult = await this.sendMediaMessages(tenantId, phone, conversation.id, tenantToken, instanceConfig, aiResponse.mediaName);

      if (mediaResult.sentCount > 0) {
        // Envia o reply após todos os vídeos (com pequeno delay pra parecer natural).
        if (aiResponse.reply?.trim()) {
          if (COMPACT_REPLY_TENANT_IDS.includes(tenantId)) {
            aiResponse.reply = trimMediaReplyToQuestion(limitReplyBubblesAfterMedia(aiResponse.reply, 1));
          }
          await new Promise(r => setTimeout(r, 500));
          this.logger.log(`📤 [TEXT REPLY] Enviando resposta após mídias para ${phone}: ${aiResponse.reply.substring(0, 60)}...`);
          await this.evolutionService.sendTextMessage(phone, aiResponse.reply, tenantToken, tenantId, { dynamicTyping: !!instanceConfig?.bubbleMode });
          await this.leadsService.saveMessage(conversation.id, 'outbound', 'ai', aiResponse.reply.replace(/\|\|\|/g, '\n\n'));
          this.logger.log(`✅ [TEXT REPLY] Resposta enviada para ${phone}`);
        }
        const updatedLead = await this.leadsService.findOne(lead.id);
        this.leadsGateway.emitLeadUpdated(updatedLead);
        return;
      }
      // Mídia pedida mas não encontrada no catálogo — ver resolveMediaFallback() pra
      // regra de quando manter a reply (tem conteúdo próprio) vs. trocar pelo fallback
      // genérico (reply curta demais, depende da mídia pra fazer sentido).
      if (mediaResult.notFound.length > 0) {
        mediaNotFoundFallback = this.resolveMediaFallback(aiResponse.reply, mediaResult.notFound);
      }
      // Nenhuma mídia encontrada → cai pro envio de texto normal (reply da IA, ou fallback).
    }

    this.lastMessageWasAudio.delete(`${tenantId}:${phone}`);

    // Resposta sempre em texto (mesmo quando a mensagem do lead foi áudio).
    let finalReply = mediaNotFoundFallback ?? aiResponse.reply;
    if (COMPACT_REPLY_TENANT_IDS.includes(tenantId)) {
      finalReply = limitReplyBubblesAfterMedia(finalReply, 2);
    }
    this.logger.log(`📤 [TEXT] Enviando resposta para ${phone}: ${finalReply.substring(0, 60)}...`);
    await this.evolutionService.sendTextMessage(phone, finalReply, tenantToken, tenantId, { dynamicTyping: !!instanceConfig?.bubbleMode });
    this.logger.log(`✅ [TEXT] Resposta enviada para ${phone}`);

    await this.leadsService.saveMessage(conversation.id, 'outbound', 'ai', finalReply.replace(/\|\|\|/g, '\n\n'));

    const updatedLead = await this.leadsService.findOne(lead.id);
    this.leadsGateway.emitLeadUpdated(updatedLead);
  }

  // Notifica o número configurado pelo cliente (Configurações) sempre que um lead
  // vira "agendado" — disparo best-effort, não pode derrubar o fluxo de resposta ao lead.
  // Só dispara com schedulingHandoffEnabled=true — cliente que só quer aviso de
  // intenção de compra (ver PURCHASE_HANDOFF_TENANT_IDS, ex: S&A Cabelos Naturais)
  // desliga esse switch em Configurações pra não ser notificado de todo auto-agendamento.
  private notifyAppointmentScheduled(lead: any, instanceConfig: any, tenantToken: string | undefined, tenantId: string): void {
    if (!instanceConfig?.schedulingHandoffEnabled) return;
    const notificationPhone = instanceConfig?.notificationPhone;
    if (!notificationPhone) return;
    const text = `📅 Novo agendamento!\nCliente: ${lead.name || lead.phone}\nTelefone: ${lead.phone}`;
    this.evolutionService.sendTextMessage(notificationPhone, text, tenantToken, tenantId)
      .catch(err => this.logger.error(`[NOTIFY] Falha ao notificar agendamento pra ${notificationPhone}: ${err.message}`));
  }

  // Ver PHOTO_HANDOFF_TENANT_IDS. Salva a foto (R2, aparece no card) e, se a IA estava ligada,
  // responde o texto fixo, pausa a IA e avisa a dona. Com a IA já desligada só salva — a dona
  // já está atendendo. Retorna false em erro pra cair no fluxo padrão de imagem.
  private async handlePhotoHandoff(tenantId: string, phone: string, message: any, rawText: string, pushName: string | null): Promise<boolean> {
    const messageId: string = message.messageid;
    if (messageId && this.processedIds.has(messageId)) return true;
    if (messageId) {
      this.processedIds.add(messageId);
      setTimeout(() => this.processedIds.delete(messageId), 5 * 60 * 1000);
    }
    // Marca antes de qualquer await: as outras fotos do álbum chegam em paralelo.
    const key = `${tenantId}:${phone}`;
    const firstPhoto = Date.now() - (this.photoHandoffAt.get(key) ?? 0) > PHOTO_HANDOFF_COOLDOWN_MS;
    if (firstPhoto) this.photoHandoffAt.set(key, Date.now());

    try {
      const { lead, conversation } = await this.leadsService.findOrCreate(phone, tenantId, pushName);
      const tenantToken = await this.whatsappConfigService.getTokenByTenant(tenantId);
      let imageUrl: string | undefined;
      try {
        const downloaded = await this.uazapiProvider.downloadImageUrl(messageId, tenantToken);
        if (downloaded) {
          const img = await axios.get(downloaded.fileURL, { responseType: 'arraybuffer', maxContentLength: MAX_INBOUND_FILE_BYTES });
          imageUrl = await this.mediaService.uploadInboundImage(Buffer.from(img.data), tenantId, lead.id, downloaded.mimetype);
        }
      } catch (err) {
        this.logger.error(`[PHOTO-HANDOFF] Foto de ${phone} não foi salva no R2: ${err.message} — segue só com o registro`);
      }
      const content = rawText ? `[imagem] ${rawText}` : '[imagem]';
      await this.leadsService.saveMessage(conversation.id, 'inbound', phone, content, messageId, imageUrl, imageUrl ? 'image' : undefined);
      await this.leadsService.update(lead.id, { lastMessageAt: new Date() } as any);
      await this.followupService.resetCadenceOnReply(tenantId, lead);

      const cfg = await this.whatsappConfigService.getByTenant(tenantId);
      const canReply = firstPhoto
        && cfg?.isActive !== false
        && isAllowedInTestMode(cfg?.testOnlyPhone, phone)
        && await this.leadsService.getAiEnabled(lead.id);
      if (canReply) {
        this.logger.log(`📸 [PHOTO-HANDOFF] ${phone} mandou foto — IA pausada, avisando a dona`);
        await this.evolutionService.sendTextMessage(phone, PHOTO_HANDOFF_REPLY, tenantToken, tenantId, { dynamicTyping: !!cfg?.bubbleMode });
        await this.leadsService.saveMessage(conversation.id, 'outbound', 'ai', PHOTO_HANDOFF_REPLY);
        await this.leadsService.toggleAi(lead.id, false);
        if (['novo_lead', 'qualificando', 'lead_frio'].includes(lead.stage)) {
          await this.leadsService.updateStage(lead.id, 'lead_quente' as any, 'ai');
        }
        this.notifyPhotoHandoff(lead, pushName, cfg, tenantToken, tenantId);
      }
      this.leadsGateway.emitLeadUpdated(await this.leadsService.findOne(lead.id, tenantId));
      return true;
    } catch (err) {
      this.logger.error(`[PHOTO-HANDOFF] Erro com a foto de ${phone}: ${err.message} — cai pro fluxo padrão`);
      if (firstPhoto) this.photoHandoffAt.delete(key);
      if (messageId) this.processedIds.delete(messageId); // senão o fluxo padrão descarta como duplicada
      return false;
    }
  }

  // Aviso pra dona (número de Configurações) de que a IA pausou e passou a cliente pra ela.
  // Sem `aiReply`: handoff fixo da foto. Com `aiReply`: a IA encaminhou (foto ou outro motivo,
  // ex.: pedido de colocação) — `notes` é o que ela anotou (cabelo da cliente + o que ela quer).
  private notifyPhotoHandoff(lead: any, pushName: string | null, cfg: any, tenantToken: string | undefined, tenantId: string, notes?: string | null, aiReply?: string | null): void {
    const notificationPhone = cfg?.notificationPhone;
    if (!notificationPhone) return;
    const head = aiReply ? '🔔 A IA passou uma cliente pra você!' : '📸 Cliente mandou foto do cabelo pra orçamento!';
    const tail = aiReply
      ? `\nÚltima resposta da IA: "${aiReply.replace(/\|\|\|/g, ' ').slice(0, 200)}"\nA IA pausou nessa conversa — continue o atendimento.`
      : '\nA IA pausou nessa conversa — avalie a foto e passe as gramas e o valor.';
    const text = `${head}\nCliente: ${lead.name || pushName || lead.phone}\nTelefone: ${lead.phone}${notes ? `\nAnotação da IA: ${notes}` : ''}${tail}`;
    this.evolutionService.sendTextMessage(notificationPhone, text, tenantToken, tenantId)
      .catch(err => this.logger.error(`[NOTIFY] Falha ao avisar foto pra ${notificationPhone}: ${err.message}`));
  }

  // Ver PURCHASE_NOTIFY_ONLY_TENANT_IDS. Sem número cadastrado não consome o cooldown:
  // quando o cliente preencher o número, a próxima menção já avisa.
  private maybeNotifyPurchaseIntent(lead: any, instanceConfig: any, tenantToken: string | undefined, tenantId: string, text: string): void {
    if (!PURCHASE_NOTIFY_ONLY_TENANT_IDS.includes(tenantId)) return;
    if (!instanceConfig?.notificationPhone) return;
    const keyword = matchPurchaseHandoffKeyword(text);
    if (!keyword) return;
    const last = this.purchaseNotifiedAt.get(lead.id) ?? 0;
    if (Date.now() - last < PURCHASE_NOTIFY_COOLDOWN_MS) return;
    this.purchaseNotifiedAt.set(lead.id, Date.now());
    this.notifyPurchaseIntent(lead, instanceConfig, tenantToken, tenantId, keyword);
  }

  // Etiqueta do encaminhamento ao Alex (ver alex-handoff.util.ts). Sempre reaplica na uazapi,
  // porque o Alex tira a etiqueta quando termina e o mesmo lead pode voltar a ser encaminhado.
  // Falha na etiqueta nunca derruba o encaminhamento.
  private async markAlexHandoffLabel(lead: any, phone: string, tenantId: string, label: string = ALEX_HANDOFF_LABEL): Promise<void> {
    try {
      await this.applyTagsToLead(phone, [label], tenantId);
      const existing: string[] = lead.labels ?? [];
      if (!existing.includes(label)) {
        await this.leadsService.update(lead.id, { labels: [...existing, label] } as any);
      }
    } catch (err: any) {
      this.logger.error(`[ALEX-HANDOFF] Falha ao etiquetar ${phone}: ${err.message}`);
    }
  }

  // Aviso do encaminhamento ao Alex: nome, link direto da conversa, o que a cliente disse e o
  // gatilho. Número normalizado com 55 (o do Alex está salvo sem DDI) e log de sucesso/falha —
  // o aviso antigo (notifyPurchaseIntent) não deixava rastro de entrega.
  private notifyAlexHandoff(lead: any, pushName: string | null, instanceConfig: any, tenantToken: string | undefined, tenantId: string, trigger: AlexHandoffTrigger, customerText: string): void {
    const notificationPhone = normalizeNotifyPhone(instanceConfig?.notificationPhone);
    if (!notificationPhone) {
      this.logger.warn(`[ALEX-HANDOFF] Sem número de aviso em Configurações — ${lead.phone} encaminhada sem notificação`);
      return;
    }
    const text = buildAlexHandoffText({ name: lead.name || pushName, phone: lead.phone, trigger, customerText });
    this.evolutionService.sendTextMessage(notificationPhone, text, tenantToken, tenantId)
      .then(() => this.logger.log(`[ALEX-HANDOFF] Aviso enviado para ${notificationPhone} (lead ${lead.phone})`))
      .catch(err => this.logger.error(`[ALEX-HANDOFF] Falha ao avisar ${notificationPhone}: ${err.message}`));
  }

  // Aviso de pedido de produto não natural: vai pro número dedicado (Configurações) e, se ele
  // ainda não foi cadastrado, pro número de notificação normal — a cliente nunca fica sem aviso.
  private notifyNonNaturalHandoff(lead: any, pushName: string | null, instanceConfig: any, tenantToken: string | undefined, tenantId: string, customerText: string): void {
    const dedicated = normalizeNotifyPhone(instanceConfig?.nonNaturalNotificationPhone);
    const target = dedicated || normalizeNotifyPhone(instanceConfig?.notificationPhone);
    if (!target) {
      this.logger.warn(`[NON-NATURAL] Sem número de aviso — ${lead.phone} encaminhada sem notificação`);
      return;
    }
    if (!dedicated) this.logger.warn('[NON-NATURAL] Número de produtos não naturais não cadastrado — avisando o número de notificação normal');
    const text = buildNonNaturalHandoffText({ name: lead.name || pushName, phone: lead.phone, trigger: { source: 'ia', reply: '' }, customerText });
    this.evolutionService.sendTextMessage(target, text, tenantToken, tenantId)
      .then(() => this.logger.log(`[NON-NATURAL] Aviso enviado para ${target} (lead ${lead.phone})`))
      .catch(err => this.logger.error(`[NON-NATURAL] Falha ao avisar ${target}: ${err.message}`));
  }

  // Ver PURCHASE_HANDOFF_TENANT_IDS — avisa o número cadastrado em Configurações
  // (mesmo campo notificationPhone do agendamento) quando o handoff por
  // palavra-chave dispara. Silencioso se o campo ainda não foi preenchido.
  private notifyPurchaseIntent(lead: any, instanceConfig: any, tenantToken: string | undefined, tenantId: string, keyword: string): void {
    const notificationPhone = instanceConfig?.notificationPhone;
    if (!notificationPhone) return;
    const text = `🛒 Intenção de compra detectada!\nCliente: ${lead.name || lead.phone}\nTelefone: ${lead.phone}\nPalavra-chave: "${keyword}"`;
    this.evolutionService.sendTextMessage(notificationPhone, text, tenantToken, tenantId)
      .catch(err => this.logger.error(`[NOTIFY] Falha ao notificar intenção de compra pra ${notificationPhone}: ${err.message}`));
  }

  // Envia 1+ mídias cadastradas (respeitando o teto diário por tenant) e salva cada
  // uma como mensagem outbound. Extraído pra ser chamado tanto no fluxo normal quanto
  // no early-return de shouldIgnore (que antes descartava o envio de mídia — ver bug
  // do handoff de "tela" perdendo o vídeo quando a IA desliga na mesma resposta).
  // 2ª chamada da IA na mesma rodada, depois de action=check_availability. Se o pedido for
  // inválido, a chamada falhar ou a IA pedir outra consulta, responde com os horários reais
  // por texto fixo — a cliente nunca fica sem resposta nem recebe horário inventado.
  private async runAgendaSecondPass(
    tenantId: string,
    lead: any,
    first: AiResponse,
    parts: AgendaPromptParts,
    ctx: { instanceConfig: any; combinedText: string; imageDataUri?: string; allMedia: any[]; extraSystemContext?: string },
  ): Promise<AiResponse> {
    const registered = await this.agendaAiService.registerCheck(tenantId, lead, first, parts).catch(() => false);
    if (!registered) {
      return syncRawJson({ ...first, action: 'none', reply: first.reply?.trim() || 'Qual serviço você quer agendar e pra qual dia?' });
    }
    try {
      const fresh = await this.agendaAiService.prepare(tenantId, lead, true);
      if (!fresh) throw new Error('agenda desligada no meio da rodada');
      let second: AiResponse | null = null;
      if (ctx.instanceConfig?.promptEngine === 'dynamic_modules') {
        const r = await this.promptModulesService.chatForLead(tenantId, lead, ctx.combinedText, ctx.imageDataUri, !!ctx.instanceConfig?.bubbleMode, fresh);
        second = r?.aiResponse ?? null;
      }
      if (!second) {
        const prompt = ctx.instanceConfig?.customPromptMegaHair
          ? (ctx.instanceConfig.bubbleMode ? `${ctx.instanceConfig.customPromptMegaHair}\n\n${bubbleRuleBlockFor(ctx.instanceConfig?.id)}` : ctx.instanceConfig.customPromptMegaHair)
          : undefined;
        second = await this.aiService.processMessageMegaHair(lead, ctx.combinedText, ctx.allMedia, prompt, ctx.extraSystemContext, ctx.imageDataUri, false, null,
          { format: buildLegacyAgendaFormat(fresh), dynamic: fresh.dynamic });
      }
      if (second.success === false || second.action === 'check_availability' || !second.reply?.trim()) {
        throw new Error(`2ª resposta inválida (action=${second.action})`);
      }
      this.logger.log(`[AGENDA-IA] 2ª chamada ok (${lead.phone}) action=${second.action}`);
      return second;
    } catch (err) {
      this.logger.warn(`[AGENDA-IA] ${err?.message} — usando resposta pronta (${lead.phone})`);
      return syncRawJson({ ...first, action: 'none', reply: await this.agendaAiService.fallbackReply(tenantId, lead) });
    }
  }

  private async sendMediaMessages(
    tenantId: string,
    phone: string,
    conversationId: string,
    tenantToken: string | undefined,
    instanceConfig: any,
    mediaNameInput: string | string[],
  ): Promise<{ sentCount: number; notFound: string[] }> {
    const DEFAULT_CAPTION = 'repare na ponta como ele é todo inteiro, o que acha?';
    const MAX_MEDIA = 12; // teto de segurança para evitar flood
    const names = (Array.isArray(mediaNameInput) ? mediaNameInput : [mediaNameInput])
      .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
      .slice(0, MAX_MEDIA);

    // Trava da Black Friday (ver black-friday-media.util.ts): vídeo de cabelo sem "Black Friday"
    // no nome é trocado pela versão Black Friday do mesmo cabelo, ou barrado se não houver.
    const bfBlocked: string[] = [];
    if (BLACK_FRIDAY_MEDIA_TENANT_IDS.has(tenantId) && names.length > 0) {
      const catalog = (await this.mediaService.listAll(tenantId)).map((m) => m.name);
      const bf = swapToBlackFriday(names, catalog);
      for (const s of bf.swapped) this.logger.warn(`[MEDIA-BF] "${s.from}" trocado por "${s.to}" (${phone})`);
      if (bf.blocked.length > 0) this.logger.warn(`[MEDIA-BF] Barrado(s) sem versão Black Friday (${phone}): ${bf.blocked.join(', ')}`);
      bfBlocked.push(...bf.blocked);
      names.splice(0, names.length, ...bf.names);
    }

    // Limite diário de vídeos por tenant (BRT). Padrão: 100.
    const dailyLimit = instanceConfig?.mediaLimitPerDay ?? 100;
    const alreadySentToday = await this.leadsService.countTodayOutboundMedia(tenantId);
    const remainingQuota = Math.max(0, dailyLimit - alreadySentToday);

    // Notifica o cliente via WhatsApp UMA VEZ por dia ao atingir o limite
    if (remainingQuota === 0) {
      const todayBRT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
      const lastNotified = this.mediaLimitNotifiedDate.get(tenantId);
      if (lastNotified !== todayBRT && instanceConfig?.billingPhone) {
        this.mediaLimitNotifiedDate.set(tenantId, todayBRT);
        // Usa BILLING_SENDER_TOKEN se configurado, senão cai no token do próprio tenant
        const billingToken = this.configService.get<string>('BILLING_SENDER_TOKEN') || tenantToken;
        const baseUrl = this.configService.get<string>('UAZAPI_BASE_URL') ?? '';
        const tenantName = instanceConfig.displayName ?? 'seu negócio';
        const alertMsg = `⚠️ *Limite diário de vídeos atingido!*\n\nOlá! O assistente virtual de *${tenantName}* atingiu o limite de *${dailyLimit} vídeos* enviados hoje.\n\nOs próximos pedidos de vídeo receberão apenas a descrição em texto. O envio volta automaticamente amanhã. 🎬\n\nEm caso de dúvidas, entre em contato com o suporte.`;
        try {
          await axios.post(`${baseUrl}/send/text`, { number: instanceConfig.billingPhone, text: alertMsg }, { headers: { token: billingToken } });
          this.logger.warn(`[MEDIA-LIMIT] Notificação enviada para ${instanceConfig.billingPhone} (tenant ${tenantId})`);
        } catch (err) {
          this.logger.error(`[MEDIA-LIMIT] Falha ao notificar ${instanceConfig.billingPhone}: ${err.message}`);
        }
      }
    }

    // Tenants compactos (HE Cabelos): nunca reenvia uma mídia já enviada nesta conversa — o modelo
    // às vezes repete o mesmo vídeo quando a cliente responde só "60 cm". A reply segue normal.
    if (COMPACT_REPLY_TENANT_IDS.includes(tenantId)) {
      const already = await this.leadsService.getSentMediaNames(conversationId);
      const fresh = names.filter((n) => !already.has(n));
      if (fresh.length < names.length) {
        this.logger.warn(`[MEDIA-DEDUP] Mídia(s) já enviada(s) nesta conversa ignorada(s) (${phone}): ${names.filter((n) => already.has(n)).join(', ')}`);
        names.splice(0, names.length, ...fresh);
      }
    }

    let sentCount = 0;
    const notFound: string[] = bfBlocked.map((n) => BLACK_FRIDAY_BLOCKED_PREFIX + n);
    for (let i = 0; i < names.length; i++) {
      if (sentCount >= remainingQuota) {
        this.logger.warn(`[MEDIA-LIMIT] Limite diário de ${dailyLimit} vídeos atingido para tenant ${tenantId} — pulando envio`);
        break;
      }
      let mediaFile = await this.mediaService.findByName(names[i], tenantId);
      if (!mediaFile && SIMILAR_MEDIA_TENANT_IDS.has(tenantId)) {
        // A IA às vezes encurta o nome do catálogo ("VIETNAMITA ONDULADO"): tenta por semelhança.
        const similar = await this.mediaService.findBySimilarName(names[i], tenantId);
        if (similar) {
          mediaFile = similar.file;
          this.logger.warn(`[MEDIA-SIMILAR] "${names[i]}" não existe; usando "${similar.file.name}"${similar.ambiguous ? ' (havia mais de uma parecida)' : ''}`);
        }
      }
      if (!mediaFile) {
        this.logger.warn(`Mídia "${names[i]}" não encontrada no banco`);
        notFound.push(names[i]);
        void this.mediaSendErrorRepo.save({
          tenantId, phone, mediaName: names[i], reason: 'not_found',
        }).catch(err => this.logger.error(`Falha ao registrar media_send_error (not_found): ${err.message}`));
        continue;
      }
      const type = mediaSendType(mediaFile.mimeType);
      // Legenda configurável por vídeo (MediaPage). Sem legenda cadastrada → usa padrão.
      const caption = mediaFile.caption?.trim() || DEFAULT_CAPTION;
      const sendResult = await this.uazapiProvider.sendMediaByUrl(phone, mediaFile.url, type, caption, tenantToken, mediaDocName(mediaFile.name, mediaFile.mimeType));
      if (!sendResult.ok) {
        void this.mediaSendErrorRepo.save({
          tenantId, phone, mediaName: mediaFile.name, reason: 'send_failed', errorMessage: sendResult.error ?? null,
        }).catch(err => this.logger.error(`Falha ao registrar media_send_error (send_failed): ${err.message}`));
      }
      await this.leadsService.saveMessage(conversationId, 'outbound', 'ai', `${type === 'document' ? `[documento: ${mediaDocName(mediaFile.name, mediaFile.mimeType)}]` : `[mídia: ${mediaFile.name}]`} ${caption}`, undefined, mediaFile.url, type);
      sentCount++;
      // Pequeno intervalo entre vídeos — evita rate limit do WhatsApp e parece mais natural.
      if (i < names.length - 1) await new Promise(r => setTimeout(r, 300));
    }

    return { sentCount, notFound };
  }

  // Verificação de webhook exigida pela Meta
  @Get('whatsapp')
  handleMetaVerification(@Query() query: any, @Res() res: Response) {
    const mode = query['hub.mode'];
    const token = query['hub.verify_token'];
    const challenge = query['hub.challenge'];

    if (mode === 'subscribe' && token === this.configService.get('WHATSAPP_VERIFY_TOKEN')) {
      this.logger.log('Webhook Meta verificado com sucesso');
      return res.status(200).send(challenge);
    }

    this.logger.warn('Falha na verificação do webhook Meta — token inválido');
    return res.status(403).send('Forbidden');
  }

  // Esse número Meta (0415) só é usado hoje pra cobrança/financeiro (ver
  // payments.service.ts _sendMetaTemplate) — nunca fala com lead. Por isso a
  // resposta do cliente vai direto pro FinanceiroWhatsappService (tela
  // "Financeiro WhatsApp", só admin) em vez do fluxo leadsService.findOrCreate()
  // + IA (Sofia) usado pelo webhook uazapi. Antes disso caía em processMessage()
  // e virava um lead falso no Kanban do tenant "mais recente".
  @Post('whatsapp')
  async handleMetaWebhook(@Body() body: any) {
    if (body.object !== 'whatsapp_business_account') return { ok: true };

    const entry = body.entry?.[0];
    const change = entry?.changes?.[0];
    const value = change?.value;
    const messages: any[] = value?.messages ?? [];

    for (const message of messages) {
      if (message.type === 'reaction') continue;

      const rawPhone: string = message.from ?? '';
      const phone = rawPhone.replace(/\D/g, '');
      if (!phone) continue;

      // Ignora mensagens antigas
      const ageSeconds = (Date.now() / 1000) - Number(message.timestamp);
      if (ageSeconds > 300) {
        this.logger.warn(`Mensagem Meta ignorada — muito antiga (${Math.round(ageSeconds)}s): ${phone}`);
        continue;
      }

      // Deduplicação
      const messageId: string = message.id;
      if (this.processedIds.has(messageId)) {
        this.logger.warn(`Webhook Meta duplicado ignorado: ${messageId}`);
        continue;
      }
      this.processedIds.add(messageId);
      setTimeout(() => this.processedIds.delete(messageId), 5 * 60 * 1000);

      const isAudio = message.type === 'audio';

      if (isAudio) {
        const mediaId: string = message.audio?.id;
        if (!mediaId) continue;
        this.transcribeAndSaveFinanceiro(phone, mediaId).catch((err) =>
          this.logger.error(`Erro ao transcrever áudio financeiro de ${phone}: ${err.message}`),
        );
        continue;
      }

      const text: string = message.text?.body ?? '';
      if (!text) continue;

      this.logger.log(`[FINANCEIRO] Mensagem recebida de ${phone}: ${text}`);
      const saved = await this.financeiroWhatsappService.saveInbound(phone, text, messageId);
      this.leadsGateway.emitFinanceiroMessage(saved);
    }

    return { ok: true };
  }

  private async transcribeAndSaveFinanceiro(phone: string, mediaId: string) {
    this.logger.log(`[FINANCEIRO] Transcrevendo áudio de ${phone}...`);
    const transcribedText = await this.evolutionService.transcribeAudio(mediaId);
    this.logger.log(`[FINANCEIRO] Áudio transcrito de ${phone}: "${transcribedText}"`);
    const saved = await this.financeiroWhatsappService.saveInbound(phone, `[áudio] ${transcribedText}`, null);
    this.leadsGateway.emitFinanceiroMessage(saved);
  }

  @UseGuards(JwtAuthGuard)
  @Post('manual')
  async sendManual(@Body() body: { phone: string; text: string }, @CurrentUser('tenantId') tenantId: string) {
    const { lead, conversation } = await this.leadsService.findOrCreate(body.phone, tenantId);
    const tenantToken = await this.whatsappConfigService.getTokenByTenant(tenantId);
    this.logger.log(`📤 [MANUAL] Enviando para ${body.phone}: ${body.text.substring(0, 50)}...`);
    await this.evolutionService.sendTextMessage(body.phone, body.text, tenantToken);
    await this.leadsService.saveMessage(conversation.id, 'outbound', 'operator', body.text);
    await this.leadsService.update(lead.id, { lastMessageAt: new Date() }, tenantId);
    const updatedLead = await this.leadsService.findOne(lead.id, tenantId);
    this.leadsGateway.emitLeadUpdated(updatedLead);
    return { ok: true };
  }

  @UseGuards(JwtAuthGuard)
  @Post('manual-media')
  async sendManualMedia(@Body() body: { phone: string; mediaId: string; caption?: string }, @CurrentUser('tenantId') tenantId: string) {
    const media = await this.mediaService.findById(body.mediaId, tenantId);
    if (!media) throw new Error('Mídia não encontrada');
    const { lead, conversation } = await this.leadsService.findOrCreate(body.phone, tenantId);
    const tenantToken = await this.whatsappConfigService.getTokenByTenant(tenantId);
    const type = mediaSendType(media.mimeType);
    this.logger.log(`📤 [MANUAL-MEDIA] Enviando ${type} "${media.name}" para ${body.phone}`);
    await this.uazapiProvider.sendMediaByUrl(body.phone, media.url, type, body.caption ?? '', tenantToken, mediaDocName(media.name, media.mimeType));
    const logMsg = `${type === 'document' ? `[documento: ${mediaDocName(media.name, media.mimeType)}]` : `[mídia: ${media.name}]`}${body.caption ? ' ' + body.caption : ''}`;
    await this.leadsService.saveMessage(conversation.id, 'outbound', 'operator', logMsg, undefined, media.url, type);
    await this.leadsService.update(lead.id, { lastMessageAt: new Date() }, tenantId);
    const updatedLead = await this.leadsService.findOne(lead.id, tenantId);
    this.leadsGateway.emitLeadUpdated(updatedLead);
    return { ok: true };
  }

  // Operador grava/envia um áudio direto no Kanban — sobe pro R2 primeiro (pra
  // já ficar tocável no CRM, mesma URL usada pro envio) e manda como ptt (nota
  // de voz nativa do WhatsApp, não como arquivo de áudio comum).
  @UseGuards(JwtAuthGuard)
  @Post('manual-audio')
  async sendManualAudio(@Body() body: { phone: string; base64: string; mimeType: string }, @CurrentUser('tenantId') tenantId: string) {
    const { lead, conversation } = await this.leadsService.findOrCreate(body.phone, tenantId);
    const tenantToken = await this.whatsappConfigService.getTokenByTenant(tenantId);
    const buffer = Buffer.from(body.base64, 'base64');
    const audioUrl = await this.mediaService.uploadLeadAudio(buffer, tenantId, lead.id, body.mimeType || 'audio/ogg');
    this.logger.log(`📤 [MANUAL-AUDIO] Enviando áudio gravado para ${body.phone}`);
    await this.uazapiProvider.sendMediaByUrl(body.phone, audioUrl, 'ptt', '', tenantToken);
    await this.leadsService.saveMessage(conversation.id, 'outbound', 'operator', '[áudio]', undefined, audioUrl, 'audio');
    await this.leadsService.update(lead.id, { lastMessageAt: new Date() }, tenantId);
    const updatedLead = await this.leadsService.findOne(lead.id, tenantId);
    this.leadsGateway.emitLeadUpdated(updatedLead);
    return { ok: true };
  }

  // Foto de perfil do WhatsApp — baixa da uazapi (URL assinada, expira em
  // alguns dias) e persiste no R2 (URL permanente) pra não precisar refazer
  // essa chamada toda vez que o Kanban abrir o lead.
  @UseGuards(JwtAuthGuard)
  @Post('fetch-avatar')
  async fetchAvatar(@Body() body: { leadId: string; phone: string }, @CurrentUser('tenantId') tenantId: string) {
    const profile = await this.uazapiProvider.getProfilePicture(body.phone, await this.whatsappConfigService.getTokenByTenant(tenantId));
    if (!profile?.url) return { avatarUrl: null };
    try {
      const imageResponse = await axios.get(profile.url, { responseType: 'arraybuffer' });
      const buffer = Buffer.from(imageResponse.data);
      const contentType = imageResponse.headers['content-type'] || 'image/jpeg';
      const avatarUrl = await this.mediaService.uploadAvatar(buffer, tenantId, body.leadId, contentType);
      await this.leadsService.update(body.leadId, { avatarUrl }, tenantId);
      const updatedLead = await this.leadsService.findOne(body.leadId, tenantId);
      if (updatedLead) this.leadsGateway.emitLeadUpdated(updatedLead);
      return { avatarUrl };
    } catch (err: any) {
      this.logger.warn(`[AVATAR] Falha ao persistir foto de perfil de ${body.phone}: ${err.message}`);
      return { avatarUrl: null };
    }
  }

  /**
   * Aplica etiquetas em um contato via uazapi:
   * 1. Busca etiquetas existentes (GET /labels)
   * 2. Cria as que não existem (POST /label/edit)
   * 3. Busca novamente para pegar IDs atualizados
   * 4. Associa cada etiqueta ao contato (POST /chat/labels com add_labelid)
   */
  private async applyTagsToLead(phone: string, tags: string[], tenantId?: string): Promise<void> {
    const uazapiUrl = this.configService.get('UAZAPI_BASE_URL') || 'https://labsai.uazapi.com';
    const uazapiToken = tenantId
      ? await this.whatsappConfigService.getTokenByTenant(tenantId)
      : await this.whatsappConfigService.getActiveToken();

    if (!uazapiToken) {
      this.logger.warn('Token uazapi não encontrado — etiquetas não aplicadas');
      return;
    }

    const headers = {
      token: uazapiToken,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    };

    try {
      this.logger.log(`Aplicando etiquetas ao contato ${phone}: ${tags.join(', ')}`);

      // 1. Busca etiquetas existentes
      const labelsRes = await axios.get(`${uazapiUrl}/labels`, { headers });
      let existingLabels: Array<{ id: string; name: string }> = labelsRes.data || [];
      const existingByName = new Map(existingLabels.map((l) => [l.name.toLowerCase(), l.id]));

      // 2. Cria etiquetas que ainda não existem (cores: 1=verde, 2=amarelo, 3=azul, 4=vermelho, 5=roxo)
      const colorMap: Record<string, number> = {
        inativo: 4,            // vermelho
        desrespeitoso: 4,      // vermelho
        emergencia: 4,         // vermelho
        'fora-de-escopo': 3,   // azul
        qualificado: 5,        // verde
        'data-aproximada': 2,  // amarelo — agendamento sem data exata, operadora precisa confirmar depois
      };

      for (const tag of tags) {
        if (!existingByName.has(tag.toLowerCase())) {
          this.logger.log(`Criando etiqueta "${tag}"`);
          await axios.post(
            `${uazapiUrl}/label/edit`,
            { labelid: 'new', name: tag, color: colorMap[tag.toLowerCase()] ?? 1, delete: false },
            { headers },
          );
        }
      }

      // 3. Busca novamente para pegar IDs das recém-criadas
      const updatedRes = await axios.get(`${uazapiUrl}/labels`, { headers });
      existingLabels = updatedRes.data || [];
      const updatedByName = new Map(existingLabels.map((l) => [l.name.toLowerCase(), l.id]));

      // 4. Associa cada etiqueta ao contato individualmente
      for (const tag of tags) {
        const labelId = updatedByName.get(tag.toLowerCase());
        if (!labelId) {
          this.logger.warn(`Etiqueta "${tag}" não encontrada após criação`);
          continue;
        }

        await axios.post(
          `${uazapiUrl}/chat/labels`,
          { number: phone, add_labelid: labelId },
          { headers },
        );
        this.logger.log(`Etiqueta "${tag}" (id=${labelId}) aplicada ao contato ${phone}`);
      }
    } catch (err) {
      this.logger.error(`Erro ao aplicar etiquetas para ${phone}: ${err.message}`);
    }
  }

  private parseBrazilianDateTime(isoStr: string): Date {
    const cleaned = isoStr.replace(/(\.\d+)?([Z]|[+-]\d{2}:?\d{2})?$/, '');
    return new Date(`${cleaned}-03:00`);
  }

  // Webhook dedicado da instância sender (BILLING_SENDER_TOKEN) — só recebe mensagens de
  // GRUPO ("Projeto <cliente>"), pra monitoramento/IA (ver GroupMonitorModule). Configurado
  // manualmente na uazapi (curl documentado em group-monitor.module.ts), SEM
  // excludeMessages=isGroupYes — diferente do webhook por-tenant acima (/uazapi/:tenantId),
  // que continua descartando grupo normalmente (linha ~133) e não é afetado por esta rota.
  // Nunca cruza com leadsService/IA de lead — mesmo precedente de handleMetaWebhook acima.
  @Post('uazapi-group')
  async handleUazapiGroupWebhook(@Body() body: any) {
    if (body?.EventType !== 'messages') return { ok: true };
    const message = body?.message;
    if (!message) return { ok: true };
    if (message.wasSentByApi) return { ok: true }; // defesa extra além do excludeMessages na uazapi

    // Conversa privada no número da empresa: só é salva se o outro lado for um cliente
    // cadastrado (billing_phone) — o resto o serviço descarta. Não passa por leadsService/IA.
    if (!message.isGroup) {
      this.groupMonitorService.ingestPrivateMessage(body).catch((err) =>
        this.logger.error(`[GROUP-MONITOR] Erro ao processar mensagem privada: ${err.message}`));
      return { ok: true };
    }

    this.groupMonitorService.ingestMessage(body).catch((err) =>
      this.logger.error(`[GROUP-MONITOR] Erro ao processar mensagem de grupo: ${err.message}`));
    return { ok: true };
    if (message.wasSentByApi) return { ok: true }; // defesa extra além do excludeMessages na uazapi

    this.groupMonitorService.ingestMessage(body).catch((err) =>
      this.logger.error(`[GROUP-MONITOR] Erro ao processar mensagem de grupo: ${err.message}`));
    return { ok: true };
  }
}

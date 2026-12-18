import { Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PromptModule } from '../common/entities/prompt-module.entity';
import { AiService, AiResponse, buildDateBlock, buildMiniDateBlock, AGENT_SCHEDULING_RULES } from '../ai/ai.service';
import { AgendaPromptParts, buildAgendaJsonSchema } from '../agenda/agenda-ai.service';
import { Lead } from '../common/entities/lead.entity';
import { CatalogEntry, buildCatalogLines, hasAnyCaption, CAPTION_PRICE_RULE } from '../media/media-catalog.util';
import { MediaService } from '../media/media.service';
import { PriceConfig } from '../common/entities/price-config.entity';
import { buildPriceCatalogBlock, hasPriceTable } from '../pricing/price-calc';
import { applyPriceQuotes } from '../pricing/price-quote-applier';
import { BUBBLE_RULE_BLOCK } from '../ai/bubble-rule';

import { MAX_CORE_MODULE_CHARS, MAX_MODULE_CHARS, MAX_MODULES_PER_TENANT, MAX_MODULES_TOTAL_CHARS, MAX_MODULE_NAME_CHARS, MAX_MODULE_KEYWORDS_CHARS, assertTextWithinLimit } from '../common/prompt-limits';

type ModuleInput = Partial<Pick<PromptModule, 'name' | 'isCore' | 'keywords' | 'content' | 'isActive' | 'sortOrder' | 'injectsMediaCatalog' | 'injectsDateTable'>>;

// Schema JSON compartilhado por todo módulo/tenant deste motor — não tem campo
// "handoff" (não existe mais o conceito) nem capacidades condicionais por
// enquanto (protótipo: todo módulo pode agendar/mandar mídia).
const JSON_SCHEMA_BASE_FIELDS = `  "reply": "texto da resposta para a cliente",
  "stage": "novo_lead|lead_frio|lead_quente|agendado|perdido",
  "temperature": "quente|morno|frio",
  "action": "none|schedule|send_media",
  "mediaName": "id exato do catálogo (ou array de ids p/ vários vídeos) — só com action=send_media",
  "appointmentDateTime": "YYYY-MM-DDTHH:MM:SS — só com action=schedule, SEMPRE usando a TABELA DE DATAS (nunca calcule de cabeça)",
  "appointmentService": "mega_hair|manutencao|null",
  "appointmentValue": null,
  "tags": [],
  "shouldIgnore": false,
  "fields": { "name": "nome se coletado ou null" }`;

// "priceQuotes" só entra no schema (e a IA só o preenche) quando o tenant tem
// PriceConfig ativa — ver buildPriceCatalogBlock. Tenant sem config nem vê
// esse campo, prompt fica idêntico ao de antes.
const PRICE_QUOTES_FIELD = `,
  "priceQuotes": [{ "id": "a", "productKey": "...", "gramas": 0, "tela": false, "payment": "vista" }]`;

function buildJsonSchema(hasPriceCalc: boolean): string {
  return `RESPONDA SEMPRE em JSON com este formato exato (NÃO inclua campos além destes):
{
${JSON_SCHEMA_BASE_FIELDS}${hasPriceCalc ? PRICE_QUOTES_FIELD : ''}
}`;
}

const HISTORY_WINDOW = 16;

// O modelo às vezes imita no reply as anotações internas de histórico
// ("[sistema: vídeo enviado ...]") — nunca podem chegar na cliente.
function stripInternalMarkers(reply: string | undefined): string {
  return (reply ?? '').replace(/\[sistema:[^\]]*\]/gi, '').replace(/ {2,}/g, ' ').trim();
}

// Remove o JSON bruto do histórico de turnos do assistente, deixando só o
// texto da resposta (mesmo tratamento que o multi-agente já faz em
// slimHistoryForLlm — o modelo não deve ver o próprio JSON como se fosse
// texto natural que ele "falou"). Exceção: quando o turno enviou mídia,
// preserva um marcador — sem ele o modelo não tem como saber que o vídeo
// já foi mostrado (causava reenvio do mesmo vídeo e quebrava a regra
// "vídeo antes do preço", que depende de conferir o histórico).
function slimHistory(history: any[]): any[] {
  const slimmed = history.map((m) => {
    if (m?.role !== 'assistant') return m;
    let content = typeof m.content === 'string' ? m.content : '';
    try {
      const parsed = JSON.parse(content);
      if (parsed && typeof parsed.reply === 'string') {
        content = parsed.reply;
        if (parsed.action === 'send_media' && parsed.mediaName) {
          const names = Array.isArray(parsed.mediaName) ? parsed.mediaName : [parsed.mediaName];
          content += `\n[sistema: vídeo enviado nesta conversa: ${names.join(', ')}]`;
        }
      }
    } catch { /* já é texto puro */ }
    return { role: 'assistant', content };
  });
  return slimmed.slice(-HISTORY_WINDOW);
}

@Injectable()
export class PromptModulesService {
  private readonly logger = new Logger(PromptModulesService.name);

  constructor(
    @InjectRepository(PromptModule) private readonly repo: Repository<PromptModule>,
    @InjectRepository(PriceConfig) private readonly priceConfigRepo: Repository<PriceConfig>,
    private readonly aiService: AiService,
    private readonly mediaService: MediaService,
  ) {}

  findAll(tenantId: string) {
    return this.repo.find({ where: { tenantId }, order: { isCore: 'DESC', sortOrder: 'ASC', createdAt: 'ASC' } });
  }

  // Cliente (CRM) edita com teto de tamanho; o admin passa enforceLimits=false.
  private async assertModuleLimits(tenantId: string, body: ModuleInput, current: PromptModule | null): Promise<void> {
    if (body.name !== undefined && body.name.trim().length > MAX_MODULE_NAME_CHARS) {
      throw new BadRequestException(`O nome do módulo passou de ${MAX_MODULE_NAME_CHARS} caracteres.`);
    }
    if (body.keywords !== undefined) assertTextWithinLimit('As palavras-chave', body.keywords ?? '', current?.keywords, MAX_MODULE_KEYWORDS_CHARS);
    if (body.content === undefined) return;
    const content = body.content ?? '';
    const isCore = body.isCore ?? current?.isCore ?? false;
    assertTextWithinLimit(isCore ? 'O módulo Core' : 'O módulo', content, current?.content, isCore ? MAX_CORE_MODULE_CHARS : MAX_MODULE_CHARS);
    const all = await this.repo.find({ where: { tenantId } });
    if (!current && all.length >= MAX_MODULES_PER_TENANT) {
      throw new BadRequestException(`Você já tem ${all.length} módulos — o limite é ${MAX_MODULES_PER_TENANT}. Junte conteúdos parecidos em um módulo só.`);
    }
    const others = all.filter((m) => m.id !== current?.id).reduce((n, m) => n + (m.content?.length ?? 0), 0);
    const prevTotal = others + (current?.content?.length ?? 0);
    const nextTotal = others + content.length;
    if (nextTotal > MAX_MODULES_TOTAL_CHARS && nextTotal > prevTotal) {
      throw new BadRequestException(`A soma de todos os módulos passaria do limite de ${MAX_MODULES_TOTAL_CHARS.toLocaleString('pt-BR')} caracteres (ficaria com ${nextTotal.toLocaleString('pt-BR')}). Encurte algum módulo.`);
    }
  }

  async create(tenantId: string, body: ModuleInput, enforceLimits = false) {
    if (!body?.name?.trim()) throw new BadRequestException('Nome é obrigatório');
    if (enforceLimits) await this.assertModuleLimits(tenantId, body, null);
    if (body.isCore) {
      const existingCore = await this.repo.findOne({ where: { tenantId, isCore: true } });
      if (existingCore) throw new BadRequestException('Já existe um bloco fixo (core) pra este tenant — edite o existente em vez de criar outro.');
    }
    const module = this.repo.create({
      tenantId,
      name: body.name.trim(),
      isCore: body.isCore ?? false,
      keywords: body.keywords ?? '',
      content: body.content ?? '',
      isActive: body.isActive ?? true,
      sortOrder: body.sortOrder ?? 0,
      injectsMediaCatalog: body.injectsMediaCatalog ?? false,
      injectsDateTable: body.injectsDateTable ?? false,
    });
    return this.repo.save(module);
  }

  async update(tenantId: string, id: string, body: ModuleInput, enforceLimits = false) {
    const module = await this.repo.findOne({ where: { id, tenantId } });
    if (!module) throw new NotFoundException('Módulo não encontrado');
    if (enforceLimits) await this.assertModuleLimits(tenantId, body, module);
    if (body.name !== undefined) module.name = body.name.trim();
    if (body.isCore !== undefined) module.isCore = body.isCore;
    if (body.keywords !== undefined) module.keywords = body.keywords;
    if (body.content !== undefined) module.content = body.content;
    if (body.isActive !== undefined) module.isActive = body.isActive;
    if (body.sortOrder !== undefined) module.sortOrder = body.sortOrder;
    if (body.injectsMediaCatalog !== undefined) module.injectsMediaCatalog = body.injectsMediaCatalog;
    if (body.injectsDateTable !== undefined) module.injectsDateTable = body.injectsDateTable;
    return this.repo.save(module);
  }

  async remove(tenantId: string, id: string) {
    const module = await this.repo.findOne({ where: { id, tenantId } });
    if (!module) throw new NotFoundException('Módulo não encontrado');
    await this.repo.remove(module);
    return { ok: true };
  }

  // Seleciona módulos (não-core) cujo padrão de `keywords` (1 por linha, regex
  // ou texto simples — tenta regex, cai pra includes() se inválida) bate na
  // mensagem atual OU na última pergunta da própria IA (`priorAssistantText`).
  // Isso cobre o caso de resposta curta a uma pergunta composta da IA — ex.:
  // IA pergunta "quer ver outro vídeo ou saber o valor?" e a cliente responde
  // só "sim": a palavra-chave "valor" não está na mensagem dela, mas está na
  // pergunta que ela está respondendo. Sem isso, o módulo de preço nunca
  // carrega e o modelo fica sem a tabela pra responder — e inventa um valor
  // em vez de seguir a regra do Core (bug real: preço inventado em prod,
  // 2026-07-22, tenant alexcosta171@yahoo.com).
  // Se nada bater (nem na mensagem, nem na pergunta anterior), em vez de só
  // repetir os módulos do turno anterior, pergunta pra uma IA barata qual
  // módulo é necessário (rede de segurança contra keyword mal escrita/
  // corrompida ou mensagem fora do padrão previsto — ver
  // project_alex_price_hallucination_fix na memória). Só cai na continuidade
  // pura (turno anterior) se a IA também não apontar nada.
  //
  // O sinal do turno ("fresh") NÃO é o conjunto final: o resultado é sempre a
  // UNIÃO dele com os módulos do turno anterior. Sem isso um módulo cai no
  // instante em que outro casa, mesmo com o assunto dele ainda em aberto —
  // bug real em prod (2026-08-12, S&A Cabelos Naturais): o módulo de Preço
  // manda mostrar o vídeo primeiro e só informar o valor na mensagem
  // SEGUINTE, mas nessa mensagem seguinte ("Ok obrigada") só "vídeo"/"ver"
  // casavam — o módulo de Preço saiu do prompt exatamente no turno em que a
  // tabela era necessária e o modelo inventou R$1.690,00 no lugar dos
  // R$879,90 da tabela. Como `previousModuleNames` guarda só o fresh do turno
  // anterior (nunca a união), o arraste dura 1 turno e não cresce sem fim.
  async selectModules(
    tenantId: string,
    message: string,
    allModules: PromptModule[],
    previousModuleNames: string[],
    priorAssistantText?: string,
  ): Promise<{ selected: PromptModule[]; freshNames: string[] }> {
    const candidates = allModules.filter((m) => !m.isCore && m.isActive);
    const haystack = priorAssistantText ? `${priorAssistantText}\n${message}` : message;
    let fresh = candidates.filter((m) => {
      const patterns = m.keywords.split('\n').map((k) => k.trim()).filter(Boolean);
      return patterns.some((p) => {
        try {
          return new RegExp(p, 'i').test(haystack);
        } catch {
          return haystack.toLowerCase().includes(p.toLowerCase());
        }
      });
    });

    if (fresh.length === 0) {
      const aiChosenNames = await this.aiService.classifyModules(
        message,
        priorAssistantText ?? '',
        candidates.map((m) => ({ name: m.name, keywords: m.keywords })),
        { tenantId },
      );
      if (aiChosenNames.length > 0) {
        fresh = candidates.filter((m) => aiChosenNames.includes(m.name));
      }
    }

    const freshSet = new Set(fresh.map((m) => m.name));
    const prevSet = new Set(previousModuleNames ?? []);
    const carried = candidates.filter((m) => prevSet.has(m.name) && !freshSet.has(m.name));
    // Ordem estável (sortOrder) independente de quem entrou por sinal ou por
    // arraste — o prefixo do prompt precisa ser idêntico entre chamadas pro
    // cache implícito do Gemini continuar valendo.
    const selected = [...fresh, ...carried].sort((a, b) => a.sortOrder - b.sortOrder);
    return { selected, freshNames: fresh.map((m) => m.name) };
  }

  // Catálogo de mídia sempre fresco (não fica salvo no `content` do módulo,
  // que ficaria desatualizado assim que o cliente cadastrasse/renomeasse
  // vídeo — ver bug real encontrado em 2026-07-10 no alex_teste).
  private buildMediaCatalogBlock(media: CatalogEntry[]): string {
    if (!media.length) return 'CATÁLOGO DE MÍDIAS: nenhuma mídia cadastrada ainda. Não ofereça vídeos.';
    const base = `CATÁLOGO DE MÍDIAS DISPONÍVEIS (lista atual, sempre atualizada):\n${buildCatalogLines(media)}\n\nUse em "mediaName" EXATAMENTE um dos nomes acima, copiado letra por letra (maiúsculas/minúsculas/espaços/acentos). NUNCA invente um nome fora desta lista. Se a cliente pedir algo que não bate exatamente, escolha o mais próximo (mesma textura, tamanho mais parecido) dentre os nomes acima.`;
    return hasAnyCaption(media) ? `${base}\n${CAPTION_PRICE_RULE}` : base;
  }

  buildSystemPrompt(core: PromptModule | undefined, selected: PromptModule[], media: CatalogEntry[], priceConfig?: PriceConfig | null, bubbleMode = false, agenda?: AgendaPromptParts | null): string {
    const moduleBlocks = selected.map((m) => {
      if (!m.injectsMediaCatalog) return m.content;
      return [m.content, this.buildMediaCatalogBlock(media)].filter(Boolean).join('\n\n');
    });
    // Bloco de data SEMPRE por último — é a única parte variável do prompt
    // (calculada em código, muda a cada dia/hora), então mantê-la no final
    // preserva o cache do resto do prefixo entre chamadas (mesmo padrão do
    // multiagente/monólito). Tabela completa (+ regras de agendamento) só
    // quando algum módulo selecionado precisa converter datas relativas
    // ("amanhã") num appointmentDateTime real — senão só a versão enxuta
    // (dia de hoje + saudação), que toda conversa precisa de qualquer forma.
    const needsFullDateTable = selected.some((m) => m.injectsDateTable);
    // Agenda com profissionais: as regras dela substituem o AGENT_SCHEDULING_RULES (09:00 fixo),
    // a tabela de datas vai sempre inteira (a IA converte "sexta" em agendaDate) e o bloco
    // variável da agenda fica por último, depois das datas.
    const dateTail = agenda
      ? [agenda.rules, buildDateBlock(), agenda.dynamic].join('\n\n')
      : needsFullDateTable
      ? [AGENT_SCHEDULING_RULES, buildDateBlock()].join('\n\n')
      : buildMiniDateBlock();
    const hasPriceCalc = hasPriceTable(priceConfig);
    const priceBlock = hasPriceCalc ? buildPriceCatalogBlock(priceConfig!) : '';
    // Regra de bolhas é estática (por tenant) — fica antes do bloco de data pra não quebrar o cache.
    const bubbleBlock = bubbleMode ? BUBBLE_RULE_BLOCK : '';
    const schema = agenda ? buildAgendaJsonSchema(hasPriceCalc ? PRICE_QUOTES_FIELD : '') : buildJsonSchema(hasPriceCalc);
    const parts = [core?.content ?? '', ...moduleBlocks, priceBlock, schema, bubbleBlock, dateTail];
    return parts.filter((p) => p?.trim()).join('\n\n');
  }

  private async getActivePriceConfig(tenantId: string): Promise<PriceConfig | null> {
    return this.priceConfigRepo.findOne({ where: { tenantId, isActive: true } });
  }

  // ───────────────── Fluxo de PRODUÇÃO (webhook WhatsApp) ─────────────────
  // Espelha o formato relevante de AgentsService.chatForLead — quem chama
  // (evolution.controller.ts) só precisa do aiResponse pro pós-processamento
  // padrão (loop/tags/mídia/agendamento) e dos nomes dos módulos.
  // `moduleNames` = o que de fato entrou no prompt (log/diagnóstico);
  // `freshNames` = só o que o turno atual sinalizou, e é ESSE que vai pra
  // lead.activeModules — persistir a união faria o conjunto só crescer, turno
  // após turno, até carregar o catálogo inteiro em todo prompt.
  async chatForLead(
    tenantId: string,
    lead: Lead,
    message: string,
    imageUrl?: string,
    bubbleMode = false,
    agenda?: AgendaPromptParts | null,
  ): Promise<{ aiResponse: AiResponse; moduleNames: string[]; freshNames: string[] } | null> {
    const allModules = await this.repo.find({ where: { tenantId, isActive: true } });
    if (!allModules.length) return null;
    const core = allModules.find((m) => m.isCore);
    const history = slimHistory((lead.aiContext as any[]) ?? []);
    const priorAssistantText = [...history].reverse().find((m) => m.role === 'assistant')?.content ?? '';
    const { selected, freshNames } = await this.selectModules(tenantId, message, allModules, lead.activeModules ?? [], priorAssistantText);
    const media = selected.some((m) => m.injectsMediaCatalog)
      ? await this.mediaService.listAll(tenantId)
      : [];
    const priceConfig = await this.getActivePriceConfig(tenantId);
    const systemPrompt = this.buildSystemPrompt(core, selected, media, priceConfig, bubbleMode, agenda);

    // Imagem só entra no conteúdo multimodal desta chamada — o que fica
    // persistido em lead.aiContext (via aiService.buildUpdatedContext, chamado
    // pelo controller com o combinedText original) é sempre o texto puro, então
    // a foto nunca é reenviada como histórico nas próximas mensagens.
    const userContent: any = imageUrl
      ? [
          { type: 'text', text: message },
          { type: 'image_url', image_url: { url: imageUrl } },
        ]
      : message;
    const messages = [...history, { role: 'user', content: userContent }];

    const aiResponse = await this.aiService.processDynamicPrompt(tenantId, systemPrompt, messages);
    aiResponse.reply = applyPriceQuotes(stripInternalMarkers(aiResponse.reply), aiResponse.priceQuotes, priceConfig);
    const moduleNames = selected.map((m) => m.name);
    const carried = moduleNames.filter((n) => !freshNames.includes(n));
    this.logger.log(`[DYNAMIC] módulos=[${moduleNames.join(',') || '-'}]${carried.length ? ` (arrastados do turno anterior: ${carried.join(',')})` : ''} tenant=${tenantId}`);
    return { aiResponse, moduleNames, freshNames };
  }

  // ───────────────── Fluxo de TESTE (tela de simulação) ─────────────────
  // Sem persistir Lead — o estado (aiContext + módulos ativos) roda de ida e
  // volta com o frontend a cada turno, igual ao chatTest do multi-agente.
  async chatTest(
    tenantId: string,
    message: string,
    previousModuleNames: string[],
    aiContext: any[],
    modelOverride?: string,
  ) {
    if (!message?.trim()) throw new BadRequestException('Mensagem é obrigatória');
    const allModules = await this.repo.find({ where: { tenantId, isActive: true } });
    if (!allModules.length) throw new BadRequestException('Nenhum módulo cadastrado pra este tenant');
    const core = allModules.find((m) => m.isCore);
    const history = slimHistory(aiContext ?? []);
    const priorAssistantText = [...history].reverse().find((m) => m.role === 'assistant')?.content ?? '';
    const { selected, freshNames } = await this.selectModules(tenantId, message, allModules, previousModuleNames ?? [], priorAssistantText);
    const media = selected.some((m) => m.injectsMediaCatalog)
      ? await this.mediaService.listAll(tenantId)
      : [];
    const priceConfig = await this.getActivePriceConfig(tenantId);
    const systemPrompt = this.buildSystemPrompt(core, selected, media, priceConfig);

    const messages = [...history, { role: 'user', content: message }];

    const aiResponse = await this.aiService.processDynamicPrompt(tenantId, systemPrompt, messages, modelOverride);
    aiResponse.reply = applyPriceQuotes(stripInternalMarkers(aiResponse.reply), aiResponse.priceQuotes, priceConfig);
    const updatedContext = [
      ...(aiContext ?? []),
      { role: 'user', content: message },
      { role: 'assistant', content: aiResponse.rawJson ?? aiResponse.reply },
    ];

    return {
      reply: aiResponse.reply,
      moduleNames: selected.map((m) => m.name),
      // O front devolve isto como previousModuleNames no próximo turno — tem
      // que ser o fresh, não a união (senão a simulação vai acumulando módulos).
      freshModuleNames: freshNames,
      stage: aiResponse.stage,
      temperature: aiResponse.temperature,
      action: aiResponse.action,
      mediaName: aiResponse.mediaName,
      appointmentDateTime: aiResponse.appointmentDateTime,
      tags: aiResponse.tags,
      shouldIgnore: aiResponse.shouldIgnore,
      aiContext: updatedContext,
      tokenUsage: aiResponse.tokenUsage,
      systemPromptChars: systemPrompt.length,
    };
  }
}

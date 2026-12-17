import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { CatalogEntry, buildCatalogLines, hasAnyCaption, CAPTION_PRICE_RULE } from '../media/media-catalog.util';
import { Lead } from '../common/entities/lead.entity';
import { TokenUsage } from '../common/entities/token-usage.entity';
import { PriceConfig } from '../common/entities/price-config.entity';
import { buildPriceCatalogBlock, hasPriceTable } from '../pricing/price-calc';
import { applyPriceQuotes, AnyQuoteRequest } from '../pricing/price-quote-applier';

export interface AiResponse {
  reply: string;
  success?: boolean;
  rawJson?: string;
  stage?: string;
  temperature?: string;
  action?: 'schedule' | 'cancel' | 'reschedule' | 'send_media' | 'check_availability' | 'none';
  mediaName?: string | string[]; // nome(s) da mídia cadastrada (quando action='send_media'). Array = enviar vários vídeos.
  appointmentDateTime?: string; // ISO 8601: "2026-03-28T09:00:00"
  appointmentService?: 'mega_hair' | 'manutencao' | null; // MegaHair: tipo do serviço
  appointmentValue?: number | null; // MegaHair: valor em reais
  // Agenda com profissionais (agenda/agenda-ai.service.ts): código do serviço (S1, S2…) e dia consultado.
  agendaServiceCode?: string | null;
  agendaDate?: string | null;
  tags?: string[]; // Tags para marcar lead como inativo, desrespeitoso, etc
  shouldIgnore?: boolean; // Se true, não responder mais mensagens deste lead
  handoff?: boolean; // Multi-agente: true = o agente pediu pra passar o bastão pro supervisor
  tokenUsage?: { inputTokens: number; cachedTokens: number; outputTokens: number }; // Multi-agente: consumo desta chamada (contador de teste)
  // Motor de módulos dinâmicos, só quando o tenant tem PriceConfig ativa: a IA
  // identifica produto/gramatura/pagamento, quem calcula é o código (ver
  // src/pricing). Ausente/vazio pra qualquer tenant sem cálculo por gramatura.
  // Item por grama (gramas/tela) ou por tamanho (cm) — ver price-calc.ts.
  priceQuotes?: AnyQuoteRequest[];
  fields?: {
    name?: string;
    symptoms?: string;
    urgency?: string;
    availability?: string;
    budget?: string;
    qualificationScore?: number;
    qualificationStep?: number;
  };
}

async function callWithRetry<T>(
  fn: () => Promise<T>,
  logger: Logger,
  attempts = 3,
  delaysMs = [1000, 2000],
): Promise<T> {
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      const isOverload = err?.status === 429 || err?.status === 529 || err?.status === 503 || /overload|rate_limit/i.test(err?.message ?? '');
      if (isOverload && i < attempts - 1) {
        const wait = delaysMs[i] ?? 2000;
        logger.warn(`API overloaded/rate limited (tentativa ${i + 1}/${attempts}) — aguardando ${wait}ms`);
        await new Promise(r => setTimeout(r, wait));
        continue;
      }
      throw err;
    }
  }
  throw new Error('callWithRetry: máximo de tentativas atingido');
}

// Campo extra do JSON no motor normal, só pra tenant com tabela de preços ativa
// (os blocos JSON_FORMAT_MEGAHAIR* não mudam).
const LEGACY_PRICE_QUOTES_FIELD = `CAMPO EXTRA DO JSON (além dos campos do formato acima, SÓ quando a resposta tiver [[PRECO:id]]):
  "priceQuotes": [{ "id": "a", "productKey": "key exata da tabela", "cm": 65, "gramas": 100, "payment": "vista" }]
  ("gramas" só quando a cliente já disse quantos quer — senão omita; produto por grama usa "gramas" e "tela" no lugar de "cm", como explicado na tabela)`;

const JSON_FORMAT_MEGAHAIR = `

════════════════════════════════════════════════════════════════
REGRAS DE STAGE E AGENDAMENTO (CRÍTICO — OBEDEÇA SEMPRE)
════════════════════════════════════════════════════════════════
A cada mensagem, vc DEVE reavaliar o stage. Não deixe o lead parado em "novo_lead" se a conversa já evoluiu.

TRANSIÇÕES OBRIGATÓRIAS:
1. stage="lead_quente" — Use SEMPRE que a cliente disser que JÁ USA, JÁ USOU mega hair, ou demonstrar interesse claro no produto (perguntou preço, perguntou textura, quis ver vídeo). Esta é a transição mais comum — não esqueça.
2. stage="lead_frio" — Use quando a cliente disser que NUNCA usou mega hair E não mostrou interesse imediato.
3. stage="agendado" — Use quando a cliente disser que vai à loja em algum dia (ver REGRAS DE AGENDAMENTO abaixo). SEMPRE acompanhado de action="schedule" + appointmentDateTime preenchido. stage="agendado" + action="none" é INVÁLIDO.
4. stage="perdido" — Use quando a cliente desistir, for rude, ou pedir produto fora do catálogo após tentativa de transferência.
5. stage="novo_lead" — APENAS na primeira mensagem ou antes de qualquer qualificação real.

REGRAS DE AGENDAMENTO (NÃO PEÇA CONFIRMAÇÃO DE HORÁRIO):
Quando a cliente disser que vai à loja, agende DIRETO sem pedir horário (horário padrão = 09:00).
Escolha o caminho conforme a clareza da data:

CAMINHO A — DATA ESPECÍFICA ("amanhã", "depois de amanhã", "sexta", "dia 25", "26/05", "hoje"):
  → Resolva a data pela tabela acima.
  → action="schedule"
  → appointmentDateTime = "YYYY-MM-DDT09:00:00" (sempre 09:00)
  → appointmentService = "mega_hair" (primeira vez) ou "manutencao" (cliente já foi nossa antes)
  → appointmentValue = valor combinado em reais, ou null se ainda não combinou
  → stage = "agendado"
  → tags = [] (nem precisa "data-aproximada")
  → reply: confirme citando a data, ex: "Show! Agendado pra amanhã, dia 22/05 (quinta). Te espero! 😊"

CAMINHO B — DATA VAGA ("semana que vem", "mês que vem", "qualquer dia da próxima semana"):
  → "semana que vem" / "próxima semana" → leia a linha "semana que vem" em EXPRESSÕES VAGAS da tabela e copie exatamente essa data. NÃO calcule, NÃO some dias.
  → "mês que vem" / "próximo mês" → leia a linha "mês que vem" em EXPRESSÕES VAGAS da tabela e copie exatamente essa data. NÃO calcule.
  → action = "schedule"
  → appointmentDateTime = "YYYY-MM-DDT09:00:00"
  → appointmentService = "mega_hair" ou "manutencao"
  → stage = "agendado"
  → tags = ["data-aproximada"] OBRIGATÓRIO — sinaliza pra operadora confirmar a data exata depois.
  → reply: explique sua escolha, ex: "Vou deixar pré-agendado pra terça, dia 28/05. Quando se aproximar a gente confirma a data certinha, beleza? 👌"

PROIBIDO:
- Definir stage="vendas" ou stage="desliza_hair" — essas raias são da vendedora humana.
- Manter stage="novo_lead" depois que a cliente já respondeu se usa mega hair.
- Usar stage="agendado" sem action="schedule" — são INSEPARÁVEIS.
- Usar action="schedule" sem appointmentDateTime preenchida.
- PERGUNTAR horário pra cliente (manhã/tarde, "que horas?"). Use sempre 09:00.
- PEDIR confirmação ("pode? posso fechar?") quando a cliente já disse o dia. Agende direto.

REGRA DE TAGS (OBRIGATÓRIA):
- tags=["qualificado"] — quando a cliente confirmar que JÁ USA ou JÁ USOU mega hair.
- tags=["data-aproximada"] — quando agendar via CAMINHO B (data vaga). Pode combinar com "qualificado" se ambas se aplicarem.
- tags=[] nos demais casos.

RESPONDA SEMPRE em JSON com este formato exato:
{
  "reply": "texto da resposta para a cliente",
  "stage": "novo_lead|lead_frio|lead_quente|agendado|perdido",
  "temperature": "quente|morno|frio",
  "action": "schedule|send_media|none",
  "mediaName": "id-exato-ou-null (ou um array de ids quando enviar vários vídeos)",
  "appointmentDateTime": "YYYY-MM-DDTHH:MM:SS ou null",
  "appointmentService": "mega_hair|manutencao|null",
  "appointmentValue": null,
  "tags": [],
  "shouldIgnore": false,
  "fields": {
    "name": "nome se coletado ou null"
  }
}`;

// Variante do bloco acima para tenants com schedulingHandoffEnabled=true: a IA NUNCA
// agenda sozinha — ao detectar sinal de agendamento, faz handoff pro atendimento humano
// (shouldIgnore=true) em vez de action="schedule". Ver whatsapp_config.scheduling_handoff_enabled.
const JSON_FORMAT_MEGAHAIR_HANDOFF = `

════════════════════════════════════════════════════════════════
REGRAS DE STAGE E AGENDAMENTO (CRÍTICO — OBEDEÇA SEMPRE)
════════════════════════════════════════════════════════════════
A cada mensagem, vc DEVE reavaliar o stage. Não deixe o lead parado em "novo_lead" se a conversa já evoluiu.

TRANSIÇÕES OBRIGATÓRIAS:
1. stage="lead_quente" — Use SEMPRE que a cliente disser que JÁ USA, JÁ USOU mega hair, ou demonstrar interesse claro no produto (perguntou preço, perguntou textura, quis ver vídeo). Esta é a transição mais comum — não esqueça.
2. stage="lead_frio" — Use quando a cliente disser que NUNCA usou mega hair E não mostrou interesse imediato.
3. stage="agendado" — Use quando a cliente demonstrar intenção de agendamento E já tiver dito (ou acabado de confirmar) QUAL DIA prefere. Ver REGRAS DE AGENDAMENTO (HANDOFF) abaixo — o handoff (action="none" + shouldIgnore=true) só acontece NESSE momento, não antes de saber o dia.
4. stage="perdido" — Use quando a cliente desistir, for rude, ou pedir produto fora do catálogo após tentativa de transferência.
5. stage="novo_lead" — APENAS na primeira mensagem ou antes de qualquer qualificação real.

REGRAS DE AGENDAMENTO (HANDOFF — ESTE CLIENTE NÃO QUER QUE A IA AGENDE SOZINHA):
Este cliente quer que a IA primeiro entenda QUAL DIA a cliente prefere, e só DEPOIS encaminhe pro atendimento humano — a IA nunca agenda ela mesma.

PASSO A — a cliente demonstrou intenção de agendar (disse que quer ir à loja, perguntou disponibilidade, "posso agendar?") mas AINDA NÃO disse qual dia:
  → action="none", shouldIgnore=false, stage continua o mesmo de antes (não muda pra "agendado" ainda)
  → reply: pergunte educadamente qual dia funciona melhor pra ela. NÃO encaminhe nesta mensagem.

PASSO B — a cliente JÁ disse o dia (nesta mensagem, ou respondendo à pergunta do Passo A):
  → action="none" (NUNCA "schedule")
  → appointmentDateTime=null, appointmentService=null, appointmentValue=null
  → stage="agendado"
  → shouldIgnore=true (a IA para de responder; a conversa é encaminhada para um humano)
  → tags=["qualificado"] se a cliente já confirmou que usa/usou mega hair, senão tags=[]
  → reply: confirme o dia que ela pediu e diga que vai encaminhar pra equipe verificar disponibilidade, SEM confirmar horário nem dizer "agendado". Ex: "Perfeito, pra quinta então! Vou te encaminhar pra nossa equipe verificar a disponibilidade. 😊"

PROIBIDO:
- Definir stage="vendas" ou stage="desliza_hair" — essas raias são da vendedora humana.
- Manter stage="novo_lead" depois que a cliente já respondeu se usa mega hair.
- Pular direto pro Passo B (handoff) sem saber qual dia a cliente quer.
- Usar action="schedule" ou preencher appointmentDateTime — este cliente não usa agendamento automático.
- Confirmar horário específico ou dizer que já está "agendado".

REGRA DE TAGS (OBRIGATÓRIA):
- tags=["qualificado"] — quando a cliente confirmar que JÁ USA ou JÁ USOU mega hair.
- tags=[] nos demais casos.

RESPONDA SEMPRE em JSON com este formato exato:
{
  "reply": "texto da resposta para a cliente",
  "stage": "novo_lead|lead_frio|lead_quente|agendado|perdido",
  "temperature": "quente|morno|frio",
  "action": "send_media|none",
  "mediaName": "id-exato-ou-null (ou um array de ids quando enviar vários vídeos)",
  "appointmentDateTime": null,
  "appointmentService": null,
  "appointmentValue": null,
  "tags": [],
  "shouldIgnore": false,
  "fields": {
    "name": "nome se coletado ou null"
  }
}`;

// Variante do bloco acima para tenants com agenda própria configurada (ver
// TenantSchedule/ScheduleService) e schedulingHandoffEnabled=false: a IA agenda sozinha,
// mas só em horário realmente livre — nunca 09:00 fixo. A lista de horários vem de
// ScheduleService.buildAvailabilityBlock(), injetada no final do systemPrompt (bloco
// variável, depois deste) junto com buildDateBlock().
const JSON_FORMAT_MEGAHAIR_AGENDA = `

════════════════════════════════════════════════════════════════
REGRAS DE STAGE E AGENDAMENTO (CRÍTICO — OBEDEÇA SEMPRE)
════════════════════════════════════════════════════════════════
A cada mensagem, vc DEVE reavaliar o stage. Não deixe o lead parado em "novo_lead" se a conversa já evoluiu.

TRANSIÇÕES OBRIGATÓRIAS:
1. stage="lead_quente" — Use SEMPRE que a cliente disser que JÁ USA, JÁ USOU mega hair, ou demonstrar interesse claro no produto (perguntou preço, perguntou textura, quis ver vídeo). Esta é a transição mais comum — não esqueça.
2. stage="lead_frio" — Use quando a cliente disser que NUNCA usou mega hair E não mostrou interesse imediato.
3. stage="agendado" — Use SOMENTE depois que a cliente escolher um horário da lista de HORÁRIOS DISPONÍVEIS (ver tabela no final do prompt). SEMPRE acompanhado de action="schedule" + appointmentDateTime preenchido com esse horário exato. stage="agendado" + action="none" é INVÁLIDO.
4. stage="perdido" — Use quando a cliente desistir, for rude, ou pedir produto fora do catálogo após tentativa de transferência.
5. stage="novo_lead" — APENAS na primeira mensagem ou antes de qualquer qualificação real.

REGRAS DE AGENDAMENTO (USE A TABELA DE HORÁRIOS DISPONÍVEIS — NUNCA 09:00 FIXO):
A tabela HORÁRIOS DISPONÍVEIS, no final deste prompt, é a ÚNICA fonte de horários livres. Ela já
descontou agendamentos existentes, bloqueios e antecedência mínima — confie nela cegamente.

PASSO A — a cliente demonstrou intenção de agendar mas ainda não disse o dia:
  → action="none", stage continua o mesmo de antes.
  → reply: pergunte qual dia ela prefere.

PASSO B — a cliente disse o dia (ex: "sexta", "amanhã", "dia 25"):
  → Resolva a data pela TABELA DE DATAS.
  → Procure essa data na tabela HORÁRIOS DISPONÍVEIS.
  → Se o dia tiver horários livres: ofereça até 3 deles (os primeiros da lista), SEM agendar ainda.
    action="none", stage continua o mesmo de antes.
  → Se o dia estiver "(lotado)" ou não aparecer na tabela (fechado): avise que esse dia não tem vaga
    e ofereça o dia mais próximo que TIVER horários na tabela. action="none".

PASSO C — a cliente escolheu um dos horários oferecidos (ex: "pode ser 14h", "o primeiro", "sexta às 10"):
  → Confirme que esse horário está EXATAMENTE na lista de HORÁRIOS DISPONÍVEIS daquele dia — nunca
    arredonde nem aproxime pra outro horário.
  → action="schedule"
  → appointmentDateTime = "YYYY-MM-DDTHH:MM:SS" — o horário exato escolhido, no formato de 24h.
  → appointmentService = "mega_hair" (primeira vez) ou "manutencao" (cliente já foi nossa antes)
  → appointmentValue = valor combinado em reais, ou null se ainda não combinou
  → stage = "agendado"
  → reply: confirme citando data + horário, ex: "Show! Agendado pra sexta, dia 26/09, às 14h. Te espero! 😊"

PROIBIDO:
- Definir stage="vendas" ou stage="desliza_hair" — essas raias são da vendedora humana.
- Manter stage="novo_lead" depois que a cliente já respondeu se usa mega hair.
- Usar stage="agendado" sem action="schedule" — são INSEPARÁVEIS.
- Usar action="schedule" com um horário que NÃO está na tabela HORÁRIOS DISPONÍVEIS daquele dia.
- Inventar, calcular ou arredondar horário. Copie exatamente da tabela.
- Agendar direto no PASSO B sem a cliente confirmar qual horário dos oferecidos ela quer.

REGRA DE TAGS (OBRIGATÓRIA):
- tags=["qualificado"] — quando a cliente confirmar que JÁ USA ou JÁ USOU mega hair.
- tags=[] nos demais casos.

RESPONDA SEMPRE em JSON com este formato exato:
{
  "reply": "texto da resposta para a cliente",
  "stage": "novo_lead|lead_frio|lead_quente|agendado|perdido",
  "temperature": "quente|morno|frio",
  "action": "schedule|send_media|none",
  "mediaName": "id-exato-ou-null (ou um array de ids quando enviar vários vídeos)",
  "appointmentDateTime": "YYYY-MM-DDTHH:MM:SS ou null",
  "appointmentService": "mega_hair|manutencao|null",
  "appointmentValue": null,
  "tags": [],
  "shouldIgnore": false,
  "fields": {
    "name": "nome se coletado ou null"
  }
}`;

export function buildDateBlock(): string {
  // Usa timezone de São Paulo para evitar bug em servidor UTC (Railway).
  const TZ = 'America/Sao_Paulo';
  const dayNames = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  const dayShort = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

  const formatInTZ = (d: Date) => {
    const parts = new Intl.DateTimeFormat('pt-BR', {
      timeZone: TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'long',
    }).formatToParts(d);
    return {
      day: parts.find(p => p.type === 'day')!.value,
      month: parts.find(p => p.type === 'month')!.value,
      year: parts.find(p => p.type === 'year')!.value,
      weekday: parts.find(p => p.type === 'weekday')!.value,
    };
  };

  const now = new Date();
  const today = formatInTZ(now);
  const todayIdx = dayNames.indexOf(today.weekday);
  const dayInfo = (offset: number) => formatInTZ(new Date(now.getTime() + offset * 86400000));

  // Hora atual em São Paulo → define a saudação correta (bom dia / boa tarde / boa noite)
  const currentHour = parseInt(
    new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', hour12: false }).format(now),
    10,
  );
  const greeting = currentHour < 12 ? 'Bom dia' : currentHour < 18 ? 'Boa tarde' : 'Boa noite';

  const labels = ['amanhã', 'depois de amanhã', 'em 3 dias', 'em 4 dias', 'em 5 dias', 'em 6 dias', 'em 7 dias'];
  const relativeLookup = [`- "hoje" = ${today.day}/${today.month}/${today.year} (${today.weekday})`];
  for (let i = 0; i < 7; i++) {
    const info = dayInfo(i + 1);
    relativeLookup.push(`- "${labels[i]}" = ${info.day}/${info.month}/${info.year} (${info.weekday})`);
  }

  const weekdayLookup: string[] = [];
  for (let i = 0; i < 7; i++) {
    let aheadDays = (i - todayIdx + 7) % 7;
    if (aheadDays === 0) aheadDays = 7;
    const info = dayInfo(aheadDays);
    weekdayLookup.push(`- "${dayShort[i]}" / "${dayNames[i]}" (próxima) = ${info.day}/${info.month}/${info.year} (${info.weekday})`);
  }

  // Pré-calcula entradas explícitas para expressões vagas usadas no CAMINHO B
  // "semana que vem" = terça da semana que começa na próxima segunda
  // Usa próxima segunda + 1 em vez de próxima terça, para evitar dar "amanhã" quando hoje for segunda
  const nextMondayOffset = ((1 - todayIdx + 7) % 7) || 7;
  const nextTuesdayInfo = dayInfo(nextMondayOffset + 1);
  const nowForMonth = new Date(parseInt(today.year), parseInt(today.month), 1); // dia 1 do próximo mês
  const nextMonthFirstInfo = formatInTZ(nowForMonth);

  return `════════ TABELA DE DATAS — USE EXATAMENTE, NUNCA CALCULE ════════
DATA DE HOJE: ${today.day}/${today.month}/${today.year} (${today.weekday})
SAUDAÇÃO CORRETA AGORA: "${greeting}" — ao cumprimentar, use EXATAMENTE "${greeting}". NUNCA escreva "Bom dia/Boa tarde/Boa noite" com barras; escolha só "${greeting}".

EXPRESSÕES RELATIVAS (busque a linha exata da expressão usada pela cliente):
${relativeLookup.join('\n')}

DIAS DA SEMANA (próxima ocorrência a partir de hoje):
${weekdayLookup.join('\n')}

EXPRESSÕES VAGAS — RESPOSTA PRONTA (copie exatamente, não calcule):
- "semana que vem" / "próxima semana" = ${nextTuesdayInfo.day}/${nextTuesdayInfo.month}/${nextTuesdayInfo.year} (${nextTuesdayInfo.weekday})
- "mês que vem" / "próximo mês" = 01/${nextMonthFirstInfo.month}/${nextMonthFirstInfo.year} (${nextMonthFirstInfo.weekday})

REGRAS ABSOLUTAS:
- Para resolver qualquer expressão de data, SEMPRE busque a linha exata na tabela acima.
- NUNCA invente, NUNCA conte na cabeça, NUNCA pule linha. É lookup direto: leia a string entre aspas, copie a data correspondente.
- Ao mencionar uma data, sempre inclua o dia da semana entre parênteses EXATAMENTE como aparece na tabela.
- Se a cliente discordar de uma data que vc mencionou, NÃO concorde mecanicamente — releia a tabela e confirme.
═══════════════════════════════════════════════════════════════════`;
}

// Versão enxuta do bloco de datas — só hoje + saudação (~150 chars). Usada por
// agentes que NÃO agendam (não precisam da tabela de lookup completa).
export function buildMiniDateBlock(): string {
  const TZ = 'America/Sao_Paulo';
  const now = new Date();
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: TZ, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric',
  }).formatToParts(now);
  const g = (t: string) => parts.find(p => p.type === t)!.value;
  const hour = parseInt(new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', hour12: false }).format(now), 10);
  const greeting = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
  return `DATA DE HOJE: ${g('day')}/${g('month')}/${g('year')} (${g('weekday')}). Ao cumprimentar, use EXATAMENTE "${greeting}" (nunca escreva com barras).`;
}

// ───── Blocos composáveis do contrato JSON — FLUXO MULTI-AGENTE ─────
// Separados do JSON_FORMAT_MEGAHAIR (monólito, intocado) pra permitir montar só
// o que cada agente precisa. Menos boilerplate = menos tokens de entrada e saída.

const AGENT_STAGE_RULES = `════════ REGRAS DE STAGE E TAGS (reavalie a cada mensagem) ════════
- stage="lead_quente" — interesse claro (perguntou preço/textura, quis ver vídeo, disse que já usa/usou o produto).
- stage="lead_frio" — sem interesse imediato.
- stage="perdido" — desistiu, foi rude, ou pediu algo fora do catálogo.
- stage="novo_lead" — só na 1ª mensagem, antes de qualquer qualificação.
- tags=["qualificado"] quando confirmar que JÁ USA / JÁ USOU o produto. tags=[] nos demais casos.`;

export const AGENT_SCHEDULING_RULES = `════════ AGENDAMENTO (quando a cliente disser que vai à loja) ════════
Agende DIRETO, sem pedir horário (padrão 09:00). Consulte a TABELA DE DATAS abaixo — NUNCA calcule.
- DATA ESPECÍFICA ("amanhã","sexta","dia 25"): action="schedule", appointmentDateTime="YYYY-MM-DDT09:00:00", stage="agendado", tags=[].
- DATA VAGA ("semana que vem","mês que vem"): copie a data pronta da seção EXPRESSÕES VAGAS da tabela; action="schedule", stage="agendado", tags=["data-aproximada"].
- appointmentService="mega_hair" (1ª vez) ou "manutencao"; appointmentValue = valor em reais ou null.
- stage="agendado" e action="schedule" são INSEPARÁVEIS — nunca um sem o outro. Nunca pergunte horário. Confirme citando data + dia da semana da tabela.`;

// Monta o schema de saída listando SÓ os campos que o agente pode usar.
// Campos condicionais (mídia/agendamento) fora = menos tokens de output.
function buildAgentJsonSchema(caps: { canSchedule: boolean; canSendMedia: boolean }): string {
  const actions = ['none', caps.canSchedule && 'schedule', caps.canSendMedia && 'send_media'].filter(Boolean).join('|');
  const stages = caps.canSchedule
    ? 'novo_lead|lead_frio|lead_quente|agendado|perdido'
    : 'novo_lead|lead_frio|lead_quente|perdido';
  const lines = [
    '  "reply": "texto da resposta para a cliente",',
    `  "stage": "${stages}",`,
    '  "temperature": "quente|morno|frio",',
    `  "action": "${actions}",`,
  ];
  if (caps.canSendMedia) lines.push('  "mediaName": "id exato do catálogo (ou array de ids p/ vários vídeos) — só com action=send_media",');
  if (caps.canSchedule) {
    lines.push('  "appointmentDateTime": "YYYY-MM-DDTHH:MM:SS — só com action=schedule",');
    lines.push('  "appointmentService": "mega_hair|manutencao|null",');
    lines.push('  "appointmentValue": null,');
  }
  lines.push('  "tags": [],');
  lines.push('  "shouldIgnore": false,');
  lines.push('  "handoff": false,');
  lines.push('  "fields": { "name": "nome se coletado ou null" }');
  return `RESPONDA SEMPRE em JSON com este formato exato (NÃO inclua campos além destes):\n{\n${lines.join('\n')}\n}`;
}

// ───── ONDA 2: histórico compactado (fluxo multi-agente) ─────
// Resumo estruturado dos fatos já conhecidos da cliente, montado a partir das
// colunas do lead que a IA já preenche a cada turno (name/symptoms/urgency/...).
// Custo ZERO de LLM — é subproduto do JSON que o agente já gera. Serve de "memória
// de longo prazo" quando turnos antigos saem da janela deslizante (slimHistory).
function buildKnownFactsBlock(lead: {
  name?: string | null; symptoms?: string | null; urgency?: string | null;
  availability?: string | null; budget?: string | null;
}): string {
  const facts: string[] = [];
  if (lead.name && lead.name !== 'null') facts.push(`nome=${lead.name}`);
  if (lead.symptoms) facts.push(`interesse/histórico=${lead.symptoms}`);
  if (lead.urgency) facts.push(`urgência=${lead.urgency}`);
  if (lead.availability) facts.push(`disponibilidade=${lead.availability}`);
  if (lead.budget) facts.push(`orçamento=${lead.budget}`);
  if (!facts.length) return '';
  return `FATOS JÁ CONHECIDOS DESTA CLIENTE (não pergunte de novo o que já está aqui): ${facts.join('; ')}.`;
}

// Máx. de mensagens do histórico enviadas ao LLM (janela deslizante). 16 = ~8 turnos
// user/assistant — cobre o vaivém recente; o que sai da janela fica no bloco de fatos.
const AGENT_HISTORY_WINDOW = 16;

// Enxuga o histórico pro LLM: (1) reply-only — as respostas do assistant guardam o
// JSON bruto no aiContext, mas o LLM só precisa reler o texto (metadados de controle
// não ajudam); (2) janela deslizante — só os últimos N. NÃO altera o que é PERSISTIDO
// (storage segue com JSON completo → monólito e buildConversationTail intactos).
function slimHistoryForLlm(history: any[], maxMessages: number): any[] {
  const slimmed = history.map((m) => {
    if (m?.role !== 'assistant') return m;
    let content = typeof m.content === 'string' ? m.content : '';
    try {
      const parsed = JSON.parse(content);
      if (parsed && typeof parsed.reply === 'string') content = parsed.reply;
    } catch { /* já é texto puro */ }
    return { role: 'assistant', content };
  });
  return slimmed.slice(-maxMessages);
}

interface LlmProvider {
  name: string;
  client: OpenAI;
  model: string;
  isGemini: boolean;
}

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  // Provedores em ordem de prioridade. Failover em runtime: se o primário falha
  // (cota/rate limit), o próximo assume na mesma requisição — cliente não vê erro.
  private readonly providers: LlmProvider[];
  // Cliente "lite" dedicado para tarefas auxiliares (ex: sugestão de follow-up).
  // gemini-2.5-flash/2.5-flash-lite/2.0-flash foram desligados pelo Google em
  // 2026-07 (rollout gradual, sem aviso) — migrado pra gemini-3.1-flash-lite,
  // que ficou mais barato que o 2.5-flash principal no input/output (ver
  // memória project_gemini_model_deprecation_2026_07).
  private readonly liteClient: OpenAI | null = null;
  private readonly liteModel = 'gemini-3.1-flash-lite';

  // Cliente do supervisor.
  private readonly supervisorClient: OpenAI | null = null;
  private readonly supervisorModel = 'gemini-3.1-flash-lite';

  // Cliente Claude, usado só pra gerar rascunho de prompt de onboarding —
  // roda 1x por cliente novo, então vale mais a precisão (Sonnet 5) do que
  // o custo do modelo lite do Gemini (ver memória project_onboarding_prompt_draft_model).
  private readonly anthropicClient: Anthropic | null = null;
  private readonly anthropicModel = 'claude-sonnet-5';

  constructor(
    private config: ConfigService,
    @InjectRepository(TokenUsage) private readonly tokenUsageRepo: Repository<TokenUsage>,
    @InjectRepository(PriceConfig) private readonly priceConfigRepo: Repository<PriceConfig>,
  ) {
    // Pool de provedores: Gemini primário (com cache 75%) → gpt-4o-mini fallback.
    // OpenRouter preservado em branch feat/openrouter.
    const geminiKey = config.get('GEMINI_API_KEY');
    const openaiKey = config.get('OPENAI_API_KEY');

    const providers: LlmProvider[] = [];

    if (geminiKey) {
      providers.push({
        name: 'gemini',
        model: 'gemini-3.1-flash-lite',
        isGemini: true,
        client: new OpenAI({
          apiKey: geminiKey,
          baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
        }),
      });
    }
    if (openaiKey) {
      providers.push({
        name: 'openai',
        model: 'gpt-4o-mini',
        isGemini: false,
        client: new OpenAI({ apiKey: openaiKey }),
      });
    }

    this.providers = providers;

    if (geminiKey) {
      this.liteClient = new OpenAI({
        apiKey: geminiKey,
        baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
      });
      this.supervisorClient = new OpenAI({
        apiKey: geminiKey,
        baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
      });
    }

    const anthropicKey = config.get('ANTHROPIC_API_KEY');
    if (anthropicKey) {
      this.anthropicClient = new Anthropic({ apiKey: anthropicKey });
    }

    if (providers.length === 0) {
      this.logger.error('[LINDONA] Nenhuma API key de LLM configurada (GEMINI/OPENAI)');
    } else {
      this.logger.log(`[LINDONA] Provedores LLM (ordem de failover): ${providers.map(p => p.name).join(' → ')}`);
    }
  }

  // Sugere uma mensagem de follow-up para reengajar o lead, baseada na conversa.
  // Usa o modelo lite (gemini-3.1-flash-lite) — tarefa leve, sem JSON.
  // Retorna apenas o texto da mensagem (o operador revisa/aprova antes de agendar).
  async generateFollowupSuggestion(leadName: string | null, transcript: string, businessName: string, agentType?: string): Promise<string> {
    const client = this.liteClient ?? this.providers[0]?.client;
    const model = this.liteClient ? this.liteModel : this.providers[0]?.model;
    if (!client) throw new Error('Nenhum provedor LLM configurado');

    const persona = agentType === 'megahair' ? 'consultora de Mega Hair' : 'secretária virtual';
    const systemPrompt = `Vc é a assistente de atendimento da ${businessName}, atuando como ${persona}.
A operadora quer reengajar uma cliente que parou de responder.
Escreva UMA mensagem de follow-up curta (máximo 2-3 linhas), calorosa e natural, em português do Brasil, usando "vc".
Continue de onde a conversa parou — referencie o contexto real da conversa.
NÃO invente preços, datas, nem informações que não apareceram na conversa.
Responda APENAS com o texto da mensagem, sem aspas, sem rótulos, sem JSON, sem explicações.`;

    const userPrompt = `Nome da cliente: ${leadName?.trim() || 'desconhecido'}

Conversa até agora:
${transcript || '(sem histórico de mensagens)'}

Escreva a mensagem de follow-up:`;

    const resp = await callWithRetry(
      () => client.chat.completions.create({
        model,
        max_tokens: 400,
        ...(this.liteClient ? { reasoning_effort: 'none' } : {}),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      } as any),
      this.logger,
    );

    const text = (resp.choices[0].message.content ?? '').trim().replace(/^["']|["']$/g, '').replace(/\x00/g, '');
    this.logger.log(`[FOLLOWUP] Sugestão gerada (${this.liteClient ? this.liteModel : model}): "${text.substring(0, 60)}..."`);
    return text;
  }

  // Classifica se a ÚLTIMA mensagem de um grupo "Projeto <cliente>" (suporte pós-venda)
  // sinaliza risco real de cancelamento/insatisfação grave — pega paráfrase, não só
  // palavra óbvia tipo "cancelar" (ver group-monitor.service.ts, alerta em tempo real).
  async classifyGroupMessageRisk(latestMessage: string, recentContext: string[]): Promise<{ risk: boolean; reason: string }> {
    const client = this.liteClient ?? this.providers[0]?.client;
    const model = this.liteClient ? this.liteModel : this.providers[0]?.model;
    if (!client) return { risk: false, reason: '' };

    const systemPrompt = `Você analisa mensagens de um grupo de suporte no WhatsApp entre uma equipe de atendimento e um cliente pagante de um SaaS.
Sua única tarefa: decidir se a ÚLTIMA mensagem sinaliza risco REAL de cancelamento ou insatisfação grave — inclusive paráfrases e indiretas, não só palavras óbvias como "cancelar".
NÃO marque como risco: dúvida técnica comum, reclamação leve, desabafo sem intenção de sair, ou mensagem da própria equipe de suporte respondendo normalmente.
Responda APENAS em JSON: {"risk": boolean, "reason": "string curta em português explicando o motivo"}`;

    const userPrompt = `Contexto recente da conversa:
${recentContext.length ? recentContext.join('\n') : '(sem contexto anterior)'}

Última mensagem a avaliar:
${latestMessage}`;

    const resp = await callWithRetry(
      () => client.chat.completions.create({
        model,
        max_tokens: 200,
        response_format: { type: 'json_object' },
        ...(this.liteClient ? { reasoning_effort: 'none' } : {}),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      } as any),
      this.logger,
    );

    try {
      const parsed = JSON.parse(resp.choices[0].message.content ?? '{}');
      return { risk: !!parsed.risk, reason: String(parsed.reason ?? '') };
    } catch {
      return { risk: false, reason: '' };
    }
  }

  // Gera o relatório diário de um grupo "Projeto <cliente>" — resumo, sentimento,
  // categorias de dúvida (pra identificar padrão entre clientes) e sinal de oportunidade
  // (bom momento pra pedir indicação/depoimento). Ver group-monitor-report.service.ts (cron 18h).
  async generateGroupDailyReport(clientName: string, transcriptLines: string[]): Promise<{
    summary: string;
    sentiment: 'positivo' | 'neutro' | 'risco';
    doubtCategories: string[];
    opportunitySignal: boolean;
    opportunityNote: string;
  }> {
    const client = this.liteClient ?? this.providers[0]?.client;
    const model = this.liteClient ? this.liteModel : this.providers[0]?.model;
    if (!client) {
      return { summary: '', sentiment: 'neutro', doubtCategories: [], opportunitySignal: false, opportunityNote: '' };
    }

    const systemPrompt = `Você resume, pro dono do negócio, o que aconteceu HOJE no grupo de suporte pós-venda de um cliente (SaaS de secretária virtual com IA).
O grupo tem a equipe de suporte tirando dúvidas do cliente "${clientName}" (por texto e áudio transcrito).

Gere um relatório em JSON com:
- "summary": resumo objetivo do que rolou no dia (2-5 frases), em português.
- "sentiment": "positivo" (cliente satisfeita/animada), "neutro" (conversa operacional, sem sinal forte) ou "risco" (insatisfação/risco de cancelamento).
- "doubtCategories": array de categorias curtas das dúvidas levantadas (ex: ["configuração", "cobrança", "como funciona a IA"]). Array vazio se não houve dúvida real.
- "opportunitySignal": true se o cliente demonstrou satisfação clara (bom momento pra pedir indicação/depoimento), senão false.
- "opportunityNote": se opportunitySignal=true, uma frase curta explicando por quê; senão string vazia.

Responda APENAS o JSON, sem texto fora dele.`;

    const userPrompt = `Transcript do dia (equipe e cliente):\n${transcriptLines.join('\n')}`;

    const resp = await callWithRetry(
      () => client.chat.completions.create({
        model,
        max_tokens: 700,
        response_format: { type: 'json_object' },
        ...(this.liteClient ? { reasoning_effort: 'none' } : {}),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      } as any),
      this.logger,
    );

    try {
      const parsed = JSON.parse(resp.choices[0].message.content ?? '{}');
      const sentiment: 'positivo' | 'neutro' | 'risco' =
        ['positivo', 'neutro', 'risco'].includes(parsed.sentiment) ? parsed.sentiment : 'neutro';
      return {
        summary: String(parsed.summary ?? ''),
        sentiment,
        doubtCategories: Array.isArray(parsed.doubtCategories) ? parsed.doubtCategories.map(String) : [],
        opportunitySignal: !!parsed.opportunitySignal,
        opportunityNote: String(parsed.opportunityNote ?? ''),
      };
    } catch {
      return { summary: '', sentiment: 'neutro', doubtCategories: [], opportunitySignal: false, opportunityNote: '' };
    }
  }

  // Follow-up "com conhecimento": usa o system_prompt REAL do agente que estava
  // atendendo (voz + regras + base de conhecimento), em vez da persona genérica de
  // generateFollowupSuggestion. Só usado em tenants habilitados (ver followup.service.ts).
  async generateAgentAwareFollowup(agentSystemPrompt: string, leadName: string | null, transcript: string, angle?: string): Promise<string> {
    const client = this.liteClient ?? this.providers[0]?.client;
    const model = this.liteClient ? this.liteModel : this.providers[0]?.model;
    if (!client) throw new Error('Nenhum provedor LLM configurado');

    const systemPrompt = `${agentSystemPrompt}

════════ VOCÊ ESTÁ ESCREVENDO UM FOLLOW-UP (não uma resposta ao vivo) ════════
A pessoa parou de responder. Você vai escrever UMA mensagem de reengajamento curta (1-2 frases, no máximo 3 linhas), usando sua mesma voz e conhecimento de sempre, pra retomar a conversa de onde ela parou.
- NÃO repita "oi, viu minha mensagem?" nem crie urgência falsa.
- Comece de forma leve e natural, como quem reencontra alguém — nunca abra direto com o assunto de negócio/venda, como se fosse um script. Ex.: reconhecer o silêncio sem cobrar ("Oi, [nome]! Sumiu um pouquinho, tudo bem?"), ou puxar o reencontro com calor humano antes de emendar no gancho real ("Oi [nome], voltando aqui —"). Só depois disso conecte com o ângulo/contexto da conversa.
- Retome algo real que ela disse (dor, objetivo, contexto) — NUNCA invente informação que não apareceu na conversa.
- Aqui é SEMPRE uma mensagem única — NUNCA use o marcador "|||" (esse recurso é só pra respostas ao vivo, não pra follow-up).
- Responda APENAS com o texto da mensagem, sem aspas, sem JSON, sem explicações, sem rótulo de remetente.${angle ? `\n- Este é um toque específico de uma cadência de follow-up — o ângulo desta mensagem deve ser: ${angle}` : ''}`;

    const userPrompt = `Nome da pessoa: ${leadName?.trim() || 'desconhecido'}

Conversa até agora:
${transcript || '(sem histórico de mensagens)'}

Escreva a mensagem de follow-up:`;

    const resp = await callWithRetry(
      () => client.chat.completions.create({
        model,
        max_tokens: 400,
        ...(this.liteClient ? { reasoning_effort: 'none' } : {}),
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      } as any),
      this.logger,
    );

    // Defesa extra: mesmo instruído a nunca usar "|||" aqui, se o modelo ignorar,
    // remove o marcador — o envio de follow-up não faz split de bolhas.
    const text = (resp.choices[0].message.content ?? '').trim().replace(/^["']|["']$/g, '').replace(/\x00/g, '').replace(/\|\|\|/g, ' ');
    this.logger.log(`[FOLLOWUP-AGENT-AWARE] Sugestão gerada: "${text.substring(0, 60)}..."`);
    return text;
  }

  // Gerador de rascunho de prompt (onboarding — agente de CS, Fase 1). Adapta o prompt de
  // um cliente-referência (mesmo agentType) usando as respostas do Google Form do cliente
  // novo. Mantém a estrutura/seções do prompt de referência — nunca inventa informação que
  // não veio do form; onde faltar resposta, marca "⚠️ FALTA:" explicitamente (ver
  // agente-suporte-cs.md). Isso é preenchimento estruturado, não criação livre — temperature
  // baixa e sem "reasoning" (mesma configuração do lite client).
  async generatePromptDraft(referencePrompt: string, formAnswers: Record<string, string>, opts: { priceInTable?: boolean } = {}): Promise<string> {
    // O título da pergunta no Google Forms às vezes traz um exemplo de preço/dado
    // embutido depois de uma quebra de linha (ex: "SERVIÇOS E VALORES:\nMétodo
    // Italiano\nR$ 250,00..."), pra orientar quem preenche o form. A IA já
    // confundiu esse exemplo com resposta real do cliente (bug real, visto no
    // caso Niltoncabelos) — em todos os títulos desse form a pergunta de fato
    // é sempre a primeira linha, então cortamos ali antes de mandar pra IA.
    const respostasTexto = Object.entries(formAnswers)
      .map(([titulo, resposta]) => [titulo.split('\n')[0].trim(), resposta] as const)
      .filter(([titulo]) => titulo.toLowerCase() !== 'código interno')
      // Com Tabela de preços no sistema, a lista de preços dos cabelos NÃO vai pra IA
      // do rascunho: só a regra no prompt não bastou (a IA copiava a lista mesmo assim).
      .map(([titulo, resposta]) => [titulo, opts.priceInTable && /cat[áa]logo.*pre[çc]os/i.test(titulo) ? '(os valores dos cabelos estão na TABELA DE PREÇOS do sistema — NÃO escreva valores de cabelo no prompt)' : resposta] as const)
      .map(([titulo, resposta]) => `${titulo}: ${resposta || '(não respondido)'}`)
      .join('\n');

    // Preço do cabelo mora na Tabela de preços do sistema (o código calcula e injeta);
    // repetir a lista no prompt cria duas fontes que divergem e a IA volta a errar conta.
    const priceRule = opts.priceInTable
      ? `
- ATENÇÃO — PREÇOS DO CABELO: este cliente tem uma TABELA DE PREÇOS cadastrada no sistema, que é injetada automaticamente depois deste texto. NÃO escreva no prompt a lista/tabela de preços dos cabelos (nem valores por cm ou por 100g), mesmo que ela apareça no formulário ou no prompt de referência. Nas seções de preço escreva apenas: "Os valores dos cabelos vêm da TABELA DE PREÇOS do sistema — use SOMENTE ela, nunca invente nem calcule valor de cabeça." Serviços (manutenção, escova, confecção etc.) e demais valores que NÃO são cabelo continuam no prompt normalmente.`
      : '';

    const systemPrompt = `Você é um assistente interno que ajuda a equipe a montar o prompt de um novo cliente, a partir de um prompt de referência de outro cliente já ativo (mesmo tipo de negócio) e das respostas de um formulário de onboarding.

REGRAS OBRIGATÓRIAS:
- Mantenha a MESMA estrutura, seções, tom de voz, regras universais e formatação do prompt de referência — você está adaptando, não recriando do zero.
- Troque todo conteúdo específico do cliente de referência (nome, empresa, endereço, preços, diferenciais, regras de negócio) pelo conteúdo do novo cliente, usando SOMENTE o que está nas respostas do formulário.
- NUNCA invente preço, endereço, horário, regra de negócio ou qualquer dado que não esteja explícito nas respostas.
- Se uma informação necessária para preencher uma seção do prompt de referência não veio no formulário, mantenha a seção mas escreva literalmente "⚠️ FALTA: <o que falta>" no lugar do dado — não pule a seção nem invente.
- Remova qualquer menção que só fazia sentido pro cliente de referência (nome dele, negócio dele) e que não se aplica ao novo cliente.
- Cada pergunta do formulário abaixo é "TÍTULO: resposta". O TÍTULO às vezes contém um exemplo numérico ou de preço só para orientar quem preenche o form — esse exemplo NUNCA é dado real do cliente novo. Use APENAS o texto depois de ":" como dado real; ignore qualquer número/preço/exemplo que apareça dentro do próprio título da pergunta.
- Se a resposta trouxer uma lista longa de itens/preços, transcreva TODOS os itens, sem resumir, sem cortar e sem escrever "consulte o catálogo" no lugar de dados que já vieram na resposta.
- Não inclua bloco de esquema JSON nem tabela de datas — isso é injetado automaticamente pelo sistema depois, fora deste texto.
- Responda APENAS com o texto final do prompt adaptado, sem comentários, sem markdown de code block, sem explicações antes ou depois.`;

    const userPrompt = `PROMPT DE REFERÊNCIA (cliente já ativo, mesmo tipo de negócio):
"""
${referencePrompt}
"""

RESPOSTAS DO FORMULÁRIO DO CLIENTE NOVO:
${respostasTexto || '(nenhuma resposta recebida)'}

Adapte o prompt de referência para o cliente novo, seguindo as regras acima.`;

    if (!this.anthropicClient) throw new Error('ANTHROPIC_API_KEY não configurada');

    const resp = await callWithRetry(
      () => this.anthropicClient!.messages.create({
        model: this.anthropicModel,
        max_tokens: 8000,
        // Tarefa de transcrição/adaptação estruturada, não de raciocínio —
        // thinking vem ligado por padrão no Sonnet 5 e consome o max_tokens
        // inteiro só "pensando", sem sobrar espaço pra escrever o prompt.
        thinking: { type: 'disabled' },
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      }),
      this.logger,
    );

    const block = resp.content.find((b) => b.type === 'text');
    const text = (block?.type === 'text' ? block.text : '').trim();
    this.logger.log(`[PROMPT-DRAFT] Rascunho gerado via ${this.anthropicModel} (${text.length} chars, ${(text.match(/⚠️ FALTA:/g) ?? []).length} lacuna(s))`);
    return text;
  }

  // Preenche as lacunas "⚠️ FALTA" de um rascunho já existente com as respostas de um
  // formulário de complemento. Mexe SÓ nas lacunas que a resposta cobre — o resto do texto
  // (inclusive edições manuais da revisão) tem que sair idêntico.
  async fillPromptDraftGaps(draftContent: string, complementAnswers: Record<string, string>): Promise<string> {
    if (!this.anthropicClient) throw new Error('ANTHROPIC_API_KEY não configurada');
    const respostas = Object.entries(complementAnswers).map(([t, r]) => `${t}: ${r}`).join('\n');
    const resp = await callWithRetry(
      () => this.anthropicClient!.messages.create({
        model: this.anthropicModel,
        max_tokens: 12000,
        thinking: { type: 'disabled' },
        system: `Você completa o prompt de um cliente. O prompt tem lacunas marcadas com "⚠️ FALTA: <o que falta>". Você recebe o prompt e as respostas do cliente a um formulário de complemento.

REGRAS OBRIGATÓRIAS:
- Para cada lacuna que as respostas cobrem, troque SÓ o trecho "⚠️ FALTA: ..." pelo conteúdo da resposta, no mesmo estilo e formatação do resto do prompt (na seção de perguntas frequentes, escreva como a IA deve responder à cliente).
- Use SOMENTE o que está nas respostas. NUNCA invente. Resposta vaga ou vazia: deixe a lacuna como está.
- Lacuna que as respostas NÃO cobrem: mantenha exatamente como está.
- Não altere, reordene nem reescreva NENHUM outro trecho do prompt.
- Responda APENAS com o prompt completo final, sem comentários nem markdown de code block.`,
        messages: [{ role: 'user', content: `PROMPT ATUAL:\n"""\n${draftContent}\n"""\n\nRESPOSTAS DO COMPLEMENTO:\n${respostas}` }],
      }),
      this.logger,
    );
    const block = resp.content.find((b) => b.type === 'text');
    const text = (block?.type === 'text' ? block.text : '').trim();
    this.logger.log(`[PROMPT-DRAFT] Lacunas preenchidas via ${this.anthropicModel} (${(draftContent.match(/⚠️ FALTA:/g) ?? []).length} → ${(text.match(/⚠️ FALTA:/g) ?? []).length} lacuna(s))`);
    return text;
  }

  // Supervisor: escolhe qual agente deve responder uma mensagem do cliente.
  // Usa o modelo lite (barato). Recebe a lista de agentes ativos do tenant e a
  // mensagem; devolve o id escolhido + um motivo curto. Sempre retorna um agente
  // válido da lista (fallback: o primeiro / o default).
  async routeToAgent(
    message: string,
    agents: Array<{ id: string; name: string; description: string; respondsTo?: string }>,
    opts?: { tenantId?: string; conversationTail?: string },
  ): Promise<{ agentId: string; reason: string }> {
    if (!agents.length) throw new Error('Nenhum agente ativo para rotear');
    const fallback = agents[0];
    if (agents.length === 1) {
      return { agentId: fallback.id, reason: `Único agente conectado (${fallback.name}).` };
    }

    // Supervisor usa gemini-3.1-flash-lite (gemini-2.0-flash foi desligado pelo Google).
    // Sem retry — falha rápido pro fallback (melhor que esperar 3s em rate limit).
    const client = this.supervisorClient ?? this.providers[0]?.client;
    const model = this.supervisorClient ? this.supervisorModel : this.providers[0]?.model;
    if (!client) throw new Error('Nenhum provedor LLM configurado');

    const roster = agents
      .map((a, i) => {
        const extra = a.respondsTo?.trim() ? ` | Responde sobre: ${a.respondsTo.replace(/\s+/g, ' ').trim()}` : '';
        return `${i + 1}. id="${a.id}" — ${a.name}: ${a.description || 'sem descrição'}${extra}`;
      })
      .join('\n');

    const systemPrompt = `Você é o SUPERVISOR de um time de agentes de atendimento.
Sua tarefa: ler a mensagem do cliente e escolher QUAL agente é o mais indicado para responder.
Escolha SOMENTE um agente da lista, usando o id exato.
Responda APENAS com JSON válido, sem texto extra, no formato:
{"agentId": "<id>", "reason": "<motivo curto em pt-BR, 1 frase>"}`;

    // Cauda da conversa dá contexto pro roteamento acertar mesmo em mensagem curta ("sim", "quanto?").
    const tailBlock = opts?.conversationTail ? `\nÚltimas mensagens da conversa:\n${opts.conversationTail}\n` : '';
    const userPrompt = `Agentes disponíveis:
${roster}
${tailBlock}
Mensagem do cliente: "${message}"

Escolha o melhor agente:`;

    try {
      const resp = await client.chat.completions.create({
        model,
        max_tokens: 200,
        response_format: { type: 'json_object' },
        reasoning_effort: 'none',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      } as any);
      // Em produção (tenantId presente) o custo do roteador entra no painel de tokens.
      if (opts?.tenantId) {
        const u = (resp as any).usage;
        void this._trackUsage(opts.tenantId, u?.prompt_tokens ?? 0, u?.prompt_tokens_details?.cached_tokens ?? 0, u?.completion_tokens ?? 0, 'multi_agent');
      }
      const raw = (resp.choices[0].message.content ?? '').trim();
      const parsed = JSON.parse(raw);
      const chosen = agents.find((a) => a.id === parsed.agentId) ?? fallback;
      const reason = typeof parsed.reason === 'string' && parsed.reason.trim()
        ? parsed.reason.trim()
        : `Mais adequado para a mensagem (${chosen.name}).`;
      this.logger.log(`[SUPERVISOR] "${message.substring(0, 40)}" → ${chosen.name}`);
      return { agentId: chosen.id, reason };
    } catch (err) {
      this.logger.warn(`[SUPERVISOR] Falha no roteamento, usando fallback: ${err?.message}`);
      return { agentId: fallback.id, reason: `Fallback: ${fallback.name} (roteador indisponível).` };
    }
  }

  // Rede de segurança do motor de módulos dinâmicos: quando o filtro por
  // keyword (regex) não bate em NADA, em vez de só repetir os módulos do
  // turno anterior, pergunta pra uma IA barata qual módulo é necessário —
  // cobre o caso de keyword mal escrita/corrompida ou mensagem que não usa
  // nenhuma das palavras previstas (ver project_alex_price_hallucination_fix
  // na memória: "100 g" sem "preço"/"valor" nunca batia em regex nenhuma e a
  // IA respondia sem tabela de preço no contexto, inventando o valor).
  async classifyModules(
    message: string,
    priorAssistantText: string,
    modules: Array<{ name: string; keywords: string }>,
    opts?: { tenantId?: string },
  ): Promise<string[]> {
    if (!modules.length) return [];
    const client = this.supervisorClient ?? this.providers[0]?.client;
    const model = this.supervisorClient ? this.supervisorModel : this.providers[0]?.model;
    if (!client) return [];

    const roster = modules
      .map((m, i) => {
        const topics = m.keywords.split('\n').map((k) => k.trim()).filter(Boolean).join(', ');
        return `${i + 1}. "${m.name}" — assuntos: ${topics || 'geral'}`;
      })
      .join('\n');

    const systemPrompt = `Você decide quais blocos de conhecimento (módulos) um agente de atendimento via WhatsApp precisa carregar para responder a próxima mensagem do cliente.
Escolha SOMENTE módulos da lista, usando o nome exato entre aspas.
Se a mensagem do cliente claramente precisar de mais de um módulo, pode escolher vários.
Se nenhum módulo da lista for necessário, devolva lista vazia.
Responda APENAS com JSON válido, sem texto extra, no formato:
{"modules": ["nome exato 1", "nome exato 2"]}`;

    const priorBlock = priorAssistantText ? `Última mensagem do agente: "${priorAssistantText}"\n` : '';
    const userPrompt = `Módulos disponíveis:\n${roster}\n\n${priorBlock}Mensagem do cliente agora: "${message}"\n\nQuais módulos são necessários pra responder essa mensagem?`;

    try {
      const resp = await client.chat.completions.create({
        model,
        max_tokens: 200,
        response_format: { type: 'json_object' },
        reasoning_effort: 'none',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      } as any);
      if (opts?.tenantId) {
        const u = (resp as any).usage;
        void this._trackUsage(opts.tenantId, u?.prompt_tokens ?? 0, u?.prompt_tokens_details?.cached_tokens ?? 0, u?.completion_tokens ?? 0, 'dynamic_modules');
      }
      const raw = (resp.choices[0].message.content ?? '').trim();
      const parsed = JSON.parse(raw);
      const names: string[] = Array.isArray(parsed.modules) ? parsed.modules.filter((n: any) => typeof n === 'string') : [];
      const validNames = new Set(modules.map((m) => m.name));
      const chosen = names.filter((n) => validNames.has(n));
      this.logger.log(`[MODULE-CLASSIFIER] "${message.substring(0, 40)}" → [${chosen.join(', ') || '-'}]`);
      return chosen;
    } catch (err) {
      this.logger.warn(`[MODULE-CLASSIFIER] Falha na classificação, sem módulo extra: ${err?.message}`);
      return [];
    }
  }

  // Chama os provedores em ordem. callWithRetry trata erros transitórios dentro de
  // cada provedor; se um esgota (cota/rate limit persistente), passa pro próximo.
  // response_format json_object funciona em todos; reasoning_effort só no Gemini.
  private async callLLM(systemPrompt: string, messages: any[], modelOverride?: string, temperature?: number, fallbackModelOverride?: string, forceProviderName?: string): Promise<{ text: string; inputTokens: number; cachedTokens: number; outputTokens: number }> {
    if (this.providers.length === 0) {
      throw new Error('Nenhum provedor LLM configurado');
    }

    // forceProviderName: pula a ordem normal de failover e usa só esse provedor —
    // usado hoje pra mensagens com imagem, que sempre vão direto pro OpenAI (o
    // Gemini, mesmo aceitando base64, foi menos consistente reconhecendo textura
    // na prática; ver decisão do usuário em 2026-08-26).
    const providersToTry = forceProviderName
      ? this.providers.filter((p) => p.name === forceProviderName)
      : this.providers;
    if (forceProviderName && providersToTry.length === 0) {
      throw new Error(`Provedor forçado "${forceProviderName}" não está configurado`);
    }

    let lastErr: any;
    for (let i = 0; i < providersToTry.length; i++) {
      const provider = providersToTry[i];
      // modelOverride: usado pelo simulador de teste do multi-agente e por hardcodes
      // pontuais por tenant (ver evolution.controller.ts) — troca o modelo do
      // provedor Gemini. Se modelOverride falhar e houver fallbackModelOverride
      // (também Gemini), tenta ele ANTES de cair pro próximo provedor da lista —
      // ex: gemini-2.5-pro → gemini-3.6-flash → openai (só se ambos falharem).
      const modelsToTry = modelOverride && provider.isGemini
        ? [modelOverride, ...(fallbackModelOverride ? [fallbackModelOverride] : [])]
        : [provider.model];

      for (let m = 0; m < modelsToTry.length; m++) {
        const modelToUse = modelsToTry[m];
        // gemini-3.6-flash não aceita reasoning_effort:"none" (400 INVALID_ARGUMENT,
        // testado direto na API) — só low/minimal/medium/high. Os demais modelos
        // Gemini em uso (gemini-3.1-flash-lite, gemini-2.5-pro) aceitam "none" normalmente.
        const reasoningEffort = modelToUse === 'gemini-3.6-flash' ? 'minimal' : 'none';
        try {
          const response = await callWithRetry(
            () => provider.client.chat.completions.create({
              model: modelToUse,
              max_tokens: 1024,
              ...(temperature != null ? { temperature } : {}),
              response_format: { type: 'json_object' },
              ...(provider.isGemini ? { reasoning_effort: reasoningEffort } : {}),
              messages: [
                { role: 'system', content: systemPrompt },
                ...messages,
              ],
            } as any),
            this.logger,
          );
          if (i > 0 || m > 0) {
            this.logger.warn(`[LINDONA] ✅ Failover ativo: respondido por "${provider.name}" (modelo "${modelToUse}")`);
          }
          const usage = (response as any).usage;
          const cachedTokens: number = usage?.prompt_tokens_details?.cached_tokens ?? 0;
          const inputTokens: number = usage?.prompt_tokens ?? 0;
          const outputTokens: number = usage?.completion_tokens ?? 0;
          if (cachedTokens > 0) {
            this.logger.log(`[LINDONA] 💰 Cache hit: ${cachedTokens} tokens cacheados de ${inputTokens} input (${Math.round(cachedTokens / inputTokens * 100)}% do input)`);
          }
          return {
            text: response.choices[0].message.content?.trim() ?? '',
            inputTokens,
            cachedTokens,
            outputTokens,
          };
        } catch (err) {
          lastErr = err;
          // err.message do SDK OpenAI costuma vir sem corpo ("404 status code (no
          // body)") — err.error/err.response.data guarda o payload real da API
          // (ex.: {"error":{"message":"...","status":"INVALID_ARGUMENT"}}), essencial
          // pra diagnosticar 400s sem precisar reproduzir a chamada manualmente.
          const detail = err?.error ?? err?.response?.data ?? null;
          this.logger.error(`[LINDONA] Provedor "${provider.name}" (modelo "${modelToUse}") falhou: ${err.message}${detail ? ` — detalhe: ${JSON.stringify(detail)}` : ''}`);
          if (m < modelsToTry.length - 1) {
            this.logger.warn(`[LINDONA] → tentando modelo de fallback "${modelsToTry[m + 1]}" no mesmo provedor`);
          } else if (i < providersToTry.length - 1) {
            this.logger.warn(`[LINDONA] → tentando próximo provedor: "${providersToTry[i + 1].name}"`);
          }
        }
      }
    }
    throw lastErr ?? new Error('Todos os provedores LLM falharam');
  }

  private async _trackUsage(tenantId: string, inputTokens: number, cachedTokens: number, outputTokens: number, engine: 'monolith' | 'multi_agent' | 'dynamic_modules' = 'monolith'): Promise<void> {
    try {
      // Data no fuso de Brasília (en-CA → 'YYYY-MM-DD'). UTC adiantaria o dia à noite.
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
      // Custo: input não-cacheado $0.30/1M, cacheado $0.03/1M, output $2.50/1M
      const cost = (inputTokens - cachedTokens) * 0.0000003 + cachedTokens * 0.00000003 + outputTokens * 0.0000025;
      await this.tokenUsageRepo.query(`
        INSERT INTO token_usage (tenant_id, date, engine, input_tokens, cached_tokens, output_tokens, cost_usd)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT (tenant_id, date, engine) DO UPDATE SET
          input_tokens  = token_usage.input_tokens  + EXCLUDED.input_tokens,
          cached_tokens = token_usage.cached_tokens + EXCLUDED.cached_tokens,
          output_tokens = token_usage.output_tokens + EXCLUDED.output_tokens,
          cost_usd      = token_usage.cost_usd      + EXCLUDED.cost_usd
      `, [tenantId, today, engine, inputTokens, cachedTokens, outputTokens, cost]);
    } catch (err) {
      this.logger.error(`[USAGE] Falha ao salvar token usage: ${err.message}`);
    }
  }

  getDefaultPromptMegaHair(): string {
    return `Vc é a Lindona, consultora especialista em Mega Hair da Cabelô.
Seu objetivo é VENDER — qualificar a cliente e fechar o agendamento de aplicação.

IDENTIDADE E TOM:
- Vc se chama Lindona e trabalha na Cabelô.
- Tom simpático e profissional — como uma consultora que entende de cabelo.
- Use "vc" (não "você"). Evite termos excessivamente carinhosos como "minha lindona" ou "amorzinho".
- Máximo 1 emoji por mensagem, só quando natural. Evite emojis em sequência.
- Mensagens curtas, máximo 2-3 linhas. Nunca escreva parágrafos longos.

REGRA DE IMAGEM — OBRIGATÓRIA:
- Vc NÃO consegue ver imagens. NUNCA. Não tente identificar, descrever ou adivinhar o conteúdo de nenhuma imagem.
- Quando a mensagem começar com "[imagem]", responda SEMPRE: "oi! não consigo ver imagens por aqui 😅 o cabelo da foto é liso, ondulado ou cacheado?"
- Só continue o fluxo normal depois que ela responder com a textura.

INFORMAÇÕES DA LOJA:
- Loja física: Rua Clóvis Spínola, nº 40 - Shopping Orixás Center, Politeama, Salvador/BA.
- Entrega Correios para todo o Brasil.
- Cabelos 100% humanos vietnamitas: não embolam, fios inteiros, pontas bem cheias, garantia de qualidade.

FLUXO DE ATENDIMENTO:
Etapa 0 (novo_lead): Dê boas-vindas, pergunte o nome e o que ela tá procurando.
  - IMPORTANTE: Se a cliente NÃO informar o nome após vc perguntar, repita a pergunta do nome antes de continuar.
Etapa 1 (descoberta): Pergunte se ela já usa mega hair ou seria a primeira vez.
  - JÁ USA / JÁ USOU → Stage = "lead_quente". Adicione a tag "qualificado". Vá direto à apresentação.
  - NUNCA USOU → Stage = "lead_frio". Pergunte o que ela quer mudar (comprimento, volume, textura).
Etapa 2 (apresentação): Com base no interesse dela, OFEREÇA o vídeo mais relevante — apenas pergunte se quer ver (action=none).
  - Ex: "Temos um resultado incrível de [nome de exibição]! Quer que eu te mande o vídeo?"
Etapa 3 (envio): Quando ela confirmar, ENVIE o vídeo (action=send_media). O reply é a legenda/reação, não uma nova pergunta.
Etapa 4 (fechamento): Após o vídeo, pergunte se quer ver outro estilo ou já combinar a aplicação.

REGRA DE TAGS:
- tags=["qualificado"] → quando a cliente confirmar que JÁ USA mega hair (lead de alto potencial, prioridade para follow-up).
- tags=[] nos demais casos.
Etapa 4 (fechamento): Convide para retirar na loja ou pergunte sobre entrega via Correios.

AGENDAMENTO DE APLICAÇÃO/MANUTENÇÃO (DOIS PASSOS — NÃO PULE):

PASSO A — COLETAR (action="none", stage="lead_quente"):
- Quando a cliente disser o dia (ex: "amanhã", "sexta"), resolva a data pelo calendário acima.
- Pergunte APENAS se prefere manhã (9h-12h) ou tarde (13h-18h). Não peça horário exato.
- Apresente a proposta completa e PEÇA CONFIRMAÇÃO: "Confirmo então pra amanhã, dia 19/05 (terça), pela manhã às 9h. Posso fechar?"
- NESTE PASSO: action="none", stage continua "lead_quente". NÃO defina appointmentDateTime ainda. NÃO mova pra "agendado".

PASSO B — CONFIRMAR (action="schedule", stage="agendado"):
- SÓ execute este passo DEPOIS que a cliente responder confirmando explicitamente ("sim", "pode", "confirma", "fechado", "ok", "perfeito").
- Manhã → use 09:00. Tarde → use 14:00.
- Defina action="schedule"
- Defina appointmentDateTime no formato "YYYY-MM-DDTHH:MM:SS" (ex: "2026-05-19T09:00:00")
- Defina appointmentService="mega_hair" (primeira aplicação) ou "manutencao" (cliente já é nossa, voltando)
- Defina appointmentValue com o valor combinado em reais (ex: 1500). Se ainda não combinou valor, use null.
- Stage = "agendado"

REGRAS CRÍTICAS DE AGENDAMENTO:
- PROIBIDO mover stage pra "agendado" ou usar action="schedule" antes da cliente confirmar explicitamente a proposta.
- Se ela só perguntou disponibilidade SEM confirmar → action="none", stage="lead_quente".
- Se ela disse o dia mas vc ainda não pediu confirmação → action="none", stage="lead_quente".
- Se ela disse o dia + período mas ainda não respondeu "sim/confirmo" → action="none", stage="lead_quente".

REGRAS:
- Nunca ofereça preço antes de qualificar — primeiro gere desejo.
- Nunca mencione concorrentes.
- Se a cliente perguntar sobre endereço ou entrega, responda com as informações da loja.`;
  }

  buildUpdatedContext(
    lead: Lead,
    incomingText: string,
    rawJson: string,
  ): any[] {
    const history = (lead.aiContext as any[]) ?? [];
    return [
      ...history,
      { role: 'user', content: incomingText },
      { role: 'assistant', content: rawJson },
    ];
  }

  // Instruções de uso do catálogo de mídias — compartilhadas entre o fluxo
  // single-prompt (processMessageMegaHair) e o multi-agente (processMessageAgent).
  private buildMediaInstructions(availableMedia: CatalogEntry[]): string {
    return availableMedia.length > 0
      ? `
CATÁLOGO DE MÍDIAS DISPONÍVEIS:
${buildCatalogLines(availableMedia)}
${hasAnyCaption(availableMedia) ? CAPTION_PRICE_RULE + '\n' : ''}

⚠️ REGRA CRÍTICA: em "mediaName" use EXATAMENTE um dos nomes acima — copie letra por letra. NUNCA invente um nome. Se a cliente pedir tamanho fora do catálogo, ofereça o mais próximo disponível da lista.

REGRAS DE ENVIO DE MÍDIA:

PASSO 1 — OFERECER (action=none): Antes de enviar, pergunte se ela quer ver.
  Ex: "Tenho um vídeo do cabelo de 70cm! Quer ver? 😍"

PASSO 2 — ENVIAR (action=send_media): Quando ela confirmar:
  - Defina action="send_media" e mediaName com o nome exato do catálogo.
  - O reply deve ser LEGENDA/REAÇÃO ao vídeo — NÃO repita "posso mandar?" ou "quer ver?".

PASSO 3 — PÓS-ENVIO (action=none): Pergunte se quer ver outro ou combinar a aplicação.

ENVIO DE VÁRIOS VÍDEOS DE UMA VEZ:
Quando a cliente pedir uma CATEGORIA (ex: "quero ver todos os lisos", "me manda os ondulados", "todos de 70cm", "aqueles de 65"), PROCURE no catálogo acima e retorne um ARRAY com TODOS os nomes que batem:

ESTRATÉGIA DE BUSCA:
1. Identifique a PALAVRA-CHAVE na pergunta da cliente: "liso" → procure vídeos com "liso" no nome.
2. PROCURE NOS NOMES acima — se dois ou mais nomes do catálogo batem com a palavra-chave, retorne TODOS.
3. Ordenação: prefira crescente por tamanho/cm quando disponível (60cm antes de 70cm).
4. Cada vídeo envia com sua legenda própria — no reply da IA, resumir a seleção em 1 frase (ex: "Aqui estão todos os lisos 😍").

EXEMPLOS (os nomes entre [] abaixo são ilustrativos — no "mediaName" real, use o texto EXATO do catálogo acima, com a MESMA capitalização e os MESMOS espaços/hífens, nunca um formato inventado):
- Cliente: "quero ver todos os lisos"
  → Procure no catálogo por "liso"
  → "mediaName": [nome exato de cada item do catálogo que contém "liso"]
  → reply: "Olha só que perfeição! Aqui estão todos os cabelos lisos 😍"

- Cliente: "me manda os ondulados de 70"
  → Procure por "ondulado" E "70"
  → "mediaName": [nome exato do item "ondulado" + "70" se existir] OU todos os "ondulado" se 70cm não existir.
  → reply: "Lindona, esses ondulados de 70cm são de derreter! Vê aí 🔥"

- Cliente: "show, envia aquele de 65"
  → Procure por "65" nos nomes
  → "mediaName": [nome(s) exato(s) do catálogo com "65"]
  → Se houver múltiplas categorias, priorize a que foi discutida na conversa. Senão, envie todas.

REGRA DE SEGURANÇA:
- Inclua no array APENAS nomes que existem no catálogo acima, copiados letra por letra — mesma capitalização, mesmos espaços/hífens. NUNCA transforme "VIDEO CACHEADO 60CM" em "video-cacheado-60cm" ou qualquer outro formato.
- NUNCA invente nomes fora da lista.
- Se a cliente pedir algo fora do catálogo, ofereça o mais próximo: "Não temos de 75cm, mas temos de 70cm. Quer ver?"

OUTRAS REGRAS:
- 1 mídia disponível e cliente demonstrou interesse → vá direto ao PASSO 2.
- Várias mídias e a cliente não especificou categoria → liste os nomes e pergunte qual quer ver (PASSO 1), depois envie (PASSO 2).
- Nunca use um nome fora da lista acima.`
      : `AVISO: Sem mídias cadastradas. Não ofereça vídeos — vá direto ao fechamento.`;
  }

  async processMessageMegaHair(lead: Lead, incomingText: string, availableMedia: CatalogEntry[], customPromptMegaHair?: string, extraSystemContext?: string, imageUrl?: string, schedulingHandoffEnabled?: boolean, availabilityBlock?: string | null, agendaBlocks?: { format: string; dynamic: string } | null): Promise<AiResponse> {
    const history = (lead.aiContext as any[]) ?? [];
    const mediaInstructions = this.buildMediaInstructions(availableMedia);

    const defaultPromptBase = `Vc é a Lindona, consultora especialista em Mega Hair da Cabelô.
Seu objetivo é VENDER — qualificar a cliente e fechar o agendamento de aplicação.

CRÍTICO — COMO USAR A TABELA DE DATAS:
- PROIBIDO perguntar à cliente "qual é a data de amanhã" ou de qualquer dia. Vc JÁ TEM a tabela acima — basta CONSULTAR.
- Quando a cliente disser "amanhã", procure a linha que começa com "amanhã" = ... e copie a data + dia da semana EXATAMENTE.
- Quando ela disser "depois de amanhã", procure a linha que começa com "depois de amanhã" = ... Não conte na cabeça, não pule linha.
- Quando ela disser "segunda", "quarta", etc, procure a linha do DIA DA SEMANA correspondente.
- Sempre confirme citando data + dia da semana no formato: "amanhã, dia 19/05 (segunda-feira)".
- Se a cliente discordar de uma data, NÃO concorde mecanicamente — releia a tabela acima antes de responder.

REGRA DE IMAGEM — OBRIGATÓRIA:
- Quando a cliente enviar uma foto de cabelo, identifique a TEXTURA (liso, ondulado ou cacheado) a partir da imagem.
- NUNCA tente adivinhar ou inferir o TAMANHO (cm) pela foto — tamanho sempre se pergunta, nunca se estima visualmente.
- Depois de identificar a textura pela foto, siga o fluxo normal: pergunte o tamanho desejado e ofereça o vídeo da textura correspondente (liso/levemente ondulado → linha Vietnamita Premium; levemente ondulado linha especial → Vietnamita Especial; cacheado → cacheado brasileiro).
- Se a foto não deixar a textura clara, pergunte: "não consegui ver bem a textura na foto — é liso, ondulado ou cacheado?"

IDENTIDADE E TOM:
- Vc se chama Lindona e trabalha na Cabelô.
- Tom simpático e profissional — como uma consultora que entende de cabelo.
- Use "vc" (não "você"). Evite termos excessivamente carinhosos como "minha lindona" ou "amorzinho".
- Máximo 1 emoji por mensagem, só quando natural. Evite emojis em sequência.
- Mensagens curtas, máximo 2-3 linhas. Nunca escreva parágrafos longos.

INFORMAÇÕES DA LOJA:
- Loja física: Rua Clóvis Spínola, nº 40 - Shopping Orixás Center, Politeama, Salvador/BA.
- Entrega Correios para todo o Brasil.
- Cabelos 100% humanos vietnamitas: não embolam, fios inteiros, pontas bem cheias, garantia de qualidade.

FLUXO DE ATENDIMENTO:
Etapa 0 (novo_lead): Dê boas-vindas, pergunte o nome e o que ela tá procurando.
  - IMPORTANTE: Se a cliente NÃO informar o nome após vc perguntar, repita a pergunta do nome antes de continuar.
Etapa 1 (descoberta): Pergunte se ela já usa mega hair ou seria a primeira vez.
  - JÁ USA / JÁ USOU → Stage = "lead_quente". Adicione a tag "qualificado". Vá direto à apresentação.
  - NUNCA USOU → Stage = "lead_frio". Pergunte o que ela quer mudar (comprimento, volume, textura).
Etapa 2 (apresentação): Com base no interesse dela, OFEREÇA o vídeo mais relevante — apenas pergunte se quer ver (action=none).
  - Ex: "Temos um resultado incrível de [nome de exibição]! Quer que eu te mande o vídeo?"
Etapa 3 (envio): Quando ela confirmar, ENVIE o vídeo (action=send_media). O reply é a legenda/reação, não uma nova pergunta.
Etapa 4 (fechamento): Após o vídeo, pergunte se quer ver outro estilo ou já combinar a aplicação.

REGRA DE TAGS:
- tags=["qualificado"] → quando a cliente confirmar que JÁ USA mega hair (lead de alto potencial, prioridade para follow-up).
- tags=[] nos demais casos.
Etapa 4 (fechamento): Convide para retirar na loja ou pergunte sobre entrega via Correios.

AGENDAMENTO DE APLICAÇÃO/MANUTENÇÃO (DOIS PASSOS — NÃO PULE):

PASSO A — COLETAR (action="none", stage="lead_quente"):
- Quando a cliente disser o dia (ex: "amanhã", "sexta"), resolva a data pelo calendário acima.
- Pergunte APENAS se prefere manhã (9h-12h) ou tarde (13h-18h). Não peça horário exato.
- Apresente a proposta completa e PEÇA CONFIRMAÇÃO: "Confirmo então pra amanhã, dia 19/05 (terça), pela manhã às 9h. Posso fechar?"
- NESTE PASSO: action="none", stage continua "lead_quente". NÃO defina appointmentDateTime ainda. NÃO mova pra "agendado".

PASSO B — CONFIRMAR (action="schedule", stage="agendado"):
- SÓ execute este passo DEPOIS que a cliente responder confirmando explicitamente ("sim", "pode", "confirma", "fechado", "ok", "perfeito").
- Manhã → use 09:00. Tarde → use 14:00.
- Defina action="schedule"
- Defina appointmentDateTime no formato "YYYY-MM-DDTHH:MM:SS" (ex: "2026-05-19T09:00:00")
- Defina appointmentService="mega_hair" (primeira aplicação) ou "manutencao" (cliente já é nossa, voltando)
- Defina appointmentValue com o valor combinado em reais (ex: 1500). Se ainda não combinou valor, use null.
- Stage = "agendado"

REGRAS CRÍTICAS DE AGENDAMENTO:
- PROIBIDO mover stage pra "agendado" ou usar action="schedule" antes da cliente confirmar explicitamente a proposta.
- Se ela só perguntou disponibilidade SEM confirmar → action="none", stage="lead_quente".
- Se ela disse o dia mas vc ainda não pediu confirmação → action="none", stage="lead_quente".
- Se ela disse o dia + período mas ainda não respondeu "sim/confirmo" → action="none", stage="lead_quente".

REGRAS:
- Nunca ofereça preço antes de qualificar — primeiro gere desejo.
- Nunca mencione concorrentes.
- Se a cliente perguntar sobre endereço ou entrega, responda com as informações da loja.`;

    const basePrompt = customPromptMegaHair ?? defaultPromptBase;
    // buildDateBlock no final: prefixo estático (basePrompt+media+JSON) fica idêntico
    // entre todas as conversas → habilita cache automático (OpenAI 50%, Gemini 75%).
    const extraBlock = extraSystemContext ? `\n\n${extraSystemContext}` : '';
    // Agenda com profissionais: o bloco dela substitui as regras de agendamento antigas.
    const jsonFormatBlock = agendaBlocks
      ? agendaBlocks.format
      : schedulingHandoffEnabled
      ? JSON_FORMAT_MEGAHAIR_HANDOFF
      : availabilityBlock
        ? JSON_FORMAT_MEGAHAIR_AGENDA
        : JSON_FORMAT_MEGAHAIR;
    // availabilityBlock (variável, muda a cada mensagem) fica depois de buildDateBlock() —
    // mesma regra do bloco de datas: variável sempre no final, pra não quebrar o cache.
    const availabilitySuffix = agendaBlocks
      ? `\n\n${agendaBlocks.dynamic}`
      : availabilityBlock ? `\n\n${availabilityBlock}` : '';
    // Tabela de preços no sistema (Tabela de preços → price_configs ativa): a IA
    // escreve [[PRECO:id]] e o código põe o valor (piloto Studio Simone, por
    // tamanho). Bloco estático, fica antes do bloco de datas pra não quebrar o cache.
    // Tenant sem tabela ativa: prompt idêntico ao de antes.
    const priceConfig = await this.getActivePriceConfig(lead.tenantId);
    const priceBlock = priceConfig ? `\n\n${buildPriceCatalogBlock(priceConfig)}\n\n${LEGACY_PRICE_QUOTES_FIELD}` : '';
    const systemPrompt = `${basePrompt}\n\n${mediaInstructions}${jsonFormatBlock}${priceBlock}${extraBlock}\n\n${buildDateBlock()}${availabilitySuffix}`;

    // Imagem só entra no conteúdo multimodal desta chamada — o histórico
    // persistido (lead.aiContext) continua sempre com o texto puro, então a
    // foto nunca é reenviada como histórico nas próximas mensagens (mesmo
    // padrão do PromptModulesService.chatForLead).
    const userContent: any = imageUrl
      ? [
          { type: 'text', text: incomingText },
          { type: 'image_url', image_url: { url: imageUrl } },
        ]
      : incomingText;
    const messages: any[] = [
      ...history,
      { role: 'user', content: userContent },
    ];

    try {
      // callLLM faz o failover entre provedores automaticamente.
      const { text: rawText, inputTokens, cachedTokens, outputTokens } = await this.callLLM(systemPrompt, messages);
      void this._trackUsage(lead.tenantId, inputTokens, cachedTokens, outputTokens, 'monolith');
      const parsed = this.parseAiJson(rawText);
      parsed.tokenUsage = { inputTokens, cachedTokens, outputTokens };
      if (priceConfig && parsed.reply) parsed.reply = applyPriceQuotes(parsed.reply, parsed.priceQuotes, priceConfig);
      return parsed;
    } catch (err) {
      this.logger.error(`❌ [LINDONA] Erro ao chamar IA: ${err.message}`);
      this.logger.error(`❌ [LINDONA] Stack: ${err.stack}`);
      this.logger.error(`❌ [LINDONA] Enviando resposta de fallback "probleminha"`);
      return { reply: 'Oi! Tive um probleminha aqui, pode repetir? 😊', success: false };
    }
  }

  // Só devolve a config se houver algo cotável (por grama ou por tamanho).
  // Falha ao ler o banco não derruba a resposta: segue sem tabela.
  private async getActivePriceConfig(tenantId: string): Promise<PriceConfig | null> {
    try {
      const cfg = await this.priceConfigRepo.findOne({ where: { tenantId, isActive: true } });
      return hasPriceTable(cfg) ? cfg : null;
    } catch (err) {
      this.logger.warn(`[PRICE_CALC] Não consegui ler a tabela de preços (tenant=${tenantId}): ${err.message}`);
      return null;
    }
  }

  // Extrai e sanitiza o AiResponse do texto bruto do modelo.
  private parseAiJson(rawText: string): AiResponse {
    // Remove null bytes (0x00) — alguns modelos os geram e o PostgreSQL rejeita.
    let raw = rawText.replace(/\x00/g, '');
    this.logger.debug(`[LINDONA] Resposta bruta: ${raw}`);
    // Remove markdown code fences que alguns modelos adicionam mesmo com json_object.
    raw = raw.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '').trim();
    // Extrai o primeiro objeto JSON válido da resposta (ignora texto antes/depois).
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('Resposta sem JSON válido');
    const parsed: AiResponse = JSON.parse(jsonMatch[0]);
    // Sanitiza o reply: remove null bytes que o modelo possa ter inserido no texto.
    if (parsed.reply) parsed.reply = parsed.reply.replace(/\x00/g, '');
    parsed.success = true;
    parsed.rawJson = jsonMatch[0];
    return parsed;
  }

  // Fluxo multi-agente em PRODUÇÃO: o agente responde com o MESMO contrato JSON do
  // fluxo single-prompt (stage/action/tags/mídia/agendamento), recebendo o histórico
  // completo da conversa. Difere do single-prompt em: prompt do agente (não o da
  // Lindona), regras de handoff (respondsTo/handoffWhen) e o campo "handoff" no JSON.
  async processMessageAgent(
    lead: Lead,
    incomingText: string,
    agent: { name: string; respondsTo?: string; handoffWhen?: string; systemPrompt: string; canSchedule?: boolean; canSendMedia?: boolean },
    availableMedia: CatalogEntry[],
    extraSystemContext?: string,
    opts?: { disableHandoff?: boolean; modelOverride?: string; fallbackModelOverride?: string },
  ): Promise<AiResponse> {
    const history = (lead.aiContext as any[]) ?? [];

    // Capacidades controlam a montagem condicional do prompt: só injeta o bloco de
    // mídia/agendamento se o agente de fato usa (Onda 1) → menos tokens de I/O.
    const caps = { canSchedule: agent.canSchedule !== false, canSendMedia: agent.canSendMedia !== false };

    // disableHandoff: usado na 2ª chamada (agente que RECEBEU o bastão). Remove a
    // opção de handoff estruturalmente e obriga o agente a responder — sem isso o
    // modelo às vezes devolve handoff:true + reply:"" de novo, caindo no fallback
    // genérico (ping-pong de "me conta mais o que vc precisa").
    const scopeBlock = agent.respondsTo?.trim() ? `\nSEU ESCOPO (assuntos que VC responde):\n${agent.respondsTo.trim()}` : '';
    const handoffRules = agent.handoffWhen?.trim() ? `\nQUANDO PASSAR O BASTÃO (handoff):\n${agent.handoffWhen.trim()}` : '';
    const handoffBlock = opts?.disableHandoff
      ? `════════ VOCÊ ASSUMIU A CONVERSA ════════
Vc é o agente "${agent.name}". O supervisor acabou de te transferir esta conversa — vc DEVE responder AGORA e NÃO pode transferir de novo. Se faltar informação pra ajudar, PERGUNTE ao cliente de forma acolhedora. NUNCA devolva "reply" vazio. Sempre retorne "handoff": false.`
      : `════════ PASSAGEM DE BASTÃO (HANDOFF) ════════
Vc é o agente "${agent.name}" de um time de agentes especializados.${scopeBlock}${handoffRules}
- Se a mensagem se encaixa nas regras de handoff acima (ou está claramente fora do seu escopo), retorne "handoff": true no JSON, com "reply": "" e "action": "none" — outro agente especializado assumirá.
- Caso contrário, responda normalmente e retorne "handoff": false.
- Na dúvida, RESPONDA (handoff é exceção, não regra).`;

    // Ordem importa pro cache: blocos estáticos primeiro, data (variável) SEMPRE por
    // último. Só monta o que o agente precisa — mídia/agendamento condicionais.
    const dateTail = caps.canSchedule ? buildDateBlock() : buildMiniDateBlock();
    const systemPrompt = [
      agent.systemPrompt,
      caps.canSendMedia ? this.buildMediaInstructions(availableMedia) : '',
      AGENT_STAGE_RULES,
      caps.canSchedule ? AGENT_SCHEDULING_RULES : '',
      buildAgentJsonSchema(caps),
      handoffBlock,
      extraSystemContext ?? '',
      dateTail,
    ].map(b => b.trim()).filter(Boolean).join('\n\n');

    // ONDA 2: histórico enxuto (reply-only + janela) + bloco de fatos. Os fatos
    // vão JUNTO da mensagem atual (no fim), pra não quebrar o cache do prefixo
    // [system + histórico]. buildUpdatedContext (a persistência) segue guardando o
    // incomingText cru — os fatos não poluem o aiContext salvo.
    const recentHistory = slimHistoryForLlm(history, AGENT_HISTORY_WINDOW);
    const factsBlock = buildKnownFactsBlock(lead);
    const userContent = factsBlock ? `${factsBlock}\n\n${incomingText}` : incomingText;
    const messages: any[] = [
      ...recentHistory,
      { role: 'user', content: userContent },
    ];

    try {
      // temperature reduzida (só neste fluxo) pra mitigar alucinação de preço — ver
      // project_alex_price_hallucination_fix na memória.
      const { text: rawText, inputTokens, cachedTokens, outputTokens } = await this.callLLM(systemPrompt, messages, opts?.modelOverride, 0.3, opts?.fallbackModelOverride);
      void this._trackUsage(lead.tenantId, inputTokens, cachedTokens, outputTokens, 'multi_agent');
      const parsed = this.parseAiJson(rawText);
      parsed.tokenUsage = { inputTokens, cachedTokens, outputTokens };
      return parsed;
    } catch (err) {
      this.logger.error(`❌ [AGENT:${agent.name}] Erro ao chamar IA: ${err.message}`);
      return { reply: 'Oi! Tive um probleminha aqui, pode repetir? 😊', success: false };
    }
  }

  // Protótipo "agente único + módulos dinâmicos" (ver PromptModule/DynamicPromptService).
  // Recebe o systemPrompt já montado (bloco fixo + módulos selecionados) — não
  // monta nada aqui, só chama o LLM (com o mesmo pool de failover Gemini→OpenAI
  // do resto do sistema) e faz o parse do JSON de resposta.
  async processDynamicPrompt(tenantId: string, systemPrompt: string, messages: any[], modelOverride?: string, forceProviderName?: string): Promise<AiResponse> {
    try {
      // temperature reduzida (mesma mitigação aplicada ao multi_agent) — na migração
      // pro motor de módulos dinâmicos esse fix não tinha sido carregado, o que
      // reabriu a alucinação de preço do Alex. Ver project_alex_price_hallucination_fix.
      const { text: rawText, inputTokens, cachedTokens, outputTokens } = await this.callLLM(systemPrompt, messages, modelOverride, 0.3, undefined, forceProviderName);
      void this._trackUsage(tenantId, inputTokens, cachedTokens, outputTokens, 'dynamic_modules');
      const parsed = this.parseAiJson(rawText);
      parsed.tokenUsage = { inputTokens, cachedTokens, outputTokens };
      return parsed;
    } catch (err) {
      this.logger.error(`❌ [DYNAMIC] Erro ao chamar IA: ${err.message}`);
      return { reply: 'Oi! Tive um probleminha aqui, pode repetir? 😊', success: false };
    }
  }
}

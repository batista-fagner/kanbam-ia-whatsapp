import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Lead, LeadAgendaState } from '../../common/entities/lead.entity';
import { AgendaServiceEntity } from '../../common/entities/agenda-service.entity';
import type { TrinksCatalog } from '../../common/entities/agenda-integration.entity';
import type { Appointment } from '../../common/entities/appointment.entity';
import { Message } from '../../common/entities/message.entity';
import type { AiResponse } from '../../ai/ai.service';
import { formatInTZ, weekdayOfDateStr } from '../../common/utils/sp-time.util';
import { AgendaConflictError } from '../agenda.service';
import { SalonAlertNotifier } from '../agenda-notifier';
import { AGENDA_JSON_FIELDS, AgendaPromptParts, ddmm, formatDuration, MAX_SLOTS_PER_DAY, normalizeDate, parseLocal, STATE_TTL_MS } from '../agenda-ai.shared';
import { TrinksAgendaBackend } from './trinks-agenda.backend';
import { TrinksIntegrationService } from './trinks-integration.service';
import { findServiceConflict } from './service-mention.util';
import { recessBlock, TrinksRecess, trinksRecess } from './trinks-recess';
import { MediaFile } from '../../common/entities/media-file.entity';

// Fluxo da IA quando a agenda do salão é a da Trinks. Mesmo contrato JSON da agenda do CRM
// (check_availability → 2ª chamada com HORÁRIOS LIVRES → schedule/reschedule/cancel), com travas
// extras pedidas pelo Fagner pra IA não errar:
// - só agenda serviço com ligação APROVADA pela cliente;
// - antes de gravar/remarcar/cancelar, o SISTEMA manda um resumo (dia da semana e data calculados
//   aqui, não pela IA) e só executa depois do "sim" da cliente;
// - nunca diz "agendado" sem o id da Trinks; qualquer falha vira "a equipe confirma" + aviso ao salão.

const WEEKDAY_LONG = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const WEEKDAY_WORDS: [RegExp, number][] = [
  [/\bdomingo\b/i, 0], [/\bsegunda\b/i, 1], [/\bter[çc]a\b/i, 2], [/\bquarta\b/i, 3], [/\bquinta\b/i, 4], [/\bsexta\b/i, 5], [/\bs[áa]bado\b/i, 6],
];
const ALERT_THROTTLE_MS = 30 * 60 * 1000;

// "reagendar", "remarcar", "mudar/trocar meu horário", "já tinha horário marcado"…
export const RESCHEDULE_INTENT = /\b(re-?agend|remarc)\w*|\b(mudar|trocar|alterar|passar|adiar)\b.{0,30}\b(hor[aá]rio|agendamento|marca[çc][aã]o)|\bj[aá]\s+(tenho|tinha|estava|estou|t[oô])\b.{0,30}\b(agendad|marcad|hor[aá]rio)/i;

function hhmm(d: Date): string {
  const c = formatInTZ(d);
  return `${String(c.hour).padStart(2, '0')}:${String(c.minute).padStart(2, '0')}`;
}

// "sexta-feira, 07/11 às 13:00" — calculado pelo sistema.
export function describeWhen(d: Date): string {
  const c = formatInTZ(d);
  return `${WEEKDAY_LONG[weekdayOfDateStr(c.date)]}, ${ddmm(c.date)} às ${hhmm(d)}`;
}

// A resposta da IA fala do mesmo dia/horário que o sistema vai gravar? Qualquer data, dia da
// semana ou horário diferente → false (o texto da IA é descartado e vale o do sistema).
export function replyMatchesWhen(reply: string, start: Date): { consistent: boolean; mentionsTime: boolean } {
  const c = formatInTZ(start);
  const wantTime = hhmm(start);
  const wantDate = ddmm(c.date);
  const wantWeekday = weekdayOfDateStr(c.date);
  const text = reply ?? '';
  const times = [...text.matchAll(/\b([01]?\d|2[0-3])(?::([0-5]\d)|h([0-5]\d)?)(?![\d/])/gi)].map((m) => `${m[1].padStart(2, '0')}:${m[2] ?? m[3] ?? '00'}`);
  const dates = [...text.matchAll(/\b(\d{1,2})\/(\d{1,2})\b/g)].map((m) => `${m[1].padStart(2, '0')}/${m[2].padStart(2, '0')}`);
  const weekdays = WEEKDAY_WORDS.filter(([re]) => re.test(text)).map(([, n]) => n);
  const consistent = times.every((t) => t === wantTime) && dates.every((d) => d === wantDate) && weekdays.every((w) => w === wantWeekday);
  return { consistent, mentionsTime: times.length > 0 };
}

// A IA "disse que fez"? (agendado/agendei, marcado/marquei, cancelado/cancelei…)
export function claimsDone(reply: string): boolean {
  return /\b(agendad[oa]s?|agendei|marcad[oa]s?|marquei|remarcad[oa]s?|remarquei|cancelad[oa]s?|cancelei|confirmad[oa]s?|confirmei|reservad[oa]s?|reservei)\b/i.test(reply ?? '');
}

// Temporada (dez/2026, pedido do Fagner): neste fim de ano a Luísa (dona da DALU, "Dalu" na
// Trinks) só faz os serviços que ela deixou no perfil dela na Trinks. Vale SÓ quando a cliente
// quer ser atendida pela Luísa — com as outras profissionais segue tudo normal. Serviço fora da
// lista dela → a IA diz que a Luísa não está fazendo e que confirma com ela (o salão é avisado).
// `until` é exclusivo (data de Brasília): a partir dele volta sozinho ao normal.
export interface OwnerSeasonNotice {
  until: string;
  ownerName: string;
  // Perfis dela na Trinks (Luísa tem dois: "Dalu" e "Luisa").
  professionalIds: number[];
  // Frase da IA; {servico} vira o nome do que a cliente pediu.
  reply: string;
}
const OWNER_SEASON_NOTICE: Record<string, OwnerSeasonNotice> = {
  'd69c3b3a-5b96-4c7d-9bce-ea7c44533d5c': {
    until: '2027-01-01',
    ownerName: 'Luísa',
    professionalIds: [421162, 674667],
    reply: 'A Luísa, neste final de ano, não está fazendo {servico}, mas eu posso confirmar com ela 😊',
  },
};
// A IA usou a frase da temporada? (pra avisar o salão que prometeu confirmar com a Luísa)
const OWNER_NOTICE_HINT = /Lu[ií]sa[\s\S]{0,160}confirmar com ela/i;

export function ownerSeasonNotice(tenantId: string, now = new Date()): OwnerSeasonNotice | null {
  const n = OWNER_SEASON_NOTICE[tenantId];
  return n && formatInTZ(now).date < n.until ? n : null;
}

// Nomes (sem repetição) dos serviços que a dona faz, pelo catálogo copiado da Trinks.
export function ownerServiceNames(catalog: TrinksCatalog | null | undefined, professionalIds: number[]): string[] {
  if (!catalog) return [];
  const ids = new Set<number>();
  for (const p of catalog.professionals ?? []) {
    if (professionalIds.includes(Number(p.id))) for (const id of p.serviceIds ?? []) ids.add(Number(id));
  }
  const names = new Map<string, string>();
  for (const svc of catalog.services ?? []) {
    const name = (svc.nome ?? '').trim();
    if (ids.has(Number(svc.id)) && name) names.set(name.toLowerCase(), name);
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

function ownerSeasonBlock(notice: OwnerSeasonNotice, ownerServices: string[]): string {
  const who = notice.ownerName;
  if (!ownerServices.length) return '';
  return `
ATENDIMENTO COM A ${who.toUpperCase()} (também chamada de Dalu) — NESTE FINAL DE ANO:
Vale SÓ quando a cliente quer ser atendida pela ${who} (pediu "com a ${who}", "com a Dalu", "a ${who} faz…?"). Com as outras profissionais, ou se ela não pediu ninguém, siga tudo normal.
Neste final de ano a ${who} só está fazendo estes serviços: ${ownerServices.join('; ')}.
Se a cliente quer a ${who} para um serviço/aplicação que NÃO está nessa lista: não agende com a ${who} e responda neste sentido, com o nome do que ela pediu: "${notice.reply.replace('{servico}', 'essas aplicações')}". action="none".`;
}

export function buildTrinksAgendaRules(services: AgendaServiceEntity[], season?: { notice: OwnerSeasonNotice; ownerServices: string[] } | null): { rules: string; codes: Record<string, string> } {
  const codes: Record<string, string> = {};
  const lines = services.map((s, i) => {
    const code = `S${i + 1}`;
    codes[code] = s.id;
    return `- ${code} — ${s.name} — ${formatDuration(s.durationMinutes)}`;
  });
  const rules = `════════ AGENDA DO SALÃO (agenda da Trinks — você marca direto nela) ════════
SERVIÇOS QUE PODEM SER AGENDADOS (código — nome — duração):
${lines.length ? lines.join('\n') : '- (nenhum serviço liberado para agendamento — não agende; diga que a equipe confirma o horário)'}
Serviço que NÃO está nesta lista você não agenda: diga que a equipe vai confirmar o horário com ela.
NUNCA troque o serviço que a cliente pediu por outro "parecido" ou "mais próximo" só para conseguir agendar (ex.: ela pede avaliação e você marca corte). Se o que ela pediu não está na lista: action="none" e avise que a equipe confirma o horário.${season ? ownerSeasonBlock(season.notice, season.ownerServices) : ''}
PREÇOS: use SEMPRE a tabela de preços deste prompt. Esta lista da agenda não tem preço.

COMO AGENDAR (um passo por mensagem):
1. Descubra QUAL serviço ela quer (escolha o código certo pela lista; se ficar em dúvida entre dois, pergunte) e QUAL DIA ela prefere.
2. Com serviço + dia definidos e SEM a lista HORÁRIOS LIVRES desse serviço no final do prompt: action="check_availability", agendaServiceCode e agendaDate. O sistema consulta a agenda e te devolve a lista.
   Se a lista HORÁRIOS LIVRES desse serviço JÁ ESTÁ no final do prompt, NÃO use check_availability de novo — use a lista. Só consulte de novo se ela mudar de serviço ou pedir um dia que não aparece na lista.
3. Com a lista HORÁRIOS LIVRES: ofereça até 3 horários do dia que ela pediu (os primeiros). Se esse dia não tiver vaga, diga isso e ofereça o dia mais próximo que aparece na lista. action="none".
4. Quando ela escolher um horário QUE ESTÁ NA LISTA: action="schedule", agendaServiceCode e appointmentDateTime exatamente como na lista. O SISTEMA coloca logo abaixo do seu reply um resumo pedindo a confirmação — no reply NÃO diga que está agendado e não fale em "sistema" ou "resumo"; só informe condições (ex.: sinal), se houver, ou deixe o reply curto.
5. Quando aparecer AGUARDANDO CONFIRMAÇÃO no fim do prompt e ela confirmar (sim, pode, ok, confirmo…): action="schedule" de novo com os MESMOS dados e stage="agendado". Só aí fica agendado.
REMARCAR: se ela já tem um agendamento (ver AGENDAMENTO ATUAL DA CLIENTE) e quer outro dia ou horário: consulte o novo dia (check_availability, mesmo serviço), ofereça os horários e, quando ela escolher, action="reschedule" com o novo appointmentDateTime. O sistema pede confirmação; quando ela confirmar, action="reschedule" de novo com os mesmos dados.
CANCELAR: se ela pedir para cancelar: action="cancel". O sistema pergunta se ela tem certeza; quando ela confirmar, action="cancel" de novo.

PROIBIDO:
- Oferecer ou agendar horário que não está na lista HORÁRIOS LIVRES. Nunca invente, arredonde ou calcule horário.
- Dizer que está agendado/remarcado/cancelado antes da confirmação do sistema (passo 5) ou sem usar a action.
- Falar de profissional ou deixar a cliente escolher profissional — o salão define quem atende.${season?.ownerServices.length ? ` (Única exceção: a regra da ${season.notice.ownerName} acima, quando a cliente pede por ela.)` : ''}`;
  return { rules, codes };
}

@Injectable()
export class TrinksAiFlow {
  private readonly logger = new Logger('TrinksAiFlow');
  private readonly lastAlert = new Map<string, number>();

  constructor(
    private readonly backend: TrinksAgendaBackend,
    private readonly integration: TrinksIntegrationService,
    private readonly salon: SalonAlertNotifier,
    @InjectRepository(Lead) private readonly leadRepo: Repository<Lead>,
    @Optional() @InjectRepository(Message) private readonly msgRepo?: Repository<Message>,
  ) {}

  // undefined = cliente não usa a Trinks (segue o fluxo da agenda do CRM).
  // null = usa a Trinks mas "A IA pode agendar sozinha" está desligado (fluxo antigo, sem agenda).
  async prepare(tenantId: string, lead: Lead, justChecked = false): Promise<AgendaPromptParts | null | undefined> {
    const schedule = await this.backend.schedule(tenantId);
    if (schedule?.mode !== 'trinks') return undefined;
    if (!schedule.enabled) return null;
    // Sem conexão/serviço aprovado as regras dizem "não agende" — e o fluxo antigo (09:00 fixo)
    // continua desligado, porque devolvemos partes mesmo assim.
    const services = await this.integration.approvedServices(tenantId).catch(() => [] as AgendaServiceEntity[]);
    const notice = ownerSeasonNotice(tenantId);
    const season = notice
      ? { notice, ownerServices: ownerServiceNames((await this.integration.getIntegration(tenantId).catch(() => null))?.catalog, notice.professionalIds) }
      : null;
    const { rules, codes } = buildTrinksAgendaRules(services, season);
    const dynamic = await this.buildDynamic(tenantId, lead, services, codes, justChecked);
    const recess = trinksRecess(tenantId);
    return { rules: recess ? `${rules}\n\n${recessBlock(recess)}` : rules, jsonFields: AGENDA_JSON_FIELDS, dynamic, codes, backend: 'trinks' };
  }

  private async buildDynamic(tenantId: string, lead: Lead, services: AgendaServiceEntity[], codes: Record<string, string>, justChecked: boolean): Promise<string> {
    const codeOf = (id: string | null | undefined) => (id ? Object.keys(codes).find((c) => codes[c] === id) : undefined);
    const nameOf = (id: string | null | undefined) => services.find((s) => s.id === id)?.name;
    const parts: string[] = ['════════ AGENDA AGORA (agenda da Trinks) ════════'];

    // Cópia local — não gasta cota da Trinks a cada mensagem.
    const current = await this.backend.currentMirror(tenantId, lead.id).catch(() => null);
    parts.push(current
      ? `AGENDAMENTO ATUAL DA CLIENTE: ${codeOf(current.serviceId) ? `${codeOf(current.serviceId)} ` : ''}${current.service} — ${describeWhen(current.startDateTime)}`
      : 'AGENDAMENTO ATUAL DA CLIENTE: nenhum registrado pela IA (se ela disser que já tem horário marcado e quiser remarcar/cancelar, use a action — o sistema confere na agenda)');

    const state = lead.agendaState;
    const fresh = !!state && Date.now() - new Date(state.checkedAt).getTime() < STATE_TTL_MS;
    const pending = fresh && state!.pending && Date.now() - new Date(state!.pending.createdAt).getTime() < STATE_TTL_MS ? state!.pending : null;
    if (pending) {
      const code = codeOf(pending.serviceId);
      if (pending.kind === 'cancel') {
        parts.push('AGUARDANDO CONFIRMAÇÃO DA CLIENTE: o sistema perguntou se ela quer mesmo CANCELAR o agendamento atual. Se ela confirmou: action="cancel". Se desistiu de cancelar: action="none" e siga a conversa.');
      } else if (pending.start) {
        const when = describeWhen(new Date(pending.start));
        const local = formatInTZ(new Date(pending.start));
        const dt = `${local.date}T${hhmm(new Date(pending.start))}:00`;
        parts.push(`AGUARDANDO CONFIRMAÇÃO DA CLIENTE: o sistema mandou o resumo "${nameOf(pending.serviceId) ?? 'serviço'} — ${when}" (${pending.kind === 'reschedule' ? 'remarcação' : 'novo agendamento'}). Se ela confirmou: action="${pending.kind}", agendaServiceCode="${code ?? ''}", appointmentDateTime="${dt}", stage="agendado". Se ela quer outro horário/serviço, siga o fluxo normal. NUNCA diga que está agendado sem essa action.`);
      }
    }

    const svc = fresh ? services.find((s) => s.id === state!.serviceId) : undefined;
    if (svc && state!.unavailable) {
      parts.push('AGENDA INDISPONÍVEL AGORA: a consulta à agenda falhou. Diga com carinho que a equipe vai confirmar o horário com ela em seguida. Não ofereça horário e não use schedule.');
    } else if (svc && state!.days) {
      const back = trinksRecess(tenantId)?.back;
      const days = state!.days.filter((d) => !back || d.date >= back);
      const requested = days.find((d) => d.date === state!.date);
      const others = days.filter((d) => d.date !== state!.date && d.times.length);
      const shown = [requested, ...others].filter(Boolean).slice(0, 3) as NonNullable<LeadAgendaState['days']>;
      const lines = shown.map((d) => `- ${d.weekday} ${ddmm(d.date)} (${d.date}): ${d.times.length ? d.times.slice(0, MAX_SLOTS_PER_DAY).join(', ') : 'SEM VAGA'}`);
      parts.push(`HORÁRIOS LIVRES — ${codeOf(svc.id)} ${svc.name} (${formatDuration(svc.durationMinutes)}) — consulta JÁ FEITA, use esta lista (não chame check_availability de novo pra este serviço): se ela ainda não escolheu, ofereça horários daqui; se escolheu um daqui, action="schedule":`);
      parts.push(lines.length ? lines.join('\n') : '- nenhum horário livre nos próximos dias — diga que a equipe vai confirmar um horário');
      if (justChecked) {
        parts.push('⚠️ ESTA É A CONSULTA QUE VOCÊ ACABOU DE PEDIR. Agora responda à cliente usando esta lista (action="none" para oferecer; "schedule"/"reschedule" se ela já disse um horário que está aqui). É PROIBIDO responder check_availability nesta mensagem.');
      }
    } else {
      parts.push('HORÁRIOS LIVRES: ainda não consultados — quando souber serviço + dia, use action="check_availability".');
    }
    return parts.join('\n');
  }

  private async saveState(lead: Lead, state: LeadAgendaState | null): Promise<void> {
    await this.leadRepo.update(lead.id, { agendaState: state } as any);
    lead.agendaState = state;
  }

  // action=check_availability → consulta a Trinks AGORA e guarda o resultado na conversa (os turnos
  // seguintes reaproveitam sem gastar cota; na hora de gravar o horário é conferido de novo).
  async registerCheck(tenantId: string, lead: Lead, ai: AiResponse, parts: AgendaPromptParts): Promise<boolean> {
    const serviceId = parts.codes[(ai.agendaServiceCode ?? '').trim().toUpperCase()];
    if (!serviceId) return false;
    const services = await this.integration.approvedServices(tenantId);
    const svc = services.find((s) => s.id === serviceId);
    if (!svc) return false;
    const today = formatInTZ(new Date()).date;
    const asked = normalizeDate(ai.agendaDate) ?? normalizeDate(ai.appointmentDateTime?.slice(0, 10));
    const back = trinksRecess(tenantId)?.back;
    const first = back && back > today ? back : today;
    const date = asked && asked >= first ? asked : first;
    let days: LeadAgendaState['days'] = [];
    let unavailable = false;
    try {
      days = (await this.backend.fetchDays(tenantId, svc, date)).map((d) => ({ date: d.date, weekday: d.weekday, times: d.slots.map((s) => s.time) }));
    } catch (err) {
      unavailable = true;
      await this.integration.recordError(tenantId, err);
      this.alertSalon(tenantId, 'consulta', `⚠️ *Agenda Trinks*: não consegui consultar os horários agora (${(err as Error)?.message ?? err}).\n👤 ${lead.name || lead.phone} (${lead.phone}) quer *${svc.name}* — a IA avisou que a equipe confirma o horário.`);
    }
    await this.saveState(lead, { serviceId, date, checkedAt: new Date().toISOString(), days, unavailable, pending: null });
    this.logger.log(`[TRINKS-IA] Consulta ${ai.agendaServiceCode} em ${date}${unavailable ? ' (FALHOU)' : ''} (lead ${lead.id})`);
    return true;
  }

  async fallbackReply(lead: Lead): Promise<string> {
    const state = lead.agendaState;
    if (!state || state.unavailable) return 'Vou pedir pra equipe te confirmar o horário certinho, tá? 😊';
    const days = state.days ?? [];
    const day = days.find((d) => d.date === state.date && d.times.length) ?? days.find((d) => d.times.length);
    if (!day) return 'Não encontrei horário livre nos próximos dias 😕 Vou pedir pra equipe te confirmar um horário, tá?';
    const prefix = day.date === state.date ? `No dia ${ddmm(day.date)}` : `Nesse dia não tenho vaga 😕 No dia ${ddmm(day.date)}`;
    return `${prefix} tenho livre: ${day.times.slice(0, MAX_SLOTS_PER_DAY).join(', ')}. Qual fica melhor pra você?`;
  }

  // ───────── Ações ─────────

  async applyAction(tenantId: string, lead: Lead, ai: AiResponse, parts: AgendaPromptParts): Promise<void> {
    await this.runAction(tenantId, lead, ai, parts);
    const recess = trinksRecess(tenantId);
    if (recess) await this.applyRecess(tenantId, lead, ai, recess);
  }

  // Em recesso: "já já te chamam" vira a data da volta, e a arte vai junto uma vez por cliente.
  private async applyRecess(tenantId: string, lead: Lead, ai: AiResponse, recess: TrinksRecess): Promise<void> {
    ai.reply = ai.reply?.replace(/Já já te chamam/g, `A equipe te chama a partir do dia ${ddmm(recess.back)}`);
    if (!this.msgRepo || !['none', 'send_media', undefined].includes(ai.action)) return;
    try {
      const media = await this.msgRepo.manager.findOne(MediaFile, { where: { tenantId, name: recess.mediaName } });
      if (!media) return;
      const sent = await this.msgRepo
        .createQueryBuilder('m')
        .innerJoin('m.conversation', 'c')
        .where('c.lead_id = :leadId', { leadId: lead.id })
        .andWhere("m.direction = 'outbound'")
        .andWhere('m.content LIKE :tag', { tag: `[mídia: ${recess.mediaName}]%` })
        .getCount();
      const asked = ai.action === 'send_media' ? [ai.mediaName ?? []].flat() : [];
      const others = asked.filter((n) => n !== recess.mediaName);
      const names = sent ? others : [recess.mediaName, ...others];
      ai.action = names.length ? 'send_media' : 'none';
      ai.mediaName = names.length ? names : undefined;
    } catch (err) {
      // A arte nunca pode derrubar o atendimento.
      this.logger.warn(`[TRINKS-IA] Arte do recesso não anexada (lead ${lead.id}): ${(err as Error)?.message}`);
    }
  }

  private async runAction(tenantId: string, lead: Lead, ai: AiResponse, parts: AgendaPromptParts): Promise<void> {
    const action = ai.action as string;
    const state = lead.agendaState ?? null;
    const pending = state?.pending && Date.now() - new Date(state.pending.createdAt).getTime() < STATE_TTL_MS ? state.pending : null;

    if (!['schedule', 'reschedule', 'cancel'].includes(action)) {
      // Temporada: a IA disse que a Luísa não está fazendo o serviço e que confirma com ela → salão fica sabendo.
      if (ownerSeasonNotice(tenantId) && OWNER_NOTICE_HINT.test(ai.reply ?? '')) {
        this.alertSalon(tenantId, `luisa-${lead.id}`, `🔔 *Pedido com a Luísa fora da lista dela*\n👤 ${lead.name || lead.phone} (${lead.phone}) quer ser atendida pela Luísa num serviço que ela não está fazendo neste fim de ano. A IA disse que ia confirmar com ela — responda pela conversa.\n💬 IA: "${(ai.reply ?? '').slice(0, 200)}"`);
      }
      // A IA disse "agendado" sem a action enquanto o resumo espera o "sim": não deixa passar.
      if (pending && claimsDone(ai.reply)) {
        const services = await this.integration.approvedServices(tenantId).catch(() => [] as AgendaServiceEntity[]);
        ai.reply = pending.kind === 'cancel'
          ? 'Só pra eu ter certeza: você quer mesmo cancelar o seu agendamento? Me responde *sim* que eu cancelo 😊'
          : `Só pra eu confirmar certinho: *${services.find((s) => s.id === pending.serviceId)?.name ?? 'o serviço'}* na *${describeWhen(new Date(pending.start!))}*. Posso confirmar o agendamento?`;
        if (ai.stage === 'agendado') ai.stage = 'lead_quente';
        this.logger.warn(`[TRINKS-IA] IA disse que fez sem a action — resumo reenviado (lead ${lead.id})`);
      }
      return;
    }

    let summary = '';
    try {
      if (action === 'cancel') return await this.runCancel(tenantId, lead, ai, pending);
      const start = parseLocal(ai.appointmentDateTime);
      if (!start) {
        ai.reply = 'Me confirma o dia e o horário que você prefere, por favor?';
        return this.downgrade(ai);
      }
      const recess = trinksRecess(tenantId);
      if (recess && formatInTZ(start).date < recess.back) {
        if (state?.pending) await this.saveState(lead, { ...state, pending: null });
        ai.reply = `Estamos de recesso e voltamos dia ${ddmm(recess.back)} 😊 Posso deixar seu horário marcado a partir dessa data. Qual dia fica melhor pra você?`;
        return this.downgrade(ai);
      }
      const services = await this.integration.approvedServices(tenantId);
      // A cliente pediu pra remarcar? Pela action ou pelo que ela escreveu (a IA às vezes manda
      // "schedule" numa remarcação). Remarcação nunca vira agendamento novo: sem achar o horário
      // dela na Trinks, quem resolve é a equipe (caso real DALU 28/11/2026: a Lígia pediu pra
      // passar das 9h pras 13h, o cadastro dela tinha outro celular e a IA marcou um 2º horário).
      const asksReschedule = action === 'reschedule' || (action === 'schedule' && (await this.mentionsReschedule(lead)));
      const current = asksReschedule ? await this.backend.resolveActive(tenantId, lead) : null;
      if (asksReschedule && !current) return this.rescheduleNotFound(tenantId, lead, ai, start);
      const code = (ai.agendaServiceCode ?? '').trim().toUpperCase();
      const serviceId = parts.codes[code] ?? (asksReschedule ? current?.serviceId : null) ?? pending?.serviceId ?? state?.serviceId ?? null;
      const svc = services.find((s) => s.id === serviceId) ?? null;
      const kind: 'schedule' | 'reschedule' = asksReschedule && current ? 'reschedule' : 'schedule';
      if (!svc) {
        if (kind === 'reschedule') {
          // Agendamento feito pela recepção com serviço que não está liberado pra IA.
          ai.reply = 'Vou pedir pra equipe remarcar pra você certinho, tá? Já já te chamam 😊';
          this.alertSalon(tenantId, `remarcar-${lead.id}`, `🔁 *Agenda Trinks — remarcação pela equipe*\n👤 ${lead.name || lead.phone} (${lead.phone}) quer remarcar *${current!.service}* (${describeWhen(current!.startDateTime)}) para *${describeWhen(start)}*. O serviço não está liberado para a IA — remarque pela Trinks.`);
          return this.downgrade(ai);
        }
        ai.reply = 'Qual serviço você quer agendar?';
        return this.downgrade(ai);
      }
      summary = `${svc.name} — ${describeWhen(start)}`;

      // Trava anti-troca: o serviço que a IA quer gravar é o que a cliente pediu?
      const conflict = kind === 'schedule' ? await this.checkServiceConflict(tenantId, lead, svc, services, !!pending) : null;
      if (conflict) return await this.handleServiceConflict(tenantId, lead, ai, svc, conflict);

      const confirmed = !!pending
        && pending.kind === kind
        && pending.serviceId === svc.id
        && pending.start === start.toISOString()
        && (kind !== 'reschedule' || pending.appointmentId === current!.id);

      if (!confirmed) {
        // 1º pedido: confere a vaga (lista da consulta ou, se não estiver nela, a Trinks ao vivo)
        // e manda o resumo. Nada é gravado ainda.
        await this.ensureSlotListed(tenantId, lead, svc, start);
        await this.saveState(lead, {
          ...(state ?? { serviceId: svc.id, date: formatInTZ(start).date, checkedAt: new Date().toISOString() }),
          pending: { kind, serviceId: svc.id, start: start.toISOString(), appointmentId: current?.id ?? null, createdAt: new Date().toISOString() },
        });
        const ask = kind === 'reschedule'
          ? `Só confirmando: vou mudar seu horário de *${svc.name}* de ${describeWhen(current!.startDateTime)} para *${describeWhen(start)}*. Posso confirmar?`
          : `Só confirmando: *${svc.name}* na *${describeWhen(start)}*. Posso confirmar o agendamento? 😊`;
        const check = replyMatchesWhen(ai.reply, start);
        const keep = ai.reply?.trim() && !claimsDone(ai.reply) && !/\b(sistema|resumo)\b/i.test(ai.reply) && check.consistent ? ai.reply.trim() : '';
        ai.reply = keep ? `${keep}\n\n${ask}` : ask;
        this.logger.log(`[TRINKS-IA] Resumo enviado (${kind}) ${summary} (lead ${lead.id})`);
        return this.downgrade(ai);
      }

      // Confirmado pela cliente → grava na Trinks.
      const appt: Appointment = kind === 'reschedule'
        ? await this.backend.reschedule(tenantId, current!, start, svc)
        : await this.backend.book({ tenantId, service: svc, start, lead, clientName: ai.fields?.name || lead.name || lead.phone });
      await this.leadRepo.update(lead.id, { appointmentAt: appt.startDateTime } as any);
      if (lead.agendaState) await this.saveState(lead, { ...lead.agendaState, pending: null });
      const line = kind === 'reschedule'
        ? `Prontinho, remarcado! ✅ *${svc.name}* — *${describeWhen(appt.startDateTime)}*.`
        : `Prontinho, agendado! ✅ *${svc.name}* — *${describeWhen(appt.startDateTime)}*.`;
      const check = replyMatchesWhen(ai.reply, appt.startDateTime);
      ai.reply = !ai.reply?.trim() || !check.consistent ? line : check.mentionsTime ? ai.reply.trim() : `${line}\n\n${ai.reply.trim()}`;
      ai.stage = 'agendado';
      this.logger.log(`[TRINKS-IA] ${kind === 'reschedule' ? 'Remarcado' : 'Agendado'} ${summary} — appt ${appt.id} (lead ${lead.id})`);
      if ((appt as { newTrinksClient?: boolean }).newTrinksClient) void this.warnPossibleDuplicate(tenantId, lead, appt, summary);
    } catch (err) {
      const cur = lead.agendaState;
      if (cur?.pending) await this.saveState(lead, { ...cur, pending: null }).catch(() => undefined);
      if (err instanceof AgendaConflictError) {
        const alt = err.alternatives;
        ai.reply = alt.length
          ? `Esse horário acabou de ser preenchido 😕 Tenho livre: ${alt.map((a) => `${ddmm(a.date)} às ${a.time}`).join(', ')}. Qual fica melhor pra você?`
          : 'Esse horário acabou de ser preenchido 😕 Vou pedir pra equipe te confirmar outro horário, tá?';
      } else {
        this.logger.error(`[TRINKS-IA] Falha em ${action} (lead ${lead.id}): ${(err as Error)?.message}`);
        await this.integration.recordError(tenantId, err);
        ai.reply = action === 'cancel'
          ? 'Tive um probleminha pra cancelar aqui 😕 Vou pedir pra equipe resolver pra você, tá?'
          : 'Tive um probleminha pra marcar aqui 😕 Vou pedir pra equipe confirmar seu horário certinho, tá?';
        this.alertSalon(tenantId, `falha-${lead.id}`, `⚠️ *Agenda Trinks — a IA não conseguiu ${action === 'cancel' ? 'cancelar' : action === 'reschedule' ? 'remarcar' : 'agendar'}*\n👤 ${lead.name || lead.phone} (${lead.phone})${summary ? `\n💇 ${summary}` : ''}\nMotivo: ${(err as Error)?.message ?? err}\nConfira e resolva pela Trinks.`);
      }
      this.downgrade(ai);
    }
  }

  // A cliente fala em remarcar/mudar o horário que já tinha, nas últimas mensagens dela?
  private async mentionsReschedule(lead: Lead): Promise<boolean> {
    try {
      const texts = (await this.recentCustomerTexts(lead)).slice(0, 6);
      return texts.some((t) => RESCHEDULE_INTENT.test(t));
    } catch {
      return false;
    }
  }

  private async rescheduleNotFound(tenantId: string, lead: Lead, ai: AiResponse, start: Date): Promise<void> {
    const state = lead.agendaState;
    if (state?.pending) await this.saveState(lead, { ...state, pending: null });
    ai.reply = 'Não encontrei o seu horário pelo número deste WhatsApp 🤔 Vou pedir pra equipe remarcar pra você certinho, tá? Já já te chamam por aqui 😊';
    this.alertSalon(tenantId, `remarcar-nao-achado-${lead.id}`, `🔁 *Agenda Trinks — remarcação pela equipe*\n👤 ${lead.name || lead.phone} (${lead.phone}) pediu para remarcar para *${describeWhen(start)}*, mas não achei agendamento dela pelo telefone deste WhatsApp (o cadastro na Trinks pode estar com outro número). Nada foi gravado — remarque pela Trinks.`);
    this.logger.warn(`[TRINKS-IA] Remarcação sem agendamento achado pelo telefone → equipe (lead ${lead.id})`);
    return this.downgrade(ai);
  }

  // Cadastro novo criado pela IA, mas já existe cliente com o mesmo nome na Trinks → avisa o salão.
  private async warnPossibleDuplicate(tenantId: string, lead: Lead, appt: Appointment, summary: string): Promise<void> {
    try {
      const twins = await this.backend.similarClients(tenantId, appt.clientName ?? lead.name ?? '', appt.externalClientId ?? null);
      if (!twins.length) return;
      const list = twins.map((t) => `• ${t.nome}${t.telefone ? ` (${t.telefone})` : ''}`).join('\n');
      this.alertSalon(tenantId, `duplicado-${lead.id}`, `⚠️ *Agenda Trinks — possível cadastro duplicado*\nA IA agendou *${appt.clientName}* (${lead.phone}) — ${summary} — e criou um cadastro novo, porque este telefone não estava em nenhum cadastro. Já existe na Trinks:\n${list}\nSe for a mesma pessoa, confira se ela já tinha horário marcado e junte os cadastros.`);
      this.logger.warn(`[TRINKS-IA] Possível cadastro duplicado: ${appt.clientName} ~ ${twins.map((t) => t.nome).join(', ')} (lead ${lead.id})`);
    } catch (err) {
      this.logger.warn(`[TRINKS-IA] Checagem de duplicado falhou (lead ${lead.id}): ${(err as Error)?.message}`);
    }
  }

  // O que a cliente escreveu nas últimas horas, da mais nova pra mais antiga.
  protected async recentCustomerTexts(lead: Lead): Promise<string[]> {
    if (!this.msgRepo) return [];
    const rows = await this.msgRepo
      .createQueryBuilder('m')
      .innerJoin('m.conversation', 'c')
      .where('c.lead_id = :leadId', { leadId: lead.id })
      .andWhere("m.direction = 'inbound'")
      .andWhere("m.created_at > now() - interval '12 hours'")
      .orderBy('m.created_at', 'DESC')
      .limit(10)
      .getMany();
    return rows.map((r) => r.content ?? '').filter(Boolean);
  }

  private async checkServiceConflict(tenantId: string, lead: Lead, svc: AgendaServiceEntity, approved: AgendaServiceEntity[], confirming: boolean) {
    try {
      const texts = await this.recentCustomerTexts(lead);
      if (!texts.length) return null;
      const all = await this.integration.allServices?.(tenantId);
      if (!all?.length) return null;
      return findServiceConflict(texts, svc, all, new Set(approved.map((a) => a.id)), { confirming });
    } catch (err) {
      // A trava nunca pode derrubar o atendimento; o resumo de confirmação continua como segunda barreira.
      this.logger.warn(`[TRINKS-IA] Trava de serviço falhou (lead ${lead.id}): ${(err as Error)?.message}`);
      return null;
    }
  }

  private async handleServiceConflict(
    tenantId: string,
    lead: Lead,
    ai: AiResponse,
    svc: AgendaServiceEntity,
    conflict: NonNullable<Awaited<ReturnType<TrinksAiFlow['checkServiceConflict']>>>,
  ): Promise<void> {
    const state = lead.agendaState;
    if (state?.pending) await this.saveState(lead, { ...state, pending: null }).catch(() => undefined);
    const asked = conflict.service.name.trim();
    if (conflict.kind === 'unapproved') {
      ai.reply = `Esse horário de *${asked.toLowerCase()}* eu prefiro deixar com a equipe, pra ter certeza de que fica certinho pra você 😊 Já já te chamam por aqui pra confirmar, tá?`;
      this.alertSalon(tenantId, `servico-${lead.id}`, `🔔 *Agenda Trinks — cliente pediu serviço que a IA não agenda*\n👤 ${lead.name || lead.phone} (${lead.phone}) quer *${asked}*. A IA ia marcar *${svc.name}* e foi barrada. Confirme o horário com ela pela conversa.`);
      this.logger.warn(`[TRINKS-IA] Troca de serviço barrada: cliente pediu "${asked}" e a IA ia gravar "${svc.name}" (lead ${lead.id})`);
    } else {
      ai.reply = `Só pra eu não errar: você quer *${asked}* ou *${svc.name}*? Me confirma o serviço, por favor 😊`;
      this.logger.warn(`[TRINKS-IA] Confirmação com outro serviço: cliente falou "${asked}", pendente era "${svc.name}" (lead ${lead.id})`);
    }
    this.downgrade(ai);
  }

  private async runCancel(tenantId: string, lead: Lead, ai: AiResponse, pending: LeadAgendaState['pending'] | null): Promise<void> {
    const current = await this.backend.resolveActive(tenantId, lead);
    const state = lead.agendaState;
    if (!current) {
      ai.reply = 'Não encontrei nenhum agendamento ativo no seu nome por aqui 🤔 Quer marcar um horário?';
      if (state?.pending) await this.saveState(lead, { ...state, pending: null });
      return this.downgrade(ai);
    }
    if (pending?.kind === 'cancel' && pending.appointmentId === current.id) {
      await this.backend.cancel(tenantId, current);
      await this.leadRepo.update(lead.id, { appointmentAt: null } as any);
      if (state) await this.saveState(lead, { ...state, pending: null });
      ai.reply = `Prontinho, cancelei seu horário de *${current.service}* (${describeWhen(current.startDateTime)}). Se quiser marcar outro dia, é só me chamar 😊`;
      if (ai.stage === 'agendado') ai.stage = 'lead_quente';
      this.logger.log(`[TRINKS-IA] Cancelado appt ${current.id} (lead ${lead.id})`);
      return;
    }
    await this.saveState(lead, {
      ...(state ?? { serviceId: current.serviceId ?? '', date: formatInTZ(current.startDateTime).date, checkedAt: new Date().toISOString() }),
      checkedAt: state?.checkedAt && Date.now() - new Date(state.checkedAt).getTime() < STATE_TTL_MS ? state.checkedAt : new Date().toISOString(),
      pending: { kind: 'cancel', serviceId: current.serviceId, start: current.startDateTime.toISOString(), appointmentId: current.id, createdAt: new Date().toISOString() },
    });
    ai.reply = `Só confirmando: você quer cancelar o agendamento de *${current.service}* na *${describeWhen(current.startDateTime)}*? Posso cancelar?`;
    this.downgrade(ai);
  }

  // O horário pedido tem que estar na lista consultada. Se não estiver (IA pegou de mensagem
  // antiga, lista vencida), consulta o dia na Trinks agora; não tem vaga → conflito com alternativas.
  private async ensureSlotListed(tenantId: string, lead: Lead, svc: AgendaServiceEntity, start: Date): Promise<void> {
    const date = formatInTZ(start).date;
    const time = hhmm(start);
    const state = lead.agendaState;
    const fresh = !!state && Date.now() - new Date(state.checkedAt).getTime() < STATE_TTL_MS;
    if (fresh && state!.serviceId === svc.id && state!.days?.some((d) => d.date === date && d.times.includes(time))) return;
    const days = await this.backend.fetchDays(tenantId, svc, date, { live: true });
    const snapshot = days.map((d) => ({ date: d.date, weekday: d.weekday, times: d.slots.map((s) => s.time) }));
    await this.saveState(lead, { serviceId: svc.id, date, checkedAt: new Date().toISOString(), days: snapshot, unavailable: false, pending: null });
    if (snapshot.find((d) => d.date === date)?.times.includes(time)) return;
    const alt = snapshot.flatMap((d) => d.times.map((t) => ({ date: d.date, time: t }))).slice(0, 3);
    throw new AgendaConflictError('Horário fora da lista de horários livres', alt);
  }

  private downgrade(ai: AiResponse): void {
    ai.action = 'none';
    if (ai.stage === 'agendado' || ai.stage === 'perdido') ai.stage = 'lead_quente';
  }

  // Aviso ao salão com freio (no máximo 1 por assunto a cada 30 min) — Trinks fora do ar não
  // pode virar uma enxurrada de mensagens no WhatsApp da recepção.
  private alertSalon(tenantId: string, key: string, text: string): void {
    const k = `${tenantId}|${key}`;
    const last = this.lastAlert.get(k) ?? 0;
    if (Date.now() - last < ALERT_THROTTLE_MS) return;
    this.lastAlert.set(k, Date.now());
    void this.salon.notifySalon(tenantId, text);
  }
}

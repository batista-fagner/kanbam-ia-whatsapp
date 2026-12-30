import { Injectable, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Between, In, Repository } from 'typeorm';
import { Lead, LeadStage } from '../common/entities/lead.entity';
import { Conversation } from '../common/entities/conversation.entity';
import { Message } from '../common/entities/message.entity';
import { LeadStageHistory } from '../common/entities/lead-stage-history.entity';
import { DeletedLead } from '../common/entities/deleted-lead.entity';
import { Appointment } from '../common/entities/appointment.entity';
import { MediaService } from '../media/media.service';
import { normalizeWhatsAppPhone, phoneAlternates } from './phone-normalize.util';
import { LeadsGateway } from './leads.gateway';
import { followupTriggers } from '../common/followup-triggers';

// Não lida = a última mensagem é do cliente e chegou depois da última vez que alguém abriu a
// conversa. Resposta da IA ou do operador também tira do "não lida" (já foi atendida).
const UNREAD_SQL = `(l.last_message_direction = 'inbound' AND l.last_message_at > COALESCE(c.last_read_at, 'epoch'::timestamp))`;

@Injectable()
export class LeadsService implements OnApplicationBootstrap {
  constructor(
    @InjectRepository(Lead)
    private leadsRepo: Repository<Lead>,
    @InjectRepository(Conversation)
    private conversationsRepo: Repository<Conversation>,
    @InjectRepository(Message)
    private messagesRepo: Repository<Message>,
    @InjectRepository(LeadStageHistory)
    private historyRepo: Repository<LeadStageHistory>,
    @InjectRepository(DeletedLead)
    private deletedLeadsRepo: Repository<DeletedLead>,
    @InjectRepository(Appointment)
    private appointmentsRepo: Repository<Appointment>,
    private readonly mediaService: MediaService,
    private readonly leadsGateway: LeadsGateway,
  ) {}

  async onApplicationBootstrap() {
    await this.leadsRepo.query(`
      UPDATE leads l
      SET last_message_direction = (
        SELECT m.direction
        FROM messages m
        INNER JOIN conversations c ON c.id = m.conversation_id
        WHERE c.lead_id = l.id
        ORDER BY m.created_at DESC
        LIMIT 1
      )
      WHERE l.last_message_direction IS NULL
    `);
  }

  // Follow-up automático: leads ociosos elegíveis numa raia.
  // Critérios: nós falamos por último (outbound), passou o tempo de ociosidade,
  // a IA está ligada na conversa e a raia ainda não recebeu follow-up automático.
  // `since`: hora em que a raia foi ligada — quem parou antes disso nunca recebe.
  async findIdleLeadsForAutoFollowup(tenantId: string, stage: LeadStage, idleMinutes: number, since: Date): Promise<Lead[]> {
    return this.leadsRepo
      .createQueryBuilder('l')
      .innerJoin(Conversation, 'c', 'c.lead_id = l.id')
      .where('l.tenant_id = :tenantId', { tenantId })
      .andWhere('l.stage = :stage', { stage })
      .andWhere("l.last_message_direction = 'outbound'")
      .andWhere('l.last_message_at IS NOT NULL')
      .andWhere(`l.last_message_at <= (now() - (:idleMinutes || ' minutes')::interval)`, { idleMinutes })
      .andWhere('l.last_message_at >= :since', { since })
      .andWhere('c.ai_enabled = true')
      .andWhere('NOT (l.auto_followup_sent_stages @> to_jsonb(:stage::text))', { stage })
      .andWhere("l.phone <> ''")
      .take(100)
      .getMany();
  }

  // Cadência de follow-up (múltiplos toques): leads cujo próximo toque já venceu.
  // O relógio de ociosidade (next_nurture_at) reinicia toda vez que o lead responde
  // (ver FollowupService.resetCadenceOnReply) — aqui só pegamos quem já passou do prazo.
  // last_message_direction = 'outbound': só dispara se a ÚLTIMA mensagem da conversa foi
  // nossa (IA/operador) — se o lead falou por último (mesmo que o relógio já tenha vencido
  // por algum motivo), NUNCA manda follow-up por cima de uma resposta ainda não processada.
  // Mesma trava que o findIdleLeadsForAutoFollowup já usa (bug real em prod: 2026-07-23,
  // follow-up caindo em cima de conversa ativa por causa de um offset de reset curto demais).
  async findDueCadenceLeads(tenantId: string, stage: LeadStage): Promise<Lead[]> {
    return this.leadsRepo
      .createQueryBuilder('l')
      .innerJoin(Conversation, 'c', 'c.lead_id = l.id')
      .where('l.tenant_id = :tenantId', { tenantId })
      .andWhere('l.stage = :stage', { stage })
      .andWhere('l.nurture_paused = false')
      .andWhere('l.next_nurture_at IS NOT NULL')
      .andWhere('l.next_nurture_at <= now()')
      .andWhere("l.last_message_direction = 'outbound'")
      .andWhere('c.ai_enabled = true')
      .andWhere("l.phone <> ''")
      .take(100)
      .getMany();
  }

  // Reivindica o toque de cadência atomicamente (evita duplo envio se o cron
  // sobrepor execuções): só avança quem ESTA chamada conseguiu mover o passo — usa
  // o next_nurture_at lido no SELECT como trava otimista.
  async claimCadenceStep(leadId: string, expectedNextNurtureAt: Date): Promise<boolean> {
    const result = await this.leadsRepo
      .createQueryBuilder()
      .update(Lead)
      .set({ nextNurtureAt: null as any })
      .where('id = :leadId', { leadId })
      .andWhere('next_nurture_at = :expected', { expected: expectedNextNurtureAt })
      .execute();
    return result.affected === 1;
  }

  // Reivindica a raia atomicamente: só retorna true se ESTA chamada marcou a raia
  // como enviada (evita duplicação entre execuções do cron / instâncias).
  async claimAutoFollowupStage(leadId: string, stage: string): Promise<boolean> {
    const result = await this.leadsRepo
      .createQueryBuilder()
      .update(Lead)
      .set({
        autoFollowupSentStages: () => `auto_followup_sent_stages || to_jsonb('${stage}'::text)`,
      })
      .where('id = :leadId', { leadId })
      .andWhere('NOT (auto_followup_sent_stages @> to_jsonb(:stage::text))', { stage })
      .execute();
    return result.affected === 1;
  }

  // Follow-up por evento: última mensagem da conversa do lead. O job de inatividade é
  // ancorado nela — se depois dela entrou outra mensagem, o job vira no-op.
  async getLastMessageInfo(leadId: string): Promise<{ id: string; direction: 'inbound' | 'outbound'; createdAt: Date } | null> {
    const rows = await this.messagesRepo.query(
      `SELECT m.id, m.direction, m.created_at
         FROM conversations c
         JOIN messages m ON m.conversation_id = c.id
        WHERE c.lead_id = $1
        ORDER BY m.created_at DESC
        LIMIT 1`,
      [leadId],
    );
    const r = rows[0];
    return r ? { id: r.id, direction: r.direction, createdAt: new Date(r.created_at) } : null;
  }

  // Mesmos critérios do findIdleLeadsForAutoFollowup, sem o filtro de tempo e já com a
  // última mensagem (LATERAL, uma consulta só): é a varredura ÚNICA feita na subida ou ao
  // salvar a regra, para enfileirar quem já estava parado. O tempo é decidido pelo job.
  async findAutoFollowupCandidates(tenantId: string, stage: LeadStage, since: Date): Promise<Array<{ id: string; stage: LeadStage; phone: string; messageId: string; messageAt: Date }>> {
    const rows = await this.leadsRepo.query(
      `SELECT l.id, l.stage, l.phone, lm.id AS message_id, lm.created_at AS message_at
         FROM leads l
         JOIN conversations c ON c.lead_id = l.id
         CROSS JOIN LATERAL (
           SELECT m.id, m.direction, m.created_at FROM messages m
            WHERE m.conversation_id = c.id ORDER BY m.created_at DESC LIMIT 1
         ) lm
        WHERE l.tenant_id = $1
          AND l.stage = $2
          AND l.last_message_direction = 'outbound'
          AND lm.direction = 'outbound'
          AND lm.created_at >= ($3::timestamptz AT TIME ZONE 'UTC')
          AND c.ai_enabled = true
          AND NOT (l.auto_followup_sent_stages @> to_jsonb($2::text))
          AND l.phone <> ''
        LIMIT 5000`,
      [tenantId, stage, since.toISOString()],
    );
    return rows.map((r: any) => ({ id: r.id, stage: r.stage, phone: r.phone, messageId: r.message_id, messageAt: new Date(r.message_at) }));
  }

  // Pós-venda: quando o lead entrou na raia pela última vez (âncora do lembrete de manutenção).
  async getStageEntry(leadId: string, stage: string): Promise<{ id: string; enteredAt: Date } | null> {
    const row = await this.historyRepo.findOne({ where: { leadId, toStage: stage }, order: { createdAt: 'DESC' } });
    return row ? { id: row.id, enteredAt: new Date(row.createdAt) } : null;
  }

  // Leads em Vendas que entraram depois de `since` e ainda não receberam o pós-venda desta
  // entrada, já com a data de entrada (varredura única da subida/config, e o cron legado).
  async findPostSaleCandidates(tenantId: string, since: Date): Promise<Array<{ id: string; stage: LeadStage; phone: string; entryId: string; enteredAt: Date }>> {
    const rows = await this.leadsRepo.query(
      `SELECT l.id, l.stage, l.phone, h.id AS entry_id, h.created_at AS entered_at
         FROM leads l
         CROSS JOIN LATERAL (
           SELECT h.id, h.created_at FROM lead_stage_history h
            WHERE h.lead_id = l.id AND h.to_stage = 'vendas'
            ORDER BY h.created_at DESC LIMIT 1
         ) h
        WHERE l.tenant_id = $1
          AND l.stage = 'vendas'
          AND h.created_at >= ($2::timestamptz AT TIME ZONE 'UTC')
          AND NOT (l.auto_followup_sent_stages @> to_jsonb('vendas'::text))
          AND l.phone <> ''
        LIMIT 5000`,
      [tenantId, since.toISOString()],
    );
    return rows.map((r: any) => ({ id: r.id, stage: r.stage, phone: r.phone, entryId: r.entry_id, enteredAt: new Date(r.entered_at) }));
  }

  // Leads com toque de cadência armado — mesma varredura única do método acima.
  async findCadenceCandidates(tenantId: string): Promise<Lead[]> {
    return this.leadsRepo
      .createQueryBuilder('l')
      .where('l.tenant_id = :tenantId', { tenantId })
      .andWhere('l.next_nurture_at IS NOT NULL')
      .andWhere('l.nurture_paused = false')
      .take(5000)
      .getMany();
  }

  async findOrCreate(phone: string, tenantId: string, pushName?: string | null): Promise<{ lead: Lead; conversation: Conversation; isNew: boolean }> {
    // INSERT ... ON CONFLICT DO NOTHING — preserva o stage atual do lead existente
    const insertResult = await this.leadsRepo
      .createQueryBuilder()
      .insert()
      .into(Lead)
      .values({ phone, tenantId, stage: 'novo_lead' })
      .orIgnore()
      .execute();

    let isNew = (insertResult.identifiers?.length ?? 0) > 0 && insertResult.identifiers[0] != null;
    let lead = await this.leadsRepo.findOne({ where: { phone, tenantId } });

    // Salva pushName no lead se ainda não tem nome cadastrado
    if (lead && !lead.name && pushName && pushName !== 'null' && pushName.trim().length > 0) {
      lead.name = pushName.trim();
      await this.leadsRepo.save(lead);
    }

    // Se foi recém-criado, registra histórico inicial
    if (isNew) {
      await this.historyRepo.save({
        leadId: lead!.id,
        fromStage: null,
        toStage: 'novo_lead',
        changedBy: 'system',
      });
    }

    // INSERT ... ON CONFLICT DO NOTHING — preserva aiEnabled (não sobrescreve toggle/opa)
    await this.conversationsRepo
      .createQueryBuilder()
      .insert()
      .into(Conversation)
      .values({ leadId: lead!.id, aiEnabled: true })
      .orIgnore()
      .execute();
    const conversation = await this.conversationsRepo.findOne({ where: { leadId: lead!.id } });

    return { lead: lead!, conversation: conversation!, isNew };
  }

  // Loja com o monitoramento de Sinais de compra ligado. Falha na consulta = não monitorada.
  async isMonitored(tenantId: string): Promise<boolean> {
    try {
      const rows = await this.messagesRepo.query('SELECT 1 FROM monitor_settings WHERE tenant_id = $1 AND enabled', [tenantId]);
      return rows.length > 0;
    } catch {
      return false;
    }
  }

  async attachMedia(conversationId: string, evolutionId: string, mediaUrl: string, messageType: string): Promise<void> {
    await this.messagesRepo.update({ conversationId, evolutionId }, { mediaUrl, messageType });
  }

  async saveMessage(
    conversationId: string,
    direction: 'inbound' | 'outbound',
    sender: string,
    content: string,
    evolutionId?: string,
    mediaUrl?: string,
    messageType?: string,
  ): Promise<Message> {
    const msg = this.messagesRepo.create({
      conversationId,
      direction,
      sender,
      content: content?.replace(/\x00/g, '') ?? '',
      evolutionId,
      mediaUrl: mediaUrl ?? null,
      messageType: messageType ?? (mediaUrl ? 'image' : 'text'),
    });
    const saved = await this.messagesRepo.save(msg);

    const res = await this.leadsRepo.createQueryBuilder()
      .update()
      .set({ lastMessageAt: new Date(), lastMessageDirection: direction })
      .where('id = (SELECT lead_id FROM conversations WHERE id = :cId)', { cId: conversationId })
      .returning(['id', 'tenantId'])
      .execute();

    const row = res.raw?.[0];
    if (row) {
      try {
        const conv = await this.conversationsRepo.findOne({ where: { id: conversationId }, select: ['id', 'aiEnabled'] });
        this.leadsGateway.emitMessageNew(row.tenant_id ?? row.tenantId ?? null, row.id, saved, conv?.aiEnabled);
      } catch {
        // tempo real é só conveniência da Inbox — nunca derruba o salvamento
      }
      // Follow-up por evento: agenda o job de inatividade a partir desta mensagem.
      followupTriggers.emit({
        kind: 'message', tenantId: row.tenant_id ?? row.tenantId, leadId: row.id,
        messageId: saved.id, direction, at: saved.createdAt,
      });
    }

    return saved;
  }

  async updateStage(leadId: string, toStage: LeadStage, changedBy: string, tenantId?: string): Promise<Lead> {
    const where: any = { id: leadId };
    if (tenantId) where.tenantId = tenantId;
    const lead = await this.leadsRepo.findOneOrFail({ where });
    const fromStage = lead.stage;

    // Não registra "transição" se origem === destino (evita poluir o histórico)
    if (fromStage === toStage) return lead;

    lead.stage = toStage;
    // Pós-venda é 1 por venda: entrar de novo em Vendas (nova compra) libera outro lembrete.
    if (toStage === 'vendas') {
      lead.autoFollowupSentStages = (lead.autoFollowupSentStages ?? []).filter((s) => s !== 'vendas');
    }
    await this.leadsRepo.save(lead);

    await this.historyRepo.save({ leadId, fromStage, toStage, changedBy });
    // Raia nova = regra de inatividade/cadência nova (outro tempo, outra mensagem).
    followupTriggers.emit({ kind: 'stage', tenantId: lead.tenantId, leadId });

    return lead;
  }

  async update(leadId: string, data: Partial<Lead>, tenantId?: string): Promise<Lead> {
    const criteria: any = tenantId ? { id: leadId, tenantId } : { id: leadId };
    await this.leadsRepo.update(criteria, data);
    return this.leadsRepo.findOneOrFail({ where: criteria });
  }

  // Inbox: contatos que já conversaram, mais recente primeiro, com a última mensagem
  // (prévia na lista). Paginado — tem conta com 15 mil leads.
  async getInbox(
    tenantId: string,
    opts: { search?: string; filter?: string; stage?: string; offset?: number; limit?: number },
  ) {
    const limit = Math.min(Math.max(Number(opts.limit) || 40, 1), 100);
    const offset = Math.max(Number(opts.offset) || 0, 0);
    const params: any[] = [tenantId];
    const where: string[] = ['l.tenant_id = $1', 'l.last_message_at IS NOT NULL'];
    const search = opts.search?.trim();
    if (search) {
      params.push(`%${search}%`);
      const nameIdx = params.length;
      const digits = search.replace(/\D/g, '');
      if (digits.length >= 3) {
        params.push(`%${digits}%`);
        where.push(`(l.name ILIKE $${nameIdx} OR l.phone LIKE $${params.length})`);
      } else {
        where.push(`l.name ILIKE $${nameIdx}`);
      }
    }
    if (opts.filter === 'awaiting') where.push(`l.last_message_direction = 'inbound'`);
    if (opts.filter === 'unread') where.push(UNREAD_SQL);
    if (opts.filter === 'ai_off') where.push('c.ai_enabled = false');
    if (opts.filter === 'ai_on') where.push('c.ai_enabled = true');
    if (opts.stage) {
      params.push(opts.stage);
      where.push(`l.stage = $${params.length}`);
    }
    params.push(limit + 1, offset);
    const rows = await this.leadsRepo.query(
      `SELECT l.id, l.name, l.phone, l.avatar_url AS "avatarUrl", l.stage, l.labels,
              l.last_message_at AS "lastMessageAt", l.last_message_direction AS "lastMessageDirection",
              c.ai_enabled AS "aiEnabled",
              m.content AS "lastContent", m.message_type AS "lastType", m.sender AS "lastSender",
              (${UNREAD_SQL}) AS "unread", COALESCE(u.n, 0) AS "unreadCount"
         FROM leads l
         LEFT JOIN conversations c ON c.lead_id = l.id
         LEFT JOIN LATERAL (
           SELECT content, message_type, sender FROM messages
            WHERE conversation_id = c.id ORDER BY created_at DESC LIMIT 1
         ) m ON true
         LEFT JOIN LATERAL (
           -- quantas mensagens do cliente chegaram depois da última leitura/resposta
           SELECT count(*)::int AS n FROM messages mi
            WHERE mi.conversation_id = c.id AND mi.direction = 'inbound'
              AND mi.created_at > GREATEST(
                COALESCE(c.last_read_at, 'epoch'::timestamp),
                COALESCE((SELECT max(mo.created_at) FROM messages mo WHERE mo.conversation_id = c.id AND mo.direction = 'outbound'), 'epoch'::timestamp))
         ) u ON ${UNREAD_SQL}
        WHERE ${where.join(' AND ')}
        ORDER BY l.last_message_at DESC
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    const hasMore = rows.length > limit;
    return { data: rows.slice(0, limit).map((r: any) => ({ ...r, lastContent: r.lastContent?.slice(0, 200) ?? null })), hasMore };
  }

  // Quantas conversas estão não lidas (número ao lado de "Inbox" no menu e no título da aba).
  async inboxUnreadCount(tenantId: string): Promise<number> {
    const [row] = await this.leadsRepo.query(
      `SELECT count(*)::int AS n FROM leads l JOIN conversations c ON c.lead_id = l.id
        WHERE l.tenant_id = $1 AND ${UNREAD_SQL}`,
      [tenantId],
    );
    return row?.n ?? 0;
  }

  async markRead(leadId: string, tenantId: string): Promise<void> {
    await this.assertLeadTenant(leadId, tenantId);
    await this.conversationsRepo.query(`UPDATE conversations SET last_read_at = NOW() WHERE lead_id = $1`, [leadId]);
    this.leadsGateway.emitConversationRead(tenantId ?? null, leadId);
  }

  async findAll(tenantId: string): Promise<Lead[]> {
    // NULLS LAST: lead sem conversa (importado/cadastrado à mão) não fica no topo das raias.
    return this.leadsRepo.find({ where: { tenantId }, order: { lastMessageAt: { direction: 'DESC', nulls: 'LAST' } } });
  }

  // Importação de clientes antigos: todos entram com a etiqueta "cliente" e a IA desligada.
  // Quem já existe (inclusive salvo na outra grafia do número) só ganha a etiqueta e tem a IA
  // desligada — nunca duplica. O histórico marca changedBy='importacao' (o dashboard ignora).
  // Tudo em lote: um por um levava ~14 min para 1.357 clientes (Tiago Adan, 23/10/2026) e a
  // tela dava erro de tempo esgotado no meio.
  async importClients(
    tenantId: string,
    contacts: Array<{ name?: string | null; phone: string }>,
    stage: LeadStage,
  ): Promise<{ created: number; updated: number; invalid: string[]; repeated: number; leads: Lead[] }> {
    const invalid: string[] = [];
    const byPhone = new Map<string, string | null>();
    let repeated = 0;
    for (const c of contacts) {
      const phone = normalizeWhatsAppPhone(c.phone);
      if (!phone) { invalid.push(String(c.phone ?? '')); continue; }
      if (byPhone.has(phone)) { repeated++; continue; }
      byPhone.set(phone, c.name?.trim().slice(0, 120) || null);
    }

    const chunk = <T>(arr: T[], size = 500): T[][] =>
      Array.from({ length: Math.ceil(arr.length / size) }, (_, i) => arr.slice(i * size, (i + 1) * size));

    const phones = [...byPhone.keys()];
    const existing: Lead[] = [];
    for (const part of chunk(phones.flatMap((p) => [p, ...phoneAlternates(p)]), 1000)) {
      existing.push(...(await this.leadsRepo.find({ where: { tenantId, phone: In(part) } })));
    }
    const existingByPhone = new Map(existing.map((l) => [l.phone, l]));

    const updatedIds = new Set<string>();
    const toCreate: string[] = [];
    for (const phone of phones) {
      const found = [phone, ...phoneAlternates(phone)].map((p) => existingByPhone.get(p)).find(Boolean);
      if (!found) { toCreate.push(phone); continue; }
      if (updatedIds.has(found.id)) continue;
      updatedIds.add(found.id);
      const name = byPhone.get(phone);
      if (!found.name && name) await this.leadsRepo.update(found.id, { name });
    }

    const ids = [...updatedIds];
    for (const part of chunk(ids)) {
      await this.leadsRepo.query(
        `UPDATE leads SET labels = COALESCE(labels, '[]'::jsonb) || '["cliente"]'::jsonb
         WHERE id = ANY($1::uuid[]) AND NOT (COALESCE(labels, '[]'::jsonb) ? 'cliente')`,
        [part],
      );
      await this.conversationsRepo.createQueryBuilder().insert().into(Conversation)
        .values(part.map((leadId) => ({ leadId, aiEnabled: false }))).orIgnore().execute();
      await this.conversationsRepo.update({ leadId: In(part) }, { aiEnabled: false });
    }

    let created = 0;
    const createdIds: string[] = [];
    for (const part of chunk(toCreate)) {
      await this.leadsRepo.createQueryBuilder().insert().into(Lead)
        .values(part.map((phone) => ({ tenantId, phone, name: byPhone.get(phone) ?? null, stage, labels: ['cliente'] })))
        .orIgnore()
        .execute();
      // orIgnore: se outra importação/mensagem criou o mesmo número no meio, não quebra —
      // relê pelo telefone e só conta como "criado" quem ainda não tem histórico.
      const rows = await this.leadsRepo.find({ where: { tenantId, phone: In(part) }, select: ['id'] });
      const partIds = rows.map((r) => r.id);
      const fresh: string[] = (await this.leadsRepo.query(
        `SELECT id FROM leads l WHERE l.id = ANY($1::uuid[]) AND NOT EXISTS (SELECT 1 FROM lead_stage_history h WHERE h.lead_id = l.id)`,
        [partIds],
      )).map((r: { id: string }) => r.id);
      if (fresh.length) {
        await this.historyRepo.createQueryBuilder().insert().into(LeadStageHistory)
          .values(fresh.map((leadId) => ({ leadId, fromStage: null, toStage: stage, changedBy: 'importacao' }))).execute();
      }
      await this.conversationsRepo.createQueryBuilder().insert().into(Conversation)
        .values(partIds.map((leadId) => ({ leadId, aiEnabled: false }))).orIgnore().execute();
      await this.conversationsRepo.update({ leadId: In(partIds) }, { aiEnabled: false });
      created += fresh.length;
      createdIds.push(...partIds);
    }

    const touchedIds = [...ids, ...createdIds];
    const leads = touchedIds.length <= 300 && touchedIds.length > 0
      ? await this.leadsRepo.find({ where: { id: In(touchedIds) } })
      : [];
    return { created, updated: touchedIds.length - created, invalid, repeated, leads };
  }

  // Quantos importados a conta tem e quantos já conversaram (esses não são excluídos).
  async importedSummary(tenantId: string): Promise<{ imported: number; withMessages: number }> {
    const [row] = await this.leadsRepo.query(
      `SELECT COUNT(*)::int AS imported,
              COUNT(*) FILTER (WHERE EXISTS (
                SELECT 1 FROM conversations c JOIN messages m ON m.conversation_id = c.id WHERE c.lead_id = l.id
              ))::int AS "withMessages"
       FROM leads l
       WHERE l.tenant_id = $1
         AND EXISTS (SELECT 1 FROM lead_stage_history h WHERE h.lead_id = l.id AND h.changed_by = 'importacao')`,
      [tenantId],
    );
    return row ?? { imported: 0, withMessages: 0 };
  }

  // Desfaz a importação: apaga de vez os leads criados pela importação que nunca conversaram
  // (só tinham nome e telefone, que continuam na planilha da cliente). Quem já mandou mensagem
  // fica. Leads que já existiam e só ganharam a etiqueta não são tocados.
  async deleteImported(tenantId: string): Promise<{ deleted: number; kept: number; ids: string[] }> {
    return this.leadsRepo.manager.transaction(async (m) => {
      const ids: string[] = (await m.query(
        `SELECT l.id FROM leads l
         WHERE l.tenant_id = $1
           AND EXISTS (SELECT 1 FROM lead_stage_history h WHERE h.lead_id = l.id AND h.changed_by = 'importacao')
           AND NOT EXISTS (SELECT 1 FROM conversations c JOIN messages m ON m.conversation_id = c.id WHERE c.lead_id = l.id)`,
        [tenantId],
      )).map((r: { id: string }) => r.id);
      if (ids.length) {
        await m.query(`DELETE FROM followups WHERE lead_id = ANY($1::uuid[]) AND status = 'pending'`, [ids]);
        await m.query(`DELETE FROM conversations WHERE lead_id = ANY($1::uuid[])`, [ids]);
        await m.query(`DELETE FROM lead_stage_history WHERE lead_id = ANY($1::uuid[])`, [ids]);
        await m.query(`DELETE FROM leads WHERE id = ANY($1::uuid[]) AND tenant_id = $2`, [ids, tenantId]);
      }
      const [{ kept }] = await m.query(
        `SELECT COUNT(*)::int AS kept FROM leads l WHERE l.tenant_id = $1
           AND EXISTS (SELECT 1 FROM lead_stage_history h WHERE h.lead_id = l.id AND h.changed_by = 'importacao')`,
        [tenantId],
      );
      return { deleted: ids.length, kept, ids };
    });
  }

  countByTenant(tenantId: string): Promise<number> {
    return this.leadsRepo.count({ where: { tenantId } });
  }

  async countInboundMessages(conversationId: string): Promise<number> {
    return this.messagesRepo.count({
      where: { conversationId, direction: 'inbound' },
    });
  }

  // true se a IA já mandou exatamente esse texto nesta conversa nas últimas `hours` horas.
  async wasOutboundSentRecently(conversationId: string, content: string, hours = 24): Promise<boolean> {
    const rows = await this.messagesRepo.query(
      `SELECT 1 FROM messages
       WHERE conversation_id = $1 AND direction = 'outbound' AND content = $2
         AND created_at > NOW() - ($3 || ' hours')::interval
       LIMIT 1`,
      [conversationId, content, String(hours)],
    );
    return rows.length > 0;
  }

  // Nomes das mídias já enviadas pela IA nesta conversa (mensagens "[mídia: <nome>] <legenda>").
  async getSentMediaNames(conversationId: string): Promise<Set<string>> {
    const rows = await this.messagesRepo.query(
      `SELECT content FROM messages WHERE conversation_id = $1 AND direction = 'outbound' AND content LIKE '[mídia:%'`,
      [conversationId],
    );
    const names = new Set<string>();
    for (const r of rows) {
      const m = /^\[mídia: ([^\]]+)\]/.exec(r.content ?? '');
      if (m) names.add(m[1]);
    }
    return names;
  }

  async countTodayOutboundMedia(tenantId: string): Promise<number> {
    const result = await this.messagesRepo.query(
      `SELECT COUNT(*) AS cnt
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       JOIN leads l ON l.id = c.lead_id
       WHERE l.tenant_id = $1
         AND m.direction = 'outbound'
         AND m.content LIKE '[mídia:%'
         -- Dia de Brasília como intervalo em UTC (03:00 a 03:00; sem horário de verão), para usar
         -- o índice de created_at. A versão que convertia o fuso de cada linha era a consulta que
         -- mais pesava no banco (roda a cada mídia enviada).
         AND m.created_at >= ((NOW() AT TIME ZONE 'America/Sao_Paulo')::date + time '03:00')
         AND m.created_at <  ((NOW() AT TIME ZONE 'America/Sao_Paulo')::date + 1 + time '03:00')`,
      [tenantId],
    );
    return parseInt(result[0]?.cnt ?? '0', 10);
  }

  // tenantId opcional: quando informado, garante que o lead pertence ao tenant (bloqueia acesso cruzado).
  async findOne(id: string, tenantId?: string): Promise<Lead | null> {
    const where: any = { id };
    if (tenantId) where.tenantId = tenantId;
    return this.leadsRepo.findOne({ where });
  }

  async findByPhones(phones: string[], tenantId: string): Promise<Map<string, string>> {
    if (!phones.length) return new Map();
    // Compara só dígitos — o phone no banco pode ter +, espaços, traços
    // regexp_replace remove tudo que não é dígito para comparar
    const leads = await this.leadsRepo.createQueryBuilder('lead')
      .select(['lead.phone', 'lead.name'])
      .where('lead.tenantId = :tenantId', { tenantId })
      .andWhere(
        `(regexp_replace(lead.phone, '\\D', '', 'g') IN (:...phones)
         OR regexp_replace(lead.phone, '\\D', '', 'g') IN (:...phonesNoPrefix))`,
        {
          phones,
          phonesNoPrefix: phones.map(p => p.startsWith('55') && p.length > 11 ? p.slice(2) : p),
        },
      )
      .getMany();
    // Indexa por dígitos normalizados para facilitar o match
    const result = new Map<string, string>();
    for (const lead of leads) {
      const digits = lead.phone.replace(/\D/g, '');
      result.set(digits, lead.name ?? '');
      if (!digits.startsWith('55')) result.set(`55${digits}`, lead.name ?? '');
      else result.set(digits.slice(2), lead.name ?? '');
    }
    return result;
  }

  // Garante que o lead pertence ao tenant (quando informado). Lança se não pertencer.
  private async assertLeadTenant(leadId: string, tenantId?: string): Promise<void> {
    if (!tenantId) return;
    const exists = await this.leadsRepo.findOne({ where: { id: leadId, tenantId }, select: ['id'] });
    if (!exists) throw new NotFoundException('Lead não encontrado.');
  }

  async getConversationWithMessages(leadId: string, tenantId?: string) {
    await this.assertLeadTenant(leadId, tenantId);
    return this.conversationsRepo.findOne({
      where: { leadId },
      relations: ['messages'],
      order: { messages: { createdAt: 'ASC' } } as any,
    });
  }

  async getHistory(leadId: string, tenantId?: string) {
    await this.assertLeadTenant(leadId, tenantId);
    return this.historyRepo.find({
      where: { leadId },
      order: { createdAt: 'ASC' },
    });
  }

  // Últimas N respostas da IA (mais recente primeiro) — usado pra detectar loop de repetição.
  async getLastAiReplies(conversationId: string, limit: number): Promise<string[]> {
    const msgs = await this.messagesRepo.find({
      where: { conversationId, direction: 'outbound', sender: 'ai' },
      order: { createdAt: 'DESC' },
      take: limit,
    });
    return msgs.map((m) => m.content);
  }

  // Texto das últimas mensagens da cliente (mais antigas primeiro) — usado pela trava de cor
  // das mídias (media-color-guard.util), que precisa saber se ela já disse a cor que quer.
  async getInboundTexts(conversationId: string, limit = 60): Promise<string> {
    const msgs = await this.messagesRepo.find({
      where: { conversationId, direction: 'inbound' },
      order: { createdAt: 'DESC' },
      take: limit,
      select: ['content', 'createdAt'],
    });
    return msgs.reverse().map((m) => m.content ?? '').join('\n');
  }

  // Quando a IA respondeu pela última vez nesta conversa (null se nunca) — usado pela trava
  // de saudação repetida.
  async getLastAiReplyAt(conversationId: string): Promise<Date | null> {
    const msg = await this.messagesRepo.findOne({
      where: { conversationId, direction: 'outbound', sender: 'ai' },
      order: { createdAt: 'DESC' },
    });
    return msg?.createdAt ?? null;
  }

  async toggleAi(leadId: string, enabled: boolean, tenantId?: string): Promise<void> {
    await this.assertLeadTenant(leadId, tenantId);
    const conversation = await this.conversationsRepo.findOne({ where: { leadId } });
    if (conversation) {
      conversation.aiEnabled = enabled;
      await this.conversationsRepo.save(conversation);
      // IA desligada barra o follow-up; ao religar, os jobs do lead são reagendados.
      if (enabled) followupTriggers.emit({ kind: 'ai-enabled', leadId });
    }
  }

  async updateName(leadId: string, name: string, tenantId?: string): Promise<Lead> {
    const where: any = { id: leadId };
    if (tenantId) where.tenantId = tenantId;
    const lead = await this.leadsRepo.findOneOrFail({ where });
    lead.name = name.trim() || null;
    return this.leadsRepo.save(lead);
  }

  async getAiEnabled(leadId: string): Promise<boolean> {
    const conversation = await this.conversationsRepo.findOne({ where: { leadId } });
    return conversation?.aiEnabled ?? true;
  }

  async deleteLead(leadId: string, reason: string, tenantId?: string): Promise<void> {
    const where: any = { id: leadId };
    if (tenantId) where.tenantId = tenantId;
    const lead = await this.leadsRepo.findOne({ where });
    if (!lead) return;

    const conversation = await this.conversationsRepo.findOne({ where: { leadId } });
    let messagesSnapshot: any[] = [];
    if (conversation) {
      messagesSnapshot = await this.messagesRepo.find({
        where: { conversationId: conversation.id },
        order: { createdAt: 'ASC' },
      });
    }
    const historySnapshot = await this.historyRepo.find({ where: { leadId }, order: { createdAt: 'ASC' } });

    await this.deletedLeadsRepo.save({
      originalLeadId: lead.id,
      tenantId: lead.tenantId,
      phone: lead.phone,
      name: lead.name,
      stage: lead.stage,
      deletionReason: reason || 'Sem motivo informado',
      leadSnapshot: {
        lead,
        conversation,
        messages: messagesSnapshot,
        stageHistory: historySnapshot,
      },
    });

    if (conversation) {
      await this.messagesRepo.delete({ conversationId: conversation.id });
      await this.conversationsRepo.delete({ leadId });
    }
    await this.historyRepo.delete({ leadId });
    await this.leadsRepo.delete(leadId);
  }

  async findDeleted(tenantId: string): Promise<DeletedLead[]> {
    return this.deletedLeadsRepo.find({ where: { tenantId }, order: { deletedAt: 'DESC' } });
  }

  async findOneDeleted(id: string, tenantId?: string): Promise<DeletedLead | null> {
    const where: any = { id };
    if (tenantId) where.tenantId = tenantId;
    return this.deletedLeadsRepo.findOne({ where });
  }

  // Exclusão permanente de verdade (LGPD art. 18, VI — direito de eliminação).
  // "Excluir" no Kanban só move pra deleted_leads (lixeira, recuperável); isso
  // aqui apaga a linha do banco e as fotos/áudios que o lead mandou (inbound
  // no R2) sem volta nenhuma. Não mexe no snapshot de outro tenant.
  async purgeDeleted(id: string, tenantId?: string): Promise<boolean> {
    const where: any = { id };
    if (tenantId) where.tenantId = tenantId;
    const record = await this.deletedLeadsRepo.findOne({ where });
    if (!record) return false;

    const messages: any[] = record.leadSnapshot?.messages ?? [];
    const mediaUrls = messages.map(m => m?.mediaUrl).filter((url): url is string => !!url);
    await Promise.all(mediaUrls.map(url => this.mediaService.deleteObjectByUrl(url)));

    await this.deletedLeadsRepo.delete(record.id);
    return true;
  }

  async getDashboard(period: '7' | '30' | '90' | 'all' = 'all', tenantId?: string) {
    // Calcula data de corte
    const now = new Date();
    let since: Date | null = null;
    if (period !== 'all') {
      const days = parseInt(period, 10);
      since = new Date(now.getTime() - days * 86400000);
    }

    // 1. Carrega leads do período (filtrados por createdAt se aplicável) + tenant.
    // Seleciona só as colunas usadas pelo dashboard — evita trafegar ai_context (jsonb pesado).
    const leadsQb = this.leadsRepo
      .createQueryBuilder('lead')
      .select(['lead.id', 'lead.stage', 'lead.labels', 'lead.createdAt']);
    if (tenantId) leadsQb.andWhere('lead.tenantId = :tenantId', { tenantId });
    if (since) leadsQb.andWhere('lead.createdAt >= :since', { since });
    // Clientes antigos importados não são leads do período — inflariam funil e conversão.
    leadsQb.andWhere(`NOT EXISTS (SELECT 1 FROM lead_stage_history h WHERE h.lead_id = lead.id AND h.changed_by = 'importacao')`);
    const leads = await leadsQb.getMany();

    // 2. Funil — contagem por stage
    const stages: LeadStage[] = ['novo_lead', 'lead_frio', 'lead_quente', 'agendado', 'vendas', 'desliza_hair', 'perdido'];
    const byStage: Record<string, number> = {};
    for (const s of stages) byStage[s] = 0;
    for (const lead of leads) {
      if (byStage[lead.stage] !== undefined) byStage[lead.stage]++;
    }

    const total = leads.length;
    const agendadoCount = byStage['agendado'] + byStage['vendas'] + byStage['desliza_hair'];
    const perdidoCount = byStage['perdido'];
    const conversionRate = total > 0 ? +(agendadoCount / total * 100).toFixed(1) : 0;
    const lossRate = total > 0 ? +(perdidoCount / total * 100).toFixed(1) : 0;

    // 3. Qualificados — leads com tag "qualificado"
    let qualifiedCount = 0;
    for (const lead of leads) {
      if ((lead.labels ?? []).includes('qualificado')) qualifiedCount++;
    }
    const qualifiedRate = total > 0 ? +(qualifiedCount / total * 100).toFixed(1) : 0;

    // 4. Tempo médio por stage usando lead_stage_history
    const leadIds = leads.map(l => l.id);
    const histories = leadIds.length > 0
      ? await this.historyRepo.createQueryBuilder('h')
          .select(['h.leadId', 'h.toStage', 'h.createdAt'])
          .where('h.leadId IN (:...ids)', { ids: leadIds })
          .orderBy('h.leadId', 'ASC')
          .addOrderBy('h.createdAt', 'ASC')
          .getMany()
      : [];

    const historyByLead = new Map<string, LeadStageHistory[]>();
    for (const h of histories) {
      const list = historyByLead.get(h.leadId) ?? [];
      list.push(h);
      historyByLead.set(h.leadId, list);
    }

    const stageTimeSum: Record<string, number> = {};
    const stageTimeCount: Record<string, number> = {};
    for (const s of stages) { stageTimeSum[s] = 0; stageTimeCount[s] = 0; }

    for (const lead of leads) {
      const leadHistory = historyByLead.get(lead.id) ?? [];
      if (leadHistory.length === 0) continue;

      for (let i = 0; i < leadHistory.length; i++) {
        const current = leadHistory[i];
        const next = leadHistory[i + 1];
        const enteredAt = current.createdAt.getTime();
        const exitedAt = next ? next.createdAt.getTime() : now.getTime();
        const hours = (exitedAt - enteredAt) / (1000 * 60 * 60);
        const stage = current.toStage;
        if (stageTimeSum[stage] !== undefined) {
          stageTimeSum[stage] += hours;
          stageTimeCount[stage]++;
        }
      }
    }

    const avgTimePerStage: Record<string, string> = {};
    for (const s of stages) {
      if (stageTimeCount[s] === 0) {
        avgTimePerStage[s] = '—';
      } else {
        const avgHours = stageTimeSum[s] / stageTimeCount[s];
        avgTimePerStage[s] = formatDuration(avgHours);
      }
    }

    // 5. Leads esfriando — só novo_lead/lead_frio/lead_quente.
    // agendado, vendas e desliza_hair estão fora desta regra (raias avançadas/finais).
    const coolingThresholds: Record<string, number> = {
      lead_quente: 1,
      lead_frio: 2,
    };

    // Query única dos leads em raias iniciais (cobre seções 5 "esfriando" e 7 "sem resposta").
    // Só as colunas necessárias — sem ai_context.
    const activeStages: LeadStage[] = ['novo_lead', 'lead_frio', 'lead_quente'];
    const activeQb = this.leadsRepo
      .createQueryBuilder('lead')
      .select([
        'lead.id', 'lead.name', 'lead.phone', 'lead.stage',
        'lead.lastMessageAt', 'lead.lastMessageDirection', 'lead.createdAt',
      ])
      .where('lead.stage IN (:...stages)', { stages: activeStages });
    if (tenantId) activeQb.andWhere('lead.tenantId = :tenantId', { tenantId });
    const activeLeads = await activeQb.getMany();

    const coolingLeads = activeLeads
      .filter((lead) => {
        const threshold = coolingThresholds[lead.stage];
        if (!threshold) return false;
        const lastContact = lead.lastMessageAt ?? lead.createdAt;
        const hoursSince = (now.getTime() - new Date(lastContact).getTime()) / (1000 * 60 * 60);
        return hoursSince >= threshold * 24;
      })
      .map((lead) => {
        const lastContact = lead.lastMessageAt ?? lead.createdAt;
        const hoursSince = (now.getTime() - new Date(lastContact).getTime()) / (1000 * 60 * 60);
        return {
          id: lead.id,
          name: lead.name,
          phone: lead.phone,
          stage: lead.stage,
          lastContactAt: lastContact,
          daysSince: Math.floor(hoursSince / 24),
        };
      })
      .sort((a, b) => b.daysSince - a.daysSince);

    // 6. Agendamentos de hoje (timezone São Paulo)
    const todayStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
    const startOfDay = new Date(`${todayStr}T00:00:00-03:00`);
    const endOfDay = new Date(`${todayStr}T23:59:59-03:00`);

    const todayAppointmentsRaw = await this.appointmentsRepo.find({
      where: { startDateTime: Between(startOfDay, endOfDay), ...(tenantId ? { tenantId } : {}) },
      order: { startDateTime: 'ASC' },
    });

    const todayAppointments = todayAppointmentsRaw.map((a) => ({
      id: a.id,
      clientName: a.clientName,
      clientPhone: a.clientPhone,
      service: a.service,
      status: a.status,
      startDateTime: a.startDateTime,
    }));

    // 7. Leads sem resposta — só raias iniciais. agendado, vendas e desliza_hair
    // são raias avançadas/finais e não entram na regra de "sem resposta".
    // Usa os campos denormalizados lastMessageAt/lastMessageDirection (mantidos em saveMessage),
    // computando em memória sobre os leads ativos já carregados — sem N+1 em messages.
    const noReplyThreshold = new Date(now.getTime() - 1 * 60 * 60 * 1000);

    const noReplyLeads = activeLeads
      .filter((lead) => {
        if (lead.lastMessageDirection !== 'outbound') return false;
        if (!lead.lastMessageAt) return false;
        return new Date(lead.lastMessageAt) < noReplyThreshold;
      })
      .map((lead) => {
        const lastSentAt = lead.lastMessageAt;
        const hoursSince = (now.getTime() - new Date(lastSentAt).getTime()) / (1000 * 60 * 60);
        return {
          id: lead.id,
          name: lead.name,
          phone: lead.phone,
          stage: lead.stage,
          lastSentAt,
          hoursSince: Math.floor(hoursSince),
        };
      })
      .sort((a, b) => b.hoursSince - a.hoursSince);

    return {
      period,
      total,
      byStage,
      conversionRate,
      lossRate,
      qualifiedCount,
      qualifiedRate,
      avgTimePerStage,
      coolingLeads,
      todayAppointments,
      noReplyLeads,
    };
  }
}

function formatDuration(hours: number): string {
  if (hours < 1) {
    const mins = Math.round(hours * 60);
    return `${mins}min`;
  }
  if (hours < 24) {
    return `${hours.toFixed(1)}h`;
  }
  const days = Math.floor(hours / 24);
  const remainder = Math.round(hours - days * 24);
  if (remainder === 0) return `${days} ${days === 1 ? 'dia' : 'dias'}`;
  return `${days} ${days === 1 ? 'dia' : 'dias'} ${remainder}h`;
}

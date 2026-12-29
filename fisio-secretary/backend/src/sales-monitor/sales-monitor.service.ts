import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { firstValueFrom } from 'rxjs';
import { LeadsService } from '../leads/leads.service';
import { SalesMonitorReader } from './sales-monitor.reader';
import { BOARD_COLUMNS, BoardColumn, addDays, draftMessage, effectiveColumn, isIsoDate, todayBrt } from './sales-monitor.rules';

const CARD_FIELDS = `k.id, k.tenant_id, k.lead_id, k.lead_name, k.lead_phone, k.col, k.priority, k.reason, k.signals, k.expected_on::text AS expected_on,
  k.follow_up_on::text AS follow_up_on, k.opened_on::text AS opened_on, k.last_signal_on::text AS last_signal_on, k.asked_at, k.sale_date::text AS sale_date,
  k.sale_amount::float AS sale_amount, k.amount_source, k.sale_items, k.sale_proof, k.commission_pct::float AS commission_pct, k.human_edited, k.outcome, k.notes,
  k.updated_at, COALESCE(NULLIF(w.display_name, ''), NULLIF(w.profile_name, ''), 'Cliente sem nome') AS store,
  l.id IS NULL AS lead_deleted, l.avatar_url,
  (k.asked_at IS NOT NULL AND EXISTS (SELECT 1 FROM conversations c JOIN messages m ON m.conversation_id = c.id
     WHERE c.lead_id = k.lead_id AND m.direction = 'inbound' AND m.created_at > k.asked_at AT TIME ZONE 'UTC')) AS replied`;
const FROM = `FROM monitor_cards k JOIN whatsapp_config w ON w.id = k.tenant_id LEFT JOIN leads l ON l.id = k.lead_id`;

@Injectable()
export class SalesMonitorService {
  private readonly logger = new Logger(SalesMonitorService.name);

  constructor(
    private readonly db: DataSource, private readonly http: HttpService, private readonly config: ConfigService,
    private readonly leads: LeadsService, private readonly reader: SalesMonitorReader,
  ) {}

  private present(c: any) { return { ...c, column: effectiveColumn(c, todayBrt()) }; }

  private monthRange(month?: string): [string, string] {
    const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? '') ? month! : todayBrt().slice(0, 7);
    const [y, mm] = m.split('-').map(Number);
    return [`${m}-01`, mm === 12 ? `${y + 1}-01-01` : `${y}-${String(mm + 1).padStart(2, '0')}-01`];
  }

  // Cartões em aberto aparecem sempre; os encerrados, só os do mês escolhido.
  async board(tenantId: string | null, month?: string) {
    const [from, to] = this.monthRange(month);
    const cards = (await this.db.query(
      `SELECT ${CARD_FIELDS} ${FROM}
        WHERE ($1::uuid IS NULL OR k.tenant_id = $1) AND (k.col IN ('vai_acontecer','perguntamos','falta_valor')
           OR (k.col = 'vendida' AND k.sale_date >= $2::date AND k.sale_date < $3::date)
           OR (k.col = 'nao_comprou' AND k.priority = 'alta' AND COALESCE(k.sale_date, k.last_signal_on) >= $2::date AND COALESCE(k.sale_date, k.last_signal_on) < $3::date))
        ORDER BY k.follow_up_on NULLS LAST, k.last_signal_on DESC`, [tenantId, from, to])).map((c: any) => this.present(c));
    const sold = cards.filter((c: any) => c.col === 'vendida');
    const missing = cards.filter((c: any) => c.col === 'falta_valor');
    const sum = (xs: any[], f: (c: any) => number) => Math.round(xs.reduce((a, c) => a + f(c), 0) * 100) / 100;
    const alerts = await this.db.query(
      `SELECT a.id, a.tenant_id, a.kind, a.severity, a.title, a.detail, a.card_id, a.lead_id, a.phone, a.created_at, COALESCE(NULLIF(w.display_name, ''), NULLIF(w.profile_name, ''), 'Cliente sem nome') AS store
         FROM monitor_alerts a JOIN whatsapp_config w ON w.id = a.tenant_id
        WHERE ($1::uuid IS NULL OR a.tenant_id = $1) AND a.cleared_at IS NULL AND a.dismissed_at IS NULL
        ORDER BY (a.severity = 'alta') DESC, a.created_at DESC LIMIT 200`, [tenantId]);
    return {
      today: todayBrt(), month: from.slice(0, 7), cards, alerts,
      totals: {
        toCheck: cards.filter((c: any) => c.column === 'conferir' && c.priority === 'alta').length,
        sales: sold.length, revenue: sum(sold, (c) => c.sale_amount ?? 0),
        commission: sum(sold, (c) => ((c.sale_amount ?? 0) * (c.commission_pct ?? 0)) / 100),
        missing: missing.length, estimate: sum(missing, (c) => c.sale_amount ?? 0),
      },
    };
  }

  // Número do menu: só o que pede ação hoje.
  async pending(): Promise<{ count: number }> {
    const [r] = await this.db.query(
      `SELECT ((SELECT count(*) FROM monitor_cards WHERE col = 'vai_acontecer' AND priority = 'alta' AND follow_up_on <= $1::date)
             + (SELECT count(*) FROM monitor_alerts WHERE severity = 'alta' AND cleared_at IS NULL AND dismissed_at IS NULL))::int AS count`, [todayBrt()]);
    return r;
  }

  async card(id: string) {
    const [c] = await this.db.query(`SELECT ${CARD_FIELDS} ${FROM} WHERE k.id = $1`, [id]);
    if (!c) throw new NotFoundException('Cartão não encontrado');
    const events = await this.db.query(`SELECT kind, text, by_user, created_at FROM monitor_events WHERE card_id = $1 ORDER BY created_at DESC, id LIMIT 100`, [id]);
    let messages = (await this.db.query(
      `SELECT m.id, m.direction, m.sender, m.content, m.message_type, m.media_url, m.created_at AT TIME ZONE 'UTC' AS created_at, f.label
         FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN monitor_files f ON f.message_id = m.id
        WHERE c.lead_id = $1 ORDER BY m.created_at DESC LIMIT 120`, [c.lead_id])).reverse();
    // Contato apagado pela loja: a conversa ainda existe na cópia dos excluídos.
    if (!messages.length && c.lead_deleted) {
      const [d] = await this.db.query(`SELECT lead_snapshot->'messages' AS m FROM deleted_leads WHERE original_lead_id = $1 ORDER BY deleted_at DESC LIMIT 1`, [c.lead_id]);
      messages = (d?.m ?? []).slice(-120).map((m: any) => ({ id: m.id, direction: m.direction, sender: m.sender, content: m.content, message_type: m.messageType, media_url: m.mediaUrl, created_at: m.createdAt, label: null }));
    }
    return { ...this.present(c), events, messages, draft: draftMessage(c.reason, c.lead_name, c.col === 'falta_valor') };
  }

  async move(id: string, to: BoardColumn, user: string, body: { amount?: number; saleDate?: string; items?: string }) {
    if (!BOARD_COLUMNS.includes(to)) throw new BadRequestException('Coluna inválida');
    const today = todayBrt();
    const [c] = await this.db.query(`SELECT k.*, k.sale_date::text AS sale_date, s.commission_pct AS pct FROM monitor_cards k LEFT JOIN monitor_settings s ON s.tenant_id = k.tenant_id WHERE k.id = $1`, [id]);
    if (!c) throw new NotFoundException('Cartão não encontrado');
    const set: Record<string, unknown> = { human_edited: true, priority: 'alta' };
    let text = '';
    if (to === 'vendida' || to === 'falta_valor') {
      const saleDate = body.saleDate ?? c.sale_date ?? today;
      if (!isIsoDate(saleDate) || saleDate > today) throw new BadRequestException('Data da venda inválida');
      const typed = body.amount !== undefined && body.amount !== null;
      const amount = typed ? Number(body.amount) : c.sale_amount == null ? null : Number(c.sale_amount);
      if (typed && (!Number.isFinite(amount) || amount! <= 0 || amount! >= 1_000_000)) throw new BadRequestException('Valor da venda inválido');
      if (to === 'vendida' && !amount) throw new BadRequestException('Informe o valor da venda');
      const changed = typed && amount !== (c.sale_amount == null ? null : Number(c.sale_amount));
      Object.assign(set, {
        col: to, outcome: 'comprou', sale_date: saleDate, sale_amount: amount, commission_pct: c.commission_pct ?? c.pct ?? 10,
        // Confirmar uma estimativa também passa a valer como valor informado por pessoa.
        amount_source: changed || (to === 'vendida' && !['comprovante', 'escrito'].includes(c.amount_source)) ? 'manual' : c.amount_source,
      });
      if (body.items !== undefined) set.sale_items = String(body.items).trim().slice(0, 200) || null;
      text = to === 'vendida' ? `Venda confirmada: R$ ${amount!.toFixed(2).replace('.', ',')}` : 'Marcada como comprou, falta o valor';
    } else if (to === 'nao_comprou') {
      Object.assign(set, { col: to, outcome: 'nao_comprou' }); text = 'Marcada como não comprou';
    } else if (to === 'perguntamos') {
      Object.assign(set, { col: to, asked_at: c.asked_at ?? new Date() }); text = 'Movida para Perguntamos';
    } else {
      Object.assign(set, { col: 'vai_acontecer', outcome: null, follow_up_on: to === 'conferir' ? today : c.follow_up_on && this.iso(c.follow_up_on) > today ? this.iso(c.follow_up_on) : addDays(today, 1) });
      text = to === 'conferir' ? 'Movida para Conferir hoje' : 'Movida para Vai acontecer';
    }
    // "Não comprou" guarda data e prova, para a IA não recriar a mesma venda. Já reabrir zera a
    // venda: senão uma compra nova dessa cliente seria tomada pela antiga e sumiria.
    if (['vai_acontecer', 'conferir', 'perguntamos'].includes(to)) {
      Object.assign(set, { sale_date: null, sale_amount: null, amount_source: null, sale_items: null, sale_proof: '[]', commission_pct: null });
    }
    const keys = Object.keys(set);
    try {
      await this.db.query(`UPDATE monitor_cards SET ${keys.map((k, i) => `"${k}" = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [id, ...keys.map((k) => set[k])]);
    } catch (err: any) {
      if (err?.code === '23505' || err?.driverError?.code === '23505') throw new ConflictException('Essa cliente já tem outro cartão em aberto. Use aquele.');
      throw err;
    }
    await this.event(id, 'moveu', text, user);
    return this.card(id);
  }

  private iso(d: string | Date): string { return typeof d === 'string' ? d.slice(0, 10) : new Intl.DateTimeFormat('en-CA').format(d); }

  async edit(id: string, user: string, body: { notes?: string; followUpOn?: string }) {
    if (body.followUpOn !== undefined) {
      if (!isIsoDate(body.followUpOn) || body.followUpOn < todayBrt()) throw new BadRequestException('Escolha uma data de hoje em diante');
      const r = await this.db.query(`UPDATE monitor_cards SET follow_up_on = $2, col = 'vai_acontecer', updated_at = now() WHERE id = $1 AND col IN ('vai_acontecer','perguntamos') RETURNING id`, [id, body.followUpOn]);
      if (!(r?.[1] ?? 0)) throw new BadRequestException('Só dá para adiar cartão em aberto');
      await this.event(id, 'adiou', `Conferir em ${body.followUpOn.split('-').reverse().join('/')}`, user);
    }
    if (body.notes !== undefined) await this.db.query(`UPDATE monitor_cards SET notes = NULLIF($2, ''), updated_at = now() WHERE id = $1`, [id, String(body.notes).trim().slice(0, 2000)]);
    return this.card(id);
  }

  // Funcionária, fornecedor ou teste: fecha os cartões e a IA para de ler essa conversa.
  async ignore(id: string, user: string) {
    const [c] = await this.db.query(`SELECT tenant_id, lead_id FROM monitor_cards WHERE id = $1`, [id]);
    if (!c) throw new NotFoundException('Cartão não encontrado');
    await this.db.transaction(async (m) => {
      await m.query(`INSERT INTO monitor_leads (lead_id, tenant_id, ignored) VALUES ($1,$2,true) ON CONFLICT (lead_id) DO UPDATE SET ignored = true`, [c.lead_id, c.tenant_id]);
      await m.query(
        `WITH x AS (UPDATE monitor_cards SET col = 'nao_comprou', outcome = 'nao_cliente', priority = 'observar', human_edited = true, updated_at = now() WHERE lead_id = $1 RETURNING id)
         INSERT INTO monitor_events (card_id, kind, text, by_user) SELECT id, 'ignorou', 'Marcada como não é cliente. A IA parou de ler esta conversa.', $2 FROM x`, [c.lead_id, user]);
    });
    return { ok: true };
  }

  // Sai pelo WhatsApp da própria loja, sempre com clique de alguém da equipe.
  async send(id: string, rawText: string, user: string) {
    const text = String(rawText ?? '').trim();
    if (text.length < 5 || text.length > 1500) throw new BadRequestException('A mensagem precisa ter entre 5 e 1500 caracteres');
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }).format(new Date()));
    if (hour < 8 || hour >= 20) throw new BadRequestException('Envio só entre 8h e 20h');
    const [c] = await this.db.query(
      `SELECT k.lead_id, k.lead_phone, k.col, k.asked_at, w.connected, w.instance_token, w.test_only_phone, c.id AS conv_id, l.phone
         FROM monitor_cards k JOIN whatsapp_config w ON w.id = k.tenant_id LEFT JOIN leads l ON l.id = k.lead_id LEFT JOIN conversations c ON c.lead_id = l.id WHERE k.id = $1`, [id]);
    if (!c) throw new NotFoundException('Cartão não encontrado');
    if (!['vai_acontecer', 'perguntamos', 'falta_valor'].includes(c.col)) throw new BadRequestException('Este cartão já está encerrado');
    if (!c.conv_id) throw new BadRequestException('A loja apagou esse contato do CRM');
    if (!c.connected || !c.instance_token) throw new BadRequestException('O WhatsApp da loja está desconectado');
    if (c.test_only_phone && c.test_only_phone.replace(/\D/g, '').slice(-8) !== String(c.phone).replace(/\D/g, '').slice(-8)) throw new BadRequestException('Loja em modo de teste: só envia para o número de teste');

    // Reserva antes de enviar: clique duplo ou duas pessoas ao mesmo tempo mandam uma vez só.
    const claimed = await this.db.query(
      `UPDATE monitor_cards SET asked_at = now(), col = CASE WHEN col = 'falta_valor' THEN col ELSE 'perguntamos' END, updated_at = now()
        WHERE id = $1 AND (asked_at IS NULL OR asked_at < now() - interval '20 hours') RETURNING id`, [id]);
    if (!(claimed?.[1] ?? 0)) throw new ConflictException('Já mandamos mensagem para essa cliente nas últimas 20 horas');
    try {
      await firstValueFrom(this.http.post(`${this.config.get<string>('UAZAPI_BASE_URL') ?? ''}/send/text`, { number: c.phone, text }, { headers: { token: c.instance_token }, timeout: 30_000 }));
    } catch (err: any) {
      this.logger.error(`[MONITOR] Envio falhou (cartão ${id}) [HTTP ${err?.response?.status ?? 'N/A'}]: ${err.message}`);
      if (err?.response) {
        await this.db.query(`UPDATE monitor_cards SET asked_at = $2, col = $3 WHERE id = $1`, [id, c.asked_at, c.col]);
        throw new BadRequestException('O WhatsApp recusou o envio. A mensagem não foi enviada.');
      }
      // Sem resposta do servidor não dá para saber se saiu: não libera reenvio automático.
      await this.event(id, 'enviou', `Envio sem confirmação, confira no WhatsApp: "${text}"`, user);
      throw new BadRequestException('Não tive confirmação do envio. Confira no WhatsApp da loja antes de mandar de novo.');
    }
    await this.event(id, 'enviou', `Mensagem enviada: "${text}"`, user);
    try { await this.leads.saveMessage(c.conv_id, 'outbound', 'operator', text); }
    catch (err: any) { this.logger.error(`[MONITOR] Mensagem enviada mas não salva na conversa (cartão ${id}): ${err.message}`); }
    return this.card(id);
  }

  async dismissAlert(id: string, user: string, knownPhone: boolean) {
    const r = await this.db.query(`UPDATE monitor_alerts SET dismissed_at = now(), dismissed_by = $2 WHERE id = $1 AND dismissed_at IS NULL RETURNING tenant_id, phone`, [id, user]);
    const a = r?.[0]?.[0];
    if (a?.phone && knownPhone) {
      await this.db.query(`UPDATE monitor_settings SET known_phones = known_phones || to_jsonb($2::text), updated_at = now() WHERE tenant_id = $1 AND NOT known_phones ? $2`, [a.tenant_id, a.phone]);
    }
    return { ok: true };
  }

  async clients() {
    return this.db.query(
      `SELECT w.id, COALESCE(NULLIF(w.display_name, ''), NULLIF(w.profile_name, ''), 'Cliente sem nome') AS name, w.connected, w.archived_at IS NOT NULL AS archived,
              COALESCE(s.enabled, false) AS enabled, COALESCE(s.commission_pct, 10)::float AS commission_pct, COALESCE(s.segment, 'cabelo (mega hair)') AS segment,
              s.monitor_from, s.last_run_at, (SELECT count(*)::int FROM leads l WHERE l.tenant_id = w.id) AS leads,
              EXISTS (SELECT 1 FROM leads l JOIN conversations c ON c.lead_id = l.id JOIN messages m ON m.conversation_id = c.id
                 WHERE l.tenant_id = w.id AND l.last_message_at > (now() AT TIME ZONE 'UTC') - interval '30 days' AND m.direction = 'inbound' AND m.media_url IS NOT NULL
                   AND m.created_at > (now() AT TIME ZONE 'UTC') - interval '30 days') AS reads_files,
              (SELECT COALESCE(sum(cost_usd), 0)::float FROM token_usage t WHERE t.tenant_id = w.id AND t.engine = 'sales_monitor' AND t.date >= $1::date) AS cost_month_usd
         FROM whatsapp_config w LEFT JOIN monitor_settings s ON s.tenant_id = w.id
        ORDER BY COALESCE(s.enabled, false) DESC, w.archived_at IS NOT NULL, leads DESC`, [`${todayBrt().slice(0, 7)}-01`]);
  }

  async saveClient(tenantId: string, body: { enabled?: boolean; commissionPct?: number; segment?: string; backfillDays?: number }) {
    const pct = Number(body.commissionPct ?? 10);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) throw new BadRequestException('Porcentagem inválida');
    const segment = String(body.segment ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'cabelo (mega hair)';
    const days = Math.min(30, Math.max(0, Math.trunc(Number(body.backfillDays ?? 0)) || 0));
    if (!(await this.db.query(`SELECT 1 FROM whatsapp_config WHERE id = $1`, [tenantId])).length) throw new NotFoundException('Cliente não encontrado');
    // Ao (re)ligar, a leitura recomeça da data escolhida; mexer só na % não relê nada.
    await this.db.query(
      `INSERT INTO monitor_settings AS s (tenant_id, enabled, commission_pct, segment, monitor_from) VALUES ($1,$2,$3,$4, now() - $5 * interval '1 day')
       ON CONFLICT (tenant_id) DO UPDATE SET enabled = EXCLUDED.enabled, commission_pct = EXCLUDED.commission_pct, segment = EXCLUDED.segment,
         monitor_from = CASE WHEN EXCLUDED.enabled AND NOT s.enabled THEN EXCLUDED.monitor_from ELSE s.monitor_from END, updated_at = now()`,
      [tenantId, body.enabled === true, pct, segment, days]);
    if (body.enabled) void this.reader.run().catch((err) => this.logger.error(`[MONITOR] ${err.message}`));
    return { ok: true };
  }

  private event(cardId: string, kind: string, text: string, user: string): Promise<unknown> {
    return this.db.query(`INSERT INTO monitor_events (card_id, kind, text, by_user) VALUES ($1,$2,$3,$4)`, [cardId, kind, text.slice(0, 1800), user]);
  }
}

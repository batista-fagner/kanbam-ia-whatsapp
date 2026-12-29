import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import { MonitorMessage, SalesMonitorAi } from './sales-monitor.ai';
import { SalesMonitorAlerts } from './sales-monitor.alerts';
import {
  CARD_WINDOW_DAYS, Purchase, Signal, TEAM_SALE_RE, addDays, matchPurchases, newIntent, saleColumn, sameIntent, summarize, todayBrt,
} from './sales-monitor.rules';

const QUIET_MINUTES = 40;   // espera a conversa assentar antes de ler
const MAX_PER_RUN = 150;    // por cliente, a cada rodada
const CONCURRENCY = 5;
const BRT = `interval '3 hours'`;

interface Setting { tenant_id: string; segment: string; commission_pct: string; monitor_from: string }
interface LeadRow { lead_id: string; conv_id: string; name: string | null; phone: string; last: string }

@Injectable()
export class SalesMonitorReader {
  private readonly logger = new Logger(SalesMonitorReader.name);
  private readonly scheduled: boolean;
  private running = false;

  constructor(private readonly db: DataSource, private readonly ai: SalesMonitorAi, private readonly alerts: SalesMonitorAlerts, config: ConfigService) {
    // Banco local de dev é cópia da produção: não lê conversa nem gasta IA sozinho.
    this.scheduled = config.get<string>('DATABASE_SSL') !== 'false';
  }

  @Cron('*/20 * * * *')
  async tick(): Promise<void> { if (this.scheduled) await this.run(); }

  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const settings: Setting[] = await this.db.query(
        `SELECT tenant_id, segment, commission_pct, (monitor_from AT TIME ZONE 'UTC')::text AS monitor_from FROM monitor_settings WHERE enabled`);
      for (const s of settings) {
        try {
          await this.expire(s.tenant_id);
          if (this.ai.available) await this.readTenant(s);
          await this.alerts.check(s.tenant_id);
          await this.db.query(`UPDATE monitor_settings SET last_run_at = now() WHERE tenant_id = $1`, [s.tenant_id]);
        } catch (err: any) { this.logger.error(`[MONITOR] Rodada falhou (tenant ${s.tenant_id}): ${err.message}`); }
      }
    } finally { this.running = false; }
  }

  private async readTenant(s: Setting): Promise<void> {
    // seen_last guarda o last_message_at da última leitura: mudou, tem mensagem nova.
    const leads: LeadRow[] = await this.db.query(
      `SELECT l.id AS lead_id, c.id AS conv_id, l.name, l.phone, l.last_message_at::text AS last
         FROM leads l JOIN conversations c ON c.lead_id = l.id LEFT JOIN monitor_leads ml ON ml.lead_id = l.id
        WHERE l.tenant_id = $1 AND l.last_message_at >= $2::timestamp
          AND l.last_message_at <= (now() AT TIME ZONE 'UTC') - $3 * interval '1 minute'
          AND ml.seen_last IS DISTINCT FROM l.last_message_at AND NOT COALESCE(ml.ignored, false)
          AND COALESCE(ml.next_try_at, '-infinity') <= now()
        ORDER BY l.last_message_at LIMIT ${MAX_PER_RUN}`, [s.tenant_id, s.monitor_from, QUIET_MINUTES]);
    const queue = [...leads];
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      for (let l = queue.shift(); l; l = queue.shift()) await this.readLead(s, l);
    }));
    if (leads.length) this.logger.log(`[MONITOR] ${leads.length} conversa(s) lida(s) (tenant ${s.tenant_id})`);
  }

  private async readLead(s: Setting, l: LeadRow): Promise<void> {
    // Reserva atômica: dois processos nunca leem a mesma conversa ao mesmo tempo.
    const claim = await this.db.query(
      `INSERT INTO monitor_leads (lead_id, tenant_id, claimed_until) VALUES ($1, $2, now() + interval '10 minutes')
       ON CONFLICT (lead_id) DO UPDATE SET claimed_until = now() + interval '10 minutes'
         WHERE monitor_leads.claimed_until IS NULL OR monitor_leads.claimed_until < now()
       RETURNING lead_id, cursor_at::text AS cursor_at, seen_last::text AS seen_last, ignored`, [l.lead_id, s.tenant_id]);
    const row = claim[0];
    if (!row) return;
    try {
      if (row.ignored || row.seen_last === l.last) { await this.db.query(`UPDATE monitor_leads SET claimed_until = NULL WHERE lead_id = $1`, [l.lead_id]); return; }
      const cursor = await this.process(s, l, row.cursor_at);
      await this.db.query(
        `UPDATE monitor_leads SET cursor_at = COALESCE($2::timestamp, cursor_at), seen_last = $3::timestamp, claimed_until = NULL, attempts = 0, next_try_at = NULL, last_error = NULL WHERE lead_id = $1`,
        [l.lead_id, cursor, l.last]);
    } catch (err: any) {
      this.logger.warn(`[MONITOR] Leitura falhou (lead ${l.lead_id}): ${err.message}`);
      await this.db.query(
        `UPDATE monitor_leads SET claimed_until = NULL, attempts = attempts + 1, last_error = $2,
                next_try_at = now() + LEAST(20 * (attempts + 1), 360) * interval '1 minute' WHERE lead_id = $1`, [l.lead_id, String(err.message).slice(0, 300)]);
    }
  }

  // Lê o que chegou desde a última vez e devolve o novo cursor. Nada é gravado antes de toda
  // a IA responder: se algo falhar no meio, a próxima tentativa recomeça limpa.
  private async process(s: Setting, l: LeadRow, cursor: string | null): Promise<string | null> {
    const rows: any[] = (await this.db.query(
      `SELECT * FROM (SELECT m.id, m.created_at, m.created_at::text AS raw, to_char(m.created_at - ${BRT}, 'YYYY-MM-DD HH24:MI') AS h, m.sender, m.direction,
              m.content, m.media_url, m.message_type, f.label, (m.created_at > COALESCE($2::timestamp, '-infinity') AND m.created_at >= $3::timestamp) AS fresh
         FROM messages m LEFT JOIN monitor_files f ON f.message_id = m.id
        WHERE m.conversation_id = $1 ORDER BY m.created_at DESC, m.id DESC LIMIT 900) t ORDER BY created_at, id`, [l.conv_id, cursor, s.monitor_from]));
    const fresh = rows.filter((r) => r.fresh);
    if (!fresh.length) return null;

    let newReceipt = false;
    for (const r of fresh) {
      if (r.direction !== 'inbound' || !r.media_url || !['image', 'document'].includes(r.message_type) || r.label) continue;
      const f = await this.ai.readFile(s.tenant_id, r.media_url);
      if (!f) continue;
      r.label = f.label;
      await this.db.query(`INSERT INTO monitor_files (message_id, tenant_id, label, is_receipt) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [r.id, s.tenant_id, f.label, f.isReceipt]);
    }
    // O rótulo pode vir de uma tentativa anterior que falhou depois: olha o texto, não a variável.
    newReceipt = fresh.some((r) => r.label?.startsWith('[COMPROVANTE'));

    const msgs: MonitorMessage[] = rows.map((r) => ({
      id: r.id, h: r.h, url: r.media_url, type: r.message_type,
      who: r.direction === 'inbound' ? 'cliente' : r.sender === 'ai' ? 'ai' : 'equipe',
      text: `${r.label ? `${r.label} ` : ''}${r.content ?? ''}`,
    }));
    const freshIds = new Set<string>(fresh.map((r) => r.id));
    const days = [...new Set(fresh.filter((r) => r.direction === 'inbound').map((r) => r.h.slice(0, 10) as string))].sort();

    const read: { day: string; signals: Signal[]; saysBought: { trecho: string; h: string }[] }[] = [];
    for (const day of days) read.push({ day, ...(await this.ai.readDay(s.tenant_id, s.segment, msgs, day, freshIds)) });

    const teamHint = fresh.some((r) => r.direction === 'outbound' && r.sender !== 'ai' && TEAM_SALE_RE.test(r.content ?? ''));
    let purchases: Purchase[] = [];
    if (newReceipt || teamHint || read.some((r) => r.saysBought.length)) {
      const r = await this.ai.readPurchases(s.tenant_id, s.segment, msgs);
      const from = (await this.db.query(`SELECT to_char($1::timestamp - ${BRT}, 'YYYY-MM-DD') AS d`, [s.monitor_from]))[0].d;
      purchases = r.purchases.filter((p) => p.data >= from).sort((a, b) => a.data.localeCompare(b.data));
      // Conversa interna (dona, vendedora, parceiro repassando comprovante): não gera cartão.
      if (r.kind === 'interno') return fresh.at(-1).raw;
    }

    await this.db.transaction(async (m) => {
      await m.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [l.lead_id]);
      if ((await m.query(`SELECT 1 FROM monitor_leads WHERE lead_id = $1 AND ignored`, [l.lead_id])).length) return;
      const matches = matchPurchases(purchases, await m.query(
        `SELECT id, col, sale_date::text AS sale_date, sale_proof, human_edited FROM monitor_cards WHERE lead_id = $1 AND sale_date IS NOT NULL ORDER BY sale_date`, [l.lead_id]));
      const pending = purchases.map((p, i) => ({ p, match: matches[i] as any }));
      for (const r of read) {
        if (r.signals.length) await this.applySignals(m, s, l, r.day, r.signals);
        while (pending.length && pending[0].p.data <= r.day) { const x = pending.shift()!; await this.applyPurchase(m, s, l, x.p, x.match); }
        if (r.saysBought.length && !purchases.length) await this.flagUnproven(m, l, r.day, r.saysBought[0].trecho);
      }
      for (const x of pending) await this.applyPurchase(m, s, l, x.p, x.match);
    });
    return fresh.at(-1).raw;
  }

  private async applySignals(m: EntityManager, s: Setting, l: LeadRow, day: string, signals: Signal[]): Promise<void> {
    const open = (await m.query(
      `SELECT id, col, signals, asked_at IS NOT NULL AS asked, to_char(asked_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') AS asked_h, last_signal_on::text AS last, priority
         FROM monitor_cards WHERE lead_id = $1 AND col IN ('vai_acontecer','perguntamos') FOR UPDATE`, [l.lead_id]))[0];
    if (open && !sameIntent(open.last, day)) {
      await m.query(`UPDATE monitor_cards SET col = 'nao_comprou', outcome = 'sem_novidade', updated_at = now() WHERE id = $1`, [open.id]);
      await this.event(m, open.id, 'fechou', 'Fechado: passou o prazo sem novidade e a cliente voltou com um novo interesse.');
    } else if (open) {
      const known = new Set(open.signals.map((x: Signal) => `${x.messageId}|${x.motivo}`));
      const add = signals.filter((x) => !known.has(`${x.messageId}|${x.motivo}`));
      if (!add.length) return;
      const merged = [...open.signals, ...add].slice(-20);
      const sum = summarize(merged);
      // Depois que perguntamos, só uma promessa nova devolve o cartão para a espera.
      const back = open.col === 'perguntamos' && add.some((x) => x.h > (open.asked_h ?? '') && ['agendou', 'promete_data', 'reservar', 'pediu_pagamento'].includes(x.motivo));
      await m.query(
        `UPDATE monitor_cards SET signals = $2::jsonb, reason = $3, priority = $4, expected_on = $5, follow_up_on = $6, last_signal_on = $7,
                col = $8, lead_name = COALESCE($9, lead_name), updated_at = now() WHERE id = $1`,
        [open.id, JSON.stringify(merged), sum.reason, open.priority === 'alta' ? 'alta' : sum.priority, sum.expectedOn, sum.followUpOn, day, back ? 'vai_acontecer' : open.col, l.name]);
      await this.event(m, open.id, 'sinal', `Novo sinal da cliente: "${add.at(-1)!.trecho}"`);
      return;
    }
    const sales = await m.query(`SELECT sale_date::text AS d FROM monitor_cards WHERE lead_id = $1 AND col IN ('vendida','falta_valor')`, [l.lead_id]);
    signals = newIntent(signals, day, sales.map((x: { d: string }) => x.d));
    if (!signals.length) return;
    const sum = summarize(signals);
    const [c] = await m.query(
      `INSERT INTO monitor_cards (tenant_id, lead_id, lead_name, lead_phone, priority, reason, signals, expected_on, follow_up_on, opened_on, last_signal_on)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$10) RETURNING id`,
      [s.tenant_id, l.lead_id, l.name, l.phone, sum.priority, sum.reason, JSON.stringify(signals), sum.expectedOn, sum.followUpOn, day]);
    await this.event(m, c.id, 'abriu', `Cartão aberto pela IA: "${signals.at(-1)!.trecho}"`);
  }

  private async applyPurchase(m: EntityManager, s: Setting, l: LeadRow, p: Purchase, match: { id: string; col: string; human_edited: boolean } | null): Promise<void> {
    const proof = JSON.stringify(p.prova);
    if (match) {
      // Já registrada. O que uma pessoa corrigiu a IA não mexe.
      if (match.human_edited) return;
      if (p.cancelada) {
        if (match.col === 'nao_comprou') return;
        await m.query(`UPDATE monitor_cards SET col = 'nao_comprou', outcome = 'cancelada', updated_at = now() WHERE id = $1`, [match.id]);
        await this.event(m, match.id, 'cancelou', `Compra cancelada ou devolvida: "${p.prova.at(-1)!.trecho}"`);
      } else if (match.col === 'falta_valor' && saleColumn(p) === 'vendida') {
        await m.query(
          `UPDATE monitor_cards SET col = 'vendida', sale_amount = $2, amount_source = $3, sale_items = COALESCE(NULLIF($4,''), sale_items), sale_proof = $5::jsonb, commission_pct = $6, updated_at = now() WHERE id = $1`,
          [match.id, p.valor, p.origem, p.itens, proof, s.commission_pct]);
        await this.event(m, match.id, 'venda', 'A IA achou o valor na conversa e confirmou a venda.');
      }
      return;
    }
    if (p.cancelada) return;
    const col = saleColumn(p);
    const text = col === 'vendida' ? `Venda encontrada na conversa: "${p.prova[0].trecho}"` : `A cliente comprou, mas falta confirmar o valor: "${p.prova[0].trecho}"`;
    const open = (await m.query(
      `SELECT id FROM monitor_cards WHERE lead_id = $1 AND col IN ('vai_acontecer','perguntamos') AND opened_on <= $2 AND last_signal_on >= $3 FOR UPDATE`,
      [l.lead_id, p.data, addDays(p.data, -CARD_WINDOW_DAYS)]))[0];
    let id = open?.id;
    if (!id) {
      [{ id }] = await m.query(
        `INSERT INTO monitor_cards (tenant_id, lead_id, lead_name, lead_phone, reason, col, opened_on, last_signal_on) VALUES ($1,$2,$3,$4,'comprou',$5,$6,$6) RETURNING id`,
        [s.tenant_id, l.lead_id, l.name, l.phone, col, p.data]);
    }
    await m.query(
      `UPDATE monitor_cards SET col = $2, priority = 'alta', outcome = 'comprou', sale_date = $3, sale_amount = $4, amount_source = $5, sale_items = NULLIF($6,''), sale_proof = $7::jsonb,
              commission_pct = $8, updated_at = now() WHERE id = $1`,
      [id, col, p.data, p.valor, p.origem, p.itens, proof, s.commission_pct]);
    await this.event(m, id, 'venda', text);
  }

  // Disse que comprou, mas a leitura completa não achou prova: alguém da equipe olha hoje.
  private async flagUnproven(m: EntityManager, l: LeadRow, day: string, trecho: string): Promise<void> {
    const rows = await m.query(
      `UPDATE monitor_cards SET follow_up_on = $2, priority = 'alta', updated_at = now() WHERE lead_id = $1 AND col IN ('vai_acontecer','perguntamos') RETURNING id`, [l.lead_id, day]);
    const id = rows?.[0]?.[0]?.id ?? rows?.[0]?.id;
    if (id) await this.event(m, id, 'conferir', `A cliente parece ter comprado, mas a IA não achou prova: "${trecho}"`);
  }

  private async expire(tenantId: string): Promise<void> {
    await this.db.query(
      `WITH x AS (
         UPDATE monitor_cards SET col = 'nao_comprou', outcome = 'sem_novidade', updated_at = now()
          WHERE tenant_id = $1 AND col IN ('vai_acontecer','perguntamos')
            AND GREATEST(last_signal_on, follow_up_on, (asked_at AT TIME ZONE 'America/Sao_Paulo')::date) < $2::date - ${CARD_WINDOW_DAYS} RETURNING id)
       INSERT INTO monitor_events (card_id, kind, text) SELECT id, 'fechou', 'Fechado sozinho: ${CARD_WINDOW_DAYS} dias sem novidade.' FROM x`, [tenantId, todayBrt()]);
  }

  private event(m: EntityManager, cardId: string, kind: string, text: string): Promise<unknown> {
    return m.query(`INSERT INTO monitor_events (card_id, kind, text) VALUES ($1,$2,$3)`, [cardId, kind, text.slice(0, 500)]);
  }
}

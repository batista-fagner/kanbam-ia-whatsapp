import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { isClosing, outsidePhones } from './sales-monitor.rules';

interface AlertInput { key: string; severity: 'alta' | 'media'; title: string; detail?: string; leadId?: string | null; cardId?: string | null; phone?: string }

const maskTail = (p: string) => `final ${p.slice(-4)}`;

// Avisos de que a gente pode estar perdendo venda de vista. Dois tipos:
// - de situação (WhatsApp caiu, movimento caiu, cliente esperando): some quando a situação passa;
// - de acontecimento (outro número, conversa apagada): fica até alguém marcar como visto.
@Injectable()
export class SalesMonitorAlerts {
  constructor(private readonly db: DataSource) {}

  async check(tenantId: string): Promise<void> {
    const [cfg] = await this.db.query(
      `SELECT w.connected, w.phone, w.notification_phone, w.billing_phone, s.known_phones, (s.monitor_from AT TIME ZONE 'UTC')::text AS monitor_from,
              (COALESCE(s.phones_scanned_at, s.monitor_from) AT TIME ZONE 'UTC')::text AS scanned
         FROM whatsapp_config w JOIN monitor_settings s ON s.tenant_id = w.id WHERE w.id = $1`, [tenantId]);
    if (!cfg) return;

    await this.sync(tenantId, 'desconectado', cfg.connected ? [] : [{
      key: `desconectado:${tenantId}`, severity: 'alta', title: 'WhatsApp desconectado', detail: 'Nenhuma mensagem chega ao CRM. Venda feita agora não aparece aqui até reconectar.',
    }]);

    // Últimas 24h contra o mesmo período de 7 e 14 dias atrás (mesmo dia da semana).
    const [v] = await this.db.query(
      `SELECT count(*) FILTER (WHERE m.created_at > u.n - interval '1 day')::int AS hoje,
              count(*) FILTER (WHERE m.created_at BETWEEN u.n - interval '8 days' AND u.n - interval '7 days')::int AS w1,
              count(*) FILTER (WHERE m.created_at BETWEEN u.n - interval '15 days' AND u.n - interval '14 days')::int AS w2
         FROM (SELECT now() AT TIME ZONE 'UTC' AS n) u
         JOIN messages m ON m.created_at > u.n - interval '15 days' AND m.direction = 'inbound'
         JOIN conversations c ON c.id = m.conversation_id JOIN leads l ON l.id = c.lead_id AND l.tenant_id = $1`, [tenantId]);
    const usual = Math.round((v.w1 + v.w2) / 2);
    await this.sync(tenantId, 'queda', cfg.connected && v.w1 >= 20 && v.w2 >= 20 && v.hoje < usual * 0.35 ? [{
      key: `queda:${tenantId}`, severity: 'alta', title: 'Queda forte de mensagens',
      detail: `${v.hoje} mensagens de clientes nas últimas 24h; no mesmo dia das semanas anteriores foram cerca de ${usual}. Pode ser feriado, anúncio parado ou conversa indo para outro número.`,
    }] : []);

    const waiting: any[] = await this.db.query(
      `SELECT k.id, k.lead_id, k.lead_name, l.last_message_at::text AS last, floor(extract(epoch FROM (now() AT TIME ZONE 'UTC') - l.last_message_at) / 3600)::int AS horas,
              (SELECT m.content FROM conversations c JOIN messages m ON m.conversation_id = c.id WHERE c.lead_id = l.id ORDER BY m.created_at DESC LIMIT 1) AS ultima
         FROM monitor_cards k JOIN leads l ON l.id = k.lead_id
        WHERE k.tenant_id = $1 AND k.col IN ('vai_acontecer','perguntamos') AND k.priority = 'alta' AND l.last_message_direction = 'inbound'
          AND l.last_message_at BETWEEN (now() AT TIME ZONE 'UTC') - interval '3 days' AND (now() AT TIME ZONE 'UTC') - interval '2 hours'
          AND EXISTS (SELECT 1 FROM jsonb_array_elements(k.signals) x WHERE (x->>'h') >= to_char(l.last_message_at - interval '3 hours' - interval '1 day', 'YYYY-MM-DD HH24:MI'))`, [tenantId]);
    // Só abre em horário comercial: mensagem de madrugada sem resposta é normal.
    const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }).format(new Date()));
    if (hour >= 9 && hour < 20) {
      await this.sync(tenantId, 'sem_resposta', waiting.filter((w) => !isClosing(w.ultima ?? '')).map((w) => ({
        key: `sem_resposta:${w.id}:${w.last}`, severity: 'media' as const, leadId: w.lead_id, cardId: w.id,
        title: `${w.lead_name?.trim() || 'Uma cliente'} está pronta e sem resposta`, detail: `A última mensagem é da cliente e ninguém respondeu há ${w.horas}h: "${String(w.ultima ?? '').replace(/\s+/g, ' ').slice(0, 100)}"`,
      })));
    }

    const [f] = await this.db.query(`SELECT count(*)::int AS n FROM monitor_leads WHERE tenant_id = $1 AND attempts >= 3`, [tenantId]);
    await this.sync(tenantId, 'leitura', f.n ? [{
      key: `leitura:${tenantId}`, severity: 'media', title: 'A IA não está conseguindo ler conversas', detail: `${f.n} conversa(s) com 3 ou mais tentativas. O sistema continua tentando sozinho.`,
    }] : []);

    await this.scanPhones(tenantId, cfg);

    const deleted: any[] = await this.db.query(
      `SELECT d.id, d.original_lead_id, d.name, d.deletion_reason, k.id AS card_id FROM deleted_leads d
         LEFT JOIN LATERAL (SELECT id FROM monitor_cards WHERE lead_id = d.original_lead_id ORDER BY created_at DESC LIMIT 1) k ON true
        WHERE d.tenant_id = $1 AND d.deleted_at >= $2::timestamp`, [tenantId, cfg.monitor_from]);
    for (const d of deleted) {
      await this.open(tenantId, 'apagado', {
        key: `apagado:${d.id}`, severity: d.card_id ? 'alta' : 'media', leadId: d.original_lead_id, cardId: d.card_id,
        title: `Conversa apagada: ${d.name?.trim() || 'cliente sem nome'}`,
        detail: `${d.card_id ? 'Essa cliente tinha cartão aqui. ' : ''}Motivo informado: ${String(d.deletion_reason).slice(0, 120)}. A cópia fica em Leads Excluídos.`,
      });
    }
  }

  private async scanPhones(tenantId: string, cfg: any): Promise<void> {
    const rows: any[] = await this.db.query(
      `SELECT m.content, m.created_at::text AS raw, l.id AS lead_id, l.name, l.phone FROM messages m
         JOIN conversations c ON c.id = m.conversation_id JOIN leads l ON l.id = c.lead_id LEFT JOIN monitor_leads ml ON ml.lead_id = l.id
        WHERE l.tenant_id = $1 AND m.direction = 'outbound' AND m.sender <> 'ai' AND m.created_at > $2::timestamp
          AND m.content ~ '[0-9]{4}[-. ]?[0-9]{4}' AND NOT COALESCE(ml.ignored, false)
        ORDER BY m.created_at LIMIT 2000`, [tenantId, cfg.scanned]);
    const base = [cfg.phone, cfg.notification_phone, cfg.billing_phone, ...(cfg.known_phones ?? [])];
    for (const r of rows) {
      for (const p of outsidePhones(r.content, [...base, r.phone])) {
        await this.open(tenantId, 'outro_numero', {
          key: `outro_numero:${tenantId}:${p}`, severity: 'alta', leadId: r.lead_id, phone: p,
          title: `A loja passou outro número (${maskTail(p)})`,
          detail: `Para ${r.name?.trim() || 'uma cliente'}: "${String(r.content).replace(/\s+/g, ' ').slice(0, 160)}"`,
        });
      }
    }
    if (rows.length) await this.db.query(`UPDATE monitor_settings SET phones_scanned_at = $2::timestamp AT TIME ZONE 'UTC' WHERE tenant_id = $1`, [tenantId, rows.at(-1).raw]);
  }

  private async sync(tenantId: string, kind: string, active: AlertInput[]): Promise<void> {
    for (const a of active) await this.open(tenantId, kind, a);
    await this.db.query(
      `UPDATE monitor_alerts SET cleared_at = now() WHERE tenant_id = $1 AND kind = $2 AND cleared_at IS NULL AND NOT (dedupe_key = ANY($3::text[]))`,
      [tenantId, kind, active.map((a) => a.key)]);
  }

  private open(tenantId: string, kind: string, a: AlertInput): Promise<unknown> {
    return this.db.query(
      `INSERT INTO monitor_alerts (tenant_id, kind, severity, title, detail, lead_id, card_id, phone, dedupe_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (dedupe_key) WHERE cleared_at IS NULL DO UPDATE SET detail = EXCLUDED.detail`,
      [tenantId, kind, a.severity, a.title, a.detail ?? null, a.leadId ?? null, a.cardId ?? null, a.phone ?? null, a.key]);
  }
}


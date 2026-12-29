import { MigrationInterface, QueryRunner } from 'typeorm';

// Kanban interno "Sinais de compra" (parceria fixo + 10%). Os cartões guardam cópia do nome,
// telefone e das frases de prova: se a loja apagar o contato no CRM, o registro continua aqui
// (por isso lead_id não tem FK).
export class CreateSalesMonitor1789800000000 implements MigrationInterface {
  name = 'CreateSalesMonitor1789800000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS "monitor_settings" (
      "tenant_id" uuid PRIMARY KEY REFERENCES "whatsapp_config"("id") ON DELETE CASCADE,
      "enabled" boolean NOT NULL DEFAULT false,
      "commission_pct" numeric(5,2) NOT NULL DEFAULT 10,
      "segment" varchar(80) NOT NULL DEFAULT 'cabelo (mega hair)',
      "known_phones" jsonb NOT NULL DEFAULT '[]'::jsonb,
      "monitor_from" TIMESTAMPTZ NOT NULL DEFAULT now(),
      "phones_scanned_at" TIMESTAMPTZ,
      "last_run_at" TIMESTAMPTZ,
      "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
      "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    // Até onde cada conversa já foi lida. seen_last = leads.last_message_at visto na leitura.
    await q.query(`CREATE TABLE IF NOT EXISTS "monitor_leads" (
      "lead_id" uuid PRIMARY KEY,
      "tenant_id" uuid NOT NULL REFERENCES "whatsapp_config"("id") ON DELETE CASCADE,
      "cursor_at" TIMESTAMP,
      "seen_last" TIMESTAMP,
      "ignored" boolean NOT NULL DEFAULT false,
      "claimed_until" TIMESTAMPTZ,
      "attempts" integer NOT NULL DEFAULT 0,
      "next_try_at" TIMESTAMPTZ,
      "last_error" text
    )`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_monitor_leads_tenant" ON "monitor_leads" ("tenant_id")`);
    await q.query(`CREATE TABLE IF NOT EXISTS "monitor_files" (
      "message_id" uuid PRIMARY KEY,
      "tenant_id" uuid NOT NULL REFERENCES "whatsapp_config"("id") ON DELETE CASCADE,
      "label" text NOT NULL,
      "is_receipt" boolean NOT NULL DEFAULT false,
      "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    await q.query(`CREATE TABLE IF NOT EXISTS "monitor_cards" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "tenant_id" uuid NOT NULL REFERENCES "whatsapp_config"("id") ON DELETE CASCADE,
      "lead_id" uuid NOT NULL,
      "lead_name" varchar,
      "lead_phone" varchar NOT NULL,
      "col" varchar(20) NOT NULL DEFAULT 'vai_acontecer',
      "priority" varchar(10) NOT NULL DEFAULT 'alta',
      "reason" varchar(20) NOT NULL,
      "signals" jsonb NOT NULL DEFAULT '[]'::jsonb,
      "expected_on" date,
      "follow_up_on" date,
      "opened_on" date NOT NULL,
      "last_signal_on" date NOT NULL,
      "asked_at" TIMESTAMPTZ,
      "sale_date" date,
      "sale_amount" numeric(12,2),
      "amount_source" varchar(12),
      "sale_items" text,
      "sale_proof" jsonb NOT NULL DEFAULT '[]'::jsonb,
      "commission_pct" numeric(5,2),
      "human_edited" boolean NOT NULL DEFAULT false,
      "outcome" varchar(20),
      "notes" text,
      "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
      "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    // Um cartão em aberto por pessoa: motivos novos atualizam o mesmo cartão.
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_monitor_cards_open" ON "monitor_cards" ("lead_id") WHERE "col" IN ('vai_acontecer','perguntamos')`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_monitor_cards_tenant_col" ON "monitor_cards" ("tenant_id", "col")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_monitor_cards_lead" ON "monitor_cards" ("lead_id")`);
    await q.query(`CREATE TABLE IF NOT EXISTS "monitor_events" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "card_id" uuid NOT NULL REFERENCES "monitor_cards"("id") ON DELETE CASCADE,
      "kind" varchar(20) NOT NULL,
      "text" text NOT NULL,
      "by_user" varchar,
      "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_monitor_events_card" ON "monitor_events" ("card_id", "created_at")`);
    await q.query(`CREATE TABLE IF NOT EXISTS "monitor_alerts" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "tenant_id" uuid NOT NULL REFERENCES "whatsapp_config"("id") ON DELETE CASCADE,
      "kind" varchar(20) NOT NULL,
      "severity" varchar(10) NOT NULL DEFAULT 'media',
      "title" text NOT NULL,
      "detail" text,
      "lead_id" uuid,
      "card_id" uuid,
      "phone" varchar,
      "dedupe_key" varchar NOT NULL,
      "dismissed_at" TIMESTAMPTZ,
      "dismissed_by" varchar,
      "cleared_at" TIMESTAMPTZ,
      "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_monitor_alerts_active" ON "monitor_alerts" ("dedupe_key") WHERE "cleared_at" IS NULL`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_monitor_alerts_tenant" ON "monitor_alerts" ("tenant_id", "created_at")`);
    // API pública do Supabase fechada (mesma regra de todas as tabelas).
    for (const t of ['settings', 'leads', 'files', 'cards', 'events', 'alerts']) {
      await q.query(`ALTER TABLE "monitor_${t}" ENABLE ROW LEVEL SECURITY`);
    }
  }

  async down(q: QueryRunner): Promise<void> {
    for (const t of ['alerts', 'events', 'cards', 'files', 'leads', 'settings']) await q.query(`DROP TABLE IF EXISTS "monitor_${t}"`);
  }
}

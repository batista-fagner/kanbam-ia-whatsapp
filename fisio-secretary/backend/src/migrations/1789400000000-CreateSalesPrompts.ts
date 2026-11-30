import { MigrationInterface, QueryRunner } from 'typeorm';

// Tela "Prompt de Vendas" em cards (piloto DALU). Tabela própria para não engordar o
// GET /instance/config com o backup do prompt.
export class CreateSalesPrompts1789400000000 implements MigrationInterface {
  name = 'CreateSalesPrompts1789400000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE IF NOT EXISTS "sales_prompts" (
      "tenant_id" uuid NOT NULL,
      "sections" jsonb NOT NULL DEFAULT '{}'::jsonb,
      "locked_content" text NOT NULL DEFAULT '',
      "active" boolean NOT NULL DEFAULT false,
      "activated_at" TIMESTAMP,
      "backup_prompt" text,
      "created_at" TIMESTAMP NOT NULL DEFAULT now(),
      "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
      CONSTRAINT "PK_sales_prompts_tenant" PRIMARY KEY ("tenant_id"),
      CONSTRAINT "FK_sales_prompts_tenant" FOREIGN KEY ("tenant_id") REFERENCES "whatsapp_config"("id") ON DELETE CASCADE
    )`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "sales_prompts"`);
  }
}

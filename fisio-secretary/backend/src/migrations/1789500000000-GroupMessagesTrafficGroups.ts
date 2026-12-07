import { MigrationInterface, QueryRunner } from 'typeorm';

// group_messages passa a guardar também os grupos de tráfego pago / marketing (cliente que
// não usa a IA e, por isso, não tem whatsapp_config → tenant_id vazio). group_kind separa
// 'projeto' (grupo "Projeto <cliente>"), 'privado' (conversa 1:1 no número da empresa) e
// 'trafego' (grupo com "Tráfego pago" ou "Marketing" no nome). group_name = nome do grupo
// no WhatsApp no momento da mensagem.
export class GroupMessagesTrafficGroups1789500000000 implements MigrationInterface {
  name = 'GroupMessagesTrafficGroups1789500000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "group_messages" ALTER COLUMN "tenant_id" DROP NOT NULL`);
    await q.query(`ALTER TABLE "group_messages" ADD COLUMN IF NOT EXISTS "group_name" character varying`);
    await q.query(`ALTER TABLE "group_messages" ADD COLUMN IF NOT EXISTS "group_kind" character varying NOT NULL DEFAULT 'projeto'`);
    await q.query(`UPDATE "group_messages" SET "group_kind" = 'privado' WHERE "group_jid" NOT LIKE '%@g.us'`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DELETE FROM "group_messages" WHERE "tenant_id" IS NULL`);
    await q.query(`ALTER TABLE "group_messages" DROP COLUMN IF EXISTS "group_kind"`);
    await q.query(`ALTER TABLE "group_messages" DROP COLUMN IF EXISTS "group_name"`);
    await q.query(`ALTER TABLE "group_messages" ALTER COLUMN "tenant_id" SET NOT NULL`);
  }
}

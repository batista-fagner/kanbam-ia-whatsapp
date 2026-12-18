import { MigrationInterface, QueryRunner } from 'typeorm';

// Número que recebe o aviso quando a cliente pede produto que não é cabelo natural
// (sintético etc.) — S&A Cabelos Naturais. Vazio = o aviso cai no número de notificação normal.
export class AddNonNaturalNotificationPhone1789700000000 implements MigrationInterface {
  name = 'AddNonNaturalNotificationPhone1789700000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "whatsapp_config" ADD COLUMN IF NOT EXISTS "non_natural_notification_phone" character varying`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "whatsapp_config" DROP COLUMN IF EXISTS "non_natural_notification_phone"`);
  }
}

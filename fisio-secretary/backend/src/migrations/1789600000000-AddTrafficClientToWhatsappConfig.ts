import { MigrationInterface, QueryRunner } from 'typeorm';

// Marca o cliente de tráfego pago (serviço de gestão, sem uso da IA). Muda só a cobrança:
// o lembrete de PIX chega no dia do vencimento (não 2 dias antes) e o link de cartão
// mensal usa o nome "Gestão de Tráfego Pago".
export class AddTrafficClientToWhatsappConfig1789600000000 implements MigrationInterface {
  name = 'AddTrafficClientToWhatsappConfig1789600000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "whatsapp_config" ADD COLUMN IF NOT EXISTS "traffic_client" boolean NOT NULL DEFAULT false`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "whatsapp_config" DROP COLUMN IF EXISTS "traffic_client"`);
  }
}

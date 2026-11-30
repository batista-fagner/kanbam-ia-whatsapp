import { MigrationInterface, QueryRunner } from 'typeorm';

// Índice em messages.created_at. Sem ele, toda consulta "mensagens do dia" (Monitoramento,
// relatórios) lia as ~560 mil linhas da tabela. Com a tela de Monitoramento atualizando a
// cada 8s, isso esgotou o banco Nano em 30/11/2026 e a IA parou de responder.
// Em produção o índice já foi criado à mão com CREATE INDEX CONCURRENTLY (30/11/2026), então
// aqui o IF NOT EXISTS não faz nada. Sem CONCURRENTLY porque o migration:run roda tudo numa
// transação só (e um `transaction = false` faria o deploy falhar).
export class AddMessagesCreatedAtIndex1789300000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_messages_created_at" ON "messages" ("created_at")`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "IDX_messages_created_at"`);
  }
}

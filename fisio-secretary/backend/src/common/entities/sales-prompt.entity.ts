import { Column, CreateDateColumn, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

// Tela "Prompt de Vendas" (piloto DALU): o prompt dividido em cards. Os cards são só rascunho
// — a IA continua lendo whatsapp_config.custom_prompt_megahair. Só ao "Ativar" o texto montado
// dos cards é gravado lá, e o prompt anterior vai para backup_prompt (botão "Voltar").
@Entity('sales_prompts')
export class SalesPrompt {
  @PrimaryColumn({ name: 'tenant_id', type: 'uuid' })
  tenantId: string;

  // { [chaveDoCard]: texto } — chaves em sales-prompt/sales-prompt.cards.ts
  @Column({ name: 'sections', type: 'jsonb', default: () => `'{}'::jsonb` })
  sections: Record<string, string>;

  // Card travado "Regras do sistema e agenda": a cliente vê, só o admin edita.
  @Column({ name: 'locked_content', type: 'text', default: '' })
  lockedContent: string;

  @Column({ name: 'active', type: 'boolean', default: false })
  active: boolean;

  @Column({ name: 'activated_at', type: 'timestamp', nullable: true })
  activatedAt: Date | null;

  // Prompt que estava valendo antes da primeira ativação.
  @Column({ name: 'backup_prompt', type: 'text', nullable: true })
  backupPrompt: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}

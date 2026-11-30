import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SalesPrompt } from '../common/entities/sales-prompt.entity';
import { WhatsappConfig } from '../common/entities/whatsapp-config.entity';
import { MediaService } from '../media/media.service';
import {
  LOCKED_CARD,
  SALES_PROMPT_CARDS,
  SALES_PROMPT_TENANT_IDS,
  checkSalesPrompt,
  compileSalesPrompt,
  sanitizeSections,
} from './sales-prompt.cards';

@Injectable()
export class SalesPromptService {
  constructor(
    @InjectRepository(SalesPrompt) private readonly repo: Repository<SalesPrompt>,
    @InjectRepository(WhatsappConfig) private readonly configRepo: Repository<WhatsappConfig>,
    private readonly mediaService: MediaService,
  ) {}

  isAvailable(tenantId: string): boolean {
    return SALES_PROMPT_TENANT_IDS.has(tenantId);
  }

  private assertAvailable(tenantId: string) {
    if (!this.isAvailable(tenantId)) throw new ForbiddenException('Tela não liberada para esta conta.');
  }

  private async getOrCreate(tenantId: string): Promise<SalesPrompt> {
    const found = await this.repo.findOne({ where: { tenantId } });
    if (found) return found;
    return this.repo.save(this.repo.create({ tenantId, sections: {}, lockedContent: '', active: false }));
  }

  private async getConfig(tenantId: string): Promise<WhatsappConfig> {
    const cfg = await this.configRepo.findOne({ where: { id: tenantId } });
    if (!cfg) throw new NotFoundException('Configuração não encontrada.');
    return cfg;
  }

  async status(tenantId: string) {
    if (!this.isAvailable(tenantId)) return { available: false, active: false };
    const sp = await this.repo.findOne({ where: { tenantId } });
    return { available: true, active: !!sp?.active };
  }

  // Tudo que a tela precisa: cards, prompt antigo (para copiar), texto final e avisos.
  async get(tenantId: string) {
    this.assertAvailable(tenantId);
    const [sp, cfg, media] = await Promise.all([this.getOrCreate(tenantId), this.getConfig(tenantId), this.mediaService.listAll(tenantId)]);
    // "Prompt antigo" = o que valia antes dos cards. Depois de ativar, é o backup.
    const oldPrompt = sp.active ? sp.backupPrompt ?? '' : cfg.customPromptMegaHair ?? '';
    const compiled = compileSalesPrompt(sp.lockedContent, sp.sections ?? {});
    const warnings = checkSalesPrompt({ sections: sp.sections ?? {}, compiled, previousPrompt: oldPrompt, mediaNames: media.map((m) => m.name) });
    return {
      cards: SALES_PROMPT_CARDS,
      lockedCard: { ...LOCKED_CARD, content: sp.lockedContent },
      sections: sp.sections ?? {},
      active: sp.active,
      activatedAt: sp.activatedAt,
      oldPrompt,
      compiled,
      warnings,
      updatedAt: sp.updatedAt,
    };
  }

  // Rascunho: NÃO mexe no prompt que a IA usa.
  async saveDraft(tenantId: string, sections: unknown) {
    this.assertAvailable(tenantId);
    const sp = await this.getOrCreate(tenantId);
    sp.sections = sanitizeSections(sections);
    await this.repo.save(sp);
    return this.get(tenantId);
  }

  // Grava o texto montado dos cards no prompt da IA. Na primeira ativação guarda o prompt
  // anterior em backup; reativações não sobrescrevem esse backup.
  async activate(tenantId: string) {
    this.assertAvailable(tenantId);
    const [sp, cfg] = await Promise.all([this.getOrCreate(tenantId), this.getConfig(tenantId)]);
    const compiled = compileSalesPrompt(sp.lockedContent, sp.sections ?? {});
    if (!SALES_PROMPT_CARDS.some((c) => (sp.sections?.[c.key] ?? '').trim())) {
      throw new BadRequestException('Preencha os cards antes de ativar.');
    }
    if (!sp.active && sp.backupPrompt == null) sp.backupPrompt = cfg.customPromptMegaHair ?? '';
    await this.configRepo.update({ id: tenantId }, { customPromptMegaHair: compiled });
    sp.active = true;
    sp.activatedAt = new Date();
    await this.repo.save(sp);
    return this.get(tenantId);
  }

  // Volta ao prompt de antes dos cards. Os cards continuam salvos.
  async revert(tenantId: string) {
    this.assertAvailable(tenantId);
    const sp = await this.getOrCreate(tenantId);
    if (sp.backupPrompt == null) throw new BadRequestException('Não há prompt antigo guardado.');
    await this.configRepo.update({ id: tenantId }, { customPromptMegaHair: sp.backupPrompt || null });
    sp.active = false;
    await this.repo.save(sp);
    return this.get(tenantId);
  }

  // Admin: edita o card travado. Se os cards estão ativos, regrava o prompt da IA na hora.
  async setLocked(tenantId: string, content: string) {
    if (typeof content !== 'string') throw new BadRequestException('Conteúdo inválido.');
    await this.getConfig(tenantId);
    const sp = await this.getOrCreate(tenantId);
    sp.lockedContent = content.replace(/\r\n/g, '\n');
    await this.repo.save(sp);
    if (sp.active) {
      await this.configRepo.update({ id: tenantId }, { customPromptMegaHair: compileSalesPrompt(sp.lockedContent, sp.sections ?? {}) });
    }
    return { ok: true, length: sp.lockedContent.length, active: sp.active };
  }
}

import { BadRequestException, Body, ConflictException, Controller, Get, Logger, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomInt } from 'crypto';
import { OpsKeyGuard } from './ops-key.guard';
import { WhatsappConfigService } from './whatsapp-config.service';
import { UsersService } from '../auth/users.service';
import { Followup } from '../common/entities/followup.entity';
import { BillingEvent } from '../common/entities/billing-event.entity';
import { ClientExtraCharge } from '../common/entities/client-extra-charge.entity';
import { ClientFormsService } from '../forms/client-forms.service';
import { PaymentsService } from '../payments/payments.service';
import { normalizeTestPhone } from './test-phone.util';

const FLAGS = ['isTest', 'trafficClient', 'bubbleMode'] as const;

// Ações da tela Clientes que o assistente (Grok) pode fazer a pedido do Fagner. Um cliente por
// chamada e nunca o tenant do admin. Excluir cliente fica de fora: não tem volta (use arquivar).
@UseGuards(OpsKeyGuard)
@Controller('ops')
export class OpsController {
  private readonly logger = new Logger('OpsController');

  constructor(
    private readonly whatsappConfigService: WhatsappConfigService,
    private readonly usersService: UsersService,
    @InjectRepository(Followup) private readonly followupRepo: Repository<Followup>,
    @InjectRepository(BillingEvent) private readonly billingEventRepo: Repository<BillingEvent>,
    @InjectRepository(ClientExtraCharge) private readonly extraChargeRepo: Repository<ClientExtraCharge>,
    private readonly forms: ClientFormsService,
    private readonly payments: PaymentsService,
  ) {}

  @Get('clients')
  async list() {
    const [tenants, users] = await Promise.all([
      this.whatsappConfigService.listForAdmin(),
      this.usersService.findAllSummary(),
    ]);
    return tenants.map((t) => ({
      id: t.id,
      name: t.displayName ?? t.profileName,
      email: users.find((u) => u.tenantId === t.id)?.email ?? null,
      isActive: t.isActive,
      archivedAt: t.archivedAt,
      connected: t.connected,
      billingPhone: t.billingPhone,
      planValue: t.planValue,
      planStatus: t.planStatus,
      paymentMethod: t.paymentMethod,
      nextPaymentDate: t.nextPaymentDate,
      isTest: t.isTest,
      trafficClient: t.trafficClient,
      bubbleMode: t.bubbleMode,
      testOnlyPhone: t.testOnlyPhone,
      churnedAt: t.churnedAt,
    }));
  }

  // Sem password, gera uma de 8 dígitos e devolve pra repassar ao cliente.
  @Post('clients')
  async create(@Body() body: { name?: string; email?: string; password?: string; agentType?: string; billingPhone?: string }) {
    const name = text(body?.name);
    const email = text(body?.email).toLowerCase();
    const agentType = body?.agentType ?? 'megahair';
    if (!name) throw new BadRequestException('Nome do cliente é obrigatório');
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new BadRequestException('E-mail inválido');
    if (!['megahair', 'fisio'].includes(agentType)) throw new BadRequestException('agentType deve ser megahair ou fisio');
    const password = this.password(body?.password);
    if (await this.usersService.findByEmail(email)) throw new ConflictException('Já existe um usuário com esse email');

    const tenant = await this.whatsappConfigService.createTenant(name, agentType);
    const billingPhone = text(body?.billingPhone);
    if (billingPhone) await this.whatsappConfigService.updateBilling(tenant.id, { billingPhone });
    await this.usersService.create({ email, password, name, tenantId: tenant.id, role: 'operator' });
    return this.done('create', tenant.id, { id: tenant.id, name, email, password });
  }

  // ───────── Formulários ─────────

  @Get('forms')
  formDefinitions() {
    return this.forms.listDefinitions();
  }

  @Get('clients/:id/forms')
  async clientForms(@Param('id', ParseUUIDPipe) id: string) {
    await this.client(id);
    return (await this.forms.listForAdmin()).filter((f) => f.tenantId === id);
  }

  // Pedir de novo devolve o mesmo link: não perde o que a cliente já respondeu.
  @Post('clients/:id/form-link')
  async formLink(@Param('id', ParseUUIDPipe) id: string, @Body() body?: { formKey?: string }) {
    await this.client(id);
    if (!this.forms.listDefinitions().some((d) => d.key === body?.formKey)) {
      throw new BadRequestException('formKey inválido — veja as opções em GET /ops/forms');
    }
    return this.done('form-link', id, await this.forms.createOrGet(id, body!.formKey!));
  }

  // ───────── Cobrança ─────────

  @Post('clients/:id/billing')
  async billing(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { nextPaymentDate?: string; billingPhone?: string; planValue?: number },
  ) {
    await this.client(id);
    const fields: { nextPaymentDate?: string; billingPhone?: string; planValue?: number } = {};
    if (body?.nextPaymentDate !== undefined) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.nextPaymentDate)) || isNaN(Date.parse(body.nextPaymentDate))) {
        throw new BadRequestException('nextPaymentDate deve ser AAAA-MM-DD');
      }
      fields.nextPaymentDate = body.nextPaymentDate;
    }
    if (body?.billingPhone !== undefined) {
      const phone = String(body.billingPhone).replace(/\D/g, '');
      if (phone.length < 10 || phone.length > 15) throw new BadRequestException('billingPhone inválido — informe DDD + número');
      fields.billingPhone = phone;
    }
    if (body?.planValue !== undefined) fields.planValue = this.amount(body.planValue);
    if (!Object.keys(fields).length) throw new BadRequestException('Informe nextPaymentDate, billingPhone ou planValue');
    await this.whatsappConfigService.updateBilling(id, fields);
    return this.done('billing', id, fields);
  }

  @Post('clients/:id/card-link')
  async cardLink(@Param('id', ParseUUIDPipe) id: string) {
    await this.client(id);
    return this.done('card-link', id, await this.payments.createCardLinkForTenant(id));
  }

  // Envia a cobrança pro WhatsApp e e-mail da cliente na hora.
  @Post('clients/:id/resend-pix')
  async resendPix(@Param('id', ParseUUIDPipe) id: string) {
    await this.client(id);
    await this.payments.resendMonthlyPix(id);
    return this.done('resend-pix', id, {});
  }

  // Pagamento recebido por fora: tira o atraso, avança o vencimento e registra (igual ao botão do Admin).
  @Post('clients/:id/confirm-payment')
  async confirmPayment(@Param('id', ParseUUIDPipe) id: string) {
    await this.client(id);
    const updated = await this.whatsappConfigService.clearPastDue(id);
    if (!updated) throw new BadRequestException('Cliente não encontrado');
    await this.billingEventRepo.save(
      this.billingEventRepo.create({ tenantId: id, channel: 'pagamento', status: 'confirmado', amount: updated.planValue ?? null, txid: 'manual' }),
    );
    return this.done('confirm-payment', id, { nextPaymentDate: updated.nextPaymentDate });
  }

  @Get('clients/:id/extra-charges')
  async extraCharges(@Param('id', ParseUUIDPipe) id: string) {
    await this.client(id);
    return this.extraChargeRepo.find({ where: { tenantId: id }, order: { createdAt: 'DESC' } });
  }

  // Só registra o valor no Financeiro; não cobra a cliente.
  @Post('clients/:id/extra-charges')
  async addExtraCharge(@Param('id', ParseUUIDPipe) id: string, @Body() body: { description?: string; amount?: number }) {
    await this.client(id);
    const description = text(body?.description);
    if (!description) throw new BadRequestException('Descrição é obrigatória');
    const amount = this.amount(body?.amount).toFixed(2);
    const saved = await this.extraChargeRepo.save(this.extraChargeRepo.create({ tenantId: id, description, amount }));
    return this.done('extra-charge', id, { chargeId: saved.id, description, amount });
  }

  // ───────── Marcações ─────────

  @Post('clients/:id/flags')
  async flags(@Param('id', ParseUUIDPipe) id: string, @Body() body: { isTest?: boolean; trafficClient?: boolean; bubbleMode?: boolean }) {
    await this.client(id);
    const given = FLAGS.filter((f) => body?.[f] !== undefined);
    if (!given.length || given.some((f) => typeof body[f] !== 'boolean')) {
      throw new BadRequestException('Informe isTest, trafficClient ou bubbleMode como true/false');
    }
    if (body.isTest !== undefined) await this.whatsappConfigService.setTestFlag(id, body.isTest);
    if (body.trafficClient !== undefined) await this.whatsappConfigService.setTrafficClient(id, body.trafficClient);
    if (body.bubbleMode !== undefined) await this.whatsappConfigService.setBubbleMode(id, body.bubbleMode);
    return this.done('flags', id, Object.fromEntries(given.map((f) => [f, body[f]])));
  }

  // IA responde só a este número; phone vazio ("") desliga o modo teste.
  @Post('clients/:id/test-phone')
  async testPhone(@Param('id', ParseUUIDPipe) id: string, @Body() body: { phone?: string }) {
    await this.client(id);
    if (typeof body?.phone !== 'string') throw new BadRequestException('Informe phone (vazio desliga o modo teste)');
    const phone = normalizeTestPhone(body.phone.trim());
    if (body.phone.trim() && !phone) throw new BadRequestException('Número inválido — informe DDD + número');
    await this.whatsappConfigService.setTestOnlyPhone(id, phone);
    return this.done('test-phone', id, { testOnlyPhone: phone });
  }

  @Post('clients/:id/churn')
  async churn(@Param('id', ParseUUIDPipe) id: string, @Body() body: { churned?: boolean; reason?: string }) {
    await this.client(id);
    if (typeof body?.churned !== 'boolean') throw new BadRequestException('Informe churned como true/false');
    await this.whatsappConfigService.setChurn(id, body.churned, body.reason);
    return this.done('churn', id, { churned: body.churned });
  }

  // ───────── Situação e acesso ─────────

  @Post('clients/:id/archive')
  async archive(@Param('id', ParseUUIDPipe) id: string) {
    await this.client(id);
    const archived = await this.whatsappConfigService.archive([id]);
    if (archived.length) {
      await this.followupRepo.update({ tenantId: id, status: 'pending' }, { status: 'canceled' });
    }
    return this.done('archive', id, { changed: archived.length > 0 });
  }

  @Post('clients/:id/unarchive')
  async unarchive(@Param('id', ParseUUIDPipe) id: string) {
    await this.client(id);
    const restored = await this.whatsappConfigService.unarchive([id]);
    return this.done('unarchive', id, { changed: restored.length > 0 });
  }

  @Post('clients/:id/deactivate')
  async deactivate(@Param('id', ParseUUIDPipe) id: string) {
    await this.client(id);
    await this.whatsappConfigService.setActive(id, false);
    return this.done('deactivate', id, { isActive: false });
  }

  @Post('clients/:id/activate')
  async activate(@Param('id', ParseUUIDPipe) id: string) {
    const { tenant } = await this.client(id);
    if (tenant.archivedAt) throw new BadRequestException('Cliente arquivado — desarquive antes de reativar.');
    await this.whatsappConfigService.setActive(id, true);
    return this.done('activate', id, { isActive: true });
  }

  // Sem newPassword, gera uma senha de 8 dígitos e devolve pra repassar ao cliente.
  @Post('clients/:id/reset-password')
  async resetPassword(@Param('id', ParseUUIDPipe) id: string, @Body() body?: { newPassword?: string }) {
    const { users } = await this.client(id);
    if (!users.length) throw new BadRequestException('Nenhum usuário encontrado para este cliente');
    const password = this.password(body?.newPassword);
    await Promise.all(users.map((u) => this.usersService.resetPassword(u.id, password)));
    return this.done('reset-password', id, { emails: users.map((u) => u.email), password });
  }

  private password(given?: string): string {
    const password = given ?? String(randomInt(10_000_000, 100_000_000));
    if (typeof password !== 'string' || password.length < 5) throw new BadRequestException('Senha mínima de 5 caracteres');
    return password;
  }

  private amount(value: unknown): number {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) throw new BadRequestException('Valor deve ser maior que zero');
    return n;
  }

  private async client(id: string) {
    const [tenant, users] = await Promise.all([
      this.whatsappConfigService.getByTenant(id),
      this.usersService.findByTenant(id),
    ]);
    if (!tenant) throw new BadRequestException('Cliente não encontrado');
    if (users.some((u) => u.role === 'admin')) throw new BadRequestException('A conta do administrador não pode ser alterada por aqui.');
    return { tenant, users };
  }

  // Registro no log do servidor (sem a senha).
  private done<T extends object>(action: string, id: string, result: T) {
    this.logger.log(`${action} cliente=${id}`);
    return { ok: true, ...result };
  }
}

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

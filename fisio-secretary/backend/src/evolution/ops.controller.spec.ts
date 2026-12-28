import { ConfigService } from '@nestjs/config';
import { OpsController } from './ops.controller';
import { OpsKeyGuard } from './ops-key.guard';

const KEY = 'k'.repeat(40);
const ctx = (key?: string, method = 'POST') =>
  ({ switchToHttp: () => ({ getRequest: () => ({ method, headers: key ? { 'x-ops-key': key } : {} }) }) }) as any;
const guard = (env?: string) => new OpsKeyGuard({ get: () => env } as unknown as ConfigService);

function setup(role = 'operator', archivedAt: Date | null = null) {
  const config = {
    getByTenant: jest.fn().mockResolvedValue({ id: 't', archivedAt }),
    archive: jest.fn().mockResolvedValue([{ id: 't' }]),
    setActive: jest.fn(),
    updateBilling: jest.fn(),
    createTenant: jest.fn().mockResolvedValue({ id: 'novo' }),
    clearPastDue: jest.fn().mockResolvedValue({ planValue: '390.00', nextPaymentDate: null }),
  };
  const users = {
    findByTenant: jest.fn().mockResolvedValue([{ id: 'u', email: 'a@b.com', role }]),
    resetPassword: jest.fn(),
    findByEmail: jest.fn().mockResolvedValue(null),
    create: jest.fn(),
  };
  const followups = { update: jest.fn() };
  const events = { create: jest.fn((x) => x), save: jest.fn() };
  const charges = { create: jest.fn((x) => x), save: jest.fn(async (x) => ({ id: 'c', ...x })), find: jest.fn() };
  const forms = {
    listDefinitions: jest.fn().mockReturnValue([{ key: 'cabelo', title: 'x' }]),
    createOrGet: jest.fn().mockResolvedValue({ link: 'https://site/f/abc' }),
    listForAdmin: jest.fn().mockResolvedValue([{ tenantId: 't' }, { tenantId: 'outro' }]),
  };
  const payments = { createCardLinkForTenant: jest.fn().mockResolvedValue({ url: 'u' }), resendMonthlyPix: jest.fn() };
  const ctrl = new OpsController(
    config as any, users as any, followups as any, events as any, charges as any, forms as any, payments as any,
  );
  return { config, users, followups, events, charges, forms, payments, ctrl };
}

describe('OpsKeyGuard', () => {
  it('fica fechado sem a variável ou com chave curta', () => {
    expect(() => guard(undefined).canActivate(ctx(KEY))).toThrow();
    expect(() => guard('curta').canActivate(ctx('curta'))).toThrow();
  });

  it('só aceita a chave certa', () => {
    expect(() => guard(KEY).canActivate(ctx())).toThrow();
    expect(() => guard(KEY).canActivate(ctx('x'.repeat(40)))).toThrow();
    expect(guard(KEY).canActivate(ctx(KEY))).toBe(true);
  });

  it('limita a 30 ações por hora, sem contar consultas', () => {
    const g = guard(KEY);
    for (let i = 0; i < 30; i++) g.canActivate(ctx(KEY));
    expect(() => g.canActivate(ctx(KEY))).toThrow();
    expect(g.canActivate(ctx(KEY, 'GET'))).toBe(true);
  });
});

describe('OpsController', () => {
  it('não altera a conta do admin', async () => {
    const { ctrl, config, users } = setup('admin');
    await expect(ctrl.archive('t')).rejects.toThrow();
    await expect(ctrl.resetPassword('t')).rejects.toThrow();
    expect(config.archive).not.toHaveBeenCalled();
    expect(users.resetPassword).not.toHaveBeenCalled();
  });

  it('arquivar cancela os follow-ups pendentes', async () => {
    const { ctrl, followups } = setup();
    await ctrl.archive('t');
    expect(followups.update).toHaveBeenCalledWith({ tenantId: 't', status: 'pending' }, { status: 'canceled' });
  });

  it('não reativa cliente arquivado', async () => {
    const { ctrl, config } = setup('operator', new Date());
    await expect(ctrl.activate('t')).rejects.toThrow();
    expect(config.setActive).not.toHaveBeenCalled();
  });

  it('gera senha quando não vem uma e recusa senha curta', async () => {
    const { ctrl, users } = setup();
    const res = await ctrl.resetPassword('t');
    expect(res.password).toMatch(/^\d{8}$/);
    expect(users.resetPassword).toHaveBeenCalledWith('u', res.password);
    await expect(ctrl.resetPassword('t', { newPassword: '123' })).rejects.toThrow();
  });

  it('gera o link do formulário e recusa formulário que não existe', async () => {
    const { ctrl, forms } = setup();
    expect(await ctrl.formLink('t', { formKey: 'cabelo' })).toMatchObject({ ok: true, link: 'https://site/f/abc' });
    await expect(ctrl.formLink('t', { formKey: 'constructor' })).rejects.toThrow();
    await expect(ctrl.formLink('t')).rejects.toThrow();
    expect(forms.createOrGet).toHaveBeenCalledTimes(1);
  });

  it('lista só os formulários do cliente pedido', async () => {
    expect(await setup().ctrl.clientForms('t')).toEqual([{ tenantId: 't' }]);
  });

  it('não mexe em cobrança nem formulário da conta do admin', async () => {
    const { ctrl, config, forms, payments } = setup('admin');
    await expect(ctrl.formLink('t', { formKey: 'cabelo' })).rejects.toThrow();
    await expect(ctrl.billing('t', { planValue: 10 })).rejects.toThrow();
    await expect(ctrl.cardLink('t')).rejects.toThrow();
    await expect(ctrl.resendPix('t')).rejects.toThrow();
    await expect(ctrl.confirmPayment('t')).rejects.toThrow();
    expect(config.updateBilling).not.toHaveBeenCalled();
    expect(config.clearPastDue).not.toHaveBeenCalled();
    expect(forms.createOrGet).not.toHaveBeenCalled();
    expect(payments.resendMonthlyPix).not.toHaveBeenCalled();
  });

  it('cobrança só muda os campos enviados e valida cada um', async () => {
    const { ctrl, config } = setup();
    await ctrl.billing('t', { planValue: 310, isActive: false } as any);
    expect(config.updateBilling).toHaveBeenCalledWith('t', { planValue: 310 });
    await expect(ctrl.billing('t', {})).rejects.toThrow();
    await expect(ctrl.billing('t', { planValue: 0 })).rejects.toThrow();
    await expect(ctrl.billing('t', { nextPaymentDate: '19/12/2026' })).rejects.toThrow();
    expect(config.updateBilling).toHaveBeenCalledTimes(1);
  });

  it('cria cliente como operador e recusa e-mail repetido', async () => {
    const { ctrl, users, config } = setup();
    const res = await ctrl.create({ name: 'Ana', email: 'Ana@x.com' });
    expect(res).toMatchObject({ id: 'novo', email: 'ana@x.com' });
    expect(users.create).toHaveBeenCalledWith(expect.objectContaining({ role: 'operator', tenantId: 'novo' }));
    users.findByEmail.mockResolvedValue({ id: 'u' });
    await expect(ctrl.create({ name: 'Ana', email: 'ana@x.com' })).rejects.toThrow();
    expect(config.createTenant).toHaveBeenCalledTimes(1);
  });
});

import { BillingReminderService } from './billing-reminder.service';
import { PaymentsService } from '../payments/payments.service';

describe('Cliente de tráfego pago — cobrança', () => {
  describe('lembrete de PIX só no dia do vencimento', () => {
    const run = async (trafficClient: boolean, daysBefore: number) => {
      const payments: any = { generateAndSendMonthlyPix: jest.fn() };
      const configRepo: any = { save: jest.fn() };
      const svc: any = new BillingReminderService(configRepo, {} as any, {} as any, payments);
      const tenant: any = { id: 't1', trafficClient, planStatus: 'pending', lastPixSentAt: null };
      await svc.handlePixCycle(tenant, new Date(), daysBefore);
      return payments.generateAndSendMonthlyPix.mock.calls.length;
    };

    it('tráfego: nada 2 e 1 dia antes, envia no dia', async () => {
      expect(await run(true, 2)).toBe(0);
      expect(await run(true, 1)).toBe(0);
      expect(await run(true, 0)).toBe(1);
    });

    it('cliente normal continua recebendo desde 2 dias antes', async () => {
      expect(await run(false, 2)).toBe(1);
      expect(await run(false, 0)).toBe(1);
      expect(await run(false, 3)).toBe(0);
    });
  });

  describe('assinatura de link de cartão liga ao cliente existente', () => {
    const make = (tenant: any) => {
      const configRepo: any = { findOne: jest.fn(async () => tenant), save: jest.fn(async (x) => x) };
      const svc: any = new PaymentsService(configRepo, {} as any, {} as any, {} as any, { get: () => undefined } as any, {} as any, {} as any, { startCheckChain: jest.fn() } as any);
      svc._logBillingEvent = jest.fn();
      return { svc, configRepo };
    };

    it('grava ids do Stripe, cartão e próxima cobrança; registra o pagamento; não cria conta', async () => {
      const t: any = { id: 't1', planValue: '1200.00', displayName: 'Adriele', stripeSubscriptionId: null };
      const { svc, configRepo } = make(t);
      svc._createClientFromPayment = jest.fn();
      await svc._attachSubscriptionToTenant('t1', 'cus_1', 'sub_1');
      expect(t).toMatchObject({ stripeCustomerId: 'cus_1', stripeSubscriptionId: 'sub_1', paymentMethod: 'card', planStatus: 'active' });
      expect(t.nextPaymentDate).toBeInstanceOf(Date);
      expect(configRepo.save).toHaveBeenCalledTimes(1);
      expect(svc._logBillingEvent).toHaveBeenCalledWith('t1', 'pagamento', 'confirmado', 1200, 'sub_1', undefined, 'Adriele');
      expect(svc._createClientFromPayment).not.toHaveBeenCalled();
    });

    it('evento repetido do Stripe não registra de novo', async () => {
      const t: any = { id: 't1', planValue: '1200.00', stripeSubscriptionId: 'sub_1' };
      const { svc, configRepo } = make(t);
      await svc._attachSubscriptionToTenant('t1', 'cus_1', 'sub_1');
      expect(configRepo.save).not.toHaveBeenCalled();
      expect(svc._logBillingEvent).not.toHaveBeenCalled();
    });

    it('checkout.session.completed com tenantId no metadata não cria cliente novo', async () => {
      const t: any = { id: 't1', planValue: '1200.00', stripeSubscriptionId: null };
      const { svc } = make(t);
      svc._createClientFromPayment = jest.fn();
      svc.configRepo.findOne = jest.fn(async ({ where }: any) => (where.stripeSubscriptionId ? null : t));
      await svc._onCardCheckoutCompleted({ metadata: { tenantId: 't1' }, customer: 'cus_1', subscription: 'sub_1' });
      expect(svc._createClientFromPayment).not.toHaveBeenCalled();
      expect(t.stripeSubscriptionId).toBe('sub_1');
    });
  });
});

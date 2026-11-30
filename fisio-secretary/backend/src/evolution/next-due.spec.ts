import { nextDueAfterManualPayment } from './whatsapp-config.service';

describe('nextDueAfterManualPayment', () => {
  it('casos reais: DALU pagou 20/11 e Multifesta 23/11, vencimento 19/11 → 19/12', () => {
    expect(nextDueAfterManualPayment('2026-11-19', 19, '2026-11-20')).toBe('2026-12-19');
    expect(nextDueAfterManualPayment('2026-11-19', 19, '2026-11-30')).toBe('2026-12-19');
  });
  it('pagou adiantado (até 7 dias antes) também avança', () => {
    expect(nextDueAfterManualPayment('2026-12-19', 19, '2026-12-17')).toBe('2027-01-19');
  });
  it('vencimento distante não muda', () => {
    expect(nextDueAfterManualPayment('2026-12-19', 19, '2026-11-30')).toBeNull();
  });
  it('atrasado há meses pula até o próximo vencimento futuro', () => {
    expect(nextDueAfterManualPayment('2026-08-10', 10, '2026-11-30')).toBe('2026-12-10');
  });
  it('dia 31 em mês curto usa o último dia, e volta pro 31 depois', () => {
    expect(nextDueAfterManualPayment('2027-01-31', 31, '2027-01-31')).toBe('2027-02-28');
    expect(nextDueAfterManualPayment('2027-02-28', 31, '2027-02-28')).toBe('2027-03-31');
  });
  it('sem vencimento cadastrado não inventa', () => {
    expect(nextDueAfterManualPayment(null, 19, '2026-11-30')).toBeNull();
  });
});

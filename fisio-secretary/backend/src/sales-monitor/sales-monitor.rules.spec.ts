import {
  Purchase, Signal, addDays, checkAmount, draftMessage, effectiveColumn, firstName, followUpOn, isClosing, newIntent, matchPurchases, outsidePhones, quoteMatches, saleColumn, saneDate, summarize,
} from './sales-monitor.rules';

const sig = (motivo: Signal['motivo'], dia: string, data: string | null = null, h = `${dia} 10:00`): Signal => ({ motivo, trecho: 'x', data, dia, h, messageId: h + motivo });
const buy = (data: string, ids: string[], valor: number | null = 500): Purchase => ({ data, itens: '', valor, origem: valor ? 'comprovante' : 'nenhum', completo: true, cancelada: false, prova: ids.map((messageId) => ({ messageId, trecho: 'x', h: data })) });

describe('sinais de compra — regras', () => {
  it('confere no dia certo por motivo', () => {
    expect(followUpOn('promete_data', '2026-12-31', '2026-12-29')).toBe('2027-01-01');
    expect(followUpOn('pediu_pagamento', null, '2026-12-29')).toBe('2026-12-29');
    expect(followUpOn('espera_dinheiro', '2027-01-05', '2026-12-29')).toBe('2027-01-05');
    expect(followUpOn('espera_dinheiro', null, '2026-12-29')).toBe('2027-01-05');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
  });
  it('promessa manda mais que pergunta feita depois', () => {
    const s = summarize([sig('promete_data', '2026-12-29', '2026-12-30'), sig('pergunta_visita', '2026-12-29', null, '2026-12-29 11:00')]);
    expect(s).toEqual({ reason: 'promete_data', priority: 'alta', expectedOn: '2026-12-30', followUpOn: '2026-12-31' });
  });
  it('remarcou: vale a última data; só motivo fraco fica em observar', () => {
    expect(summarize([sig('agendou', '2026-12-20', '2026-12-21'), sig('promete_data', '2026-12-21', '2026-12-26')]).followUpOn).toBe('2026-12-27');
    expect(summarize([sig('pergunta_visita', '2026-12-20')]).priority).toBe('observar');
  });
  it('buscar o que já pagou não abre cartão novo; querer outro abre', () => {
    const x = [sig('promete_data', '2026-12-27'), sig('reservar', '2026-12-27')];
    expect(newIntent(x, '2026-12-27', ['2026-12-26']).map((s) => s.motivo)).toEqual(['reservar']);
    expect(newIntent(x, '2026-12-27', ['2026-12-10'])).toHaveLength(2);
  });
  it('vai para Conferir sozinho quando chega o dia', () => {
    expect(effectiveColumn({ col: 'vai_acontecer', follow_up_on: '2026-12-29' }, '2026-12-29')).toBe('conferir');
    expect(effectiveColumn({ col: 'vai_acontecer', follow_up_on: '2026-12-30' }, '2026-12-29')).toBe('vai_acontecer');
    expect(effectiveColumn({ col: 'perguntamos', follow_up_on: '2026-12-01' }, '2026-12-29')).toBe('perguntamos');
  });
  it('orçamento e sinal parcial não viram venda confirmada', () => {
    expect(saleColumn({ valor: 500, origem: 'comprovante', completo: true })).toBe('vendida');
    expect(saleColumn({ valor: 500, origem: 'orcamento', completo: true })).toBe('falta_valor');
    expect(saleColumn({ valor: 100, origem: 'comprovante', completo: false })).toBe('falta_valor');
    expect(saleColumn({ valor: null, origem: 'nenhum', completo: true })).toBe('falta_valor');
  });
  it('reler a conversa não duplica venda, e segunda compra próxima é nova', () => {
    const cards = [{ id: 'a', sale_date: '2026-12-10', sale_proof: [{ messageId: 'm1' }] }];
    expect(matchPurchases([buy('2026-12-10', ['m1'])], cards)[0]?.id).toBe('a');
    expect(matchPurchases([buy('2026-12-12', ['m9'])], cards)[0]?.id).toBe('a'); // mesma venda, prova nova
    expect(matchPurchases([buy('2026-12-12', ['m2']), buy('2026-12-10', ['m1'])], cards).map((x) => x?.id)).toEqual([undefined, 'a']);
    expect(matchPurchases([buy('2026-12-20', ['m3'])], cards)[0]).toBeNull();
  });
  it('só aceita frase que existe na mensagem e data possível', () => {
    expect(quoteMatches('Amanhã eu vou aí!', 'oi, amanha eu vou ai ta')).toBe(true);
    expect(quoteMatches('vou sábado', 'quanto custa?')).toBe(false);
    expect(quoteMatches('😍', 'oi')).toBe(false);
    expect(saneDate('2025-12-30', '2026-12-29')).toBeNull();
    expect(saneDate('2026-02-31', '2026-01-29')).toBeNull();
  });
  it('valor precisa existir na conversa', () => {
    const m = (text: string, who = 'cliente', h = '2026-12-27 10:00') => ({ text, who, h });
    const rec = [m('[COMPROVANTE DE PAGAMENTO: R$ 600, dia 2026-12-27, pix] x'), m('[COMPROVANTE DE PAGAMENTO: R$ 50.5, dia 2026-12-27, pix] y')];
    const c = (valor: number, origem: Purchase['origem'], msgs = rec) => checkAmount({ valor, origem, data: '2026-12-27' }, msgs);
    expect(c(600, 'comprovante')).toBe('comprovante');
    expect(c(650.5, 'comprovante')).toBe('comprovante'); // sinal + restante
    expect(c(700, 'comprovante')).toBe('orcamento');
    expect(c(1350, 'escrito', [m('fecha 1.350,00', 'equipe')])).toBe('escrito');
    expect(c(80, 'escrito', [m('deixa pelos 80')])).toBe('escrito');
    expect(c(80, 'escrito', [m('sai por 80', 'ai')])).toBe('orcamento');
  });
  it('outro número: avisa convite, ignora cadastro, Pix e número conhecido', () => {
    expect(outsidePhones('Me chama nesse número 98 98877-6655', [])).toEqual(['98988776655']);
    expect(outsidePhones('fala comigo wa.me/5598988776655', [])).toEqual(['98988776655']);
    expect(outsidePhones('Me chama nesse número 98 98877-6655', ['559888776655'])).toEqual([]);
    expect(outsidePhones('Manda o pix na chave 98988776655', [])).toEqual([]);
    expect(outsidePhones('Maria Silva CPF 12345678900 contato 98988776655', [])).toEqual([]);
    expect(outsidePhones('fica 350,00 no cartão 2026-12-29', [])).toEqual([]);
  });
  it('despedida não conta como cliente esperando', () => {
    for (const t of ['Ok', 'Tá bom 👍', '👏🏻👏🏻', 'Muito obrigada']) expect(isClosing(t)).toBe(true);
    for (const t of ['Ok?', 'Guarda uma pra mim', 'já to aqui', '[imagem]']) expect(isClosing(t)).toBe(false);
  });
  it('rascunho usa só nome de gente', () => {
    expect(firstName('MARIA clara 💕')).toBe('Maria');
    expect(firstName('💕✨')).toBe('');
    expect(firstName('Liso Caminho Da Boiada 43')).toBe('');
    expect(draftMessage('promete_data', null)).toMatch(/^Oi! Tudo bem\?/);
    expect(draftMessage('agendou', 'Ana', true)).toMatch(/valor total/);
  });
});

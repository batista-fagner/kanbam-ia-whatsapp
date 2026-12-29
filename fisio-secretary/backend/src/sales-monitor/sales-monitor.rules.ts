// Regras puras do monitor de sinais de compra (sem banco e sem IA) — testadas em
// sales-monitor.rules.spec.ts. Foram validadas no histórico da S&A em 29/12/2026.

export type Reason =
  | 'agendou' | 'promete_data' | 'reservar' | 'pediu_pagamento' | 'promete_sem_data'
  | 'espera_dinheiro' | 'quer_comprar' | 'espera_produto' | 'pergunta_visita' | 'comprou';

// Do mais forte para o mais fraco: o cartão mostra o motivo mais forte que a cliente deu.
export const REASON_ORDER: Reason[] = [
  'comprou', 'agendou', 'promete_data', 'reservar', 'pediu_pagamento', 'promete_sem_data',
  'espera_dinheiro', 'quer_comprar', 'espera_produto', 'pergunta_visita',
];
export const STRONG_REASONS: Reason[] = ['comprou', 'agendou', 'promete_data', 'reservar', 'pediu_pagamento'];

export const BOARD_COLUMNS = ['vai_acontecer', 'conferir', 'perguntamos', 'falta_valor', 'vendida', 'nao_comprou'] as const;
export type BoardColumn = (typeof BOARD_COLUMNS)[number];
export const OPEN_COLUMNS = ['vai_acontecer', 'perguntamos'];
export const CARD_WINDOW_DAYS = 14;

export interface Signal { motivo: Reason; trecho: string; data: string | null; dia: string; h: string; messageId: string }
export interface Purchase {
  data: string; itens: string; valor: number | null; origem: 'comprovante' | 'escrito' | 'orcamento' | 'nenhum';
  completo: boolean; cancelada: boolean; prova: { messageId: string; trecho: string; h: string }[];
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDate = (s: unknown): s is string =>
  typeof s === 'string' && ISO.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`)) && new Date(`${s}T12:00:00Z`).toISOString().slice(0, 10) === s;
export const addDays = (d: string, n: number): string => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
export const todayBrt = (now = new Date()): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now);

// Texto comparável: sem acento, pontuação nem espaço duplicado.
export const norm = (s: string): string =>
  (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// A frase que a IA citou tem de existir na mensagem — senão o sinal é descartado.
export const quoteMatches = (quote: string, message: string): boolean => {
  const q = norm(quote).slice(0, 50).trim();
  return q.length > 0 && norm(message).includes(q);
};

// Data falada pela cliente; fora do razoável vira null (a IA às vezes erra o ano).
export const saneDate = (d: unknown, said: string): string | null =>
  isIsoDate(d) && daysBetween(said, d) >= 0 && daysBetween(said, d) <= 120 ? d : null;

export function followUpOn(reason: Reason, date: string | null, said: string): string {
  switch (reason) {
    case 'agendou':
    case 'promete_data': return addDays(date ?? said, 1);
    case 'pediu_pagamento':
    case 'comprou': return said;
    case 'promete_sem_data': return addDays(said, 2);
    case 'espera_dinheiro':
    case 'espera_produto': return date ?? addDays(said, 7);
    default: return addDays(said, 1);
  }
}

export const strongest = (reasons: Reason[]): Reason => REASON_ORDER.find((r) => reasons.includes(r)) ?? reasons[0];

// O que manda na data de conferir é o último sinal forte; sem nenhum forte, o último sinal.
export function summarize(signals: Signal[]): { reason: Reason; priority: 'alta' | 'observar'; expectedOn: string | null; followUpOn: string } {
  const sorted = [...signals].sort((a, b) => a.h.localeCompare(b.h));
  const reason = strongest(sorted.map((s) => s.motivo));
  const strong = sorted.filter((s) => STRONG_REASONS.includes(s.motivo));
  // "Vou amanhã" + "que horas abre?" no mesmo dia: vale a promessa, não a pergunta.
  const main = (strong.length ? strong : sorted).at(-1)!;
  return {
    reason, priority: strong.length ? 'alta' : 'observar',
    expectedOn: main.data, followUpOn: followUpOn(main.motivo, main.data, main.dia),
  };
}

// "Conferir hoje" não é gravado: o cartão chega lá sozinho quando o dia vira.
export const effectiveColumn = (c: { col: string; follow_up_on: string | null }, today: string): BoardColumn =>
  c.col === 'vai_acontecer' && c.follow_up_on && c.follow_up_on <= today ? 'conferir' : (c.col as BoardColumn);

// Cartão em aberto continua valendo para um sinal novo? Senão, é outra intenção de compra.
export const sameIntent = (lastSignalOn: string, signalDay: string): boolean => daysBetween(lastSignalOn, signalDay) <= CARD_WINDOW_DAYS;

// Logo depois de pagar, "vou aí" e "que horas fecha?" são para buscar o que já comprou.
const VISIT: Reason[] = ['agendou', 'promete_data', 'promete_sem_data', 'pergunta_visita'];
export const PICKUP_DAYS = 5;
export const newIntent = (signals: Signal[], day: string, saleDates: string[]): Signal[] =>
  saleDates.some((d) => daysBetween(d, day) >= 0 && daysBetween(d, day) <= PICKUP_DAYS) ? signals.filter((s) => !VISIT.includes(s.motivo)) : signals;

// Só vira venda confirmada (que conta nos 10%) quando há valor de comprovante ou combinado por
// escrito, do pedido inteiro. Orçamento é estimativa e vai para "Falta o valor".
export const saleColumn = (p: Pick<Purchase, 'valor' | 'origem' | 'completo'>): 'vendida' | 'falta_valor' =>
  p.valor != null && p.valor > 0 && p.completo && (p.origem === 'comprovante' || p.origem === 'escrito') ? 'vendida' : 'falta_valor';

// Trava dos 10%: o valor que a IA diz ter lido precisa existir na conversa. Comprovante: um
// valor pago ou a soma de comprovantes próximos (sinal + restante). Escrito: o número aparece
// numa fala da cliente ou da equipe. Não bateu, vira estimativa.
export function checkAmount(p: Pick<Purchase, 'valor' | 'origem' | 'data'>, msgs: { who: string; text: string; h: string }[]): Purchase['origem'] {
  if (p.valor == null) return 'nenhum';
  const cents = Math.round(p.valor * 100);
  const near = msgs.filter((m) => Math.abs(daysBetween(p.data, m.h.slice(0, 10))) <= 15 && m.who !== 'ai');
  if (p.origem === 'comprovante') {
    const paid = near.flatMap((m) => { const x = /\[COMPROVANTE DE PAGAMENTO: R\$ (\d+(?:\.\d+)?)/.exec(m.text); return x ? [Math.round(Number(x[1]) * 100)] : []; }).slice(-12);
    let sums = new Set<number>([0]);
    for (const v of paid) sums = new Set([...sums, ...[...sums].map((x) => x + v)]);
    return cents > 0 && sums.has(cents) ? 'comprovante' : 'orcamento';
  }
  if (p.origem === 'escrito') {
    const said = near.some((m) => [...m.text.matchAll(/\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?/g)].some(([n]) => {
      const v = /^\d{1,3}(\.\d{3})+/.test(n) ? n.replace(/\./g, '').replace(',', '.') : n.replace(',', '.');
      return Math.round(Number(v) * 100) === cents;
    }));
    return said ? 'escrito' : 'orcamento';
  }
  return p.origem;
}

// A IA devolve TODAS as compras da conversa a cada leitura. Casa cada uma com no máximo um
// cartão já existente: primeiro pela mesma mensagem de prova, depois por data próxima.
export function matchPurchases<C extends { id: string; sale_date: string | null; sale_proof: { messageId?: string }[] }>(
  purchases: Purchase[], cards: C[],
): (C | null)[] {
  const used = new Set<string>();
  const out: (C | null)[] = purchases.map(() => null);
  purchases.forEach((p, i) => {
    const ids = new Set(p.prova.map((x) => x.messageId));
    const c = cards.find((k) => !used.has(k.id) && k.sale_date && k.sale_proof.some((x) => x.messageId && ids.has(x.messageId)));
    if (c) { used.add(c.id); out[i] = c; }
  });
  purchases.forEach((p, i) => {
    if (out[i]) return;
    const c = cards
      .filter((k) => !used.has(k.id) && k.sale_date && Math.abs(daysBetween(k.sale_date, p.data)) <= 4)
      .sort((a, b) => Math.abs(daysBetween(a.sale_date!, p.data)) - Math.abs(daysBetween(b.sale_date!, p.data)))[0];
    if (c) { used.add(c.id); out[i] = c; }
  });
  return out;
}

// Fala da loja (ou da IA) que indica pagamento/entrega: vale reler a conversa atrás da compra.
export const TEAM_SALE_RE = /comprovante|pagamento (confirmad|aprovad|recebid|ok)|(pix|valor) (caiu|recebid|confirmad)|recebi (o|seu) (pix|pagamento)|pedido (confirmad|enviad|separad)|saiu (pra|para) (a )?entrega|motoboy|c[oó]digo de rastre/i;

// ── Loja passando a cliente para outro número ──
const PHONE_RE = /(?:\+?55[\s.-]*)?\(?\b([1-9]\d)\)?[\s.-]*(9?[\s.]?\d{4})[\s.-]?(\d{4})\b/g;
const INVITE_RE = /\b(chama|chame|chamar|fala|fale|falar|manda|mande|liga|ligue|adiciona|salva|atendo|atendimento|outro numero|outro whats|meu numero|meu whats|nesse numero|neste numero|nosso numero|novo numero|contato (da|do|dela|dele))\b/;
const REGISTER_RE = /\b(cpf|cep|cnpj|pix|chave|endereco|rua|bairro|quadra|comprovante|entrega|destinatario)\b/;

export function outsidePhones(text: string, known: string[]): string[] {
  const t = norm(text);
  const wa = [...text.matchAll(/wa\.me\/(\d{10,13})|phone=(\d{10,13})/gi)].map((m) => m[1] ?? m[2]);
  const invited = INVITE_RE.test(t) && !REGISTER_RE.test(t);
  const typed = invited ? [...text.matchAll(PHONE_RE)].map((m) => `${m[1]}${m[2]}${m[3]}`.replace(/\D/g, '')) : [];
  const tails = new Set(known.map((k) => (k ?? '').replace(/\D/g, '').slice(-8)).filter((k) => k.length === 8));
  return [...new Set([...wa, ...typed].map((p) => p.replace(/^55(?=\d{10,11}$)/, '')))].filter((p) => !tails.has(p.slice(-8)));
}

// ── Mensagem para a cliente (rascunho; só sai com aprovação) ──
// Muita loja salva o contato pelo cabelo ("Liso 60cm Maria"): isso não é nome de gente.
const NOT_NAMES = new Set(('null cliente sem nome studio salao loja espaco dona dra liso lisa ondulado ondulada cacheado cacheada cacho cachos crespo loiro loira preto preta castanho mega hair cabelo '
  + 'cabelos tela telas indiano vietnamita brasileiro peruano peruana natural lace peruca fita tictac biofibra fibra kit festa salon beauty nao novo nova').split(' '));
export function firstName(name: string | null): string {
  const n = (name ?? '').trim().split(/\s+/)[0]?.replace(/[^\p{L}'-]/gu, '') ?? '';
  if (n.length < 3 || NOT_NAMES.has(norm(n))) return '';
  return n[0].toUpperCase() + n.slice(1).toLowerCase();
}

export function draftMessage(reason: Reason, name: string | null, missingAmount = false): string {
  const n = firstName(name);
  const oi = n ? `Oi, ${n}! Tudo bem?` : 'Oi! Tudo bem?';
  if (missingAmount || reason === 'comprou') return `${oi} Que bom que deu certo a sua compra com a gente 😊 Pra deixar tudo registrado certinho aqui: qual foi o valor total que você pagou?`;
  const body: Partial<Record<Reason, string>> = {
    agendou: 'Passando pra saber se deu certo a sua visita aqui na loja 😊 Conseguiu levar o que você queria?',
    promete_data: 'Passando pra saber se deu certo a sua visita aqui na loja 😊 Conseguiu levar o que você queria?',
    promete_sem_data: 'Você comentou que passaria aqui na loja. Já conseguiu vir ou quer que eu veja um dia bom pra você? 😊',
    reservar: 'Você tinha pedido pra eu separar pra você. Deu certo a compra ou quer que eu continue guardando? 😊',
    pediu_pagamento: 'Vi que você pediu os dados pra pagamento. Deu certo, conseguiu finalizar? Se precisar de ajuda é só me falar 😊',
    espera_dinheiro: 'Você comentou que compraria nesses dias. Ainda quer? Posso deixar tudo encaminhado pra você 😊',
    espera_produto: 'Você estava esperando chegar uma novidade aqui. Ainda está procurando ou já conseguiu? 😊',
    quer_comprar: 'Você tinha gostado e queria fechar com a gente. Deu certo ou ficou alguma dúvida que eu possa te ajudar? 😊',
    pergunta_visita: 'Você perguntou sobre a nossa loja esses dias. Conseguiu vir? Ficou alguma dúvida? 😊',
  };
  return `${oi} ${body[reason]}`;
}

// "Ok", "tá bom", "obrigada", só emoji: a conversa acabou, ninguém está esperando resposta.
const CLOSING = new Set(('ok okay ta tah esta bom boa certo blz beleza obrigada obrigado obg brigada valeu vlw amem perfeito combinado entendi sim show otimo amiga amigo linda moca moco bem '
  + 'muito tudo de nada igualmente por enquanto kk kkk kkkk').split(' '));
export const isClosing = (text: string): boolean => !/[?]/.test(text) && !/^\[/.test(text.trim()) && norm(text).split(' ').filter(Boolean).every((w) => CLOSING.has(w));

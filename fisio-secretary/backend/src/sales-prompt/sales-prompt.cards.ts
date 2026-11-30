import { extractKeys } from '../evolution/pix-key-guard.util';

// Tela "Prompt de Vendas": o prompt dividido em cards, na ordem da conversa de venda.
// Tudo vira UM prompt só (compileSalesPrompt), gravado em custom_prompt_megahair ao ativar.

// Quem vê a tela. Piloto DALU; o tenant do admin entra para teste.
export const SALES_PROMPT_TENANT_IDS = new Set<string>([
  'd69c3b3a-5b96-4c7d-9bce-ea7c44533d5c', // DALU
  '2c562828-0fe9-43c8-bad0-77a931968afc', // admin (teste)
]);

export interface SalesPromptCard {
  key: string;
  title: string;
  hint: string;
  required?: boolean;
}

export const LOCKED_CARD = {
  key: 'sistema',
  title: 'Regras do sistema e agenda',
  hint: 'Regras que mantêm o agendamento e as travas funcionando. Só a equipe Convert Hair edita este card.',
};

export const SALES_PROMPT_CARDS: SalesPromptCard[] = [
  { key: 'identidade', title: 'Quem é a Lu', hint: 'Nome, jeito de falar, tom (caloroso, consultivo), uso de emoji, o objetivo dela na conversa.' },
  { key: 'abertura', title: 'Abertura', hint: 'Como responder a primeira mensagem e descobrir o que a cliente quer (comprar cabelo, aplicar, manutenção, outro serviço).' },
  { key: 'qualificacao', title: 'Qualificação', hint: 'Perguntas para entender a cliente: já usa mega hair? foto, método, cor, comprimento, quantidade. Uma pergunta por vez.' },
  { key: 'tecnicas', title: 'Técnicas', hint: 'Explicação de cada método (tela, fita, queratina, ponto americano…) e qual vídeo mandar de cada um.', required: true },
  { key: 'precos', title: 'Cabelos e preços', hint: 'Tabela de cabelos (tipo, cor, comprimento, preço por grama) e como calcular.', required: true },
  { key: 'combos', title: 'Combos e orçamentos', hint: 'Combos (cabelo + aplicação), avulsos e como montar o orçamento sem cobrar duas vezes.' },
  { key: 'manutencao', title: 'Manutenção e outros serviços', hint: 'Manutenção, progressiva, mechas, compra do cabelo da cliente e demais valores.' },
  { key: 'objecoes', title: 'Objeções', hint: '"Achei caro", "vou pensar", "medo de ficar artificial"… o que responder em cada uma.' },
  { key: 'fechamento', title: 'Fechamento e pagamento', hint: 'Como conduzir para o agendamento, sinal e formas de pagamento. A chave Pix precisa estar escrita aqui, senão a IA não consegue enviar.', required: true },
  { key: 'dados', title: 'Dados da DALU', hint: 'Endereço, dias e horários de funcionamento, Instagram, regras especiais de datas.' },
  { key: 'encaminhamento', title: 'Quando chamar uma pessoa', hint: 'Casos em que a IA para e passa para a equipe (reclamação, desconto fora da regra, pedido de falar com alguém…).' },
  { key: 'regras', title: 'Regras gerais', hint: 'O que a IA nunca deve fazer (inventar preço, prometer resultado, pressionar…).' },
];

const CARD_KEYS = new Set(SALES_PROMPT_CARDS.map((c) => c.key));

// Só guarda chaves conhecidas, com texto string. O card travado nunca vem da cliente.
export function sanitizeSections(input: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input || typeof input !== 'object') return out;
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (CARD_KEYS.has(k) && typeof v === 'string') out[k] = v.replace(/\r\n/g, '\n');
  }
  return out;
}

// Monta o prompt final. Determinístico (mesma entrada → mesmo texto, sem data nem nada
// variável) para não quebrar o cache implícito do Gemini. Card travado primeiro, depois os
// cards na ordem fixa; card vazio fica de fora.
export function compileSalesPrompt(lockedContent: string, sections: Record<string, string>): string {
  const parts: string[] = [];
  const locked = (lockedContent ?? '').trim();
  if (locked) parts.push(locked);
  for (const card of SALES_PROMPT_CARDS) {
    const text = (sections?.[card.key] ?? '').trim();
    if (text) parts.push(`## ${card.title.toUpperCase()}\n${text}`);
  }
  return parts.join('\n\n');
}

export interface SalesPromptWarning {
  kind: 'card_vazio' | 'pix_sumiu' | 'midia_inexistente';
  message: string;
}

// Avisos mostrados antes de ativar (não bloqueiam).
export function checkSalesPrompt(params: {
  sections: Record<string, string>;
  compiled: string;
  previousPrompt: string | null;
  mediaNames: string[];
}): SalesPromptWarning[] {
  const warnings: SalesPromptWarning[] = [];

  for (const card of SALES_PROMPT_CARDS) {
    if (card.required && !(params.sections?.[card.key] ?? '').trim()) {
      warnings.push({ kind: 'card_vazio', message: `O card "${card.title}" está vazio.` });
    }
  }

  // A trava de Pix só deixa a IA mandar chave que esteja escrita no prompt.
  const now = new Set(extractKeys(params.compiled).map((k) => k.norm));
  const seen = new Set<string>();
  for (const k of extractKeys(params.previousPrompt ?? '')) {
    if (seen.has(k.norm)) continue;
    seen.add(k.norm);
    if (!now.has(k.norm)) {
      warnings.push({ kind: 'pix_sumiu', message: `O ${k.kind} "${k.raw}" estava no prompt antigo e não está nos cards. Se for a chave Pix, a IA não vai conseguir enviá-la.` });
    }
  }

  const known = new Set(params.mediaNames.map((n) => n.trim().toLowerCase()));
  const missing = new Set<string>();
  for (const m of params.compiled.matchAll(/mediaName\s*=\s*"([^"]+)"/g)) {
    const name = m[1].trim();
    if (!known.has(name.toLowerCase())) missing.add(name);
  }
  for (const name of missing) {
    warnings.push({ kind: 'midia_inexistente', message: `A mídia "${name}" é citada nos cards mas não existe em Mídias.` });
  }

  return warnings;
}

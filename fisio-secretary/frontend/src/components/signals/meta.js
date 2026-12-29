import { CalendarCheck, Footprints, Bookmark, QrCode, Wallet, PackageSearch, Heart, MapPin, ShoppingBag, CalendarClock, Eye, MessageCircle, CircleDollarSign, CheckCircle2, XCircle } from 'lucide-react'

export const COLUMNS = [
  { id: 'vai_acontecer', label: 'Vai acontecer', hint: 'Prometeu, agendou ou separou. A data ainda não chegou.', icon: CalendarClock, dot: 'bg-sky-500', over: 'ring-sky-300 bg-sky-50' },
  { id: 'conferir', label: 'Conferir hoje', hint: 'O dia passou. Descubra se a pessoa comprou.', icon: Eye, dot: 'bg-amber-500', over: 'ring-amber-300 bg-amber-50' },
  { id: 'perguntamos', label: 'Perguntamos', hint: 'Mensagem enviada. Esperando a resposta.', icon: MessageCircle, dot: 'bg-violet-500', over: 'ring-violet-300 bg-violet-50' },
  { id: 'falta_valor', label: 'Falta o valor', hint: 'Comprou, mas o total ainda não foi confirmado.', icon: CircleDollarSign, dot: 'bg-orange-500', over: 'ring-orange-300 bg-orange-50' },
  { id: 'vendida', label: 'Venda confirmada', hint: 'Valor conferido. Entra na conta da parceria.', icon: CheckCircle2, dot: 'bg-emerald-500', over: 'ring-emerald-300 bg-emerald-50' },
  { id: 'nao_comprou', label: 'Não comprou', hint: 'Desistiu ou ficou 14 dias sem novidade.', icon: XCircle, dot: 'bg-gray-400', over: 'ring-gray-300 bg-gray-100' },
]

export const REASONS = {
  agendou: { label: 'Agendou', icon: CalendarCheck, tone: 'bg-sky-50 text-sky-700' },
  promete_data: { label: 'Prometeu ir', icon: Footprints, tone: 'bg-sky-50 text-sky-700' },
  reservar: { label: 'Pediu para separar', icon: Bookmark, tone: 'bg-violet-50 text-violet-700' },
  pediu_pagamento: { label: 'Pediu Pix ou link', icon: QrCode, tone: 'bg-emerald-50 text-emerald-700' },
  promete_sem_data: { label: 'Vai, sem data', icon: Footprints, tone: 'bg-gray-100 text-gray-600' },
  espera_dinheiro: { label: 'Compra quando receber', icon: Wallet, tone: 'bg-gray-100 text-gray-600' },
  quer_comprar: { label: 'Quer comprar', icon: Heart, tone: 'bg-gray-100 text-gray-600' },
  espera_produto: { label: 'Espera chegar', icon: PackageSearch, tone: 'bg-gray-100 text-gray-600' },
  pergunta_visita: { label: 'Perguntou da loja', icon: MapPin, tone: 'bg-gray-100 text-gray-600' },
  comprou: { label: 'Comprou', icon: ShoppingBag, tone: 'bg-emerald-50 text-emerald-700' },
}

export const SOURCES = {
  comprovante: 'Comprovante lido',
  escrito: 'Combinado na conversa',
  orcamento: 'Estimativa do orçamento',
  manual: 'Informado pela equipe',
}
export const OUTCOMES = { sem_novidade: 'Sem novidade', cancelada: 'Cancelada', nao_cliente: 'Não é cliente', nao_comprou: 'Não comprou' }

export const money = (v) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
export const personName = (c) => (c.lead_name && c.lead_name !== 'null' ? c.lead_name.trim() : '') || formatPhone(c.lead_phone)
// O comprovante entra na conversa como etiqueta técnica; aqui vira frase.
export const quoteText = (t) => {
  const r = /COMPROVANTE DE PAGAMENTO: R\$ (\d+(?:\.\d+)?)(?:.*?, (pix|cartao|ted|deposito|boleto|link))?/i.exec(t ?? '')
  return r ? `Comprovante de ${money(Number(r[1]))}${r[2] ? ` (${r[2].toLowerCase() === 'cartao' ? 'cartão' : r[2]})` : ''}` : `“${t}”`
}
export const shortDay = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '')
export const fullDay = (d) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '')
export const shiftDay = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const diff = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000)
export const relDay = (d, today) => {
  const n = diff(today, d)
  if (n === 0) return 'hoje'
  if (n === 1) return 'amanhã'
  if (n === -1) return 'ontem'
  if (n > 1 && n < 7) return `${['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'][new Date(`${d}T12:00:00Z`).getUTCDay()]}, ${shortDay(d)}`
  return n < 0 && n > -15 ? `há ${-n} dias` : shortDay(d)
}
export function formatPhone(p) {
  const n = String(p ?? '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '')
  return n.length >= 10 ? `(${n.slice(0, 2)}) ${n.slice(2, -4)}-${n.slice(-4)}` : p
}
export const dateTime = (iso) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

// A linha que responde "o que eu preciso saber agora?" sem abrir o cartão.
export function statusLine(c, today) {
  if (c.column === 'vendida') return { text: `Comprou ${relDay(c.sale_date, today)}`, tone: 'text-gray-500' }
  if (c.column === 'falta_valor') return { text: c.asked_at ? (c.replied ? 'Respondeu: veja o valor' : 'Perguntamos o valor') : `Comprou ${relDay(c.sale_date, today)}`, tone: c.replied ? 'text-emerald-700 font-medium' : 'text-gray-500' }
  if (c.column === 'nao_comprou') return { text: OUTCOMES[c.outcome] ?? 'Não comprou', tone: 'text-gray-500' }
  if (c.column === 'perguntamos') {
    if (c.replied) return { text: 'Respondeu: abra para ver', tone: 'text-emerald-700 font-medium' }
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(c.asked_at))
    return { text: `Perguntamos ${relDay(day, today)}, sem resposta`, tone: 'text-gray-500' }
  }
  if (['agendou', 'promete_data'].includes(c.reason) && c.expected_on) {
    return c.expected_on < today
      ? { text: `Ficou de vir ${relDay(c.expected_on, today)}`, tone: 'text-amber-700 font-medium' }
      : { text: `Vem ${relDay(c.expected_on, today)}`, tone: 'text-sky-700 font-medium' }
  }
  return { text: `Falou ${relDay(c.last_signal_on, today)}`, tone: c.column === 'conferir' ? 'text-amber-700 font-medium' : 'text-gray-500' }
}

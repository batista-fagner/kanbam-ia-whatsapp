import { useCallback, useEffect, useRef, useState } from 'react'
import { X, Send, Loader2, Bot, User, FileText, UserX, CalendarClock, History, Quote, ExternalLink } from 'lucide-react'
import { getSignalCard, moveSignalCard, editSignalCard, ignoreSignalLead, sendSignalMessage } from '../../services/api'
import { COLUMNS, REASONS, SOURCES, dateTime, formatPhone, fullDay, money, personName, quoteText, shiftDay, statusLine } from './meta'

const parseMoney = (s) => {
  const t = String(s).replace(/[^\d.,]/g, '')
  // "1.350,90", "1350.90" e "1.350" (milhar)
  const n = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t
  return n ? Number(n) : NaN
}
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition disabled:opacity-50'
const field = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-teal-600 focus:outline-none focus:ring-1 focus:ring-teal-600'

function Section({ icon: Icon, title, children }) {
  return (
    <section className="border-t border-gray-100 px-5 py-4">
      <h3 className="mb-3 flex items-center gap-1.5 text-sm font-semibold text-gray-900">{Icon && <Icon className="h-4 w-4 text-gray-400" />}{title}</h3>
      {children}
    </section>
  )
}

function SaleForm({ card, today, busy, onSave }) {
  const [amount, setAmount] = useState(card.sale_amount ? card.sale_amount.toFixed(2).replace('.', ',') : '')
  const [date, setDate] = useState(card.sale_date ?? today)
  const [items, setItems] = useState(card.sale_items ?? '')
  const value = parseMoney(amount)
  const valid = Number.isFinite(value) && value > 0 && date && date <= today
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (valid) onSave({ to: 'vendida', amount: value, saleDate: date, items }) }} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <label className="text-xs font-medium text-gray-600">Valor total (R$)
          <input autoFocus inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" className={`${field} mt-1 tabular-nums`} />
        </label>
        <label className="text-xs font-medium text-gray-600">Dia da compra
          <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className={`${field} mt-1`} />
        </label>
      </div>
      <label className="block text-xs font-medium text-gray-600">O que levou (opcional)
        <input value={items} onChange={(e) => setItems(e.target.value)} maxLength={200} className={`${field} mt-1`} />
      </label>
      <button type="submit" disabled={!valid || busy} className={`${btn} w-full bg-emerald-700 text-white hover:bg-emerald-800`}>
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}{card.column === 'vendida' ? 'Salvar correção' : 'Confirmar venda'}
      </button>
    </form>
  )
}

function MessageBody({ message: m }) {
  const url = /^https:\/\//.test(m.media_url ?? '') ? m.media_url : null
  const text = m.content ?? ''
  if (url && (m.message_type === 'image' || m.message_type === 'video')) {
    const caption = text.replace(/^\[(imagem|vídeo|mídia: [^\]]*)\]\s*/, '').trim()
    return (
      <>
        {m.message_type === 'video'
          ? <video src={url} controls preload="metadata" className="max-h-72 max-w-full rounded-xl" />
          : <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="Foto da conversa" loading="lazy" className="max-h-72 max-w-full rounded-xl object-cover" /></a>}
        {caption && <p className="mt-1 whitespace-pre-wrap break-words">{caption}</p>}
      </>
    )
  }
  if (text === '[imagem]') return <p className="italic opacity-80">📷 Foto (não ficou salva no histórico)</p>
  return (
    <>
      <p className="whitespace-pre-wrap break-words">{text}</p>
      {url && <a href={url} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs underline">Abrir arquivo <ExternalLink className="h-3 w-3" /></a>}
    </>
  )
}

function Conversation({ messages, proofIds }) {
  const box = useRef(null)
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight }, [messages])
  if (!messages.length) return <p className="text-sm text-gray-500">Nenhuma mensagem guardada.</p>
  return (
    <div ref={box} className="max-h-[420px] space-y-2 overflow-y-auto rounded-xl bg-gray-50 p-3">
      {messages.map((m) => {
        const mine = m.direction === 'outbound'
        const proof = proofIds.has(m.id)
        const receipt = m.label?.startsWith('[COMPROVANTE')
        return (
          <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${mine ? 'bg-teal-700 text-white' : 'border border-gray-200 bg-white text-gray-800'} ${proof ? 'ring-2 ring-amber-400' : ''}`}>
              {receipt && <p className="mb-1 flex items-center gap-1 text-xs font-semibold text-emerald-700"><FileText className="h-3.5 w-3.5" />{quoteText(m.label)}</p>}
              <MessageBody message={m} />
              <p className={`mt-1 flex items-center gap-1 text-[11px] ${mine ? 'text-teal-100' : 'text-gray-500'}`}>
                {mine && (m.sender === 'ai' ? <><Bot className="h-3 w-3" /> IA</> : <><User className="h-3 w-3" /> Equipe</>)} {dateTime(m.created_at)}
              </p>
            </div>
          </div>
        )
      })}
    </div>
  )
}

// saleFirst: o cartão foi solto em "Venda confirmada" sem valor — abre já no formulário.
export default function SignalDrawer({ cardId, today, saleFirst, onClose, onChanged }) {
  const [card, setCard] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [text, setText] = useState('')
  const [notes, setNotes] = useState('')
  const [confirming, setConfirming] = useState('')
  const [showSale, setShowSale] = useState(!!saleFirst)

  const apply = useCallback((c, keepText) => { setCard(c); setNotes(c.notes ?? ''); if (!keepText) setText(c.draft) }, [])
  useEffect(() => {
    let alive = true
    getSignalCard(cardId).then((c) => { if (alive) apply(c) }).catch((e) => alive && setError(e.message))
    return () => { alive = false }
  }, [cardId, apply])
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const run = async (key, fn, { close } = {}) => {
    setBusy(key); setError('')
    try {
      const c = await fn()
      onChanged()
      if (close) return onClose()
      if (c?.id) apply(c)
      setConfirming(''); setShowSale(false)
    } catch (e) {
      setError(e.message); setConfirming('')
      // Um envio sem confirmação muda o cartão no servidor: mostra o estado real.
      getSignalCard(cardId).then((c) => apply(c, true)).catch(() => {})
    } finally { setBusy('') }
  }
  const move = (body) => run(body.to, () => moveSignalCard(cardId, body))

  const open = card && ['vai_acontecer', 'conferir', 'perguntamos'].includes(card.column)
  const sale = card && ['vendida', 'falta_valor'].includes(card.column)
  const canAsk = card && (open || card.column === 'falta_valor') && !card.lead_deleted
  const column = card && COLUMNS.find((c) => c.id === card.column)
  const status = card && statusLine(card, today)
  const proofIds = new Set([...(card?.signals ?? []), ...(card?.sale_proof ?? [])].map((s) => s.messageId))

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Detalhes do cartão">
      <button aria-label="Fechar" className="absolute inset-0 cursor-default bg-gray-900/30" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-[520px] flex-col bg-white shadow-2xl">
        <button onClick={onClose} title="Fechar" className="absolute right-3 top-3 z-10 rounded-lg p-1.5 text-gray-500 hover:bg-gray-100"><X className="h-5 w-5" /></button>
        {!card && !error && <div className="flex flex-1 items-center justify-center text-gray-400"><Loader2 className="h-6 w-6 animate-spin" /></div>}
        {!card && error && <p className="m-5 mt-12 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {card && (
          <>
            <header className="px-5 pb-4 pr-14 pt-5">
              <p className="text-xs text-gray-500">{card.store}</p>
              <h2 className="truncate text-xl font-bold text-gray-900">{personName(card)}</h2>
              <p className="text-sm tabular-nums text-gray-500">{formatPhone(card.lead_phone)}</p>
              <p className="mt-2 flex flex-wrap items-center gap-x-2 text-sm">
                <span className={`h-2 w-2 rounded-full ${column.dot}`} /><span className="font-medium text-gray-900">{column.label}</span>
                <span className={status.tone}>{status.text}</span>
              </p>
            </header>
            {error && <p role="alert" className="mx-5 mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <div className="flex-1 overflow-y-auto">
              {(sale || showSale) && (
                <Section title={showSale ? 'Qual foi o valor?' : 'Compra'}>
                  {showSale ? <SaleForm card={card} today={today} busy={!!busy} onSave={move} /> : (
                    <div className="flex items-end justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-2xl font-bold tabular-nums text-gray-900">{card.sale_amount ? money(card.sale_amount) : 'Sem valor'}</p>
                        <p className="text-sm text-gray-500">{[SOURCES[card.amount_source], fullDay(card.sale_date)].filter(Boolean).join(', ')}</p>
                        {card.sale_items && <p className="mt-1 text-sm text-gray-700">{card.sale_items}</p>}
                        {card.column === 'vendida' && <p className="mt-1 text-sm font-medium text-emerald-700">Sua parte ({card.commission_pct}%): {money((card.sale_amount * card.commission_pct) / 100)}</p>}
                      </div>
                      <button onClick={() => setShowSale(true)} className={`${btn} shrink-0 ${card.column === 'falta_valor' ? 'bg-emerald-700 text-white hover:bg-emerald-800' : 'border border-gray-300 text-gray-700 hover:bg-gray-50'}`}>{card.column === 'falta_valor' ? 'Confirmar valor' : 'Corrigir'}</button>
                    </div>
                  )}
                </Section>
              )}

              <Section icon={Quote} title="O que a cliente disse">
                <ul className="space-y-2.5">
                  {[...(card.sale_proof ?? []).map((p) => ({ ...p, motivo: 'comprou' })), ...[...(card.signals ?? [])].reverse()].slice(0, 8).map((s, i) => {
                    const r = REASONS[s.motivo] ?? REASONS.quer_comprar
                    return (
                      <li key={i} className="text-sm">
                        <p className="text-gray-800">{quoteText(s.trecho)}</p>
                        <p className="mt-0.5 text-xs text-gray-500">{s.motivo === 'comprou' ? 'Prova da compra' : r.label}, {fullDay(s.h)} às {s.h.slice(11)}</p>
                      </li>
                    )
                  })}
                  {!card.signals?.length && !card.sale_proof?.length && <li className="text-sm text-gray-500">Sem frase registrada.</li>}
                </ul>
              </Section>

              {canAsk && (
                <Section icon={Send} title={card.column === 'falta_valor' ? 'Perguntar o valor' : 'Perguntar se comprou'}>
                  <textarea value={text} onChange={(e) => { setText(e.target.value); setConfirming('') }} rows={4} maxLength={1500} aria-label="Mensagem para a cliente" className={`${field} resize-y leading-relaxed`} />
                  {card.asked_at && <p className="mt-1 text-xs text-gray-500">Última mensagem nossa em {dateTime(card.asked_at)}.</p>}
                  {confirming === 'send' ? (
                    <div className="mt-2 rounded-lg bg-amber-50 p-3">
                      <p className="text-sm text-amber-900">Vai sair do WhatsApp de <b>{card.store}</b> para <b>{personName(card)}</b>. Enviar agora?</p>
                      <div className="mt-2 flex gap-2">
                        <button onClick={() => run('send', () => sendSignalMessage(cardId, text))} disabled={!!busy} className={`${btn} bg-teal-700 text-white hover:bg-teal-800`}>{busy === 'send' && <Loader2 className="h-4 w-4 animate-spin" />}Sim, enviar</button>
                        <button onClick={() => setConfirming('')} disabled={!!busy} className={`${btn} text-gray-700 hover:bg-amber-100`}>Voltar</button>
                      </div>
                    </div>
                  ) : (
                    <button onClick={() => setConfirming('send')} disabled={!!busy || text.trim().length < 5} className={`${btn} mt-2 bg-teal-700 text-white hover:bg-teal-800`}><Send className="h-4 w-4" />Enviar pelo WhatsApp da loja</button>
                  )}
                </Section>
              )}

              <Section title="Conversa"><Conversation messages={card.messages} proofIds={proofIds} /></Section>

              <Section title="Anotação da equipe">
                <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={2000} placeholder="Ex.: liguei, vai passar no sábado" className={`${field} resize-y`} />
                {notes !== (card.notes ?? '') && <button onClick={() => run('notes', () => editSignalCard(cardId, { notes }))} disabled={!!busy} className={`${btn} mt-2 border border-gray-300 text-gray-700 hover:bg-gray-50`}>Salvar anotação</button>}
              </Section>

              <Section icon={History} title="Histórico">
                <ol className="space-y-2">
                  {card.events.map((e, i) => <li key={i} className="text-sm text-gray-700">{e.text}<span className="block text-xs text-gray-500">{dateTime(e.created_at)}{e.by_user ? `, ${e.by_user}` : ', IA'}</span></li>)}
                </ol>
              </Section>

              <div className="border-t border-gray-100 px-5 py-4">
                {confirming === 'ignore' ? (
                  <div className="rounded-lg bg-gray-100 p-3 text-sm text-gray-700">
                    A IA para de ler esta conversa e as vendas dela saem da conta.
                    <div className="mt-2 flex gap-2">
                      <button onClick={() => run('ignore', () => ignoreSignalLead(cardId), { close: true })} disabled={!!busy} className={`${btn} bg-gray-800 text-white`}>Não é cliente</button>
                      <button onClick={() => setConfirming('')} className={`${btn} text-gray-700`}>Voltar</button>
                    </div>
                  </div>
                ) : (
                  <button onClick={() => setConfirming('ignore')} className="inline-flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-800"><UserX className="h-4 w-4" />É funcionária, fornecedor ou teste</button>
                )}
              </div>
            </div>

            {(open || card.column === 'falta_valor' || card.column === 'nao_comprou') && !showSale && (
              <footer className="flex flex-wrap gap-2 border-t border-gray-200 bg-white px-5 py-3">
                {open && <button onClick={() => setShowSale(true)} className={`${btn} bg-emerald-700 text-white hover:bg-emerald-800`}>Comprou</button>}
                {card.column !== 'nao_comprou' && <button onClick={() => move({ to: 'nao_comprou' })} disabled={!!busy} className={`${btn} border border-gray-300 text-gray-700 hover:bg-gray-50`}>Não comprou</button>}
                {open && (
                  <label className={`${btn} relative cursor-pointer border border-gray-300 text-gray-700 hover:bg-gray-50`}>
                    <CalendarClock className="h-4 w-4" />Conferir em
                    <input type="date" min={today} value={card.follow_up_on && card.follow_up_on >= today ? card.follow_up_on : shiftDay(today, 1)} onChange={(e) => e.target.value >= today && run('date', () => editSignalCard(cardId, { followUpOn: e.target.value }))} className="w-[118px] bg-transparent text-sm focus:outline-none" />
                  </label>
                )}
                {card.column === 'nao_comprou' && <button onClick={() => move({ to: 'conferir' })} disabled={!!busy} className={`${btn} border border-gray-300 text-gray-700 hover:bg-gray-50`}>Reabrir</button>}
              </footer>
            )}
          </>
        )}
      </aside>
    </div>
  )
}

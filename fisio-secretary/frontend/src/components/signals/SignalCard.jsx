import { useDraggable } from '@dnd-kit/core'
import { MessageCircleReply, Trash2 } from 'lucide-react'
import { REASONS, SOURCES, money, personName, quoteText, statusLine } from './meta'

export function CardFace({ card, today, showStore, dragging }) {
  const reason = REASONS[card.reason] ?? REASONS.quer_comprar
  const Icon = reason.icon
  const status = statusLine(card, today)
  const sale = ['vendida', 'falta_valor'].includes(card.column)
  const quote = sale ? card.sale_proof?.[0]?.trecho : card.signals?.at(-1)?.trecho
  return (
    <div className={`rounded-xl border bg-white p-3 text-left transition ${dragging ? 'rotate-1 border-teal-300 shadow-xl' : 'border-gray-200 hover:border-gray-300 hover:shadow-md'}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-gray-900">{personName(card)}</p>
          {showStore && <p className="truncate text-xs text-gray-500">{card.store}</p>}
        </div>
        {card.replied && !['vendida', 'nao_comprou'].includes(card.column) && (
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700" title="A cliente respondeu"><MessageCircleReply className="h-3.5 w-3.5" /></span>
        )}
      </div>
      {sale && (
        <p className="mt-2 text-lg font-bold tabular-nums leading-tight text-gray-900">
          {card.sale_amount ? <>{card.column === 'falta_valor' && <span className="text-sm font-medium text-gray-500">{['comprovante', 'escrito'].includes(card.amount_source) ? 'pagou ' : 'cerca de '}</span>}{money(card.sale_amount)}</> : <span className="text-sm font-medium text-orange-700">Valor não encontrado</span>}
        </p>
      )}
      {quote && <p className="mt-2 line-clamp-2 text-[13px] leading-snug text-gray-600">{quoteText(quote)}</p>}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
        {card.column === 'vendida'
          ? <span className="text-xs text-gray-500">{SOURCES[card.amount_source]}</span>
          : <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium ${reason.tone}`}><Icon className="h-3 w-3" />{reason.label}</span>}
        <span className={`text-xs ${status.tone}`}>{status.text}</span>
      </div>
      {card.lead_deleted && <p className="mt-2 flex items-center gap-1 text-xs font-medium text-red-700"><Trash2 className="h-3 w-3" /> A loja apagou este contato</p>}
    </div>
  )
}

export default function SignalCard({ card, today, showStore, onOpen }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: card.id })
  return (
    <div
      ref={setNodeRef} {...attributes} {...listeners}
      onClick={() => onOpen(card.id)}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen(card.id) }}
      className={`cursor-pointer rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${isDragging ? 'opacity-30' : ''}`}
    >
      <CardFace card={card} today={today} showStore={showStore} />
    </div>
  )
}

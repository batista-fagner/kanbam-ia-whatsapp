import { useState } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { ChevronsLeft, ChevronsRight } from 'lucide-react'
import SignalCard from './SignalCard'
import { money } from './meta'

const PAGE = 40

export default function SignalColumn({ column, cards, today, showStore, onOpen, collapsible }) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id })
  const [collapsed, setCollapsed] = useState(!!collapsible)
  const [limit, setLimit] = useState(PAGE)
  const total = ['vendida', 'falta_valor'].includes(column.id) ? cards.reduce((a, c) => a + (c.sale_amount ?? 0), 0) : 0

  if (collapsed) {
    return (
      <button ref={setNodeRef} onClick={() => setCollapsed(false)} title={`Abrir ${column.label}`}
        className={`flex w-11 shrink-0 flex-col items-center gap-3 rounded-2xl py-3 text-gray-600 transition ${isOver ? `ring-2 ${column.over}` : 'bg-gray-100 hover:bg-gray-200'}`}>
        <ChevronsLeft className="h-4 w-4 text-gray-400" />
        <span className="rounded-full bg-white px-1.5 text-xs font-semibold tabular-nums">{cards.length}</span>
        <span className="text-sm font-semibold [writing-mode:vertical-rl]">{column.label}</span>
      </button>
    )
  }
  return (
    <section ref={setNodeRef} aria-label={column.label}
      className={`flex min-w-[204px] flex-1 flex-col rounded-2xl transition ${isOver ? `ring-2 ${column.over}` : 'bg-gray-100'}`}>
      <header className="px-3 pb-2 pt-3">
        <div className="flex items-center gap-2">
          <span className={`h-2 w-2 shrink-0 rounded-full ${column.dot}`} />
          <h2 className="whitespace-nowrap text-sm font-semibold text-gray-900">{column.label}</h2>
          <span className="text-sm tabular-nums text-gray-500">{cards.length}</span>
          {collapsible && <button onClick={() => setCollapsed(true)} title="Recolher" className="ml-auto rounded p-0.5 text-gray-400 hover:bg-gray-200"><ChevronsRight className="h-4 w-4" /></button>}
        </div>
        <p className="mt-1 text-xs leading-snug text-gray-500">{column.hint}{total > 0 && <span className="font-medium text-gray-700"> {money(total)}</span>}</p>
      </header>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2 pb-3">
        {cards.slice(0, limit).map((c) => <SignalCard key={c.id} card={c} today={today} showStore={showStore} onOpen={onOpen} />)}
        {cards.length > limit && <button onClick={() => setLimit((l) => l + PAGE)} className="w-full rounded-lg py-2 text-xs font-medium text-gray-600 hover:bg-gray-200">Mostrar mais {Math.min(PAGE, cards.length - limit)}</button>}
        {!cards.length && <p className="px-2 py-8 text-center text-xs text-gray-500">Nada aqui agora</p>}
      </div>
    </section>
  )
}

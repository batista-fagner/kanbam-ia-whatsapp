import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DndContext, DragOverlay, PointerSensor, pointerWithin, useSensor, useSensors } from '@dnd-kit/core'
import { AlertTriangle, ChevronLeft, ChevronRight, Download, Loader2, MessageSquareOff, PhoneForwarded, Radar, RefreshCw, Search, Settings2, Trash2, TrendingDown, WifiOff, Clock } from 'lucide-react'
import { dismissSignalAlert, getSignalsBoard, moveSignalCard } from '../services/api'
import { COLUMNS, SOURCES, formatPhone, fullDay, money, personName } from '../components/signals/meta'
import SignalColumn from '../components/signals/SignalColumn'
import { CardFace } from '../components/signals/SignalCard'
import SignalDrawer from '../components/signals/SignalDrawer'
import MonitoredClients from '../components/signals/MonitoredClients'

const ALERT_ICONS = { desconectado: WifiOff, queda: TrendingDown, sem_resposta: Clock, outro_numero: PhoneForwarded, apagado: Trash2, leitura: MessageSquareOff }
const monthNow = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()).slice(0, 7)
const shiftMonth = (m, n) => { const d = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5) - 1 + n, 1)); return d.toISOString().slice(0, 7) }
const monthLabel = (m) => { const s = new Date(`${m}-15T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }); return s[0].toUpperCase() + s.slice(1) }

function Stat({ label, value, sub, tone = 'text-gray-900' }) {
  return (
    <div className="min-w-[150px] flex-1 px-5 py-3.5 first:pl-0">
      <p className="text-xs text-gray-500">{label}</p>
      <p className={`mt-0.5 text-2xl font-bold tabular-nums leading-tight ${tone}`}>{value}</p>
      <p className="mt-0.5 text-xs text-gray-500">{sub}</p>
    </div>
  )
}

function downloadCsv(sales, month) {
  // Texto que começa com = + - @ viraria fórmula ao abrir na planilha.
  const cell = (v) => `"${String(v ?? '').replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`
  const num = (v) => (v ?? 0).toFixed(2).replace('.', ',')
  const rows = [['Data', 'Loja', 'Cliente', 'Telefone', 'O que levou', 'Valor', 'Origem do valor', 'Parte %', 'Sua parte'],
    ...sales.map((c) => [fullDay(c.sale_date), c.store, personName(c), formatPhone(c.lead_phone), c.sale_items, num(c.sale_amount), SOURCES[c.amount_source], num(c.commission_pct), num((c.sale_amount * c.commission_pct) / 100)])]
  const url = URL.createObjectURL(new Blob([`\ufeff${rows.map((r) => r.map(cell).join(';')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: `vendas-parceria-${month}.csv` })
  a.click(); URL.revokeObjectURL(url)
}

function SalesTable({ sales, totals, month, onOpen, showStore }) {
  if (!sales.length) return <p className="rounded-2xl bg-white py-16 text-center text-sm text-gray-500">Nenhuma venda confirmada em {monthLabel(month).toLowerCase()}.</p>
  return (
    <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
      <div className="flex items-center justify-between px-5 py-3">
        <p className="text-sm text-gray-600">{sales.length} {sales.length === 1 ? 'venda confirmada' : 'vendas confirmadas'}. “Falta o valor” não entra nesta conta.</p>
        <button onClick={() => downloadCsv(sales, month)} className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50"><Download className="h-4 w-4" />Baixar planilha</button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead><tr className="border-y border-gray-200 text-left text-xs text-gray-500">{['Data', 'Cliente', 'O que levou', 'De onde veio o valor'].map((h) => <th key={h} className="px-5 py-2 font-medium">{h}</th>)}<th className="px-5 py-2 text-right font-medium">Valor</th><th className="px-5 py-2 text-right font-medium">Sua parte</th></tr></thead>
          <tbody>
            {sales.map((c) => (
              <tr key={c.id} onClick={() => onOpen(c.id)} className="cursor-pointer border-b border-gray-100 hover:bg-gray-50">
                <td className="px-5 py-2.5 tabular-nums text-gray-600">{fullDay(c.sale_date)}</td>
                <td className="px-5 py-2.5"><button className="text-left font-medium text-gray-900">{personName(c)}</button>{showStore && <span className="block text-xs text-gray-500">{c.store}</span>}</td>
                <td className="max-w-[280px] truncate px-5 py-2.5 text-gray-600" title={c.sale_items ?? ''}>{c.sale_items ?? 'Não informado'}</td>
                <td className="px-5 py-2.5 text-gray-600">{SOURCES[c.amount_source]}</td>
                <td className="px-5 py-2.5 text-right font-medium tabular-nums text-gray-900">{money(c.sale_amount)}</td>
                <td className="px-5 py-2.5 text-right tabular-nums text-emerald-700">{money((c.sale_amount * c.commission_pct) / 100)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr className="font-bold text-gray-900"><td className="px-5 py-3" colSpan={4}>Total de {monthLabel(month).toLowerCase()}</td><td className="px-5 py-3 text-right tabular-nums">{money(totals.revenue)}</td><td className="px-5 py-3 text-right tabular-nums text-emerald-700">{money(totals.commission)}</td></tr></tfoot>
        </table>
      </div>
    </div>
  )
}

function Alerts({ alerts, cards, showStore, onOpen, onDismiss }) {
  if (!alerts.length) return <p className="rounded-2xl bg-white py-16 text-center text-sm text-gray-500">Nenhum aviso. Tudo sob controle.</p>
  const known = new Set(cards.map((c) => c.id))
  return (
    <ul className="space-y-2">
      {alerts.map((a) => {
        const Icon = ALERT_ICONS[a.kind] ?? AlertTriangle
        return (
          <li key={a.id} className="flex items-start gap-3 rounded-2xl border border-gray-200 bg-white p-4">
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${a.severity === 'alta' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800'}`}><Icon className="h-4 w-4" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-gray-900">{a.title}</p>
              <p className="text-sm text-gray-600">{a.detail}</p>
              <p className="mt-1 text-xs text-gray-500">{showStore ? `${a.store}, ` : ''}{new Date(a.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })}</p>
            </div>
            <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
              {a.card_id && known.has(a.card_id) && <button onClick={() => onOpen(a.card_id)} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">Ver cartão</button>}
              {a.kind === 'outro_numero' && <button onClick={() => onDismiss(a.id, true)} title="Não avisar mais sobre este número" className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">Número conhecido</button>}
              <button onClick={() => onDismiss(a.id, false)} className="rounded-lg px-3 py-1.5 text-sm font-medium text-gray-600 hover:bg-gray-100">Já vi</button>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

export default function SalesSignalsPage() {
  const [month, setMonth] = useState(monthNow)
  const [store, setStore] = useState('')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState('quadro')
  const [search, setSearch] = useState('')
  const [openCard, setOpenCard] = useState(null) // { id, sale }
  const [showClients, setShowClients] = useState(false)
  const [dragId, setDragId] = useState(null)
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
  const lastReq = useRef(0)

  // Sempre carrega todas as lojas e filtra na tela: trocar de loja é instantâneo.
  const load = useCallback(async () => {
    const req = ++lastReq.current
    setLoading(true)
    try { const d = await getSignalsBoard({ month }); if (req === lastReq.current) { setData(d); setError('') } }
    catch (e) { if (req === lastReq.current) setError(e.message) }
    finally { if (req === lastReq.current) setLoading(false) }
  }, [month])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden && !dragId) load() }, 60000)
    return () => clearInterval(t)
  }, [load, dragId])

  const stores = useMemo(() => {
    const m = new Map()
    for (const c of [...(data?.cards ?? []), ...(data?.alerts ?? [])]) m.set(c.tenant_id, c.store)
    return [...m].sort((a, b) => a[1].localeCompare(b[1]))
  }, [data])
  const scoped = useMemo(() => (data?.cards ?? []).filter((c) => !store || c.tenant_id === store), [data, store])
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase(); const digits = q.replace(/\D/g, '')
    return q ? scoped.filter((c) => personName(c).toLowerCase().includes(q) || (digits.length >= 3 && c.lead_phone.includes(digits))) : scoped
  }, [scoped, search])
  const alerts = useMemo(() => (data?.alerts ?? []).filter((a) => !store || a.tenant_id === store), [data, store])
  const totals = useMemo(() => {
    const sold = scoped.filter((c) => c.column === 'vendida'); const missing = scoped.filter((c) => c.column === 'falta_valor')
    const sum = (xs, f) => xs.reduce((a, c) => a + f(c), 0)
    return {
      toCheck: scoped.filter((c) => c.column === 'conferir' && c.priority === 'alta').length, replied: scoped.filter((c) => c.replied && ['perguntamos', 'falta_valor'].includes(c.column)).length,
      sales: sold.length, revenue: sum(sold, (c) => c.sale_amount ?? 0), commission: sum(sold, (c) => ((c.sale_amount ?? 0) * (c.commission_pct ?? 0)) / 100),
      missing: missing.length, estimate: sum(missing, (c) => c.sale_amount ?? 0),
    }
  }, [scoped])

  const onBoard = visible.filter((c) => c.priority === 'alta')
  const watching = visible.filter((c) => c.priority !== 'alta' && ['vai_acontecer', 'conferir'].includes(c.column))
  const sales = visible.filter((c) => c.column === 'vendida').sort((a, b) => b.sale_date.localeCompare(a.sale_date))
  const showStore = !store && stores.length > 1
  const today = data?.today

  const onDragEnd = async ({ active, over }) => {
    setDragId(null)
    const card = data.cards.find((c) => c.id === active.id)
    if (!over || !card || over.id === card.column) return
    // Venda só entra com valor conferido: solta aqui e o formulário abre.
    if (over.id === 'vendida') return setOpenCard({ id: card.id, sale: true })
    const before = data
    setData({ ...data, cards: data.cards.map((c) => (c.id === card.id ? { ...c, column: over.id, asked_at: over.id === 'perguntamos' ? c.asked_at ?? new Date().toISOString() : c.asked_at, sale_date: over.id === 'falta_valor' ? c.sale_date ?? today : c.sale_date } : c)) })
    try { await moveSignalCard(card.id, { to: over.id }); load() } catch (e) { setData(before); setError(e.message) }
  }
  const dismiss = async (id, knownPhone) => {
    try { await dismissSignalAlert(id, knownPhone); load() } catch (e) { setError(e.message) }
  }

  const tabs = [
    { id: 'quadro', label: 'Quadro' },
    { id: 'observar', label: 'Só observar', count: watching.length },
    { id: 'vendas', label: 'Vendas do mês', count: sales.length },
    { id: 'avisos', label: 'Avisos', count: alerts.length, urgent: alerts.some((a) => a.severity === 'alta') },
  ]
  const dragCard = dragId && data?.cards.find((c) => c.id === dragId)

  return (
    <div className="flex h-screen min-w-0 flex-col">
      <header className="border-b border-gray-200 bg-white px-6 pt-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="mr-auto text-xl font-bold text-gray-900">Sinais de compra</h1>
          <label className="relative"><span className="sr-only">Buscar cliente</span><Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar cliente" className="w-44 rounded-lg border border-gray-300 py-1.5 pl-8 pr-2 text-sm focus:border-teal-600 focus:outline-none focus:ring-1 focus:ring-teal-600" /></label>
          {stores.length > 1 && <select aria-label="Loja" value={store} onChange={(e) => setStore(e.target.value)} className="max-w-[200px] rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-800"><option value="">Todas as lojas</option>{stores.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>}
          <div className="flex items-center rounded-lg border border-gray-300 text-sm">
            <button onClick={() => setMonth(shiftMonth(month, -1))} title="Mês anterior" className="p-1.5 text-gray-500 hover:text-gray-900"><ChevronLeft className="h-4 w-4" /></button>
            <span className="min-w-[128px] text-center text-gray-800">{monthLabel(month)}</span>
            <button onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= monthNow()} title="Próximo mês" className="p-1.5 text-gray-500 hover:text-gray-900 disabled:opacity-30"><ChevronRight className="h-4 w-4" /></button>
          </div>
          <button onClick={load} title="Atualizar" className="rounded-lg border border-gray-300 p-2 text-gray-600 hover:bg-gray-50"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /></button>
          <button onClick={() => setShowClients(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-800"><Settings2 className="h-4 w-4" />Clientes monitorados</button>
        </div>
        <div className="mt-2 flex divide-x divide-gray-100 overflow-x-auto">
          <Stat label="Conferir hoje" value={totals.toCheck} sub={totals.replied ? `${totals.replied} ${totals.replied === 1 ? 'cliente respondeu' : 'clientes responderam'}` : 'clientes para acompanhar'} tone={totals.toCheck ? 'text-amber-700' : undefined} />
          <Stat label="Vendas confirmadas" value={money(totals.revenue)} sub={`${totals.sales} no mês`} />
          <Stat label="Sua parte" value={money(totals.commission)} sub="só sobre venda confirmada" tone="text-emerald-700" />
          <Stat label="Falta o valor" value={totals.missing} sub={totals.estimate ? `${money(totals.estimate)} a confirmar` : 'compras sem total'} />
        </div>
        <nav className="flex gap-5" aria-label="Visões">
          {tabs.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined} className={`-mb-px flex items-center gap-1.5 border-b-2 py-2.5 text-sm font-medium transition ${tab === t.id ? 'border-teal-700 text-teal-800' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>
              {t.label}{t.count > 0 && <span className={`rounded-full px-1.5 text-xs tabular-nums ${t.urgent ? 'bg-red-600 text-white' : 'bg-gray-100 text-gray-600'}`}>{t.count}</span>}
            </button>
          ))}
        </nav>
      </header>

      {error && <p role="alert" className="mx-6 mt-3 flex items-center justify-between rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}<button onClick={() => setError('')} className="font-medium underline">Fechar</button></p>}

      <main className="min-h-0 flex-1 overflow-auto p-4">
        {!data ? (!error && <Loader2 className="mx-auto mt-24 h-7 w-7 animate-spin text-gray-400" />)
          : !data.cards.length && !data.alerts.length && month === monthNow() ? (
            <div className="mx-auto mt-20 max-w-md text-center">
              <Radar className="mx-auto h-10 w-10 text-teal-700" />
              <h2 className="mt-3 text-lg font-bold text-gray-900">Nenhum sinal por aqui ainda</h2>
              <p className="mt-1 text-sm text-gray-600">Ligue uma loja e a IA lê as conversas dela a cada 20 minutos. Quem prometer ir, agendar ou pedir o Pix aparece aqui.</p>
              <button onClick={() => setShowClients(true)} className="mt-4 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800">Escolher clientes</button>
            </div>
          ) : tab === 'quadro' ? (
            <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={(e) => setDragId(e.active.id)} onDragEnd={onDragEnd} onDragCancel={() => setDragId(null)}>
              <div className="flex h-full min-h-[420px] gap-3">
                {COLUMNS.map((col) => <SignalColumn key={col.id} column={col} cards={col.id === 'vendida' ? sales : onBoard.filter((c) => c.column === col.id)} today={today} showStore={showStore} onOpen={(id) => setOpenCard({ id })} collapsible={col.id === 'nao_comprou'} />)}
              </div>
              <DragOverlay>{dragCard ? <CardFace card={dragCard} today={today} showStore={showStore} dragging /> : null}</DragOverlay>
            </DndContext>
          ) : tab === 'observar' ? (
            <>
              <p className="mb-3 text-sm text-gray-600">Sinais mais fracos: poucos viram venda, mas alguns são de quem compra no balcão. Não precisa mandar mensagem.</p>
              {watching.length ? (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
                  {watching.map((c) => <button key={c.id} onClick={() => setOpenCard({ id: c.id })} className="rounded-xl text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"><CardFace card={c} today={today} showStore={showStore} /></button>)}
                </div>
              ) : <p className="rounded-2xl bg-white py-16 text-center text-sm text-gray-500">Nada para observar agora.</p>}
            </>
          ) : tab === 'vendas' ? <SalesTable sales={sales} totals={{ revenue: sales.reduce((a, c) => a + c.sale_amount, 0), commission: sales.reduce((a, c) => a + (c.sale_amount * c.commission_pct) / 100, 0) }} month={month} showStore={showStore} onOpen={(id) => setOpenCard({ id })} />
            : <Alerts alerts={alerts} cards={data.cards} showStore={showStore} onOpen={(id) => setOpenCard({ id })} onDismiss={dismiss} />}
      </main>

      {openCard && <SignalDrawer key={openCard.id} cardId={openCard.id} saleFirst={openCard.sale} today={today} onClose={() => setOpenCard(null)} onChanged={load} />}
      {showClients && <MonitoredClients onClose={() => setShowClients(false)} onChanged={load} />}
    </div>
  )
}

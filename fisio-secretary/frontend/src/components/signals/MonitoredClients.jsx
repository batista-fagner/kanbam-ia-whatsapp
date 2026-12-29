import { useCallback, useEffect, useState } from 'react'
import { X, Loader2, FileCheck2, FileX2, WifiOff } from 'lucide-react'
import { getMonitoredClients, saveMonitoredClient } from '../../services/api'
import { dateTime } from './meta'

function ClientRow({ client, onSaved }) {
  const [open, setOpen] = useState(false)
  const [pct, setPct] = useState(String(client.commission_pct))
  const [segment, setSegment] = useState(client.segment)
  const [days, setDays] = useState('7')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (enabled) => {
    setBusy(true); setError('')
    try { await saveMonitoredClient(client.id, { enabled, commissionPct: Number(pct.replace(',', '.')), segment, backfillDays: Number(days) }); await onSaved(); setOpen(false) }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const input = 'mt-1 w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-900 focus:border-teal-600 focus:outline-none focus:ring-1 focus:ring-teal-600'
  return (
    <li className={`rounded-xl border ${client.enabled ? 'border-teal-200 bg-teal-50/40' : 'border-gray-200'}`}>
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left">
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-gray-900">{client.name}</span>
          <span className="block text-xs text-gray-500">{client.leads.toLocaleString('pt-BR')} contatos{client.archived ? ', arquivado' : ''}{client.enabled && client.last_run_at ? `, lido em ${dateTime(client.last_run_at)}` : ''}</span>
        </span>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${client.enabled ? 'bg-teal-700 text-white' : 'bg-gray-100 text-gray-600'}`}>{client.enabled ? `Ligado, ${client.commission_pct}%` : 'Desligado'}</span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-gray-100 px-4 py-3">
          <p className="flex items-start gap-1.5 text-xs text-gray-600">
            {client.reads_files ? <><FileCheck2 className="h-4 w-4 shrink-0 text-emerald-700" /> O CRM guarda as fotos desta loja, então a IA lê os comprovantes.</> : <><FileX2 className="h-4 w-4 shrink-0 text-orange-700" /> O CRM não guarda as fotos desta loja. Sem comprovante, mais vendas vão cair em “Falta o valor”.</>}
          </p>
          {!client.connected && <p className="flex items-center gap-1.5 text-xs text-red-700"><WifiOff className="h-4 w-4" /> WhatsApp desconectado: nada novo para ler.</p>}
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-medium text-gray-600">Sua parte (%)<input inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} className={input} /></label>
            <label className="text-xs font-medium text-gray-600">O que a loja vende<input value={segment} onChange={(e) => setSegment(e.target.value)} maxLength={80} className={input} /></label>
          </div>
          {!client.enabled && (
            <label className="block text-xs font-medium text-gray-600">Ler conversas a partir de
              <select value={days} onChange={(e) => setDays(e.target.value)} className={input}><option value="0">Agora</option><option value="7">7 dias atrás</option><option value="14">14 dias atrás</option><option value="30">30 dias atrás</option></select>
            </label>
          )}
          {client.cost_month_usd > 0 && <p className="text-xs text-gray-500">Custo de IA neste mês: cerca de US$ {client.cost_month_usd.toFixed(2).replace('.', ',')}</p>}
          {error && <p className="text-xs text-red-700">{error}</p>}
          <div className="flex gap-2">
            <button onClick={() => save(true)} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-3 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50">{busy && <Loader2 className="h-4 w-4 animate-spin" />}{client.enabled ? 'Salvar' : 'Ligar monitoramento'}</button>
            {client.enabled && <button onClick={() => save(false)} disabled={busy} className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50">Desligar</button>}
          </div>
        </div>
      )}
    </li>
  )
}

export default function MonitoredClients({ onClose, onChanged }) {
  const [clients, setClients] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(() => getMonitoredClients().then(setClients).catch((e) => setError(e.message)), [])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Clientes monitorados">
      <button aria-label="Fechar" className="absolute inset-0 cursor-default bg-gray-900/30" onClick={onClose} />
      <aside className="relative flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-3 px-5 pb-3 pt-5">
          <div><h2 className="text-lg font-bold text-gray-900">Clientes monitorados</h2><p className="text-sm text-gray-500">A IA só lê as conversas de quem está ligado. O cliente não vê esta tela.</p></div>
          <button onClick={onClose} title="Fechar" className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100"><X className="h-5 w-5" /></button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 pb-6">
          {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          {!clients && !error && <Loader2 className="mx-auto mt-10 h-6 w-6 animate-spin text-gray-400" />}
          <ul className="space-y-2">{clients?.map((c) => <ClientRow key={`${c.id}${c.enabled}`} client={c} onSaved={async () => { await load(); onChanged() }} />)}</ul>
        </div>
      </aside>
    </div>
  )
}

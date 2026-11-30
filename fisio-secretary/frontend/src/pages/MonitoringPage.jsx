import { useState, useEffect, useCallback, useRef } from 'react'
import { Activity, AlertTriangle, DollarSign, Users, RefreshCw, TrendingUp, Zap, MessageSquare, Video, FileBarChart } from 'lucide-react'
import { authFetch } from '../services/api'
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  ResponsiveContainer, BarChart, Bar,
} from 'recharts'

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'

// Tenant único com acesso ao multiagente (Cabelô/bfagner) — card de teste dedicado.
const MULTI_AGENT_TENANT_ID = 'c71af07c-daf0-4efa-a9d3-a94c28288730'

const fmt = (n) => Number(n ?? 0).toLocaleString('pt-BR')
const fmtUsd = (n) => `$${Number(n ?? 0).toFixed(4)}`
const fmtUsdShort = (n) => `$${Number(n ?? 0).toFixed(2)}`

// Data de hoje no fuso de Brasília ('YYYY-MM-DD').
const brToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())

function CacheIndicator({ pct }) {
  if (pct === null || pct === undefined) return <span className="text-gray-400 text-xs">—</span>
  const color = pct >= 90 ? 'text-green-600 bg-green-50' : pct >= 50 ? 'text-yellow-700 bg-yellow-50' : 'text-red-600 bg-red-50'
  const icon = pct >= 90 ? '🟢' : pct >= 50 ? '🟡' : '🔴'
  return <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${color}`}>{icon} {pct}%</span>
}

function OverviewCard({ icon: Icon, label, value, sub, color }) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5">
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs font-medium text-gray-500 uppercase tracking-wide">{label}</span>
        <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${color}`}>
          <Icon className="w-4 h-4 text-white" />
        </div>
      </div>
      <p className="text-2xl font-bold text-gray-800">{value}</p>
      {sub && <p className="text-xs text-gray-400 mt-1">{sub}</p>}
    </div>
  )
}

export default function MonitoringPage() {
  const [overview, setOverview] = useState(null)
  const [tenants, setTenants] = useState([])
  const [topLeads, setTopLeads] = useState([])
  const [history, setHistory] = useState([])
  const [media, setMedia] = useState(null)
  const [salesReports, setSalesReports] = useState([])
  const [loading, setLoading] = useState(true)
  const [lastRefresh, setLastRefresh] = useState(null)
  const [date, setDate] = useState(brToday())

  // Uma carga por vez: se a anterior ainda não voltou, a próxima é pulada. Antes, o
  // auto-refresh empilhava consultas por cima de consultas lentas e travou o banco (30/11/2026).
  const inFlight = useRef(false)

  const load = useCallback(async () => {
    if (inFlight.current) return
    inFlight.current = true
    setLoading(true)
    try {
      const q = `?date=${date}`
      // Relatórios de vendas (IA): últimos 30 dias até a data escolhida.
      const from30 = new Date(new Date(date + 'T12:00:00').getTime() - 29 * 86400000).toISOString().slice(0, 10)
      const [ov, tn, tl, hi, md, sr] = await Promise.all([
        authFetch(`${API_URL}/admin/monitoring/overview${q}`).then(r => r.json()),
        authFetch(`${API_URL}/admin/monitoring/tenants${q}`).then(r => r.json()),
        authFetch(`${API_URL}/admin/monitoring/top-leads${q}`).then(r => r.json()),
        authFetch(`${API_URL}/admin/monitoring/token-history`).then(r => r.json()),
        authFetch(`${API_URL}/admin/monitoring/media${q}`).then(r => r.json()),
        authFetch(`${API_URL}/admin/monitoring/sales-reports?from=${from30}&to=${date}`).then(r => r.json()).catch(() => []),
      ])
      setSalesReports(Array.isArray(sr) ? sr : [])
      setOverview(ov)
      setTenants(tn)
      setTopLeads(tl)
      setMedia(md)
      setHistory(hi.map(h => ({
        ...h,
        date: h.date.slice(5), // MM-DD
        total_cost: Number(h.total_cost),
      })))
      setLastRefresh(new Date())
    } catch (e) {
      console.error(e)
    } finally {
      inFlight.current = false
      setLoading(false)
    }
  }, [date])

  useEffect(() => { load() }, [load])

  // Auto-refresh em segundo plano a cada 60s (além do botão Atualizar), só quando visualizando hoje e com a aba visível.
  useEffect(() => {
    if (date !== brToday()) return
    const id = setInterval(() => { if (!document.hidden) load() }, 60000)
    return () => clearInterval(id)
  }, [date, load])

  const isToday = date === brToday()
  const multiAgentTenant = tenants.find(t => t.tenant_id === MULTI_AGENT_TENANT_ID)

  const anomalies = overview?.anomalies ?? []
  const periodLabel = isToday ? 'hoje' : new Date(date + 'T12:00:00').toLocaleDateString('pt-BR')

  return (
    <div className="p-6 max-w-6xl space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center">
            <Activity className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-gray-800">Monitoramento</h1>
            <p className="text-xs text-gray-500">
              {lastRefresh ? `Atualizado às ${lastRefresh.toLocaleTimeString('pt-BR')}` : 'Carregando...'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={date}
            max={brToday()}
            onChange={e => setDate(e.target.value || brToday())}
            className="px-3 py-2 text-sm border border-gray-200 rounded-lg text-gray-700 focus:outline-none focus:ring-2 focus:ring-violet-400"
          />
          {!isToday && (
            <button
              onClick={() => setDate(brToday())}
              className="px-3 py-2 text-sm text-violet-600 border border-violet-200 rounded-lg hover:bg-violet-50 transition"
            >
              Hoje
            </button>
          )}
          <button
            onClick={load}
            disabled={loading}
            className="flex items-center gap-2 px-3 py-2 text-sm text-gray-600 border border-gray-200 rounded-lg hover:bg-gray-50 transition disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
        </div>
      </div>

      {/* Card dedicado — teste do multiagente (Cabelô/bfagner), auto-refresh a cada 60s */}
      {isToday && (
        <div className="bg-gradient-to-br from-violet-600 to-purple-700 rounded-xl p-5 text-white">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4" />
              <h2 className="text-sm font-semibold">Teste do multiagente — {multiAgentTenant?.tenant_name ?? 'Cabelô'}</h2>
            </div>
            <span className="text-[10px] text-violet-200">atualiza sozinho a cada 60s</span>
          </div>
          {multiAgentTenant ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <p className="text-[10px] text-violet-200 uppercase">Tokens hoje</p>
                <p className="text-xl font-bold">{fmt(multiAgentTenant.input_today)}</p>
              </div>
              <div>
                <p className="text-[10px] text-violet-200 uppercase">Cache</p>
                <p className="text-xl font-bold">{multiAgentTenant.cache_pct ?? '—'}%</p>
              </div>
              <div>
                <p className="text-[10px] text-violet-200 uppercase">Custo hoje</p>
                <p className="text-xl font-bold">{fmtUsd(multiAgentTenant.cost_today)}</p>
              </div>
              <div>
                <p className="text-[10px] text-violet-200 uppercase">Top lead</p>
                <p className="text-sm font-medium">{multiAgentTenant.top_lead?.lead_name || '—'} {multiAgentTenant.top_lead && <span className="text-violet-200">({fmt(multiAgentTenant.top_lead.msg_count)} msgs)</span>}</p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-violet-200">Sem consumo registrado ainda hoje.</p>
          )}
        </div>
      )}

      {/* Overview cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <OverviewCard
          icon={Zap}
          label={`Tokens ${periodLabel}`}
          value={fmt(overview?.total_input)}
          sub={`${fmt(overview?.total_cached)} cacheados`}
          color="bg-violet-500"
        />
        <OverviewCard
          icon={DollarSign}
          label={`Custo ${periodLabel}`}
          value={fmtUsdShort(overview?.total_cost)}
          sub={Number(overview?.cost_multi_agent) > 0
            ? `🤖 ${fmtUsdShort(overview?.cost_multi_agent)} · monólito ${fmtUsdShort(overview?.cost_monolith)}`
            : 'USD'}
          color="bg-emerald-500"
        />
        <OverviewCard
          icon={Users}
          label="Tenants ativos"
          value={overview?.active_tenants ?? '—'}
          sub={`com consumo ${periodLabel}`}
          color="bg-blue-500"
        />
        <OverviewCard
          icon={AlertTriangle}
          label="Alertas de loop"
          value={overview?.anomaly_count ?? 0}
          sub="leads ≥100 msgs no dia"
          color={overview?.anomaly_count > 0 ? 'bg-red-500' : 'bg-gray-400'}
        />
        <OverviewCard
          icon={Video}
          label={`Vídeos ${periodLabel}`}
          value={media?.total_today ?? '—'}
          sub="enviados pela IA"
          color="bg-orange-500"
        />
        <OverviewCard
          icon={AlertTriangle}
          label={`Erros de mídia ${periodLabel}`}
          value={media?.total_errors_today ?? 0}
          sub="falha no envio ou nome não encontrado"
          color={media?.total_errors_today > 0 ? 'bg-red-500' : 'bg-gray-400'}
        />
      </div>

      {/* Alertas de loop */}
      {anomalies.length > 0 && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-5">
          <div className="flex items-center gap-2 mb-3">
            <AlertTriangle className="w-4 h-4 text-red-500" />
            <h2 className="text-sm font-bold text-red-700">Anomalias detectadas ({periodLabel})</h2>
          </div>
          <div className="space-y-2">
            {anomalies.map(a => (
              <div key={a.id} className="flex items-center justify-between bg-white rounded-lg px-4 py-2 border border-red-100">
                <div>
                  <span className="text-sm font-semibold text-gray-800">{a.name || a.phone}</span>
                  <span className="text-xs text-gray-400 ml-2">{a.phone}</span>
                  <span className="text-xs text-gray-500 ml-2">— {a.tenant_name}</span>
                </div>
                <span className="text-sm font-bold text-red-600">{fmt(a.msg_count)} msgs</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Gráfico histórico 14 dias */}
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        <h2 className="text-sm font-semibold text-gray-800 mb-4">Custo por dia — últimos 14 dias (USD)</h2>
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={history}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
            <XAxis dataKey="date" tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} tickFormatter={v => `$${v.toFixed(2)}`} />
            <Tooltip formatter={(v) => [`$${Number(v).toFixed(4)}`, 'Custo']} />
            <Line type="monotone" dataKey="total_cost" stroke="#7c3aed" strokeWidth={2} dot={{ r: 3 }} name="Custo USD" />
          </LineChart>
        </ResponsiveContainer>
      </div>

      {/* Tabela de tenants */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-100">
          <h2 className="text-sm font-semibold text-gray-800">Consumo por cliente</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
                <th className="text-left px-5 py-3">Cliente</th>
                <th className="text-right px-4 py-3">Tokens hoje</th>
                <th className="text-center px-4 py-3">Cache</th>
                <th className="text-right px-4 py-3">Custo hoje</th>
                <th className="text-right px-4 py-3">Projeção/mês</th>
                <th className="text-left px-4 py-3">Top lead</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {tenants.map(t => (
                <tr key={t.tenant_id} className="hover:bg-gray-50">
                  <td className="px-5 py-3 font-medium text-gray-800">{t.tenant_name}</td>
                  <td className="px-4 py-3 text-right text-gray-600">{fmt(t.input_today)}</td>
                  <td className="px-4 py-3 text-center">
                    <CacheIndicator pct={t.cache_pct} />
                  </td>
                  <td className="px-4 py-3 text-right text-gray-600">
                    {fmtUsd(t.cost_today)}
                    {Number(t.cost_today_multi_agent) > 0 && (
                      <div className="text-[10px] text-gray-400 font-normal mt-0.5">
                        <span className="text-purple-600">🤖 {fmtUsd(t.cost_today_multi_agent)}</span>
                        {' · '}
                        <span>monólito {fmtUsd(t.cost_today_monolith)}</span>
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <span className={`font-semibold ${Number(t.projected_monthly) > 5 ? 'text-red-600' : Number(t.projected_monthly) > 1 ? 'text-yellow-600' : 'text-green-600'}`}>
                      {fmtUsdShort(t.projected_monthly)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-500 text-xs">
                    {t.top_lead ? (
                      <span>{t.top_lead.lead_name || '—'} <span className="text-gray-400">({fmt(t.top_lead.msg_count)} msgs)</span></span>
                    ) : '—'}
                  </td>
                </tr>
              ))}
              {tenants.length === 0 && (
                <tr><td colSpan={6} className="px-5 py-8 text-center text-gray-400">Sem dados hoje</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mídias por cliente */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Video className="w-4 h-4 text-orange-500" />
            <h2 className="text-sm font-semibold text-gray-800">Vídeos enviados por cliente ({periodLabel})</h2>
          </div>
          <span className="text-xs text-gray-400">Limite: 100/dia</span>
        </div>

        {/* Gráfico histórico 14 dias de vídeos */}
        {media?.history?.length > 0 && (
          <div className="px-5 pt-4 pb-2">
            <p className="text-xs text-gray-500 mb-2">Histórico — últimos 14 dias</p>
            <ResponsiveContainer width="100%" height={160}>
              <BarChart data={media.history.map(h => ({ ...h, date: h.date.slice(5) }))}>
                <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip formatter={(v) => [v, 'Vídeos']} />
                <Bar dataKey="total_videos" fill="#f97316" radius={[3, 3, 0, 0]} name="Vídeos" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
                <th className="text-left px-5 py-3">Cliente</th>
                <th className="text-right px-4 py-3">Enviados</th>
                <th className="text-right px-4 py-3">Limite/dia</th>
                <th className="text-left px-4 py-3 w-48">Uso</th>
                <th className="text-right px-4 py-3">Erros</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {(media?.by_tenant ?? []).map(t => {
                const pct = Math.min(100, Math.round((t.videos_sent / (t.daily_limit ?? 100)) * 100))
                const barColor = pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-orange-400' : 'bg-orange-300'
                const hasErrors = t.errors_today > 0
                return (
                  <tr key={t.tenant_id} className={`hover:bg-gray-50 ${pct >= 100 ? 'bg-red-50' : hasErrors ? 'bg-red-50/40' : ''}`}>
                    <td className="px-5 py-3 font-medium text-gray-800">{t.tenant_name}</td>
                    <td className="px-4 py-3 text-right font-semibold text-gray-800">{t.videos_sent}</td>
                    <td className="px-4 py-3 text-right text-gray-500">{t.daily_limit ?? 100}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 bg-gray-100 rounded-full h-2">
                          <div className={`h-2 rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                        </div>
                        <span className={`text-xs font-medium w-8 text-right ${pct >= 100 ? 'text-red-600' : 'text-gray-500'}`}>{pct}%</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {hasErrors ? (
                        <span
                          className="text-xs font-semibold px-2 py-0.5 rounded-full bg-red-100 text-red-700"
                          title={`${t.not_found_today} não encontrada(s) · ${t.send_failed_today} falha(s) de envio`}
                        >
                          {t.errors_today}
                        </span>
                      ) : (
                        <span className="text-xs text-gray-300">0</span>
                      )}
                    </td>
                  </tr>
                )
              })}
              {(media?.by_tenant ?? []).length === 0 && (
                <tr><td colSpan={5} className="px-5 py-8 text-center text-gray-400">Nenhum vídeo enviado neste dia</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Erros de envio de mídia — detalhe pra investigação */}
      {(media?.recent_errors ?? []).length > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-100 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-500" />
            <h2 className="text-sm font-semibold text-gray-800">Erros de envio de mídia ({periodLabel})</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
                  <th className="text-left px-5 py-3">Cliente</th>
                  <th className="text-left px-4 py-3">Lead</th>
                  <th className="text-left px-4 py-3">Mídia</th>
                  <th className="text-left px-4 py-3">Motivo</th>
                  <th className="text-left px-4 py-3">Detalhe</th>
                  <th className="text-right px-5 py-3">Quando</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {media.recent_errors.map(e => (
                  <tr key={e.id} className="hover:bg-gray-50">
                    <td className="px-5 py-3 font-medium text-gray-800">{e.tenant_name}</td>
                    <td className="px-4 py-3 text-gray-500">{e.phone ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-700">{e.media_name ?? '—'}</td>
                    <td className="px-4 py-3">
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                        e.reason === 'not_found' ? 'bg-yellow-100 text-yellow-700' : 'bg-red-100 text-red-700'
                      }`}>
                        {e.reason === 'not_found' ? 'não encontrada' : 'falha no envio'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-gray-400 text-xs max-w-xs truncate" title={e.error_message ?? ''}>{e.error_message ?? '—'}</td>
                    <td className="px-5 py-3 text-right text-gray-400 text-xs whitespace-nowrap">
                      {new Date(e.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Relatórios de vendas (IA) — custo estimado de cada geração */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileBarChart className="w-4 h-4 text-teal-600" />
            <h2 className="text-sm font-semibold text-gray-800">Relatórios de vendas (IA) — últimos 30 dias</h2>
          </div>
          <span className="text-xs text-gray-500">
            Total: <strong className="text-gray-800">{fmtUsd(salesReports.reduce((s, r) => s + Number(r.cost_usd || 0), 0))}</strong>
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
                <th className="text-left px-5 py-3">Quando</th>
                <th className="text-left px-4 py-3">Cliente</th>
                <th className="text-left px-4 py-3">Status</th>
                <th className="text-left px-4 py-3">Modelo</th>
                <th className="text-right px-4 py-3">Tokens (entrada / saída)</th>
                <th className="text-right px-4 py-3">Custo estimado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {salesReports.map(r => (
                <tr key={r.id} className="hover:bg-gray-50">
                  <td className="px-5 py-3 text-gray-600">{new Date(r.created_at).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</td>
                  <td className="px-4 py-3 text-gray-800">{r.tenant_name}</td>
                  <td className="px-4 py-3">
                    <span className={`text-xs px-2 py-0.5 rounded-full ${r.status === 'done' ? 'bg-green-50 text-green-700' : r.status === 'failed' ? 'bg-red-50 text-red-600' : 'bg-gray-100 text-gray-600'}`}>
                      {r.status === 'done' ? (r.pdf_sent ? 'Pronto · PDF enviado' : 'Pronto') : r.status === 'failed' ? 'Falhou' : 'Gerando'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-gray-500">{r.model ?? '—'}</td>
                  <td className="px-4 py-3 text-right text-gray-600">{fmt(r.input_tokens)} / {fmt(r.output_tokens)}</td>
                  <td className="px-4 py-3 text-right font-semibold text-gray-800">{fmtUsd(r.cost_usd)}</td>
                </tr>
              ))}
              {salesReports.length === 0 && (
                <tr><td colSpan={6} className="px-5 py-8 text-center text-gray-400">Nenhum relatório gerado no período</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Top leads por mensagens */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-100">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-gray-500" />
            <h2 className="text-sm font-semibold text-gray-800">Top leads por mensagens ({periodLabel})</h2>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-gray-50 text-xs text-gray-500 uppercase tracking-wide">
                <th className="text-left px-5 py-3">Lead</th>
                <th className="text-left px-4 py-3">Cliente</th>
                <th className="text-left px-4 py-3">Raia</th>
                <th className="text-right px-4 py-3">Inbound</th>
                <th className="text-right px-4 py-3">Outbound</th>
                <th className="text-right px-4 py-3">Total</th>
                <th className="text-center px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {topLeads.map(l => (
                <tr key={l.id} className={l.is_anomaly ? 'bg-red-50' : 'hover:bg-gray-50'}>
                  <td className="px-5 py-3">
                    <div className="font-medium text-gray-800">{l.name || '—'}</div>
                    <div className="text-xs text-gray-400">{l.phone}</div>
                  </td>
                  <td className="px-4 py-3 text-gray-600">{l.tenant_name}</td>
                  <td className="px-4 py-3">
                    <span className="text-xs px-2 py-0.5 bg-gray-100 text-gray-600 rounded-full">{l.stage}</span>
                  </td>
                  <td className="px-4 py-3 text-right text-gray-600">{fmt(l.inbound_count)}</td>
                  <td className="px-4 py-3 text-right text-gray-600">{fmt(l.outbound_count)}</td>
                  <td className="px-4 py-3 text-right font-semibold text-gray-800">{fmt(l.msg_count)}</td>
                  <td className="px-4 py-3 text-center">
                    {l.is_anomaly
                      ? <span className="text-xs px-2 py-0.5 bg-red-100 text-red-600 rounded-full font-medium">⚠️ Loop</span>
                      : <span className="text-xs px-2 py-0.5 bg-green-50 text-green-600 rounded-full">Normal</span>
                    }
                  </td>
                </tr>
              ))}
              {topLeads.length === 0 && (
                <tr><td colSpan={7} className="px-5 py-8 text-center text-gray-400">Sem atividade neste dia</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

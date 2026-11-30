import { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Lock, ChevronRight, Save, Eye, Rocket, RotateCcw, AlertTriangle, CheckCircle2, X, Play, FileText, Image as ImageIcon, Plus, Copy } from 'lucide-react'
import PromptSearchViewer from '../components/PromptSearchViewer'
import { getSalesPrompt, saveSalesPrompt, activateSalesPrompt, revertSalesPrompt, getMediaList } from '../services/api'

// Prompt de Vendas em cards (piloto DALU). Cada card é uma etapa da venda; no fim tudo vira
// UM prompt só. Salvar é rascunho — a IA só passa a usar os cards quando a cliente clica em
// "Ativar". O prompt antigo fica do lado, só leitura, para ela copiar os trechos.

const fmt = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace('.', ',')} mil` : String(n))

function compileLocal(locked, cards, sections) {
  const parts = []
  if ((locked || '').trim()) parts.push(locked.trim())
  for (const c of cards) {
    const t = (sections[c.key] || '').trim()
    if (t) parts.push(`## ${c.title.toUpperCase()}\n${t}`)
  }
  return parts.join('\n\n')
}

function Modal({ title, onClose, children, wide }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div className={`bg-white rounded-xl shadow-xl w-full ${wide ? 'max-w-4xl' : 'max-w-lg'} max-h-[90vh] flex flex-col`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b border-gray-100">
          <h3 className="text-sm font-semibold text-gray-800">{title}</h3>
          <button onClick={onClose} className="p-1 rounded hover:bg-gray-100"><X className="w-4 h-4 text-gray-500" /></button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  )
}

export default function SalesPromptPage() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [sections, setSections] = useState({})
  const [selected, setSelected] = useState(null)
  const [saving, setSaving] = useState(false)
  const [savedMsg, setSavedMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [showFinal, setShowFinal] = useState(false)
  const [showActivate, setShowActivate] = useState(false)
  const [showRevert, setShowRevert] = useState(false)
  const [rightTab, setRightTab] = useState('antigo')
  const [mediaList, setMediaList] = useState([])
  const editorRef = useRef(null)

  const load = (d) => {
    setData(d)
    setSections(d.sections || {})
    setSelected((cur) => cur ?? d.cards?.[0]?.key ?? null)
  }

  useEffect(() => {
    getSalesPrompt().then(load).catch((e) => setError(e.message || 'Erro ao carregar'))
    getMediaList().then(setMediaList).catch(() => setMediaList([]))
  }, [])

  const dirty = useMemo(() => {
    if (!data) return false
    const a = data.sections || {}
    const keys = new Set([...Object.keys(a), ...Object.keys(sections)])
    return [...keys].some((k) => (a[k] || '') !== (sections[k] || ''))
  }, [data, sections])

  // Aviso ao sair da página com alteração não salva.
  useEffect(() => {
    const h = (e) => { if (dirty) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [dirty])

  if (error) return <div className="p-8 text-sm text-red-600">{error}</div>
  if (!data) return <div className="p-8 text-sm text-gray-400 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Carregando...</div>

  const cards = data.cards || []
  const locked = data.lockedCard || {}
  const isLocked = selected === locked.key
  const card = cards.find((c) => c.key === selected)
  const value = isLocked ? locked.content || '' : sections[selected] || ''
  const compiled = compileLocal(locked.content, cards, sections)
  const filled = cards.filter((c) => (sections[c.key] || '').trim()).length

  const setValue = (v) => setSections((s) => ({ ...s, [selected]: v }))

  const save = async () => {
    setSaving(true); setSavedMsg('')
    try {
      load(await saveSalesPrompt(sections))
      setSavedMsg('Rascunho salvo')
      setTimeout(() => setSavedMsg(''), 2500)
    } catch (e) {
      setSavedMsg(`Erro: ${e.message}`)
    } finally {
      setSaving(false)
    }
  }

  const openActivate = async () => {
    // Salva antes para os avisos e o texto final refletirem o que está na tela.
    if (dirty) {
      setBusy(true)
      try { load(await saveSalesPrompt(sections)) } catch (e) { setSavedMsg(`Erro: ${e.message}`); setBusy(false); return }
      setBusy(false)
    }
    setShowActivate(true)
  }

  const doActivate = async () => {
    setBusy(true)
    try { load(await activateSalesPrompt()); setShowActivate(false); setSavedMsg('IA atualizada com os cards') }
    catch (e) { setSavedMsg(`Erro: ${e.message}`) }
    finally { setBusy(false) }
  }

  const doRevert = async () => {
    setBusy(true)
    try { load(await revertSalesPrompt()); setShowRevert(false); setSavedMsg('A IA voltou a usar o prompt antigo') }
    catch (e) { setSavedMsg(`Erro: ${e.message}`) }
    finally { setBusy(false) }
  }

  const insertMedia = (name) => {
    if (isLocked) return
    const snippet = `envie usando action=send_media com mediaName="${name}"`
    const el = editorRef.current
    const start = el?.selectionStart ?? value.length
    const end = el?.selectionEnd ?? value.length
    setValue(value.slice(0, start) + snippet + value.slice(end))
    requestAnimationFrame(() => { if (el) { el.focus(); const p = start + snippet.length; el.setSelectionRange(p, p) } })
  }

  const CardBox = ({ k, title, chars, isLock, required, index }) => {
    const active = selected === k
    const empty = chars === 0
    return (
      <button
        type="button"
        onClick={() => setSelected(k)}
        className={`relative text-left w-44 shrink-0 rounded-xl border px-3 py-2.5 transition ${
          active ? 'border-teal-600 ring-2 ring-teal-100 bg-teal-50' : isLock ? 'border-gray-200 bg-gray-50 hover:border-gray-300' : 'border-gray-200 bg-white hover:border-teal-300'
        }`}
      >
        <div className="flex items-center gap-1.5">
          {isLock ? <Lock className="w-3.5 h-3.5 text-gray-400" /> : <span className="text-[11px] font-semibold text-gray-400">{index}</span>}
          <span className="text-sm font-medium text-gray-800 truncate">{title}</span>
        </div>
        <div className="flex items-center justify-between mt-1.5">
          <span className="text-xs text-gray-400">{empty ? '—' : `${fmt(chars)} caract.`}</span>
          {isLock ? (
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-gray-200 text-gray-600">fixo</span>
          ) : empty ? (
            <span className={`text-[11px] px-1.5 py-0.5 rounded ${required ? 'bg-amber-100 text-amber-700' : 'bg-gray-100 text-gray-500'}`}>vazio</span>
          ) : (
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-green-100 text-green-700">preenchido</span>
          )}
        </div>
      </button>
    )
  }

  return (
    <div className="p-6 max-w-7xl mx-auto">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Prompt de Vendas</h1>
          <p className="text-sm text-gray-500 mt-0.5 max-w-2xl">
            Organize o prompt da IA em etapas da venda. Copie os trechos do prompt antigo (à direita) para cada card.
            Salvar não muda nada na IA: ela só passa a usar os cards quando você clicar em <strong>Ativar</strong>.
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          {data.active ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full bg-green-100 text-green-700">
              <CheckCircle2 className="w-3.5 h-3.5" /> IA usando os cards
              {data.activatedAt && ` desde ${new Date(data.activatedAt).toLocaleDateString('pt-BR')}`}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full bg-amber-100 text-amber-700">
              Rascunho — a IA ainda usa o prompt antigo
            </span>
          )}
          <span className="text-xs text-gray-400">{filled} de {cards.length} cards preenchidos · prompt final {fmt(compiled.length)} caract.</span>
        </div>
      </div>

      {/* Fluxo de cards */}
      <div className="bg-white border border-gray-200 rounded-xl p-4 mb-4">
        <div className="flex flex-wrap items-center gap-2">
          <CardBox k={locked.key} title={locked.title} chars={(locked.content || '').length} isLock />
          {cards.map((c, i) => (
            <div key={c.key} className="flex items-center gap-2">
              <ChevronRight className="w-4 h-4 text-gray-300" />
              <CardBox k={c.key} title={c.title} chars={(sections[c.key] || '').trim().length} required={c.required} index={i + 1} />
            </div>
          ))}
        </div>
      </div>

      {/* Editor do card + prompt antigo */}
      <div className="flex flex-col lg:flex-row gap-4">
        <div className="flex-1 min-w-0 bg-white border border-gray-200 rounded-xl p-4">
          <div className="flex items-center gap-2 mb-1">
            {isLocked && <Lock className="w-4 h-4 text-gray-400" />}
            <h2 className="text-sm font-semibold text-gray-800">{isLocked ? locked.title : card?.title}</h2>
            {card?.required && !isLocked && <span className="text-[11px] text-amber-600">importante</span>}
          </div>
          <p className="text-sm text-gray-500 mb-3">{isLocked ? locked.hint : card?.hint}</p>
          <PromptSearchViewer
            ref={editorRef}
            value={value}
            onChange={isLocked ? () => {} : setValue}
            readOnly={isLocked}
            heightClass="h-[28rem]"
            placeholder={isLocked ? 'Ainda sem conteúdo.' : 'Cole aqui o trecho do prompt antigo que fala sobre esta etapa...'}
          />
        </div>

        <div className="lg:w-[42%] bg-white border border-gray-200 rounded-xl p-4">
          <div className="flex items-center gap-1 mb-3">
            {[['antigo', 'Prompt antigo'], ['midias', 'Mídias']].map(([k, l]) => (
              <button key={k} onClick={() => setRightTab(k)}
                className={`px-3 py-1.5 text-sm rounded-lg ${rightTab === k ? 'bg-teal-700 text-white' : 'text-gray-600 hover:bg-gray-100'}`}>{l}</button>
            ))}
          </div>
          {rightTab === 'antigo' ? (
            <>
              <p className="text-xs text-gray-500 mb-2">
                {data.active ? 'O prompt que valia antes dos cards (guardado como backup).' : 'O prompt que a IA usa hoje.'} Só leitura: use a busca, selecione o trecho e copie para o card.
              </p>
              <PromptSearchViewer value={data.oldPrompt || ''} onChange={() => {}} readOnly heightClass="h-[28rem]" />
            </>
          ) : (
            <>
              <p className="text-xs text-gray-500 mb-2">Clique numa mídia para inserir o envio dela no card aberto.</p>
              <div className="h-[30rem] overflow-y-auto border border-gray-200 rounded-lg p-2 space-y-1 bg-gray-50">
                {mediaList.length === 0 ? (
                  <p className="text-sm text-gray-400 text-center py-6">Nenhuma mídia cadastrada.</p>
                ) : mediaList.map((m) => (
                  <button key={m.id} type="button" disabled={isLocked} onClick={() => insertMedia(m.name)}
                    className="w-full flex items-center gap-2 p-1.5 rounded-lg hover:bg-teal-50 border border-transparent hover:border-teal-200 text-left group disabled:opacity-50">
                    <div className="w-9 h-9 rounded-md overflow-hidden bg-gray-200 flex-shrink-0 flex items-center justify-center">
                      {m.mimeType?.startsWith('image/') ? <img src={m.url} alt={m.name} className="w-full h-full object-cover" />
                        : m.mimeType?.startsWith('video/') ? <div className="w-full h-full flex items-center justify-center bg-gray-800"><Play className="w-3.5 h-3.5 text-white" /></div>
                        : m.mimeType === 'application/pdf' ? <FileText className="w-3.5 h-3.5 text-red-500" />
                        : <ImageIcon className="w-3.5 h-3.5 text-gray-400" />}
                    </div>
                    <span className="text-sm text-gray-700 truncate flex-1 group-hover:text-teal-700">{m.name}</span>
                    <Plus className="w-3 h-3 text-gray-300 group-hover:text-teal-500" />
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Ações */}
      <div className="sticky bottom-0 mt-4 bg-white/95 backdrop-blur border border-gray-200 rounded-xl px-4 py-3 flex flex-wrap items-center gap-2">
        <button onClick={save} disabled={saving || !dirty}
          className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 disabled:opacity-50">
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Salvar rascunho
        </button>
        <button onClick={() => setShowFinal(true)} className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-gray-700 border border-gray-200 rounded-lg hover:bg-gray-50">
          <Eye className="w-4 h-4" /> Ver prompt final
        </button>
        <button onClick={openActivate} disabled={busy || filled === 0}
          className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Rocket className="w-4 h-4" />} {data.active ? 'Atualizar a IA com os cards' : 'Ativar'}
        </button>
        {data.active && (
          <button onClick={() => setShowRevert(true)} className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-gray-700 border border-gray-200 rounded-lg hover:bg-gray-50">
            <RotateCcw className="w-4 h-4" /> Voltar ao prompt antigo
          </button>
        )}
        {dirty && <span className="text-xs text-amber-600">Alterações não salvas</span>}
        {savedMsg && <span className={`text-sm ${savedMsg.startsWith('Erro') ? 'text-red-600' : 'text-green-600'}`}>{savedMsg}</span>}
      </div>

      {showFinal && (
        <Modal title={`Prompt final (${fmt(compiled.length)} caracteres)`} onClose={() => setShowFinal(false)} wide>
          <p className="text-xs text-gray-500 mb-2">É este texto que a IA vai receber quando você ativar (datas, mídias e agenda o sistema acrescenta sozinho).</p>
          <PromptSearchViewer value={compiled} onChange={() => {}} readOnly heightClass="h-[60vh]" />
          <button onClick={() => navigator.clipboard?.writeText(compiled)} className="mt-3 flex items-center gap-2 px-3 py-1.5 text-sm text-gray-700 border border-gray-200 rounded-lg hover:bg-gray-50">
            <Copy className="w-4 h-4" /> Copiar
          </button>
        </Modal>
      )}

      {showActivate && (
        <Modal title={data.active ? 'Atualizar a IA com os cards?' : 'Ativar os cards na IA?'} onClose={() => !busy && setShowActivate(false)}>
          <p className="text-sm text-gray-600 mb-3">
            A partir de agora a IA responde usando o texto dos cards ({fmt(data.compiled?.length || 0)} caracteres).
            {!data.active && ' O prompt antigo fica guardado e você pode voltar a ele quando quiser.'}
          </p>
          {data.warnings?.length > 0 ? (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 mb-3 space-y-1.5">
              <p className="text-sm font-medium text-amber-800 flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" /> Confira antes de ativar</p>
              {data.warnings.map((w, i) => <p key={i} className="text-sm text-amber-800">• {w.message}</p>)}
            </div>
          ) : (
            <p className="text-sm text-green-700 mb-3 flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" /> Nenhum problema encontrado.</p>
          )}
          <div className="flex justify-end gap-2">
            <button onClick={() => setShowActivate(false)} disabled={busy} className="px-4 py-2 text-sm text-gray-700 border border-gray-200 rounded-lg hover:bg-gray-50">Cancelar</button>
            <button onClick={doActivate} disabled={busy} className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50">
              {busy && <Loader2 className="w-4 h-4 animate-spin" />} {data.active ? 'Atualizar' : 'Ativar'}
            </button>
          </div>
        </Modal>
      )}

      {showRevert && (
        <Modal title="Voltar ao prompt antigo?" onClose={() => !busy && setShowRevert(false)}>
          <p className="text-sm text-gray-600 mb-4">A IA volta a usar o prompt de antes dos cards. Os cards continuam salvos aqui e você pode ativar de novo depois.</p>
          <div className="flex justify-end gap-2">
            <button onClick={() => setShowRevert(false)} disabled={busy} className="px-4 py-2 text-sm text-gray-700 border border-gray-200 rounded-lg hover:bg-gray-50">Cancelar</button>
            <button onClick={doRevert} disabled={busy} className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-gray-800 rounded-lg hover:bg-gray-900 disabled:opacity-50">
              {busy && <Loader2 className="w-4 h-4 animate-spin" />} Voltar
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}

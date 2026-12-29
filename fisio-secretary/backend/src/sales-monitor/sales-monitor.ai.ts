import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { estimateCostUsd } from '../sales-report/sales-report.prompt';
import { FILE_PROMPT, purchasesPrompt, signalsPrompt } from './sales-monitor.prompts';
import { Purchase, Reason, REASON_ORDER, Signal, checkAmount, isIsoDate, quoteMatches, saneDate, todayBrt } from './sales-monitor.rules';

const MODEL = 'gemini-2.5-flash';
const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const MAX_FILE_BYTES = 12 * 1024 * 1024;
const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const WHO = { cliente: 'CLIENTE', ai: 'IA', equipe: 'EQUIPE' } as const;

export interface MonitorMessage { id: string; h: string; who: keyof typeof WHO; text: string; url: string | null; type: string }
export interface FileReading { label: string; isReceipt: boolean }

const weekday = (d: string) => WEEKDAYS[new Date(`${d}T12:00:00Z`).getUTCDay()];
const oneLine = (s: string, max: number) => s.replace(/\s+/g, ' ').slice(0, max);

@Injectable()
export class SalesMonitorAi {
  private readonly logger = new Logger(SalesMonitorAi.name);
  private readonly key: string;

  constructor(config: ConfigService, private readonly db: DataSource) {
    this.key = config.get<string>('GEMINI_API_KEY') ?? '';
  }

  get available(): boolean { return !!this.key; }

  // Lê o dia `day` sabendo só o que existia até ele. Devolve apenas sinais cuja frase existe
  // mesmo numa mensagem da cliente daquele dia. fresh = ids ainda não lidos.
  async readDay(tenantId: string, segment: string, all: MonitorMessage[], day: string, fresh: Set<string>): Promise<{ signals: Signal[]; saysBought: { trecho: string; h: string }[] }> {
    const msgs = all.filter((m) => m.h.slice(0, 10) <= day);
    const start = Math.max(0, msgs.length - 140);
    const isNew = (m?: MonitorMessage) => !!m && m.who === 'cliente' && m.h.slice(0, 10) === day && fresh.has(m.id);
    const lines = msgs.slice(start).map((m, i) =>
      `${m.h.slice(0, 10) === day && (m.who !== 'cliente' || fresh.has(m.id)) ? '*' : ''}${start + i + 1}. [${m.h}] ${WHO[m.who]}: ${oneLine(m.text, 450)}`);
    const raw = await this.chat(tenantId, signalsPrompt(segment), `DIA: ${day} (${weekday(day)})\n${lines.join('\n')}`, 'low');
    const list: any[] = Array.isArray(raw) ? raw : Array.isArray(raw?.sinais) ? raw.sinais : [];
    const signals: Signal[] = [];
    const saysBought: { trecho: string; h: string }[] = [];
    for (const s of list) {
      const m = Number.isInteger(s?.n) ? msgs[s.n - 1] : undefined;
      if (!m || !isNew(m) || !quoteMatches(String(s.trecho ?? ''), m.text)) continue;
      const trecho = oneLine(String(s.trecho), 140);
      if (s.motivo === 'ja_comprou') saysBought.push({ trecho, h: m.h });
      else if (s.motivo !== 'comprou' && REASON_ORDER.includes(s.motivo as Reason)) {
        signals.push({ motivo: s.motivo, trecho, data: saneDate(s.data, day), dia: day, h: m.h, messageId: m.id });
      }
    }
    return { signals, saysBought };
  }

  async readPurchases(tenantId: string, segment: string, all: MonitorMessage[]): Promise<{ kind: string; purchases: Purchase[] }> {
    const start = Math.max(0, all.length - 700);
    const lines = all.slice(start).map((m, i) => `${start + i + 1}. [${weekday(m.h.slice(0, 10)).slice(0, 3)} ${m.h}] ${WHO[m.who]}: ${oneLine(m.text, 700)}`);
    const raw = await this.chat(tenantId, purchasesPrompt(segment), lines.join('\n'), 'medium');
    if (!raw || Array.isArray(raw) || !Array.isArray(raw.compras)) throw new Error('resposta de compras em formato inesperado');
    if (raw.tipo !== 'cliente') return { kind: String(raw.tipo ?? 'outro'), purchases: [] };
    const purchases: Purchase[] = [];
    for (const b of raw.compras) {
      const data = String(b?.data ?? '').slice(0, 10);
      if (!isIsoDate(data) || data > todayBrt()) continue;
      const prova = (Array.isArray(b.prova) ? b.prova : []).flatMap((p: any) => {
        const m = Number.isInteger(p?.n) ? all[p.n - 1] : undefined;
        return m && quoteMatches(String(p.trecho ?? ''), m.text) ? [{ messageId: m.id, trecho: oneLine(String(p.trecho), 140), h: m.h }] : [];
      });
      if (!prova.length) continue; // sem frase conferida, não é prova
      const valor = typeof b.valor === 'number' && Number.isFinite(b.valor) && b.valor > 0 && b.valor < 1_000_000 ? Math.round(b.valor * 100) / 100 : null;
      const origem = valor != null && ['comprovante', 'escrito', 'orcamento'].includes(b.origem_valor) ? b.origem_valor : 'nenhum';
      purchases.push({ data, itens: typeof b.itens === 'string' ? oneLine(b.itens, 200) : '', valor, origem: checkAmount({ valor, origem, data }, all), completo: b.completo !== false, cancelada: b.cancelada === true, prova });
    }
    return { kind: 'cliente', purchases };
  }

  // Foto/PDF da cliente: é comprovante? null = não deu para abrir (segue sem o arquivo).
  async readFile(tenantId: string, url: string): Promise<FileReading | null> {
    if (!/^https:\/\//.test(url)) return null;
    const res = await fetch(url, { signal: AbortSignal.timeout(40_000) });
    if (!res.ok) { this.logger.warn(`[MONITOR] Arquivo não abriu (HTTP ${res.status})`); return res.status >= 500 ? Promise.reject(new Error(`arquivo HTTP ${res.status}`)) : null; }
    if (Number(res.headers.get('content-length') ?? 0) > MAX_FILE_BYTES) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > MAX_FILE_BYTES) return null;
    const mime = buf.subarray(0, 4).toString('latin1') === '%PDF' ? 'application/pdf'
      : buf.subarray(1, 4).toString('latin1') === 'PNG' ? 'image/png'
      : buf.subarray(8, 12).toString('latin1') === 'WEBP' ? 'image/webp'
      : buf[0] === 0xff && buf[1] === 0xd8 ? 'image/jpeg' : null;
    if (!mime) return null;
    const j = await this.post(`${BASE}/models/${MODEL}:generateContent`, { 'x-goog-api-key': this.key }, {
      contents: [{ parts: [{ inline_data: { mime_type: mime, data: buf.toString('base64') } }, { text: FILE_PROMPT }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json', thinkingConfig: { thinkingBudget: 0 } },
    });
    await this.track(tenantId, j.usageMetadata?.promptTokenCount ?? 0, 0, j.usageMetadata?.candidatesTokenCount ?? 0);
    let o: any = JSON.parse(j.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}');
    if (Array.isArray(o)) o = o[0] ?? {};
    if (o.tipo === 'comprovante_pagamento') {
      return { isReceipt: true, label: `[COMPROVANTE DE PAGAMENTO: R$ ${o.valor ?? '?'}, dia ${o.data ?? '?'}, ${o.forma ?? '?'}, para ${oneLine(String(o.recebedor ?? '?'), 80)}]` };
    }
    return { isReceipt: false, label: `[arquivo: ${String(o.tipo ?? 'outro').replace(/_/g, ' ').slice(0, 40)}]` };
  }

  private async chat(tenantId: string, system: string, user: string, effort: 'low' | 'medium'): Promise<any> {
    const j = await this.post(`${BASE}/openai/chat/completions`, { Authorization: `Bearer ${this.key}` }, {
      model: MODEL, temperature: 0, response_format: { type: 'json_object' }, reasoning_effort: effort,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    });
    const u = j.usage ?? {};
    // total − prompt: inclui o raciocínio, que é cobrado como saída.
    await this.track(tenantId, u.prompt_tokens ?? 0, u.prompt_tokens_details?.cached_tokens ?? 0, Math.max(0, (u.total_tokens ?? 0) - (u.prompt_tokens ?? 0)));
    return JSON.parse(j.choices?.[0]?.message?.content ?? '');
  }

  private async post(url: string, headers: Record<string, string>, body: unknown): Promise<any> {
    for (let i = 0; ; i++) {
      const res = await fetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) });
      if (res.ok) return res.json();
      if (i >= 2 || (res.status !== 429 && res.status < 500)) throw new Error(`Gemini HTTP ${res.status}`);
      await new Promise((r) => setTimeout(r, 4000 * (i + 1)));
    }
  }

  // Mesmo token_usage do resto do sistema: o custo do monitor aparece no Monitoramento.
  private async track(tenantId: string, input: number, cached: number, output: number): Promise<void> {
    try {
      await this.db.query(
        `INSERT INTO token_usage (tenant_id, date, engine, input_tokens, cached_tokens, output_tokens, cost_usd)
         VALUES ($1, $2, 'sales_monitor', $3, $4, $5, $6)
         ON CONFLICT (tenant_id, date, engine) DO UPDATE SET
           input_tokens = token_usage.input_tokens + EXCLUDED.input_tokens, cached_tokens = token_usage.cached_tokens + EXCLUDED.cached_tokens,
           output_tokens = token_usage.output_tokens + EXCLUDED.output_tokens, cost_usd = token_usage.cost_usd + EXCLUDED.cost_usd`,
        [tenantId, todayBrt(), input, cached, output, estimateCostUsd(MODEL, input, cached, output)],
      );
    } catch (err: any) { this.logger.error(`[MONITOR] Falha ao registrar consumo: ${err.message}`); }
  }
}

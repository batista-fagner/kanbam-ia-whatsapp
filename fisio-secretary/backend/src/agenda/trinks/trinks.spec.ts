import { samePersonName, samePhone, splitBrazilPhone, TrinksClient, TrinksUnavailableError } from './trinks.client';
import { pickTrinksProfessional, TrinksAgendaBackend, unionSlots } from './trinks-agenda.backend';
import { buildTrinksAgendaRules, claimsDone, RESCHEDULE_INTENT, describeWhen, replyMatchesWhen, TrinksAiFlow, ownerSeasonNotice, ownerServiceNames } from './trinks-ai.flow';
import { trinksRecess } from './trinks-recess';
import { AgendaConflictError } from '../agenda.service';
import { toSPDate } from '../../common/utils/sp-time.util';

// 11/01/2030 é uma sexta-feira — longe o bastante pra nunca ser "passado" no teste.
const FRI = '2030-01-11';

const svcFita: any = { id: 'svc-fita', name: 'Fita adesiva', durationMinutes: 120, externalId: '16006434', externalDurationMinutes: 120, price: '450.00' };
const parts: any = { rules: '', jsonFields: '', dynamic: '', codes: { S1: 'svc-fita' }, backend: 'trinks' };

function fakeRes(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, text: async () => (body === undefined ? '' : JSON.stringify(body)) };
}

describe('Trinks — utilitários', () => {
  it('junta horários de quem faz o serviço, sem passado e em ordem', () => {
    const earliest = toSPDate(FRI, '10:00');
    const day = unionSlots(FRI, [
      { id: 1, horariosVagos: ['09:00', '10:00', '13:00'] },
      { id: 2, horariosVagos: ['10:00', '11:30'] },
      { id: 3, horariosVagos: ['08:00', '12:00'] }, // não faz o serviço
    ], new Set([1, 2]), earliest);
    expect(day.weekday).toBe('sex');
    expect(day.slots.map((s) => s.time)).toEqual(['10:00', '11:30', '13:00']);
    expect(day.slots[0].professionalIds).toEqual([1, 2]);
  });

  it('escolhe o profissional com mais horários vagos (menos ocupado)', () => {
    expect(pickTrinksProfessional([1, 2], { 1: 3, 2: 9 }, [1, 2])).toBe(2);
    expect(pickTrinksProfessional([1, 2], { 1: 5, 2: 5 }, [2, 1])).toBe(2); // empate → ordem
  });

  it('telefone: separa DDD, põe o 9 e compara ignorando DDI e 9 extra', () => {
    expect(splitBrazilPhone('558499998888')).toEqual({ ddd: '84', numero: '999998888' });
    expect(splitBrazilPhone('5584999998888')).toEqual({ ddd: '84', numero: '999998888' });
    expect(splitBrazilPhone('123')).toBeNull();
    const target = splitBrazilPhone('558499998888')!;
    expect(samePhone({ ddd: '84', telefone: '999998888' }, target)).toBe(true);
    expect(samePhone({ ddd: '84', telefone: '99998888' }, target)).toBe(true);
    expect(samePhone({ ddd: '83', telefone: '999998888' }, target)).toBe(false);
    expect(samePhone({ ddd: '', telefone: '84999998888' }, target)).toBe(true);
  });

  it('data por extenso calculada pelo sistema', () => {
    expect(describeWhen(toSPDate(FRI, '13:00'))).toBe('sexta-feira, 11/01 às 13:00');
  });

  it('confere se a resposta da IA fala do mesmo dia/horário', () => {
    const start = toSPDate(FRI, '13:00');
    expect(replyMatchesWhen('Perfeito! Sexta 11/01 às 13h te espero 💜', start)).toEqual({ consistent: true, mentionsTime: true });
    expect(replyMatchesWhen('Combinado, sábado às 13:00', start).consistent).toBe(false);
    expect(replyMatchesWhen('Combinado, sexta 12/01 às 13:00', start).consistent).toBe(false);
    expect(replyMatchesWhen('Combinado, sexta às 14h', start).consistent).toBe(false);
    expect(replyMatchesWhen('Tem sinal de R$ 50 pra reservar', start)).toEqual({ consistent: true, mentionsTime: false });
  });

  it('percebe quando a IA diz que já fez', () => {
    expect(claimsDone('Prontinho, agendado!')).toBe(true);
    expect(claimsDone('Seu horário está confirmado')).toBe(true);
    expect(claimsDone('Combinado! Agendei a sua manutenção para sexta')).toBe(true);
    expect(claimsDone('Pronto, cancelei seu horário')).toBe(true);
    expect(claimsDone('Qual horário fica melhor?')).toBe(false);
  });

  it('regras da agenda Trinks: sem preço e só serviços liberados', () => {
    const { rules, codes } = buildTrinksAgendaRules([svcFita]);
    expect(codes).toEqual({ S1: 'svc-fita' });
    expect(rules).toContain('S1 — Fita adesiva — 2h');
    expect(rules).not.toContain('R$');
    expect(rules).toContain('tabela de preços deste prompt');
    expect(buildTrinksAgendaRules([]).rules).toContain('nenhum serviço liberado');
  });
});

describe('Trinks — cliente HTTP', () => {
  it('manda chave e estabelecimento, sem repetir escrita', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(fakeRes(500, {}));
    const c = new TrinksClient({ apiKey: 'k', establishmentId: '118814' }, { fetchImpl, retryDelayMs: 0 });
    await expect(c.createAppointment({ clienteId: 1, servicoId: 2, profissionalId: 3, dataHoraInicio: `${FRI}T13:00:00`, duracaoEmMinutos: 60, valor: 0, confirmado: false })).rejects.toBeInstanceOf(TrinksUnavailableError);
    expect(fetchImpl).toHaveBeenCalledTimes(1); // POST nunca é repetido
    const [, init] = fetchImpl.mock.calls[0];
    expect(init.headers['X-Api-Key']).toBe('k');
    expect(init.headers.estabelecimentoId).toBe('118814');
    expect(JSON.parse(init.body)).toMatchObject({ confirmado: false, dataHoraInicio: `${FRI}T13:00:00` });
  });

  it('leitura com erro 500 tenta de novo; 429 para na hora', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(fakeRes(500, {}))
      .mockResolvedValueOnce(fakeRes(200, { data: [{ id: 1, nome: 'Ana', horariosVagos: ['09:00'] }] }));
    const c = new TrinksClient({ apiKey: 'k', establishmentId: '1' }, { fetchImpl, retryDelayMs: 0 });
    expect(await c.availability(FRI, 9)).toEqual([{ id: 1, nome: 'Ana', horariosVagos: ['09:00'] }]);
    const rate = new TrinksClient({ apiKey: 'k', establishmentId: '1' }, { fetchImpl: jest.fn().mockResolvedValue(fakeRes(429, {})), retryDelayMs: 0, rateLimitRetries: 0 });
    await expect(rate.availability(FRI, 9)).rejects.toMatchObject({ reason: 'rate_limit' });
  });

  it('429 em leitura: espera e tenta de novo; 429 em escrita: não repete', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce({ ...fakeRes(429, {}), headers: { get: () => '0.01' } })
      .mockResolvedValueOnce(fakeRes(200, { data: [] }));
    const c = new TrinksClient({ apiKey: 'k', establishmentId: '1' }, { fetchImpl, retryDelayMs: 0, rateLimitRetries: 1 });
    expect(await c.availability(FRI, 9)).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const post = jest.fn().mockResolvedValue({ ...fakeRes(429, {}), headers: { get: () => '0.01' } });
    const w = new TrinksClient({ apiKey: 'k', establishmentId: '1' }, { fetchImpl: post, retryDelayMs: 0, rateLimitRetries: 3 });
    await expect(w.cancelAppointment(1, 'x')).rejects.toMatchObject({ reason: 'rate_limit' });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('cota estourada barra antes de chamar a Trinks', async () => {
    const fetchImpl = jest.fn();
    const c = new TrinksClient({ apiKey: 'k', establishmentId: '1' }, { fetchImpl, beforeCall: async () => { throw new TrinksUnavailableError('quota', 'cota'); } });
    await expect(c.availability(FRI, 9)).rejects.toMatchObject({ reason: 'quota' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

// ───────── Backend (grava/remarca/cancela) ─────────

function backendWith(client: any, opts: { autoConfirm?: boolean } = {}) {
  const catalog = {
    services: [{ id: 16006434, nome: 'Aplicação de fita adesiva', duracaoEmMinutos: 120, preco: 100 }],
    professionals: [{ id: 1, nome: 'Ana', apelido: null, serviceIds: [16006434] }, { id: 2, nome: 'Bia', apelido: null, serviceIds: [16006434] }, { id: 3, nome: 'Cris', apelido: null, serviceIds: [] }],
  };
  const integration: any = { clientFor: jest.fn().mockResolvedValue({ client, integration: { catalog, autoConfirm: !!opts.autoConfirm } }) };
  const saved: any[] = [];
  const apptRepo: any = {
    findOne: jest.fn().mockResolvedValue(null),
    create: (x: any) => x,
    save: jest.fn(async (x: any) => { const r = { id: `appt-${saved.length + 1}`, ...x }; saved.push(r); return r; }),
    update: jest.fn(),
  };
  const scheduleRepo: any = { findOne: jest.fn().mockResolvedValue({ minNoticeHours: 0, bookingWindowDays: 3650 }) };
  const dataSource: any = { query: jest.fn().mockResolvedValue([{ content: 'pode ser sim' }]) };
  return { backend: new TrinksAgendaBackend(integration, apptRepo, {} as any, scheduleRepo, dataSource), saved, apptRepo };
}

describe('Trinks — gravar na agenda', () => {
  const lead: any = { id: 'lead-1', name: 'Maria', phone: '558499998888' };

  it('reconsulta, escolhe quem está livre, acha/cria a cliente e grava "não confirmado"', async () => {
    const client: any = {
      availability: jest.fn().mockResolvedValue([
        { id: 1, nome: 'Ana', horariosVagos: ['13:00'] },
        { id: 2, nome: 'Bia', horariosVagos: ['09:00', '13:00', '15:00'] },
        { id: 3, nome: 'Cris', horariosVagos: ['13:00', '14:00', '15:00', '16:00'] },
      ]),
      searchClientsByPhone: jest.fn().mockResolvedValue([{ id: 77, nome: 'Outra', telefones: [{ ddd: '11', telefone: '999998888' }] }]),
      createClient: jest.fn().mockResolvedValue(555),
      createAppointment: jest.fn().mockResolvedValue(9001),
    };
    const { backend, saved } = backendWith(client);
    const appt = await backend.book({ tenantId: 't1', service: svcFita, start: toSPDate(FRI, '13:00'), lead, clientName: 'Maria' });
    expect(client.createClient).toHaveBeenCalledWith({ nome: 'Maria', ddd: '84', numero: '999998888' }); // DDD 11 não é ela
    const body = client.createAppointment.mock.calls[0][0];
    expect(body).toMatchObject({ clienteId: 555, servicoId: 16006434, profissionalId: 2, dataHoraInicio: `${FRI}T13:00:00`, duracaoEmMinutos: 120, valor: 100, confirmado: false });
    expect(body.observacoes).toContain('Agendado pela IA');
    expect(body.observacoes).toContain('pode ser sim');
    expect(appt).toMatchObject({ externalProvider: 'trinks', externalId: '9001', externalProfessionalName: 'Bia', status: 'agendado', source: 'ia', serviceId: 'svc-fita' });
    expect(saved).toHaveLength(1);
  });

  it('vaga sumiu na hora de gravar → conflito com alternativas, nada gravado', async () => {
    const client: any = {
      availability: jest.fn().mockResolvedValue([{ id: 1, nome: 'Ana', horariosVagos: ['14:00', '15:00'] }]),
      createAppointment: jest.fn(),
    };
    const { backend } = backendWith(client);
    await expect(backend.book({ tenantId: 't1', service: svcFita, start: toSPDate(FRI, '13:00'), lead, clientName: 'Maria' })).rejects.toBeInstanceOf(AgendaConflictError);
    expect(client.createAppointment).not.toHaveBeenCalled();
  });

  it('remarcar manda TODOS os campos (a Trinks substitui o agendamento inteiro)', async () => {
    const client: any = {
      getAppointment: jest.fn().mockResolvedValue({ id: 9001, status: { id: 3 }, cliente: { id: 555 }, servico: { id: 16006434 }, profissional: { id: 2 }, dataHoraInicio: `${FRI}T13:00:00`, duracaoEmMinutos: 120, valor: 100, observacoesDoEstabelecimento: 'Agendado pela IA' }),
      availability: jest.fn().mockResolvedValue([{ id: 1, nome: 'Ana', horariosVagos: ['16:00'] }]),
      updateAppointment: jest.fn().mockResolvedValue(undefined),
    };
    const { backend } = backendWith(client);
    const mirror: any = { id: 'appt-1', externalId: '9001', externalClientId: '555', service: 'Fita adesiva', serviceId: 'svc-fita', value: 100, startDateTime: toSPDate(FRI, '13:00') };
    await backend.reschedule('t1', mirror, toSPDate(FRI, '16:00'), svcFita);
    const [id, body] = client.updateAppointment.mock.calls[0];
    expect(id).toBe('9001');
    expect(body).toMatchObject({ clienteId: 555, servicoId: 16006434, profissionalId: 1, dataHoraInicio: `${FRI}T16:00:00`, duracaoEmMinutos: 120, valor: 100 });
    expect(body.observacoes).toContain('Agendado pela IA');
    expect(body.observacoes).toContain('Remarcado pela IA');
  });
});

// ───────── Fluxo da IA ─────────

function flowWith(backend: any, opts: { services?: any[] } = {}) {
  const integration: any = { approvedServices: jest.fn().mockResolvedValue(opts.services ?? [svcFita]), recordError: jest.fn() };
  const salon: any = { notifySalon: jest.fn().mockResolvedValue(undefined) };
  const leadRepo: any = { update: jest.fn() };
  return { flow: new TrinksAiFlow(backend, integration, salon, leadRepo), salon, leadRepo, integration };
}

function freshState(extra: any = {}) {
  return { serviceId: 'svc-fita', date: FRI, checkedAt: new Date().toISOString(), days: [{ date: FRI, weekday: 'sex', times: ['13:00', '15:00'] }], unavailable: false, pending: null, ...extra };
}

describe('Trinks — trava anti-troca de serviço', () => {
  const svcCorte: any = { id: 'svc-corte', name: 'Corte de cabelo', durationMinutes: 60, externalId: '1', externalDurationMinutes: 40 };
  const svcAval: any = { id: 'svc-aval', name: 'Avaliação', durationMinutes: 30, externalId: '2', externalDurationMinutes: 30 };
  const partsCorte: any = { rules: '', jsonFields: '', dynamic: '', codes: { S1: 'svc-corte' }, backend: 'trinks' };

  function guarded(texts: string[]) {
    const backend: any = { book: jest.fn(), fetchDays: jest.fn() };
    const integration: any = {
      approvedServices: jest.fn().mockResolvedValue([svcCorte]),
      allServices: jest.fn().mockResolvedValue([svcCorte, svcAval]), // avaliação existe mas NÃO está aprovada
      recordError: jest.fn(),
    };
    const salon: any = { notifySalon: jest.fn().mockResolvedValue(undefined) };
    const leadRepo: any = { update: jest.fn() };
    const flow: any = new TrinksAiFlow(backend, integration, salon, leadRepo);
    flow.recentCustomerTexts = jest.fn().mockResolvedValue(texts);
    return { flow: flow as TrinksAiFlow, backend, salon };
  }
  const state = (extra: any = {}) => ({ serviceId: 'svc-corte', date: FRI, checkedAt: new Date().toISOString(), days: [{ date: FRI, weekday: 'sex', times: ['13:00'] }], unavailable: false, pending: null, ...extra });

  it('cliente pediu avaliação (não liberada) e a IA escolhe corte → não grava, não manda resumo, avisa o salão', async () => {
    const { flow, backend, salon } = guarded(['Sim, eu gostaria de ir fazer uma avaliação!', 'meu corte químico']);
    const lead: any = { id: 'lead-1', name: 'Amanda', phone: '558498493126', agendaState: state() };
    const ai: any = { action: 'schedule', agendaServiceCode: 'S1', appointmentDateTime: `${FRI}T13:00:00`, reply: 'Perfeito!', stage: 'agendado' };
    await flow.applyAction('t1', lead, ai, partsCorte);
    expect(backend.book).not.toHaveBeenCalled();
    expect(ai.action).toBe('none');
    expect(ai.stage).toBe('lead_quente');
    expect(ai.reply).toContain('avaliação');
    expect(ai.reply).toContain('equipe');
    expect(ai.reply).not.toContain('Só confirmando');
    expect(lead.agendaState.pending).toBeNull();
    expect(salon.notifySalon).toHaveBeenCalledTimes(1);
  });

  describe('temporada DALU (fim de 2026): atendimento com a Luísa', () => {
    const DALU = 'd69c3b3a-5b96-4c7d-9bce-ea7c44533d5c';
    const catalog: any = {
      services: [{ id: 1, nome: 'Corte' }, { id: 2, nome: 'Corte ' }, { id: 3, nome: 'Manutencao / aplicacao de 2 telas' }, { id: 4, nome: 'Avaliação de megahair' }],
      professionals: [
        { id: 421162, nome: 'Luísa', apelido: 'Dalu', serviceIds: [1, 2] },
        { id: 674667, nome: 'Luisa', apelido: 'Luisa', serviceIds: [4] },
        { id: 895101, nome: 'Marianny', apelido: 'Anny', serviceIds: [3] },
      ],
    };
    beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-10T15:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] }));
    afterEach(() => jest.useRealTimers());

    it('vale só pra DALU e só até 31/12 (horário de Brasília)', () => {
      expect(ownerSeasonNotice(DALU)).not.toBeNull();
      expect(ownerSeasonNotice('t1')).toBeNull();
      expect(ownerSeasonNotice(DALU, new Date('2027-01-01T02:59:00Z'))).not.toBeNull(); // 31/12 23:59 em SP
      expect(ownerSeasonNotice(DALU, new Date('2027-01-01T03:00:00Z'))).toBeNull();
    });

    it('lista só os serviços dos dois perfis da Luísa, sem repetir', () => {
      expect(ownerServiceNames(catalog, [421162, 674667])).toEqual(['Avaliação de megahair', 'Corte']);
      expect(ownerServiceNames(null, [421162])).toEqual([]);
    });

    it('regras: bloco da Luísa só quando ela é pedida; "equipe confirma" continua pro resto', () => {
      const notice = ownerSeasonNotice(DALU)!;
      const rules = buildTrinksAgendaRules([svcFita], { notice, ownerServices: ownerServiceNames(catalog, notice.professionalIds) }).rules;
      expect(rules).toContain('Vale SÓ quando a cliente quer ser atendida pela Luísa');
      expect(rules).toContain('só está fazendo estes serviços: Avaliação de megahair; Corte.');
      expect(rules).toContain('não está fazendo essas aplicações, mas eu posso confirmar com ela');
      expect(rules).toContain('diga que a equipe vai confirmar o horário');
      expect(rules).not.toContain('2 telas');
      expect(buildTrinksAgendaRules([svcFita]).rules).not.toContain('Luísa');
      expect(buildTrinksAgendaRules([svcFita], { notice, ownerServices: [] }).rules).not.toContain('Luísa');
    });

    it('trava anti-troca continua com "a equipe" (não sabe se era com a Luísa)', async () => {
      const { flow, salon } = guarded(['quero fazer uma avaliação']);
      const lead: any = { id: 'lead-1', name: 'Amanda', phone: '558498493126', agendaState: state() };
      const ai: any = { action: 'schedule', agendaServiceCode: 'S1', appointmentDateTime: `${FRI}T13:00:00`, reply: 'Perfeito!', stage: 'agendado' };
      await flow.applyAction(DALU, lead, ai, partsCorte);
      expect(ai.reply).toContain('equipe');
      expect(ai.reply).not.toContain('Luísa');
      expect(salon.notifySalon).toHaveBeenCalledTimes(1);
    });

    it('IA usou a frase da Luísa → salão é avisado; resposta comum não', async () => {
      const { flow, salon } = guarded([]);
      const lead: any = { id: 'lead-2', name: 'Bia', phone: '558498493127', agendaState: null };
      const ai: any = { action: 'none', reply: 'A Luísa neste final de ano não está fazendo o método italiano, mas eu posso confirmar com ela 😊', stage: 'qualificando' };
      await flow.applyAction(DALU, lead, ai, partsCorte);
      expect(salon.notifySalon).toHaveBeenCalledTimes(1);
      const other: any = { action: 'none', reply: 'Qual dia fica melhor pra você?', stage: 'qualificando' };
      await flow.applyAction(DALU, { ...lead, id: 'lead-3' }, other, partsCorte);
      expect(salon.notifySalon).toHaveBeenCalledTimes(1);
    });
  });

  it('no "sim" a cliente corrige ("Sim! A avaliação") → NÃO grava o corte', async () => {
    const start = toSPDate(FRI, '13:00');
    const { flow, backend } = guarded(['Sim!\nA avaliação']);
    const lead: any = { id: 'lead-1', phone: '558498493126', agendaState: state({ pending: { kind: 'schedule', serviceId: 'svc-corte', start: start.toISOString(), appointmentId: null, createdAt: new Date().toISOString() } }) };
    const ai: any = { action: 'schedule', agendaServiceCode: 'S1', appointmentDateTime: `${FRI}T13:00:00`, reply: 'Agendado!', stage: 'agendado' };
    await flow.applyAction('t1', lead, ai, partsCorte);
    expect(backend.book).not.toHaveBeenCalled();
    expect(ai.action).toBe('none');
    expect(lead.agendaState.pending).toBeNull();
  });

  it('confirmação normal do mesmo serviço segue gravando', async () => {
    const start = toSPDate(FRI, '13:00');
    const { flow, backend } = guarded(['sim, pode ser o corte']);
    backend.book.mockResolvedValue({ id: 'appt-1', startDateTime: start });
    const lead: any = { id: 'lead-1', name: 'Maria', phone: '558498493126', agendaState: state({ pending: { kind: 'schedule', serviceId: 'svc-corte', start: start.toISOString(), appointmentId: null, createdAt: new Date().toISOString() } }) };
    const ai: any = { action: 'schedule', agendaServiceCode: 'S1', appointmentDateTime: `${FRI}T13:00:00`, reply: '', stage: 'agendado' };
    await flow.applyAction('t1', lead, ai, partsCorte);
    expect(backend.book).toHaveBeenCalled();
    expect(ai.stage).toBe('agendado');
  });

  it('conversa que nunca nomeou serviço não é barrada', async () => {
    const { flow, backend } = guarded(['pode ser sexta', 'às 13h']);
    const lead: any = { id: 'lead-1', phone: '558498493126', agendaState: state() };
    const ai: any = { action: 'schedule', agendaServiceCode: 'S1', appointmentDateTime: `${FRI}T13:00:00`, reply: '', stage: 'lead_quente' };
    await flow.applyAction('t1', lead, ai, partsCorte);
    expect(backend.book).not.toHaveBeenCalled(); // ainda é o resumo
    expect(ai.reply).toContain('Só confirmando: *Corte de cabelo*');
  });

  it('se a busca do histórico falhar, não derruba: segue com o resumo normal', async () => {
    const { flow } = guarded([]);
    (flow as any).recentCustomerTexts = jest.fn().mockRejectedValue(new Error('db'));
    const lead: any = { id: 'lead-1', phone: '558498493126', agendaState: state() };
    const ai: any = { action: 'schedule', agendaServiceCode: 'S1', appointmentDateTime: `${FRI}T13:00:00`, reply: '', stage: 'lead_quente' };
    await flow.applyAction('t1', lead, ai, partsCorte);
    expect(ai.reply).toContain('Só confirmando');
  });
});

describe('Trinks — fluxo da IA', () => {
  it('prepare: fora da Trinks → undefined; IA desligada → null; ligada → partes sem preço', async () => {
    const backend: any = { schedule: jest.fn(), currentMirror: jest.fn().mockResolvedValue(null) };
    const { flow } = flowWith(backend);
    backend.schedule.mockResolvedValueOnce({ mode: 'professionals', enabled: true });
    expect(await flow.prepare('t1', { id: 'l' } as any)).toBeUndefined();
    backend.schedule.mockResolvedValueOnce({ mode: 'trinks', enabled: false });
    expect(await flow.prepare('t1', { id: 'l' } as any)).toBeNull();
    backend.schedule.mockResolvedValueOnce({ mode: 'trinks', enabled: true });
    const p = await flow.prepare('t1', { id: 'l', agendaState: null } as any);
    expect(p?.backend).toBe('trinks');
    expect(p?.rules).not.toContain('R$');
    expect(p?.dynamic).toContain('ainda não consultados');
  });

  it('1º schedule NÃO grava: manda resumo com dia calculado pelo sistema', async () => {
    const backend: any = { book: jest.fn(), fetchDays: jest.fn() };
    const { flow, leadRepo } = flowWith(backend);
    const lead: any = { id: 'lead-1', name: 'Maria', phone: '558499998888', agendaState: freshState() };
    const ai: any = { action: 'schedule', agendaServiceCode: 'S1', appointmentDateTime: `${FRI}T13:00:00`, reply: 'Agendado pra sábado às 13h!', stage: 'agendado' };
    await flow.applyAction('t1', lead, ai, parts);
    expect(backend.book).not.toHaveBeenCalled();
    expect(backend.fetchDays).not.toHaveBeenCalled(); // horário estava na lista consultada
    expect(ai.reply).toBe('Só confirmando: *Fita adesiva* na *sexta-feira, 11/01 às 13:00*. Posso confirmar o agendamento? 😊');
    expect(ai.action).toBe('none');
    expect(ai.stage).toBe('lead_quente');
    expect(lead.agendaState.pending).toMatchObject({ kind: 'schedule', serviceId: 'svc-fita', start: toSPDate(FRI, '13:00').toISOString() });
    expect(leadRepo.update).toHaveBeenCalled();
  });

  it('mantém o aviso de sinal da IA junto do resumo', async () => {
    const { flow } = flowWith({ book: jest.fn() });
    const lead: any = { id: 'lead-1', phone: '558499998888', agendaState: freshState() };
    const ai: any = { action: 'schedule', agendaServiceCode: 'S1', appointmentDateTime: `${FRI}T13:00:00`, reply: 'Pra reservar tem sinal de R$ 50 😊', stage: 'lead_quente' };
    await flow.applyAction('t1', lead, ai, parts);
    expect(ai.reply.startsWith('Pra reservar tem sinal de R$ 50 😊\n\nSó confirmando:')).toBe(true);
  });

  it('com o "sim" (mesmos dados): grava na Trinks e só então diz agendado', async () => {
    const start = toSPDate(FRI, '13:00');
    const backend: any = { book: jest.fn().mockResolvedValue({ id: 'appt-1', startDateTime: start }) };
    const { flow, leadRepo } = flowWith(backend);
    const lead: any = { id: 'lead-1', name: 'Maria', phone: '558499998888', agendaState: freshState({ pending: { kind: 'schedule', serviceId: 'svc-fita', start: start.toISOString(), appointmentId: null, createdAt: new Date().toISOString() } }) };
    const ai: any = { action: 'schedule', agendaServiceCode: 'S1', appointmentDateTime: `${FRI}T13:00:00`, reply: 'Agendado para sábado!', stage: 'agendado' };
    await flow.applyAction('t1', lead, ai, parts);
    expect(backend.book).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 't1', start, service: svcFita }));
    expect(ai.stage).toBe('agendado');
    expect(ai.reply).toBe('Prontinho, agendado! ✅ *Fita adesiva* — *sexta-feira, 11/01 às 13:00*.'); // "sábado" da IA descartado
    expect(lead.agendaState.pending).toBeNull();
    expect(leadRepo.update).toHaveBeenCalledWith('lead-1', { appointmentAt: start });
  });

  it('IA diz "agendado" sem a action enquanto espera o sim → reenvia o resumo', async () => {
    const start = toSPDate(FRI, '13:00');
    const { flow } = flowWith({});
    const lead: any = { id: 'lead-1', agendaState: freshState({ pending: { kind: 'schedule', serviceId: 'svc-fita', start: start.toISOString(), appointmentId: null, createdAt: new Date().toISOString() } }) };
    const ai: any = { action: 'none', reply: 'Prontinho, agendado!', stage: 'agendado' };
    await flow.applyAction('t1', lead, ai, parts);
    expect(ai.reply).toContain('Posso confirmar o agendamento?');
    expect(ai.stage).toBe('lead_quente');
  });

  it('horário fora da lista: consulta a Trinks ao vivo; sem vaga → alternativas', async () => {
    const backend: any = { book: jest.fn(), fetchDays: jest.fn().mockResolvedValue([{ date: FRI, weekday: 'sex', slots: [{ time: '15:00' }] }]) };
    const { flow } = flowWith(backend);
    const lead: any = { id: 'lead-1', phone: '558499998888', agendaState: freshState() };
    const ai: any = { action: 'schedule', agendaServiceCode: 'S1', appointmentDateTime: `${FRI}T10:00:00`, reply: 'ok', stage: 'lead_quente' };
    await flow.applyAction('t1', lead, ai, parts);
    expect(backend.fetchDays).toHaveBeenCalledWith('t1', svcFita, FRI, { live: true });
    expect(ai.reply).toContain('11/01 às 15:00');
    expect(backend.book).not.toHaveBeenCalled();
  });

  it('Trinks fora do ar na hora de gravar → "equipe confirma" + aviso ao salão', async () => {
    const start = toSPDate(FRI, '13:00');
    const backend: any = { book: jest.fn().mockRejectedValue(new TrinksUnavailableError('down', 'Trinks fora do ar (HTTP 503)')) };
    const { flow, salon } = flowWith(backend);
    const lead: any = { id: 'lead-x', name: 'Maria', phone: '558499998888', agendaState: freshState({ pending: { kind: 'schedule', serviceId: 'svc-fita', start: start.toISOString(), appointmentId: null, createdAt: new Date().toISOString() } }) };
    const ai: any = { action: 'schedule', agendaServiceCode: 'S1', appointmentDateTime: `${FRI}T13:00:00`, reply: 'Agendado!', stage: 'agendado' };
    await flow.applyAction('t1', lead, ai, parts);
    expect(ai.reply).toContain('Vou pedir pra equipe confirmar');
    expect(ai.action).toBe('none');
    expect(ai.stage).toBe('lead_quente');
    expect(salon.notifySalon).toHaveBeenCalledWith('t1', expect.stringContaining('não conseguiu agendar'));
  });

  it('cancelar também pede confirmação antes', async () => {
    const appt: any = { id: 'appt-1', service: 'Fita adesiva', serviceId: 'svc-fita', startDateTime: toSPDate(FRI, '13:00') };
    const backend: any = { resolveActive: jest.fn().mockResolvedValue(appt), cancel: jest.fn().mockResolvedValue(appt) };
    const { flow } = flowWith(backend);
    const lead: any = { id: 'lead-1', agendaState: null };
    const ai: any = { action: 'cancel', reply: 'Cancelado!', stage: 'lead_quente' };
    await flow.applyAction('t1', lead, ai, parts);
    expect(backend.cancel).not.toHaveBeenCalled();
    expect(ai.reply).toContain('você quer cancelar o agendamento de *Fita adesiva* na *sexta-feira, 11/01 às 13:00*');
    const ai2: any = { action: 'cancel', reply: 'ok', stage: 'lead_quente' };
    await flow.applyAction('t1', lead, ai2, parts);
    expect(backend.cancel).toHaveBeenCalledWith('t1', appt);
    expect(ai2.reply).toContain('Prontinho, cancelei');
  });

  it('consulta que falha vira "agenda indisponível" + aviso, sem inventar horário', async () => {
    const backend: any = { fetchDays: jest.fn().mockRejectedValue(new TrinksUnavailableError('quota', 'cota')), currentMirror: jest.fn().mockResolvedValue(null), schedule: jest.fn().mockResolvedValue({ mode: 'trinks', enabled: true }) };
    const { flow, salon } = flowWith(backend);
    const lead: any = { id: 'lead-q', name: 'Maria', phone: '558499998888', agendaState: null };
    expect(await flow.registerCheck('t1', lead, { agendaServiceCode: 'S1', agendaDate: FRI } as any, parts)).toBe(true);
    expect(lead.agendaState.unavailable).toBe(true);
    expect(salon.notifySalon).toHaveBeenCalled();
    const p = await flow.prepare('t1', lead, true);
    expect(p?.dynamic).toContain('AGENDA INDISPONÍVEL');
    expect(await flow.fallbackReply(lead)).toContain('equipe');
  });
});

describe('Trinks — remarcação nunca vira agendamento novo (caso Lígia, DALU 28/11/2026)', () => {
  it('reschedule sem agendamento achado pelo telefone: não grava, passa pra equipe e avisa o salão', async () => {
    const backend: any = { book: jest.fn(), reschedule: jest.fn(), fetchDays: jest.fn(), resolveActive: jest.fn().mockResolvedValue(null) };
    const { flow, salon } = flowWith(backend);
    const lead: any = { id: 'lead-l', name: 'Ligia Sousa', phone: '558499308395', agendaState: freshState() };
    const ai: any = { action: 'reschedule', agendaServiceCode: 'S1', appointmentDateTime: `${FRI}T13:00:00`, reply: 'Remarcado!', stage: 'agendado' };
    await flow.applyAction('t1', lead, ai, parts);
    expect(backend.book).not.toHaveBeenCalled();
    expect(backend.reschedule).not.toHaveBeenCalled();
    expect(ai.action).toBe('none');
    expect(ai.stage).toBe('lead_quente');
    expect(ai.reply).toContain('Não encontrei o seu horário');
    expect(salon.notifySalon).toHaveBeenCalledWith('t1', expect.stringContaining('remarcação pela equipe'));
  });

  it('IA manda "schedule" mas a cliente pediu pra reagendar → trata como remarcação', async () => {
    const backend: any = { book: jest.fn(), fetchDays: jest.fn(), resolveActive: jest.fn().mockResolvedValue(null) };
    const { flow, salon } = flowWith(backend);
    (flow as any).recentCustomerTexts = jest.fn().mockResolvedValue(['Pode agendar a minha de 13:00hs', 'Tive imprevisto, pode reagendar meu horário pra tarde? Meu horário estava as 09hs']);
    const lead: any = { id: 'lead-l', name: 'Ligia Sousa', phone: '558499308395', agendaState: freshState() };
    const ai: any = { action: 'schedule', agendaServiceCode: 'S1', appointmentDateTime: `${FRI}T13:00:00`, reply: 'ok', stage: 'lead_quente' };
    await flow.applyAction('t1', lead, ai, parts);
    expect(backend.resolveActive).toHaveBeenCalled();
    expect(backend.book).not.toHaveBeenCalled();
    expect(salon.notifySalon).toHaveBeenCalled();
  });

  it('"schedule" de cliente que pediu pra remarcar e tem horário achado → resumo de remarcação', async () => {
    const current: any = { id: 'appt-9', serviceId: 'svc-fita', service: 'Fita adesiva', startDateTime: toSPDate(FRI, '09:00') };
    const backend: any = { book: jest.fn(), fetchDays: jest.fn(), resolveActive: jest.fn().mockResolvedValue(current) };
    const { flow } = flowWith(backend);
    (flow as any).recentCustomerTexts = jest.fn().mockResolvedValue(['quero remarcar pra 13h']);
    const lead: any = { id: 'lead-l', phone: '558499308395', agendaState: freshState() };
    const ai: any = { action: 'schedule', agendaServiceCode: 'S1', appointmentDateTime: `${FRI}T13:00:00`, reply: '', stage: 'lead_quente' };
    await flow.applyAction('t1', lead, ai, parts);
    expect(backend.book).not.toHaveBeenCalled();
    expect(ai.reply).toContain('vou mudar seu horário');
    expect(lead.agendaState.pending).toMatchObject({ kind: 'reschedule', appointmentId: 'appt-9' });
  });

  it('agendamento normal (sem falar em remarcar) segue igual', async () => {
    const backend: any = { book: jest.fn(), fetchDays: jest.fn(), resolveActive: jest.fn() };
    const { flow } = flowWith(backend);
    (flow as any).recentCustomerTexts = jest.fn().mockResolvedValue(['quero marcar fita sexta 13h']);
    const lead: any = { id: 'lead-1', phone: '558499998888', agendaState: freshState() };
    const ai: any = { action: 'schedule', agendaServiceCode: 'S1', appointmentDateTime: `${FRI}T13:00:00`, reply: '', stage: 'lead_quente' };
    await flow.applyAction('t1', lead, ai, parts);
    expect(backend.resolveActive).not.toHaveBeenCalled();
    expect(ai.reply).toContain('Posso confirmar o agendamento');
  });

  it('cadastro novo com nome igual a um existente → avisa possível duplicado', async () => {
    const start = toSPDate(FRI, '13:00');
    const backend: any = {
      book: jest.fn().mockResolvedValue({ id: 'a1', startDateTime: start, clientName: 'Ligia Sousa', externalClientId: '94360447', newTrinksClient: true }),
      similarClients: jest.fn().mockResolvedValue([{ id: 62570454, nome: 'Lígia souza', telefone: '84 981827810' }]),
    };
    const { flow, salon } = flowWith(backend);
    const lead: any = { id: 'lead-l', name: 'Ligia Sousa', phone: '558499308395', agendaState: freshState({ pending: { kind: 'schedule', serviceId: 'svc-fita', start: start.toISOString(), appointmentId: null, createdAt: new Date().toISOString() } }) };
    const ai: any = { action: 'schedule', agendaServiceCode: 'S1', appointmentDateTime: `${FRI}T13:00:00`, reply: '', stage: 'agendado' };
    await flow.applyAction('t1', lead, ai, parts);
    await new Promise((r) => setImmediate(r));
    expect(backend.similarClients).toHaveBeenCalledWith('t1', 'Ligia Sousa', '94360447');
    expect(salon.notifySalon).toHaveBeenCalledWith('t1', expect.stringContaining('Lígia souza (84 981827810)'));
  });
});

describe('Trinks — nome e intenção de remarcar', () => {
  it('Souza = Sousa, acento não importa, primeiro + último nome bastam', () => {
    expect(samePersonName('Lígia souza ', 'Ligia Sousa')).toBe(true);
    expect(samePersonName('Maria Lígia Melo', 'Maria Melo')).toBe(true);
    expect(samePersonName('Ana Lígia dos Santos', 'Ligia Sousa')).toBe(false);
    expect(samePersonName('Ligia', 'Ligia')).toBe(false);
  });
  it('reconhece pedido de remarcação', () => {
    for (const t of ['pode reagendar meu horário?', 'preciso remarcar', 'quero mudar meu horário pra tarde', 'já tinha horário marcado hoje 9h', 'dá pra passar o agendamento pra amanhã?']) expect(RESCHEDULE_INTENT.test(t)).toBe(true);
    for (const t of ['quero marcar fita sexta', 'qual horário vocês têm?', 'já uso mega hair']) expect(RESCHEDULE_INTENT.test(t)).toBe(false);
  });
});

describe('Trinks — recesso da DALU', () => {
  const DALU = 'd69c3b3a-5b96-4c7d-9bce-ea7c44533d5c';
  const leadRepo: any = { update: jest.fn() };
  const salon: any = { notifySalon: jest.fn() };

  beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2027-01-02T15:00:00Z')));
  afterEach(() => jest.useRealTimers());

  const msgRepo = (media: any, sent: number) => {
    const qb: any = { innerJoin: () => qb, where: () => qb, andWhere: () => qb, orderBy: () => qb, limit: () => qb, getCount: async () => sent, getMany: async () => [] };
    return { manager: { findOne: async () => media }, createQueryBuilder: () => qb } as any;
  };
  const flow = (media: any, sent = 0) => new TrinksAiFlow({} as any, {} as any, salon, leadRepo, msgRepo(media, sent));

  it('vale até 14/01 e volta sozinho no dia 15 (data de Brasília)', () => {
    expect(trinksRecess('t1')).toBeNull();
    expect(trinksRecess(DALU, new Date('2027-01-15T02:59:00Z'))?.back).toBe('2027-01-15');
    expect(trinksRecess(DALU, new Date('2027-01-15T03:00:00Z'))).toBeNull();
  });

  it('não marca dentro do recesso', async () => {
    const ai: any = { action: 'schedule', appointmentDateTime: '2027-01-08T10:00:00', reply: 'Marcado!', stage: 'agendado' };
    await flow(null).applyAction(DALU, { id: 'l1' } as any, ai, parts);
    expect(ai.action).toBe('none');
    expect(ai.stage).toBe('lead_quente');
    expect(ai.reply).toContain('15/01');
  });

  it('manda a arte uma vez só e só se ela estiver cadastrada', async () => {
    const run = async (media: any, sent: number) => {
      const ai: any = { action: 'none', reply: 'Oi! Já já te chamam 😊' };
      await flow(media, sent).applyAction(DALU, { id: 'l1' } as any, ai, parts);
      return ai;
    };
    const first = await run({ name: 'Recesso de janeiro' }, 0);
    expect(first).toMatchObject({ action: 'send_media', mediaName: ['Recesso de janeiro'] });
    expect(first.reply).toContain('a partir do dia 15/01');
    expect((await run({ name: 'Recesso de janeiro' }, 1)).action).toBe('none');
    expect((await run(null, 0)).action).toBe('none');
  });

  it('busca horários só a partir da volta', async () => {
    const asked: string[] = [];
    const client: any = { availability: async (date: string) => { asked.push(date); return [{ id: 1, horariosVagos: ['10:00'] }]; } };
    const integration: any = { clientFor: async () => ({ client, integration: { catalog: { professionals: [{ id: 1, serviceIds: [16006434] }] } } }) };
    const scheduleRepo: any = { findOne: async () => ({ bookingWindowDays: 14, minNoticeHours: 1 }) };
    const backend = new TrinksAgendaBackend(integration, {} as any, {} as any, scheduleRepo, {} as any);
    const days = await backend.fetchDays(DALU, svcFita, '2027-01-02', { live: true });
    expect(asked[0]).toBe('2027-01-15');
    expect(days[0].date).toBe('2027-01-15');
  });
});

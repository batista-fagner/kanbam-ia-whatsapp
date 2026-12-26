import { of, throwError } from 'rxjs';
import { GroupMonitorService, isTrafficGroupName } from './group-monitor.service';

// Grupos de tráfego pago / marketing: cliente sem IA (sem whatsapp_config), reconhecido pelo nome.
function build(opts: { projectTenant?: any; groupName?: string | null; infoFails?: boolean } = {}) {
  const saved: any[] = [];
  const configRepo = { findOne: jest.fn(() => Promise.resolve(opts.projectTenant ?? null)) };
  const onboardingSettingsRepo = { findOne: jest.fn(() => Promise.resolve({ teamPhones: ['27996972230'] })) };
  const messageRepo = {
    create: (x: any) => ({ ...x }),
    save: jest.fn((x: any) => { saved.push(x); return Promise.resolve(x); }),
    find: jest.fn(() => Promise.resolve([])),
  };
  const http = {
    post: jest.fn(() => (opts.infoFails
      ? throwError(() => new Error('offline'))
      : of({ data: { Name: opts.groupName ?? null, Participants: [{ JID: '999@lid', PhoneNumber: '5571988887777' }] } }))),
  };
  const ai = { classifyGroupMessageRisk: jest.fn(() => Promise.resolve({ risk: false, reason: '' })) };
  const service = new GroupMonitorService(
    configRepo as any, onboardingSettingsRepo as any, messageRepo as any, null as any,
    { get: () => 'x' } as any, http as any, ai as any, null as any, null as any,
  );
  return { send: (body: any) => service.ingestMessage(body), saved, http, ai };
}

const groupMsg = (over: any = {}, chat: any = {}) => ({
  chat,
  message: {
    messageid: 'g' + Math.random(), isGroup: true, chatid: '120363413068983774@g.us',
    sender: '5571988887777@s.whatsapp.net', senderName: 'Beatriz', type: 'text',
    text: 'Postei agora: https://www.instagram.com/p/abc123/', ...over,
  },
});

describe('nome de grupo de tráfego / marketing', () => {
  it.each([
    ['Tráfego pago Beatriz', true], ['TRAFEGO PAGO Silvia', true], ['Marketing Adriele', true],
    ['Equipe de marketing - Glow', true], ['Projeto DALU', false], ['MAIOR COMUNIDADE DE CABELO DO BRASIL', false],
    ['', false], [null, false],
  ])('%s → %s', (name, expected) => {
    expect(isTrafficGroupName(name as any)).toBe(expected);
  });
});

describe('grupos de tráfego pago / marketing', () => {
  it('salva mensagem do grupo "Tráfego pago" sem tenant, com nome e tipo do grupo', async () => {
    const { send, saved } = build({ groupName: 'Tráfego pago Beatriz' });
    await send(groupMsg());
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      tenantId: null, groupJid: '120363413068983774@g.us', groupName: 'Tráfego pago Beatriz', groupKind: 'trafego',
      senderRole: 'client', senderPhone: '5571988887777', messageType: 'text',
      content: 'Postei agora: https://www.instagram.com/p/abc123/',
    });
  });

  it('quem é da equipe entra como "team"', async () => {
    const { send, saved } = build({ groupName: 'Marketing Adriele' });
    await send(groupMsg({ sender: '5527996972230@s.whatsapp.net', text: 'Boa! Vou subir o anúncio.' }));
    expect(saved[0]).toMatchObject({ senderRole: 'team', groupKind: 'trafego' });
  });

  it('remetente @lid é resolvido pelo mesmo /group/info que dá o nome (uma chamada só)', async () => {
    const { send, saved, http } = build({ groupName: 'Tráfego pago Beatriz' });
    await send(groupMsg({ sender: '999@lid' }));
    await send(groupMsg({ sender: '999@lid' }));
    expect(saved[1].senderPhone).toBe('5571988887777');
    expect(http.post).toHaveBeenCalledTimes(1);
  });

  it('grupo qualquer (sem projeto e sem tráfego/marketing no nome) é ignorado', async () => {
    const { send, saved } = build({ groupName: 'MAIOR COMUNIDADE DE CABELO DO BRASIL' });
    await send(groupMsg());
    expect(saved).toHaveLength(0);
  });

  it('se o /group/info falhar, usa o nome que vier no webhook', async () => {
    const { send, saved } = build({ infoFails: true });
    await send(groupMsg({}, { name: 'Tráfego pago Silvia' }));
    expect(saved[0]).toMatchObject({ groupName: 'Tráfego pago Silvia', groupKind: 'trafego' });
  });

  it('grupo de projeto continua igual: tenant preenchido e group_kind "projeto"', async () => {
    const { send, saved, http } = build({ projectTenant: { id: 'dalu', displayName: 'DALU', billingPhone: '71988887777' } });
    await send(groupMsg({ chatid: '120363428769138616@g.us' }));
    expect(saved[0]).toMatchObject({ tenantId: 'dalu', groupKind: 'projeto', senderRole: 'client' });
    expect(http.post).not.toHaveBeenCalled();
  });

  it('imagem e vídeo guardam a legenda (ex.: link do post)', async () => {
    const { send, saved } = build({ groupName: 'Tráfego pago Beatriz' });
    await send(groupMsg({ type: 'media', mediaType: 'image', text: 'olha o post https://instagram.com/p/x' }));
    await send(groupMsg({ type: 'media', mediaType: 'video', text: '' }));
    expect(saved[0]).toMatchObject({ messageType: 'image', content: '[imagem] olha o post https://instagram.com/p/x' });
    expect(saved[1]).toMatchObject({ messageType: 'other', content: '[vídeo]' });
  });

  it('mensagem do cliente no grupo de tráfego passa pelo alerta de risco', async () => {
    const { send, ai } = build({ groupName: 'Tráfego pago Beatriz' });
    await send(groupMsg({ text: 'Não tá vindo cliente nenhum, vou cancelar' }));
    await new Promise((r) => setImmediate(r));
    expect(ai.classifyGroupMessageRisk).toHaveBeenCalledTimes(1);
  });
});

describe('alerta de risco em grupo', () => {
  const flush = () => new Promise((r) => setImmediate(r));

  it('mensagem da equipe não passa pela classificação de risco', async () => {
    const { send, ai } = build({ groupName: 'Marketing Adriele' });
    await send(groupMsg({ sender: '5527996972230@s.whatsapp.net', text: 'Venceu ontem, consegue pagar hoje?' }));
    await flush();
    expect(ai.classifyGroupMessageRisk).not.toHaveBeenCalled();
  });

  it('mensagem digitada no celular da empresa (fromMe) não passa pela classificação', async () => {
    const { send, ai } = build({ groupName: 'Marketing Adriele' });
    await send(groupMsg({ fromMe: true, text: 'Boa tarde, tudo bem? Posso te ajudar?' }));
    await flush();
    expect(ai.classifyGroupMessageRisk).not.toHaveBeenCalled();
  });

  it('mensagem do cliente continua sendo classificada', async () => {
    const { send, ai } = build({ groupName: 'Marketing Adriele' });
    await send(groupMsg({ text: 'Quero cancelar, não está dando resultado' }));
    await flush();
    expect(ai.classifyGroupMessageRisk).toHaveBeenCalledTimes(1);
  });
});

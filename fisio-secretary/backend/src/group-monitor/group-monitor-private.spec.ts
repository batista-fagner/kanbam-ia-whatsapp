import { GroupMonitorService } from './group-monitor.service';

function build(clients: Array<{ id: string; billingPhone: string | null; onboardingGroupJid?: string | null }>) {
  const saved: any[] = [];
  const configRepo = { find: jest.fn(() => Promise.resolve(clients)) };
  const messageRepo = {
    create: (x: any) => ({ ...x }),
    save: jest.fn((x: any) => { saved.push(x); return Promise.resolve(x); }),
    find: jest.fn(() => Promise.resolve([])),
  };
  const ai = { classifyGroupMessageRisk: jest.fn(() => Promise.resolve({ risk: false, reason: '' })) };
  const service = new GroupMonitorService(
    configRepo as any, null as any, messageRepo as any, null as any,
    { get: () => 'x' } as any, null as any, ai as any, null as any, null as any,
  );
  const send = (body: any) => service.ingestPrivateMessage(body);
  return { send, saved, ai };
}

const dalu = { id: 'dalu', billingPhone: '27999990001' };
const other = { id: 'outra', billingPhone: '11988887777' };

const msg = (over: any = {}, chat: any = { phone: '5527999990001' }) => ({
  chat,
  message: { messageid: 'm' + Math.random(), isGroup: false, fromMe: false, type: 'text', text: 'minha IA parou, pode ver?', ...over },
});

describe('conversa privada com cliente cadastrado', () => {
  it('salva a mensagem do cliente cadastrado como "client", com jid estável', async () => {
    const { send, saved } = build([dalu, other]);
    await send(msg());
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      tenantId: 'dalu', groupJid: '5527999990001@s.whatsapp.net', senderRole: 'client',
      senderPhone: '5527999990001', messageType: 'text', content: 'minha IA parou, pode ver?',
    });
  });

  it('ignora número que não é de cliente cadastrado (nada é salvo)', async () => {
    const { send, saved } = build([dalu, other]);
    await send(msg({}, { phone: '5511977776666' }));
    expect(saved).toHaveLength(0);
  });

  it('ignora cliente sem telefone cadastrado e telefone vazio', async () => {
    const { send, saved } = build([{ id: 'x', billingPhone: null }]);
    await send(msg());
    await send(msg({}, { phone: '' }));
    expect(saved).toHaveLength(0);
  });

  it('reconhece o mesmo número com e sem o 9º dígito', async () => {
    const { send, saved } = build([{ id: 'dalu', billingPhone: '27 99999-0001' }]);
    await send(msg({}, { phone: '552799990001' }));
    expect(saved).toHaveLength(1);
    expect(saved[0].groupJid).toBe('5527999990001@s.whatsapp.net');
  });

  it('mensagem digitada no celular da empresa entra como "team" e não passa pelo alerta de risco', async () => {
    const { send, saved, ai } = build([dalu]);
    await send(msg({ fromMe: true, text: 'Vou ver agora, amiga' }));
    expect(saved[0]).toMatchObject({ senderRole: 'team', senderPhone: null, content: 'Vou ver agora, amiga' });
    expect(ai.classifyGroupMessageRisk).not.toHaveBeenCalled();
  });

  it('mensagem do cliente passa pelo alerta de risco', async () => {
    const { send, ai } = build([dalu]);
    await send(msg());
    await new Promise((r) => setImmediate(r));
    expect(ai.classifyGroupMessageRisk).toHaveBeenCalledTimes(1);
  });

  it('sem telefone resolvido (só @lid) não salva', async () => {
    const { send, saved } = build([dalu]);
    await send({ chat: {}, message: { messageid: 'a', isGroup: false, chatid: '1234567890@lid', type: 'text', text: 'oi, tudo bem?' } });
    expect(saved).toHaveLength(0);
  });

  it('usa o chatid quando o telefone vem no jid normal', async () => {
    const { send, saved } = build([dalu]);
    await send({ chat: {}, message: { messageid: 'b', isGroup: false, chatid: '5527999990001@s.whatsapp.net', type: 'text', text: 'oi, tudo bem?' } });
    expect(saved).toHaveLength(1);
  });

  it('telefone repetido em dois clientes com grupo é ignorado (não mistura)', async () => {
    const { send, saved } = build([
      { ...dalu, onboardingGroupJid: 'g1@g.us' }, { id: 'clone', billingPhone: '27999990001', onboardingGroupJid: 'g2@g.us' },
    ]);
    await send(msg());
    expect(saved).toHaveLength(0);
  });

  it('telefone repetido: vale o cadastro que tem grupo de projeto', async () => {
    const { send, saved } = build([
      { id: 'teste', billingPhone: '27999990001', onboardingGroupJid: null },
      { ...dalu, onboardingGroupJid: 'g1@g.us' },
    ]);
    await send(msg());
    expect(saved[0].tenantId).toBe('dalu');
  });

  it('não salva grupo nem mensagem repetida', async () => {
    const { send, saved } = build([dalu]);
    await send(msg({ isGroup: true }));
    const m = msg({ messageid: 'repetida' });
    await send(m);
    await send(m);
    expect(saved).toHaveLength(1);
  });

  it('tipo sem conteúdo (figurinha, reação) não é salvo', async () => {
    const { send, saved } = build([dalu]);
    await send(msg({ type: 'sticker', text: '' }));
    expect(saved).toHaveLength(0);
  });
});

import { of } from 'rxjs';
import { GroupMonitorService } from './group-monitor.service';

function build(uazapiText: string | Error, geminiText: string | Error) {
  const result = (v: string | Error) => (v instanceof Error ? Promise.reject(v) : Promise.resolve(v));
  const uazapi = {
    transcribeAudio: jest.fn(() => result(uazapiText)),
    downloadImageUrl: jest.fn(() => Promise.resolve({ fileURL: 'http://x/a.ogg', mimetype: 'audio/ogg' })),
  };
  const audio = { transcribeWithGemini: jest.fn(() => result(geminiText)) };
  const config = { get: () => 'token' };
  const http = { get: () => of({ data: new ArrayBuffer(4) }) };
  const service = new GroupMonitorService(
    null as any, null as any, null as any, null as any,
    config as any, http as any, null as any, uazapi as any, audio as any,
  );
  const run = () => (service as any)._extractContent({ type: 'media', mediaType: 'ptt', messageid: 'm1' });
  return { run, audio };
}

describe('transcrição de áudio do grupo', () => {
  it('usa a transcrição principal sem chamar a reserva', async () => {
    const { run, audio } = build('oi', 'outro');
    expect(await run()).toEqual({ messageType: 'audio', content: 'oi' });
    expect(audio.transcribeWithGemini).not.toHaveBeenCalled();
  });

  it('cai no Gemini quando a principal vem vazia', async () => {
    expect((await build('', 'minha IA parou').run()).content).toBe('minha IA parou');
  });

  it('cai no Gemini quando a principal dá erro', async () => {
    expect((await build(new Error('503'), 'minha IA parou').run()).content).toBe('minha IA parou');
  });

  it('marca falha quando as duas dão erro', async () => {
    expect((await build(new Error('503'), new Error('429')).run()).content).toBe('[áudio — falha na transcrição]');
  });

  it('marca sem transcrição quando as duas vêm vazias', async () => {
    expect((await build('', '').run()).content).toBe('[áudio sem transcrição]');
  });
});

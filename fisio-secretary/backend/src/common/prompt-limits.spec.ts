import { BadRequestException } from '@nestjs/common';
import { MAX_CORE_MODULE_CHARS, MAX_MODULE_CHARS, MAX_MODULES_PER_TENANT, MAX_MODULES_TOTAL_CHARS, assertTextWithinLimit } from './prompt-limits';
import { PromptModulesService } from '../prompt-modules/prompt-modules.service';

describe('assertTextWithinLimit', () => {
  it('aceita até o teto e barra acima', () => {
    expect(() => assertTextWithinLimit('O prompt', 'a'.repeat(100), '', 100)).not.toThrow();
    expect(() => assertTextWithinLimit('O prompt', 'a'.repeat(101), '', 100)).toThrow(BadRequestException);
  });
  it('quem já passava do teto ainda pode editar para menor, mas não crescer', () => {
    expect(() => assertTextWithinLimit('O prompt', 'a'.repeat(150), 'a'.repeat(200), 100)).not.toThrow();
    expect(() => assertTextWithinLimit('O prompt', 'a'.repeat(250), 'a'.repeat(200), 100)).toThrow(BadRequestException);
  });
});

describe('PromptModulesService — limites do cliente', () => {
  const make = (existing: any[]) => {
    const repo: any = {
      find: jest.fn(async () => existing),
      findOne: jest.fn(async ({ where }: any) => existing.find((m) => m.id === where.id) ?? null),
      create: jest.fn((x: any) => x),
      save: jest.fn(async (x: any) => x),
    };
    return new PromptModulesService(repo, {} as any, {} as any, {} as any);
  };
  const mod = (id: string, len: number) => ({ id, tenantId: 't1', content: 'x'.repeat(len), keywords: '' });

  it('barra módulo maior que o teto do cliente, mas o admin (sem enforce) passa', async () => {
    const svc = make([]);
    await expect(svc.create('t1', { name: 'A', content: 'x'.repeat(MAX_MODULE_CHARS + 1) }, true)).rejects.toThrow(/limite/);
    await expect(svc.create('t1', { name: 'A', content: 'x'.repeat(MAX_MODULE_CHARS + 1) })).resolves.toBeDefined();
  });

  it('o Core tem teto menor (15.000) que os demais módulos', async () => {
    const core = { ...mod('core', 100), isCore: true };
    const svc = make([core]);
    await expect(svc.update('t1', 'core', { content: 'x'.repeat(MAX_CORE_MODULE_CHARS + 1) }, true)).rejects.toThrow(/Core.*15\.000/);
    await expect(svc.update('t1', 'core', { content: 'x'.repeat(MAX_CORE_MODULE_CHARS) }, true)).resolves.toBeDefined();
    // módulo comum com o mesmo tamanho passa
    const svc2 = make([mod('m', 100)]);
    await expect(svc2.update('t1', 'm', { content: 'x'.repeat(MAX_CORE_MODULE_CHARS + 1) }, true)).resolves.toBeDefined();
  });

  it('barra o 13º módulo', async () => {
    const svc = make(Array.from({ length: MAX_MODULES_PER_TENANT }, (_, i) => mod(String(i), 10)));
    await expect(svc.create('t1', { name: 'Novo', content: 'oi' }, true)).rejects.toThrow(/limite é 12/);
  });

  it('barra quando a soma passa do teto, e deixa encurtar', async () => {
    const svc = make([mod('a', 19000), mod('b', 19000), mod('c', 19000), mod('d', 3000)]);
    await expect(svc.update('t1', 'd', { content: 'x'.repeat(5000) }, true)).rejects.toThrow(/soma/);
    await expect(svc.update('t1', 'a', { content: 'x'.repeat(5000) }, true)).resolves.toBeDefined();
    expect(MAX_MODULES_TOTAL_CHARS).toBe(60000);
  });
});

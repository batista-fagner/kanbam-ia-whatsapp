import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ClientFormsService } from './client-forms.service';

jest.mock('@aws-sdk/client-s3', () => ({
  S3Client: jest.fn().mockImplementation(() => ({ send: jest.fn().mockResolvedValue({}) })),
  PutObjectCommand: jest.fn(),
  DeleteObjectCommand: jest.fn(),
}));

const TOKEN = 'a'.repeat(48);

function build(initial: any = {}) {
  const form: any = { id: 'f1', tenantId: 't1', formKey: 'festas', token: TOKEN, answers: {}, files: [], submittedAt: null, onboardingFormId: null, ...initial };
  const repo: any = {
    findOne: jest.fn(async ({ where }) => (where.token === TOKEN || (where.tenantId === form.tenantId && where.formKey === form.formKey) ? form : null)),
    save: jest.fn(async (x) => x),
  };
  const onboardingRepo: any = {
    create: jest.fn((x) => x),
    save: jest.fn(async (x) => ({ ...x, id: 'ob1' })),
    update: jest.fn(),
  };
  const configRepo: any = { findOne: jest.fn(async () => ({ id: 't1', displayName: 'Mult festa' })), update: jest.fn() };
  const mediaRepo: any = {
    find: jest.fn(async () => (initial.existingMedia ?? []).map((name: string) => ({ name }))),
    create: jest.fn(() => ({})),
    save: jest.fn(async (x) => ({ ...x, id: 'm1' })),
    delete: jest.fn(),
  };
  const config: any = { get: (k: string) => ({ R2_PUBLIC_URL: 'https://cdn.x', FRONTEND_URL: 'https://app.x' } as any)[k] };
  return { svc: new ClientFormsService(repo, onboardingRepo, configRepo, mediaRepo, config), form, repo, onboardingRepo, configRepo, mediaRepo };
}

describe('ClientFormsService', () => {
  it('rejeita token malformado ou inexistente', async () => {
    const { svc } = build();
    await expect(svc.publicView('curto')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.publicView('b'.repeat(48))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('salva só perguntas de texto válidas e ignora o resto', async () => {
    const { svc, form } = build();
    await svc.saveAnswers(TOKEN, { negocio: 'Aluguel de decoração', midias: 'x', inventada: 'y', regiao: 123 });
    expect(form.answers).toEqual({ negocio: 'Aluguel de decoração' });
  });

  it('não deixa anexar em pergunta de texto sem allowFiles', async () => {
    const { svc } = build();
    await expect(svc.addFile(TOKEN, 'negocio', { mimetype: 'image/png', buffer: Buffer.from('x'), size: 1, originalname: 'a.png' } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('anexa arquivo em pergunta de arquivo e recusa tipo inválido', async () => {
    const { svc, form } = build();
    const ok = await svc.addFile(TOKEN, 'midias', { mimetype: 'image/png', buffer: Buffer.from('x'), size: 1, originalname: 'festa rosa.png' } as any);
    expect(ok.url).toContain('https://cdn.x/forms/t1/');
    expect(form.files).toHaveLength(1);
    await expect(svc.addFile(TOKEN, 'midias', { mimetype: 'application/zip', buffer: Buffer.from('x'), size: 1, originalname: 'a.zip' } as any)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('envio final espelha em onboarding_forms com a pergunta como chave e marca o tenant', async () => {
    const { svc, form, onboardingRepo, configRepo } = build({ answers: { negocio: 'Decoração' }, files: [{ id: 'x', questionId: 'precos', name: 'tabela.pdf', url: 'https://cdn.x/t.pdf', key: 'k', size: 1, mimetype: 'application/pdf' }] });
    await svc.submit(TOKEN);
    const saved = onboardingRepo.create.mock.calls[0][0];
    expect(saved.tenantId).toBe('t1');
    expect(saved.answers['O que a empresa faz e quais tipos de festa atende?']).toBe('Decoração');
    expect(saved.answers['Quais os serviços e os preços?']).toContain('tabela.pdf: https://cdn.x/t.pdf');
    expect(form.onboardingFormId).toBe('ob1');
    expect(form.submittedAt).toBeInstanceOf(Date);
    expect(configRepo.update).toHaveBeenCalledWith('t1', expect.objectContaining({ promptFormSubmittedAt: expect.any(Date) }));
  });

  it('reenvio atualiza a mesma linha em vez de criar outra', async () => {
    const { svc, onboardingRepo } = build({ onboardingFormId: 'ob1' });
    await svc.submit(TOKEN);
    expect(onboardingRepo.update).toHaveBeenCalledWith('ob1', expect.any(Object));
    expect(onboardingRepo.save).not.toHaveBeenCalled();
  });

  it('formulário de cabelo tem as 11 perguntas do Google, mais as 8 dúvidas opcionais e as mídias, com ids únicos', () => {
    const { FORM_DEFINITIONS } = require('./form-definitions');
    const qs = FORM_DEFINITIONS.cabelo.questions;
    expect(qs).toHaveLength(20);
    expect(new Set(qs.map((q: any) => q.id)).size).toBe(20);
    expect(qs.filter((q: any) => q.optional && q.type === 'textarea')).toHaveLength(8);
    const files = qs.filter((q: any) => q.type === 'file');
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ id: 'midias', optional: true, toMedia: true });
  });

  it('aceita resposta longa (catálogo colado) sem cortar', async () => {
    const { svc, form } = build({ formKey: 'cabelo' });
    const big = 'x'.repeat(20000);
    await svc.saveAnswers(TOKEN, { catalogo: big });
    expect(form.answers.catalogo).toHaveLength(20000);
  });

  const mp4 = (over: any = {}) => ({ originalname: 'Vietnamita_liso 70cm.mp4', mimetype: 'video/mp4', size: 1000, buffer: Buffer.from('x'), ...over }) as any;

  it('arquivo da pergunta de mídias entra na biblioteca com o nome do arquivo', async () => {
    const { svc, mediaRepo } = build({ formKey: 'cabelo' });
    const entry = await svc.addFile(TOKEN, 'midias', mp4());
    expect(mediaRepo.save).toHaveBeenCalledWith(expect.objectContaining({ name: 'Vietnamita liso 70cm', tenantId: 't1' }));
    expect(entry.mediaId).toBe('m1');
  });

  it('nome repetido ganha número e não falha', async () => {
    const { svc, mediaRepo } = build({ formKey: 'cabelo', existingMedia: ['vietnamita liso 70cm', 'Vietnamita liso 70cm 2'] });
    await svc.addFile(TOKEN, 'midias', mp4());
    expect(mediaRepo.save).toHaveBeenCalledWith(expect.objectContaining({ name: 'Vietnamita liso 70cm 3' }));
  });

  it('vídeo fora do padrão fica guardado com aviso, sem entrar na biblioteca', async () => {
    const { svc, mediaRepo } = build({ formKey: 'cabelo' });
    const mov = await svc.addFile(TOKEN, 'midias', mp4({ mimetype: 'video/quicktime' }));
    const big = await svc.addFile(TOKEN, 'midias', mp4({ size: 31 * 1024 * 1024 }));
    expect(mediaRepo.save).not.toHaveBeenCalled();
    expect(mov.note).toContain('MP4');
    expect(big.note).toContain('30 MB');
  });

  it('pergunta de festas não mexe na biblioteca', async () => {
    const { svc, mediaRepo } = build();
    await svc.addFile(TOKEN, 'midias', mp4());
    expect(mediaRepo.save).not.toHaveBeenCalled();
  });

  it('remover o anexo remove a mídia criada por ele', async () => {
    const { svc, mediaRepo } = build({ formKey: 'cabelo', files: [{ id: 'a1', questionId: 'midias', key: 'k', mediaId: 'm9' }] });
    await svc.removeFile(TOKEN, 'a1');
    expect(mediaRepo.delete).toHaveBeenCalledWith({ id: 'm9', tenantId: 't1' });
  });

  it('complemento NÃO espelha em onboarding_forms (o rascunho continua lendo o formulário principal)', async () => {
    const { svc, form, onboardingRepo, configRepo } = build({ formKey: 'cabelo_complemento', answers: { garantia: '30 dias' } });
    await svc.submit(TOKEN);
    expect(onboardingRepo.create).not.toHaveBeenCalled();
    expect(onboardingRepo.update).not.toHaveBeenCalled();
    expect(configRepo.update).not.toHaveBeenCalled();
    expect(form.submittedAt).toBeInstanceOf(Date);
  });

  it('getSubmittedAnswers: só devolve complemento já enviado, com o título da pergunta como chave', async () => {
    const pendente = build({ formKey: 'cabelo_complemento', answers: { garantia: '30 dias' } });
    expect(await pendente.svc.getSubmittedAnswers('t1', 'cabelo_complemento')).toBeNull();
    const enviado = build({ formKey: 'cabelo_complemento', answers: { garantia: ' 30 dias ', entrega: '' }, submittedAt: new Date() });
    expect(await enviado.svc.getSubmittedAnswers('t1', 'cabelo_complemento')).toEqual({ 'TEM GARANTIA? QUAL?': '30 dias' });
  });

  it('cabelo: as perguntas de sempre vêm primeiro e as 8 dúvidas ficam numa segunda tela', () => {
    const { FORM_DEFINITIONS } = require('./form-definitions');
    const qs = FORM_DEFINITIONS.cabelo.questions;
    expect(qs.slice(0, 12).every((q: any) => !q.section)).toBe(true);
    expect(qs[11].id).toBe('midias');
    expect(qs.slice(12).every((q: any) => q.section)).toBe(true);
    // o complemento é uma tela só
    expect(FORM_DEFINITIONS.cabelo_complemento.questions.every((q: any) => !q.section)).toBe(true);
  });
});

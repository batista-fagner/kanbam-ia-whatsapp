import { checkSalesPrompt, compileSalesPrompt, sanitizeSections } from './sales-prompt.cards';

describe('compileSalesPrompt', () => {
  it('card travado primeiro, depois os cards na ordem fixa, vazios de fora', () => {
    const out = compileSalesPrompt('REGRAS FIXAS', { regras: 'nunca invente', identidade: 'Sou a Lu', abertura: '   ' });
    expect(out).toBe('REGRAS FIXAS\n\n## QUEM É A LU\nSou a Lu\n\n## REGRAS GERAIS\nnunca invente');
  });

  it('é determinístico: mesma entrada, mesmo texto (cache do Gemini)', () => {
    const s = { precos: 'tabela', tecnicas: 'tela' };
    expect(compileSalesPrompt('X', s)).toBe(compileSalesPrompt('X', { tecnicas: 'tela', precos: 'tabela' }));
  });

  it('sem card travado não deixa linha em branco no começo', () => {
    expect(compileSalesPrompt('', { identidade: 'Lu' })).toBe('## QUEM É A LU\nLu');
  });
});

describe('sanitizeSections', () => {
  it('ignora chave desconhecida, o card travado e valor que não é texto', () => {
    expect(sanitizeSections({ identidade: 'a\r\nb', sistema: 'hack', foo: 'x', precos: 3 })).toEqual({ identidade: 'a\nb' });
  });
});

describe('checkSalesPrompt', () => {
  const base = { mediaNames: ['Video Tela'], previousPrompt: '' };

  it('avisa card obrigatório vazio', () => {
    const w = checkSalesPrompt({ ...base, sections: {}, compiled: '' });
    expect(w.filter((x) => x.kind === 'card_vazio').map((x) => x.message)).toEqual([
      'O card "Técnicas" está vazio.',
      'O card "Cabelos e preços" está vazio.',
      'O card "Fechamento e pagamento" está vazio.',
    ]);
  });

  it('avisa chave Pix que estava no prompt antigo e sumiu', () => {
    const w = checkSalesPrompt({ ...base, sections: {}, compiled: 'sem chave', previousPrompt: 'Chave Pix: dalu@exemplo.com' });
    expect(w.some((x) => x.kind === 'pix_sumiu' && x.message.includes('dalu@exemplo.com'))).toBe(true);
  });

  it('não avisa quando a chave continua nos cards', () => {
    const w = checkSalesPrompt({ ...base, sections: {}, compiled: 'Pix: DALU@exemplo.com', previousPrompt: 'Chave Pix: dalu@exemplo.com' });
    expect(w.some((x) => x.kind === 'pix_sumiu')).toBe(false);
  });

  it('avisa mídia citada que não existe (sem diferenciar maiúscula)', () => {
    const compiled = 'mande mediaName="video tela" e depois mediaName="Foto Loira"';
    const w = checkSalesPrompt({ ...base, sections: {}, compiled });
    expect(w.filter((x) => x.kind === 'midia_inexistente').map((x) => x.message)).toEqual([
      'A mídia "Foto Loira" é citada nos cards mas não existe em Mídias.',
    ]);
  });
});

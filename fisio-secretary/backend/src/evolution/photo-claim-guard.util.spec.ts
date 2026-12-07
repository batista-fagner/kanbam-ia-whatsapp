import { checkPhotoClaim, claimsPhotoReceived, PHOTO_ANNOUNCED_REPLY, PHOTO_MISSING_REPLY } from './photo-claim-guard.util';

const CLAIM = 'Recebi sua foto, obrigada! Esse cuidado com a frente é ótimo para dar mais volume ao rosto.';
const ANNOUNCED = 'Queria saber o preço\nMeu cabelo e grande\nSó queria colocar na parte da frente\nVou manda uma foto pra vc ver';

describe('trava de "recebi sua foto" sem foto', () => {
  it('caso real da DALU (06/12): cliente avisou que vai mandar → espera a foto', () => {
    expect(checkPhotoClaim(CLAIM, ANNOUNCED, `Primeira vez\n${ANNOUNCED}`)).toBe(PHOTO_ANNOUNCED_REPLY);
  });

  it('caso real da DALU (14/11): cliente só disse "Sim" e não há foto → pede a foto', () => {
    expect(checkPhotoClaim('Recebi sua imagem, mas não consigo visualizar os detalhes aqui.', 'Sim', 'Bom dia\nSim')).toBe(PHOTO_MISSING_REPLY);
  });

  it('foto no lote atual passa, mesmo com "vou mandar" junto', () => {
    expect(checkPhotoClaim(CLAIM, 'Vou mandar uma foto\n[imagem]', '')).toBeNull();
    expect(checkPhotoClaim('Obrigada pela foto!', '[imagem] Essa parte da frente', '')).toBeNull();
    expect(checkPhotoClaim('Obrigada pela foto!', '[vídeo]', '')).toBeNull();
  });

  it('álbum ("Album: 2 images") conta como foto', () => {
    expect(checkPhotoClaim('Recebi as fotos e seu cabelo está lindo!', 'Album: 2 images', 'Album: 2 images')).toBeNull();
  });

  it('foto que chegou antes na conversa passa', () => {
    expect(checkPhotoClaim('Obrigada pela foto! Qual método prefere?', 'Quero loiro', '[imagem]\nQuero loiro')).toBeNull();
  });

  it('já mandou uma foto antes, mas avisou que vai mandar outra → espera', () => {
    expect(checkPhotoClaim('Recebi a foto!', 'Vou te mandar uma foto melhor', '[imagem]\nVou te mandar uma foto melhor')).toBe(PHOTO_ANNOUNCED_REPLY);
  });

  it.each([
    'Pode me mandar uma foto do seu cabelo de costas?',
    'Fico no aguardo da sua foto!',
    'Como não vi sua foto, me conta: é liso ou ondulado?',
    'Ainda não recebi a foto, pode mandar de novo?',
    'Assim que eu receber a foto, te oriento melhor.',
    'Quer ver um vídeo de como fica o acabamento?',
  ])('não mexe em resposta que não afirma ter recebido: %s', (reply) => {
    expect(claimsPhotoReceived(reply)).toBe(false);
  });
});

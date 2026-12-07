// Trava de "recebi sua foto" sem foto.
//
// Bug real (DALU, 06/12/2026): a cliente escreveu "Vou manda uma foto pra vc ver" e a IA
// respondeu "Recebi sua foto, obrigada!" — a foto só chegou 34 minutos depois. O roteiro pede a
// foto e o passo seguinte é "depois da foto", então o modelo às vezes pula a espera.
//
// Regra: a resposta só pode dizer que recebeu/viu a foto se existe foto (ou vídeo/documento) da
// cliente. Foto no lote atual → passa. Sem foto no lote: barra se nunca chegou foto na conversa,
// ou se a cliente acabou de avisar que AINDA vai mandar.
//
// Só para tenants em que toda foto recebida fica salva na conversa (INBOUND_MEDIA_STORE_TENANT_IDS
// no controller); nos outros a foto pode não estar no histórico e a trava barraria resposta certa.
export const PHOTO_CLAIM_GUARD_TENANT_IDS = new Set<string>([
  'd69c3b3a-5b96-4c7d-9bce-ea7c44533d5c', // DALU
]);

export const PHOTO_ANNOUNCED_REPLY = 'Pode mandar sim! 😊 Fico no aguardo da sua foto.';
export const PHOTO_MISSING_REPLY = 'Sua foto ainda não chegou por aqui 😊 Pode me mandar, por favor?';

const norm = (s: string | null | undefined) =>
  String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// "Album: 2 images" é o aviso do WhatsApp de que várias fotos estão chegando juntas.
const MEDIA_MARK = /\[(imagem|video|documento)|\balbum: \d+/;

const CLAIMS = [
  /(?<!\bnao )(?<!\bnao a )\b(recebi|recebemos|vi|amei|adorei)\s+(aqui\s+)?((a|as|sua|suas|essa|essas)\s+){0,2}(fotos?|imagem|imagens)\b/,
  /\bobrigad[ao]\s+(por\s+(enviar|mandar|compartilhar)\s+(a\s+|sua\s+)?|pel[ao]s?\s+(sua\s+)?)(fotos?|imagem|imagens)\b/,
  /\b(sua|a)\s+(foto|imagem)\s+(ja\s+)?chegou\b/,
  /\b(pela|na|vendo a|olhando a|analisando a|analisando)\s+(sua\s+)?(foto|imagem)[, ]+(ja\s+)?(da para ver|da pra ver|deu para ver|deu pra ver|vi\b|percebi|notei)/,
];

// "vou mandar uma foto", "vou manda a foto", "já te envio uma foto", "vou tirar uma foto"
const ANNOUNCE =
  /\b(vou|vo|irei|ja|deixa eu|deixe eu|posso)\s+((te|lhe|ja|ai|so)\s+)*(mandar?|mando|enviar?|envio|tirar?|tiro)\s+([a-z]+\s+){0,3}(fotos?|imagem|imagens)\b/;

export function claimsPhotoReceived(reply: string): boolean {
  const n = norm(reply);
  return CLAIMS.some((re) => re.test(n));
}

// Texto que substitui a resposta, ou null quando ela pode sair como está.
export function checkPhotoClaim(reply: string, currentBatch: string, inboundHistory: string): string | null {
  if (!claimsPhotoReceived(reply)) return null;
  const batch = norm(currentBatch);
  if (MEDIA_MARK.test(batch)) return null;
  if (ANNOUNCE.test(batch)) return PHOTO_ANNOUNCED_REPLY;
  return MEDIA_MARK.test(norm(inboundHistory)) ? null : PHOTO_MISSING_REPLY;
}

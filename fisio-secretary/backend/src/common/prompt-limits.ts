import { BadRequestException } from '@nestjs/common';

// Tetos de tamanho dos prompts que o CLIENTE edita pelo CRM. Prompt grande custa token em toda
// mensagem e piora a resposta da IA. Medido em 12/2026: maior prompt antigo 51.400 caracteres;
// maior módulo 13.822; maior soma de módulos de um cliente 38.210 — os tetos abaixo ficam acima
// disso, então ninguém que já existe é barrado. O ADMIN não passa por aqui (mexe no que quiser).
export const MAX_CUSTOM_PROMPT_CHARS = 60_000;
export const MAX_MODULE_CHARS = 20_000;
// O Core vai em TODA mensagem (os outros módulos só quando a palavra-chave bate), então o teto é menor.
export const MAX_CORE_MODULE_CHARS = 15_000;
export const MAX_MODULES_TOTAL_CHARS = 60_000;
export const MAX_MODULES_PER_TENANT = 12;
export const MAX_MODULE_NAME_CHARS = 100;
export const MAX_MODULE_KEYWORDS_CHARS = 2_000;

const fmt = (n: number) => n.toLocaleString('pt-BR');

// Barra só quando o texto CRESCE além do teto: quem já está acima (caso antigo) ainda consegue
// editar e encurtar.
export function assertTextWithinLimit(label: string, next: string, previous: string | null | undefined, max: number): void {
  const prevLen = (previous ?? '').length;
  if (next.length > max && next.length > prevLen) {
    throw new BadRequestException(`${label} passou do limite de ${fmt(max)} caracteres (tem ${fmt(next.length)}). Encurte o texto e salve de novo.`);
  }
}

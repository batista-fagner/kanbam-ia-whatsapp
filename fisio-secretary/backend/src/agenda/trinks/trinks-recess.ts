import { formatInTZ } from '../../common/utils/sp-time.util';

// Recesso do salão (pedido da DALU, dez/2026): a IA avisa, manda a arte uma vez e só marca do dia
// da volta em diante. `back` é o primeiro dia com atendimento (data de Brasília); a partir dele
// tudo volta sozinho ao normal.
export interface TrinksRecess {
  back: string;
  // Nome exato da arte em Mídias. Sem a mídia cadastrada, vai só o texto.
  mediaName: string;
}

const RECESS: Record<string, TrinksRecess> = {
  'd69c3b3a-5b96-4c7d-9bce-ea7c44533d5c': { back: '2027-01-15', mediaName: 'Recesso de janeiro' },
};

export function trinksRecess(tenantId: string, now = new Date()): TrinksRecess | null {
  const r = RECESS[tenantId];
  return r && formatInTZ(now).date < r.back ? r : null;
}

export function recessBlock(recess: TrinksRecess): string {
  const [, month, day] = recess.back.split('-');
  const back = `${day}/${month}`;
  return `════════ RECESSO DO SALÃO — VALE ACIMA DAS OUTRAS REGRAS ════════
O salão está de recesso: atendimentos on-line e presenciais suspensos. Volta dia ${back}.
- Na primeira resposta (ou se ela ainda não foi avisada nesta conversa), avise com carinho que estão de recesso, que voltam dia ${back} e pergunte se ela já quer deixar o horário marcado para ser uma das primeiras clientes atendidas na volta (reparo, manutenção ou o que ela precisar).
- Não ofereça nem marque horário antes de ${back} (nada de "hoje", "amanhã" ou "essa semana"). Em check_availability use agendaDate ${recess.back} ou depois.
- O que depender da equipe (orçamento, avaliação, confirmar horário, dúvida que você não sabe): diga que elas respondem a partir do dia ${back}. Nunca prometa retorno antes disso.
- A imagem do recesso é enviada pelo sistema: não a envie você.`;
}

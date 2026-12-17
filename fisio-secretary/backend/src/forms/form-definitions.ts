// Definições dos formulários próprios de onboarding. Pra um nicho novo, é só adicionar uma
// entrada aqui — o link, o salvamento e a tela do cliente já servem pra qualquer definição.
export type FormQuestionType = 'text' | 'textarea' | 'file';

export interface FormQuestion {
  id: string;
  label: string;
  hint?: string;
  type: FormQuestionType;
  // Pergunta de texto que também aceita anexos (ex.: tabela de preços em foto/PDF).
  allowFiles?: boolean;
  // Só informativo na tela (etiqueta "opcional"): nenhuma pergunta bloqueia o envio.
  optional?: boolean;
  // Anexos desta pergunta entram também na biblioteca de Mídias do cliente (a IA envia pelo nome).
  toMedia?: boolean;
  // Tela (etapa) do formulário: quando o título muda de uma pergunta pra seguinte, começa uma
  // nova tela com "Continuar". Sem nenhuma pergunta com section, o formulário é uma tela só.
  section?: string;
}

export interface FormDefinition {
  key: string;
  title: string;
  intro: string;
  questions: FormQuestion[];
  // Formulário de complemento: respostas ficam só no ClientForm, NÃO viram a "última resposta
  // de onboarding" (senão o rascunho deixaria de enxergar o formulário principal).
  complement?: boolean;
}

// Dúvidas que as clientes de cabelo sempre fazem — o formulário original não perguntava
// (Elaine Adonay, 12/2026: o rascunho saiu cheio de "⚠️ FALTA"). Opcionais.
const DUVIDAS_CABELO: FormQuestion[] = [
  { id: 'dias_atendimento', type: 'textarea', optional: true, label: 'DIAS DE ATENDIMENTO', hint: 'Ex.: segunda a sábado. Atende domingo e feriados?' },
  { id: 'texturas_cores', type: 'textarea', optional: true, label: 'TEXTURAS E CORES DOS CABELOS QUE VC TEM', hint: 'Ex.: liso, ondulado, cacheado; loiro, castanho, preto, mechado...' },
  { id: 'gramatura', type: 'textarea', optional: true, label: 'QUANTAS GRAMAS A CLIENTE PRECISA?', hint: 'Sua sugestão: só preencher pontas, meia cabeça, cabeça toda...' },
  { id: 'entrega', type: 'textarea', optional: true, label: 'ENTREGA E ENVIO', hint: 'Manda pelos Correios? Cobra frete? A cliente pode retirar na loja? Quanto tempo leva?' },
  { id: 'embola', type: 'textarea', optional: true, label: 'O CABELO EMBOLA? O QUE A IA DEVE RESPONDER', hint: 'Ex.: como cuidar para não embolar.' },
  { id: 'descolorir', type: 'textarea', optional: true, label: 'A CLIENTE PODE DESCOLORIR OU TINGIR O CABELO?' },
  { id: 'garantia', type: 'textarea', optional: true, label: 'TEM GARANTIA? QUAL?' },
  { id: 'promocao', type: 'textarea', optional: true, label: 'TEM PROMOÇÃO OU DESCONTO?', hint: 'Ex.: desconto à vista, na compra de mais de 200g...' },
];

export const FORM_DEFINITIONS: Record<string, FormDefinition> = {
  festas: {
    key: 'festas',
    title: 'Configuração da sua IA de atendimento',
    intro:
      'Responda com calma — suas respostas ficam salvas automaticamente e você pode voltar neste mesmo link depois para continuar. Quanto mais detalhe, melhor a IA vai atender seus clientes.',
    questions: [
      { id: 'negocio', type: 'textarea', label: 'O que a empresa faz e quais tipos de festa atende?', hint: 'Ex.: aluguel de decoração, brinquedos, buffet, personalizados… aniversário infantil, casamento, chá de bebê, empresa…' },
      { id: 'regiao', type: 'textarea', label: 'Quais cidades e bairros vocês atendem? Cobram taxa de entrega ou montagem?', hint: 'Se cobram, explique como é calculado.' },
      { id: 'endereco_horario', type: 'textarea', label: 'Qual o endereço e o horário de atendimento? O cliente pode visitar?' },
      { id: 'precos', type: 'textarea', allowFiles: true, label: 'Quais os serviços e os preços?', hint: 'Escreva aqui ou anexe a tabela de preços (foto ou PDF).' },
      { id: 'incluso', type: 'textarea', label: 'O que está incluso em cada pacote?', hint: 'Ex.: entrega, montagem, desmontagem, limpeza.' },
      { id: 'reserva_pagamento', type: 'textarea', label: 'Como o cliente reserva a data? Pede sinal? De quanto? Quais formas de pagamento aceitam?' },
      { id: 'cancelamento', type: 'textarea', label: 'Qual a política de cancelamento e remarcação?' },
      { id: 'agenda', type: 'textarea', label: 'Como saber se uma data está livre? Quem confirma e em quanto tempo?', hint: 'A IA não enxerga a sua agenda, então ela vai precisar passar essa checagem para uma pessoa.' },
      { id: 'orcamento', type: 'textarea', label: 'O que você precisa saber do cliente para fazer um orçamento?', hint: 'Ex.: data, local, número de convidados, tema, idade, horário.' },
      { id: 'passar_humano', type: 'textarea', label: 'Quando a IA deve parar e chamar uma pessoa? Para qual número devemos avisar?', hint: 'Ex.: orçamento grande, festa de empresa, reclamação, data específica.' },
      { id: 'midias', type: 'file', label: 'Fotos e vídeos de festas que vocês já fizeram', hint: 'Se puder, separe por tema. Pode enviar vários arquivos; coloque o tema no nome do arquivo.' },
      { id: 'conversas', type: 'file', optional: true, label: 'Prints de 3 conversas reais que fecharam venda', hint: 'Isso ajuda a IA a falar do jeito de vocês. Pode cobrir o nome e o telefone dos clientes.' },
    ],
  },
  // Mesmas perguntas, na mesma ordem e com o mesmo texto do antigo Google Forms de cabelo
  // (o campo "Código interno" não existe mais: o código vai dentro do link).
  cabelo: {
    key: 'cabelo',
    title: 'Configuração da sua IA de atendimento',
    intro:
      'Responda com calma — suas respostas ficam salvas automaticamente e você pode voltar neste mesmo link depois para continuar. Quanto mais detalhe, melhor a IA vai atender seus clientes.',
    questions: [
      { id: 'empresa', type: 'text', label: 'NOME DA EMPRESA' },
      { id: 'nome_ia', type: 'text', label: 'COMO VAI SE CHAMAR A IA' },
      { id: 'endereco_telefone', type: 'textarea', label: 'ENDEREÇO COMPLETO E TELEFONE' },
      { id: 'origem_cabelos', type: 'textarea', label: 'ORIGEM DOS CABELOS QUE VC VENDE :' },
      { id: 'outras_infos', type: 'textarea', label: 'OUTRAS INFOMAÇÕES QUE VC ACHA IMPORTANTE A IA SABER' },
      { id: 'pagamento', type: 'textarea', label: 'FORMA DE PAGAMENTO E QUANTAS X DIVIDE NO CARTAO SEM JUROS' },
      {
        id: 'diferencial_ex_sul', type: 'textarea', label: 'DIFERENCIAL DA SUA LOJA.',
        hint: 'Ex: Vendemos os melhores cabelos do sul da região, cabelo limpo, natural, sem fios curtos....',
      },
      {
        id: 'canais_venda', type: 'textarea', label: 'VC VENDE CABELO POR ONDE',
        hint: 'Exemplo:\n- SITE \\ QUAL\n- INSTAGRAM \\ QUAL\n- LOJA FISICA \\ ONDE\n- WHATSAPP \\ QUAL\n- MARKETPLACE \\ QUAL',
      },
      {
        id: 'servicos_valores', type: 'textarea', label: 'SERVIÇOS E VALORES:',
        hint: 'Método Italiano\nR$ 250,00\nFita Adesiva\nR$ 300,00\nPonto Americano\nR$ 280,00\nFio a Fio\nR$ 600,00\n\nValores referentes à aplicação.\nOu outros serviços e valores\nConsulte disponibilidade de horários e avaliação prévia.',
      },
      {
        id: 'catalogo', type: 'textarea', label: 'CATÁLOGO DE PREÇOS',
        hint: 'EXEMPLO:\nVietnamita Liso – 70cm\nR$ 800,00 à vista\nR$ 900,00 no cartão\nVietnamita Cacheado – 65cm\nR$ 800,00 à vista\nR$ 900,00 no cartão\nVietnamita Liso – 60cm\nR$ 800,00 à vista\nR$ 900,00 no cartão\nBrasileiro do Sul Ondulado – 55cm\nR$ 1.500,00 à vista\nR$ 1.700,00 no cartão',
      },
      {
        id: 'diferencial_exemplo', type: 'textarea', label: 'DIFERENCIAL DA SUA LOJA.',
        hint: 'Exemplo:\nTrabalhamos com cabelos selecionados de alta qualidade, cuidadosamente escolhidos para garantir fios mais alinhados, naturais e duráveis.\nCabelos limpos e higienizados\nSem fios curtos misturados\nPontas mais cheias\nAspecto natural e saudável\nFios macios e resistentes\nSeleção rigorosa de qualidade\nFotos e vídeos reais antes da compra\nNosso compromisso é entregar um cabelo bonito, natural e com excelente durabilidade para que você compre com segurança e confiança.',
      },
      {
        id: 'midias', type: 'file', optional: true, toMedia: true,
        label: 'FOTOS E VÍDEOS DOS SEUS CABELOS',
        hint: 'Se puder, envie agora. O nome do arquivo é o nome que a IA vai usar para escolher a mídia, então ANTES de enviar renomeie o arquivo dizendo o que é. Exemplos:\n- Vietnamita liso 70cm\n- Cacheado 65cm\n- Loiro ondulado 60cm\nVídeos precisam ser MP4 de até 30 MB. Se preferir, pode mandar depois no grupo do WhatsApp.',
      },
      // Segunda tela: cliente responde as de sempre primeiro e só depois vê estas (opcionais).
      ...DUVIDAS_CABELO.map((q) => ({ ...q, section: 'Mais alguns detalhes (todas opcionais)' })),
    ],
  },
  // Só as perguntas que faltaram no formulário original. A resposta preenche as lacunas
  // do rascunho (PromptDraftsService.fillGaps).
  cabelo_complemento: {
    key: 'cabelo_complemento',
    title: 'Faltaram algumas informações',
    intro:
      'Faltaram algumas informações para a IA atender seus clientes do jeito certo. Responda o que souber — suas respostas ficam salvas automaticamente e você pode voltar neste mesmo link depois.',
    complement: true,
    questions: [
      {
        id: 'diferencial', type: 'textarea', optional: true, label: 'DIFERENCIAL DA SUA LOJA.',
        hint: 'O que faz sua loja ser melhor que as outras? Ex.: cabelos selecionados, limpos, sem fios curtos, pontas cheias, fotos e vídeos reais antes da compra...',
      },
      ...DUVIDAS_CABELO,
    ],
  },
};

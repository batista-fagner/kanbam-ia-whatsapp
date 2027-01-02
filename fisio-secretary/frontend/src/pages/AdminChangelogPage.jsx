import { CheckCircle2, Clock, Bug } from 'lucide-react'

// Página estática de status — não puxa dado nenhum do backend de propósito:
// é um resumo curado do que foi feito/decidido, não uma lista que precisa
// ficar sincronizada automaticamente com o banco. Atualizar manualmente
// conforme o trabalho avança (mesma lógica do CLAUDE.md "Pendências Futuras").

const DONE = [
  {
    title: 'Recesso da DALU: IA avisa, manda a arte e só marca a partir de 15/01',
    date: '01/01/2027',
    detail: 'A DALU está de recesso e quer deixar os horários da volta já marcados. Até 14/01 a IA avisa que voltam dia 15/01, convida a cliente a deixar marcado, manda a arte do recesso uma vez e não oferece nem grava horário antes do dia 15 (antes podia marcar dentro do recesso). Volta ao normal sozinho no dia 15/01.',
  },
  {
    title: 'Sinais de compra mostra as fotos da conversa',
    date: '29/12/2026',
    detail: 'Na loja monitorada, a foto que a cliente manda agora fica salva (antes virava só o texto "[imagem]" e o comprovante não podia ser lido). No cartão, foto e vídeo aparecem na própria conversa. A resposta da IA não muda.',
  },
  {
    title: 'Sinais de compra: Kanban interno da parceria (fixo + 10%)',
    date: '29/12/2026',
    detail: 'Tela nova em Administração → Sinais de compra, só para a equipe. Nas lojas que você ligar, a IA lê as conversas a cada 20 minutos e abre cartão para quem prometeu ir, agendou, pediu para separar ou pediu o Pix. No dia seguinte o cartão vai sozinho para "Conferir hoje", com uma mensagem pronta que só sai com o seu clique. Compra com comprovante ou valor combinado entra em "Venda confirmada" e calcula a sua parte; sem valor certo fica em "Falta o valor" e não entra na conta. Traz também vendas do mês com planilha e avisos: WhatsApp desconectado, queda de mensagens, loja passando outro número, cliente pronta sem resposta e conversa apagada. Nenhuma loja vem ligada.',
  },
  {
    title: 'Grok faz as ações da tela Clientes, inclusive gerar o link do formulário',
    date: '28/12/2026',
    detail: 'Antes o Grok só lia o banco e editava prompt. Agora, a seu pedido, ele gera o link do formulário, cria cliente, ajusta vencimento e valor, gera link de cartão, reenvia Pix, confirma pagamento, suspende, arquiva e troca senha. Usa uma chave própria (GROK_OPS_KEY no Railway): apagar a chave corta o acesso. Não mexe na conta do admin, não exclui cliente e tem limite de 30 ações por hora.',
  },
  {
    title: 'Alerta de risco dos grupos não dispara mais nas suas próprias mensagens',
    date: '26/12/2026',
    detail: 'O aviso "Sinal de risco detectado" chegava no seu número até quando quem escrevia era você ou a equipe nos grupos de clientes e de tráfego. Agora só mensagem de cliente é analisada; a sua continua salva no relatório do grupo.',
  },
  {
    title: 'Limite de tamanho nos prompts que o cliente edita',
    date: '18/12/2026',
    detail: 'Para ninguém criar prompt sem fim (custa token em toda mensagem e piora a resposta da IA): o módulo Core até 15.000 caracteres (ele vai em toda mensagem), os demais módulos até 20.000, soma dos módulos até 60.000, no máximo 12 módulos por cliente, e o prompt único antigo até 60.000. Passou do limite, o CRM recusa e diz o tamanho. Quem já estava acima pode encurtar. O Admin não tem limite. Nenhum cliente atual passa dos tetos (maior módulo 13.822; maior soma 38.210).',
  },
  {
    title: 'S&A: aviso em número próprio quando a cliente pede sintético ou outro produto não natural',
    date: '18/12/2026',
    detail: 'O Alex vai vender produtos que não são cabelo humano. Agora, em Configurações, há o campo "Aviso de produto que não é cabelo natural" (só na S&A). Quando a cliente pede sintético, jumbo, kanekalon etc., a IA responde que vai deixar encaminhado, para de responder aquela conversa, põe a etiqueta "aguardando-sintetico" e o aviso (nome, link da conversa e o que ela disse) vai para esse número. Com o campo em branco, o aviso cai no número de notificação normal, então ninguém fica sem aviso. A regra foi adicionada ao Core do prompt da S&A.',
  },
  {
    title: 'Cliente de tráfego pago: cartão mensal sem criar conta nova e lembrete de PIX no dia (Adriele)',
    date: '18/12/2026',
    detail: 'A Adriele pagou a renovação no cartão pelo link do plano e o sistema criou um cliente novo com IA e login, em vez de renovar o serviço dela. Agora, na ficha do cliente (Admin → Clientes), há o marcador "Cliente de tráfego pago" (o lembrete do PIX mensal chega só no dia do vencimento, não 2 dias antes) e o botão "Gerar link de cartão (mensal)": cobra o valor do plano daquele cliente todo mês e, ao pagar, liga a assinatura ao cliente que já existe, sem criar conta nem mandar login. A assinatura da Adriele foi passada para o cadastro original dela.',
  },
  {
    title: 'Formulário de cabelo em duas telas e texto de apoio mais legível',
    date: '17/12/2026',
    detail: 'As 12 perguntas de sempre aparecem primeiro; depois do "Continuar" vem uma segunda tela com as 8 dúvidas opcionais (dias de atendimento, entrega, garantia...), para a cliente não levar susto com um formulário enorme. O texto de apoio das perguntas ficou mais escuro e maior. Vale para todos os formulários.',
  },
  {
    title: 'Formulário de cabelo ganhou as dúvidas que faltavam + formulário de complemento (Elaine Adonay)',
    date: '17/12/2026',
    detail: 'O formulário não perguntava dias de atendimento, texturas e cores, gramatura, entrega, se embola, descolorir, garantia e promoção, e o rascunho saía cheio de "⚠️ FALTA". Essas 8 perguntas (opcionais) entraram no formulário principal dos próximos clientes. Para quem já respondeu (a Elaine), existe o formulário "Faltaram algumas informações" (escolha cabelo_complemento em Admin → Onboarding → gerar link): quando ela envia, o botão "Preencher lacunas" no rascunho completa só os ⚠️ FALTA com as respostas, sem mexer no resto do texto.',
  },
  {
    title: 'Rascunho de prompt não copia mais a lista de preços quando o cliente tem Tabela de preços (Elaine Adonay)',
    date: '17/12/2026',
    detail: 'A tabela da Elaine (lisos/ondulados e cacheados, por cm a cada 100g) foi cadastrada na Tabela de preços do sistema, onde o código calcula o valor e a IA não erra conta. Agora, ao gerar o rascunho, se o cliente já tem tabela, o prompt não repete a lista de cabelos (duas fontes divergiam); serviços como manutenção e escova continuam no prompt. Também foi trocada a chave da Anthropic que gera os rascunhos (a antiga estava inválida e dava "Internal server error").',
  },
  {
    title: 'Formulário de onboarding próprio no lugar do Google Forms (clientes de cabelo)',
    date: '15/12/2026',
    detail: 'O Google Forms parou de aceitar respostas porque o espaço da conta Google acabou (os anexos ficavam no Drive). Agora todo cliente novo recebe, na mensagem automática do grupo, um link próprio com as mesmas 11 perguntas; as respostas se salvam sozinhas, a cliente pode voltar no mesmo link e tudo cai no nosso banco e na tela de Onboarding. O botão de copiar link no Admin também gera o link novo. No fim há uma pergunta opcional de fotos e vídeos: o que ela enviar já entra em Mídias (o nome do arquivo vira o nome da mídia; vídeo precisa ser MP4 de até 30 MB, senão fica guardado só com um aviso) e a barra de progresso não conta essa pergunta. Respostas longas, como o catálogo de preços colado, agora cabem (limite de 30 mil caracteres). Quem já tem o link do Google continua com ele; para quem não conseguiu responder, copie o link novo no Admin.',
  },
  {
    title: 'DALU: IA não diz mais "recebi sua foto" sem a foto ter chegado',
    date: '06/12/2026',
    detail: 'A cliente escreveu "vou mandar uma foto" e a IA respondeu "Recebi sua foto, obrigada!" antes de a foto chegar. Agora o sistema confere se existe foto na conversa antes de enviar a resposta. Se a cliente avisou que vai mandar, a IA responde "Pode mandar sim! Fico no aguardo da sua foto"; se não chegou nenhuma, ela pede a foto.',
  },
  {
    title: 'Grupos de tráfego pago e marketing passam a ser escutados (Grok)',
    date: '05/12/2026',
    detail: 'Além dos grupos "Projeto <cliente>" e do privado do número da empresa, agora entra todo grupo com "Tráfego pago" ou "Marketing" no nome (hoje: Adriele, Beatriz e Silvia). Esses clientes não usam a IA, então as mensagens ficam guardadas sem cadastro, marcadas como tráfego, e o Grok recebe igual aos outros grupos. Também passou a guardar a legenda de imagem e vídeo (ex.: link do post do Instagram); antes ficava só "[imagem]" e vídeo nem entrava.',
  },
  {
    title: 'DALU: neste fim de ano, atendimento com a Luísa só nos serviços dela na Trinks',
    date: '04/12/2026',
    detail: 'Quando a cliente quer ser atendida pela Luísa (ou "Dalu") num serviço que não está no perfil dela na Trinks, a IA responde "A Luísa, neste final de ano, não está fazendo essas aplicações, mas eu posso confirmar com ela" e o número de avisos recebe um alerta. Com as outras profissionais, ou quando a cliente não pede ninguém, nada muda. A lista vem da Trinks (atualizada toda segunda ou no botão Atualizar). Volta sozinho ao normal em 01/01/2027.',
  },
  {
    title: 'Suporte (Grok): agora também lê a conversa privada da cliente no número da empresa',
    date: '02/12/2026',
    detail: 'Antes só os grupos "Projeto <cliente>" eram monitorados; quando a cliente falava no privado com o número da empresa (final 2230), a mensagem era descartada e o Grok não via. Agora a mensagem privada é guardada junto com as dos grupos, só quando o número é de um cliente cadastrado — qualquer outro número continua ignorado. O que a equipe digita no celular da empresa também entra. O que o Grok ou a cobrança enviam pela API não é guardado.',
  },
  {
    title: 'Grupos de projeto: áudio voltou a ter transcrição (reserva com Gemini)',
    date: '30/11/2026',
    detail: 'Nos grupos "Projeto <cliente>", o áudio ficava gravado sem texto e o suporte (Grok) não sabia o que a cliente tinha falado. O atendimento normal já tinha uma reserva com o Gemini quando a transcrição principal voltava vazia ou dava erro; os grupos não tinham. Agora têm. Áudios antigos não são transcritos de novo.',
  },
  {
    title: 'DALU/Trinks: remarcação não vira mais um 2º agendamento, e aviso de cadastro duplicado',
    date: '30/11/2026',
    detail: 'Caso real (28/11): a Lígia pediu pra passar das 9h pras 13h, mas o cadastro dela na Trinks ("Lígia souza") tinha outro celular. A IA não achou o horário das 9h pelo telefone do WhatsApp, criou um cadastro novo ("Ligia Sousa") e marcou um 2º horário, deixando o das 9h. Agora, quando a cliente pede pra remarcar e o horário dela não é encontrado, a IA não grava nada: diz que a equipe vai remarcar e avisa o salão no número de avisos. Também quando a IA manda "agendar" mas a cliente falou em reagendar/remarcar, é tratado como remarcação. E quando a IA precisar criar um cadastro novo e já existir cliente com o mesmo nome (sem acento, Souza = Sousa), o salão recebe aviso de possível cadastro duplicado.',
  },
  {
    title: 'DALU: tela "Prompt de Vendas" em cards (Configurações)',
    date: '30/11/2026',
    detail: 'O prompt da DALU (cerca de 48 mil caracteres num campo só) ficou difícil de editar. Nova tela em Configurações → Prompt de Vendas: 12 cards na ordem da venda (Quem é a Lu, Abertura, Qualificação, Técnicas, Preços, Combos, Manutenção, Objeções, Fechamento, Dados, Quando chamar uma pessoa, Regras) mais um card fixo "Regras do sistema e agenda" que só a equipe edita. Ela copia os trechos do prompt antigo (aberto ao lado, com busca) para os cards. Salvar é rascunho: a IA só passa a usar os cards quando ela clica em Ativar, e o prompt antigo fica guardado com botão para voltar. Antes de ativar a tela avisa card importante vazio, chave Pix que sumiu e mídia que não existe.',
  },
  {
    title: 'Selo de vencimento: pagamento confirmado à mão agora avança a data, e o dia não aparece mais 1 antes',
    date: '30/11/2026',
    detail: 'DALU (pagou 20/11), Multifesta (23/11) e S&A (20/11) apareciam como atrasadas há 12 dias: o botão de confirmar pagamento manual registrava o pagamento mas não mexia no vencimento, que ficava parado em 19/11. Agora ele avança um mês mantendo o dia de cobrança (vale também para quem paga até 7 dias antes). As três foram corrigidas para 19/12. Além disso, o selo mostrava o vencimento um dia antes (19/11 aparecia como 18/11) por causa do fuso; corrigido.',
  },
  {
    title: 'Admin: valor do plano também para cliente de cartão, e margem sem chute de R$ 390',
    date: '30/11/2026',
    detail: 'O campo "R$" do valor do plano só aparecia para quem paga no Pix. Cliente de cartão (ex.: Multifesta) ficava sem valor e o Financeiro assumia R$ 390, deixando a margem errada. Agora o campo aparece também no cartão (só para relatório e margem: a cobrança do cartão continua sendo o valor da assinatura no Stripe) e, sem valor cadastrado, a tela mostra "sem valor" em vez de inventar R$ 390. Multifesta cadastrada com R$ 310.',
  },
  {
    title: 'Contagem de mídias do dia ficou leve (era a consulta que mais pesava no banco)',
    date: '30/11/2026',
    detail: 'A cada vídeo/foto que a IA manda, o sistema conta quantas mídias aquele cliente já enviou no dia (para respeitar o limite diário). Essa contagem lia a tabela de mensagens inteira e, somada desde julho, era a consulta que mais tempo gastou no banco. Agora usa o índice de data: o resultado é o mesmo (conferido nos 39 clientes) e caiu de ~130 ms para ~5 ms.',
  },
  {
    title: 'Banco travou: Monitoramento lia a tabela de mensagens inteira + banco subiu de Nano para Micro',
    date: '30/11/2026',
    detail: 'Por volta de 13h50 a IA parou de responder em todos os clientes ("tempo esgotado" no banco). O banco de produção estava no tamanho Nano (0,5 GB) e a tela de Monitoramento disparava 6 consultas a cada 8s que liam as ~560 mil mensagens, porque não havia índice por data. Corrigido: banco trocado para Micro (1 GB, sem custo a mais no plano Pro), índice de data criado na tabela de mensagens, consultas do Monitoramento usando esse índice, e a tela agora atualiza sozinha a cada 60s (além do botão Atualizar), só com a aba aberta e sem empilhar consultas. Mensagens recebidas entre ~13h50 e 14h05 podem ter ficado sem resposta.',
  },
  {
    title: 'DALU: foto de cabelo só depois da cor, e respostas mais curtas',
    date: '27/11/2026',
    detail: 'A IA mandou 3 fotos de cabelo loiro para uma cliente de base escura que nunca falou em loiro, e a cliente achou a conversa longa. Agora (DALU) foto/vídeo de cabelo só sai depois que a cliente diz a cor que quer, e loiro só para quem pediu loiro/clarear; se não, a IA pergunta "quer manter o seu tom ou clarear?". Vídeos de técnica (fita, queratina, tela) continuam liberados. Depois de mídia vai só 1 bolha curta com a pergunta, e mídia já enviada não se repete. O prompt dela ganhou essas regras no topo (backup em scripts/backups).',
  },
  {
    title: 'Agenda Trinks: tela mostra quem faz cada serviço',
    date: '27/11/2026',
    detail: 'Na tela de serviços da agenda Trinks (DALU), cada serviço agora mostra "Quem faz: …" com os profissionais cadastrados para ele na Trinks, e avisa em vermelho quando ninguém faz. Assim a cliente confere antes de aprovar, já que a IA escolhe entre essas pessoas quem está livre.',
  },
  {
    title: 'Checkout: serviço de Tráfego Pago com link de Pix no WhatsApp',
    date: '23/11/2026',
    detail: 'O checkout ganhou o item "Tráfego Pago" (valor e liga/desliga em Admin > Checkout; link direto: /checkout?tipo=trafego). A pessoa recebe no WhatsApp a mensagem com o botão "Ver cobrança", que abre a página com QR e Pix copia e cola, e o pagamento é confirmado sozinho. O modelo pix_trafego_link_v1 foi aprovado pela Meta como Marketing (mais caro que Utilidade).',
  },
  {
    title: 'Agenda Trinks: botão Remover em serviços duplicados (DALU)',
    date: '23/11/2026',
    detail: 'A DALU tinha dois "Avaliação" na lista de serviços (um aprovado, outro duplicado) e não havia como tirar o repetido. Agora todo serviço não aprovado tem o botão Remover: ele some da lista e a IA não o enxerga; os agendamentos antigos continuam no histórico.',
  },
  {
    title: 'S&A Cabelos Naturais: trava de vídeo da Black Friday desligada',
    date: '23/11/2026',
    detail: 'O prompt já tinha voltado ao normal, mas a trava em código continuava ativa: todo vídeo sem "Black Friday" no nome era barrado e a cliente recebia "Esse modelo não está na nossa Black Friday" em vez do catálogo. A trava foi desligada e os vídeos normais voltam a sair.',
  },
  {
    title: 'Agenda Trinks: IA não troca mais o serviço que a cliente pediu (DALU)',
    date: '20/11/2026',
    detail: 'A cliente pediu "avaliação" (serviço ainda não aprovado pra IA) e a IA marcou "Corte de cabelo" por conta própria; depois aceitou o "Sim! A avaliação" como confirmação do corte. Agora, se a cliente nomeou um serviço que a IA não pode agendar, ou corrigiu o serviço na hora do "sim", nada é gravado: a IA diz que a equipe confirma e o salão recebe um aviso. A regra também foi escrita no prompt da agenda.',
  },
  {
    title: 'Encaminhamento ao Alex: etiqueta e aviso com contexto (S&A Cabelos Naturais)',
    date: '19/11/2026',
    detail: 'O lead que é encaminhado ao Alex ficava só com a etiqueta "qualificado" (2.037 leads) e o aviso era pobre e sem registro de entrega. Agora, em TODO encaminhamento — a regra por palavra-chave ("quero esse", "manda o pix", "pode reservar"…) e também quando a IA desliga sozinha (cliente pede o Alex ou um humano, fecha a compra ou faz pergunta fora de escopo, "vou deixar encaminhado com o Alex") — o lead ganha a etiqueta "aguardando-alex" e o Alex recebe um aviso com o nome, o link direto da conversa, o que a cliente disse e o motivo. A IA também deixa de avisar quando desliga por xingamento, emergência ou assunto descartado. O número de aviso estava salvo sem o 55 e agora é normalizado, e cada aviso registra sucesso ou falha no log. Quando o Alex terminar, é só tirar a etiqueta.',
  },
  {
    title: 'Automação de Instagram: comentário e Direct levam para o WhatsApp (DALU)',
    date: '18/11/2026',
    detail: 'Nova tela "Instagram" no CRM do cliente: ele escolhe o post, decide se dispara em qualquer comentário ou só com palavra-chave, escreve o Direct (com {nome} para o @ da pessoa), o texto do botão e o link do WhatsApp (número e mensagem já escrita). Quem comenta recebe um Direct com botão "Falar no WhatsApp" e, se configurado, uma resposta pública; quem manda Direct também pode receber a mesma mensagem. A mesma pessoa não recebe de novo dentro do intervalo escolhido (padrão 24h), para não parecer spam. A tela mostra a atividade (enviado, sem palavra-chave, já tinha recebido, erro). No Admin, o card "Automação de Instagram" conecta a conta colando o token; o token fica criptografado e renova sozinho antes dos 60 dias. Usa o app CRM-IA da Meta: o convertHairCRM repassa para cá os eventos que não são da conta converthair.',
  },
  {
    title: 'Chave Pix inventada: a IA só manda a chave cadastrada no prompt (DALU)',
    date: '18/11/2026',
    detail: 'A IA da DALU inventou chave Pix para clientes (um e-mail falso em 23/10; "[INSERIR CHAVE PIX OFICIAL]", um CNPJ zerado e uma chave aleatória de exemplo em 13/11), porque o prompt dizia para enviar a chave do cadastro, mas não havia chave nenhuma. Agora, se a resposta tiver uma chave que não está escrita no prompt dela, a mensagem não sai: a cliente recebe "vou pedir para alguém da equipe te enviar os dados de pagamento", o atendimento passa para a equipe e a DALU é avisada no número de Configurações. Quando ela cadastrar a chave no prompt, só essa chave passa.',
  },
  {
    title: 'Relatório semanal de tráfego pago, com aprovação pelo WhatsApp',
    date: '16/11/2026',
    detail: 'Todo dia às 19h o sistema vê quais clientes de tráfego completaram 7 dias desde o último relatório, busca os números na Meta (investido, conversas no WhatsApp, custo por conversa, pessoas alcançadas), monta o texto e manda o rascunho para o WhatsApp do Fagner com um link. No link dá para editar, aprovar (aí vai para o grupo do cliente) ou descartar. Sem investimento na semana, nada vai para o grupo. Começa com Glow Hair, Paraíso dos Fios e Adriele; primeiro envio em 23/11, cobrindo 16 a 22/11. Antes os relatórios eram montados e enviados à mão. A busca na Meta usa a versão v26.0 da API (a Meta recusou a versão antiga no teste de 16/11); a versão pode ser trocada pela variável META_GRAPH_VERSION no Railway.',
  },
  {
    title: 'Black Friday: a IA só manda vídeo da Black Friday (S&A Cabelos Naturais)',
    date: '11/11/2026',
    detail: 'A IA mandou o vídeo antigo do Vietnamita 59 cm (legenda R$ 499,90) em vez do vídeo da Black Friday (R$ 449,90), e a cliente viu dois preços. Agora, se a IA escolher um vídeo de cabelo sem "Black Friday" no nome, o sistema troca pela versão Black Friday do mesmo cabelo; se não existir, não envia e responde que esse modelo não está na Black Friday. Também saiu do módulo de preço a regra de desconto em espécie (falta o Alex apagar o campo "Espécie" na Tabela de preços). Desligar a trava quando a Black Friday acabar.',
  },
  {
    title: 'Foto sem texto: frase nova da Mult Festa (Mult Festa)',
    date: '10/11/2026',
    detail: 'A pedido da cliente, a resposta automática para foto sem texto agora é: "Recebemos sua imagem! 😊 Obrigada por compartilhar conosco. Vou deixar sua imagem como referência para o atendimento. Me conta, como podemos ajudar você com essa inspiração? ❤️". As outras clientes continuam iguais.',
  },
  {
    title: 'Foto sem texto: a Mult Festa não pergunta mais sobre cabelo (Mult Festa)',
    date: '09/11/2026',
    detail: 'Quando o lead mandava uma foto sem texto, a resposta automática era a mesma de todas as clientes: "vc pode me dizer se o cabelo é liso, ondulado ou cacheado?" — sem sentido numa loja de festa. Agora a Mult Festa responde "vc pode me contar em palavras o que tem na foto?". As clientes de cabelo continuam iguais.',
  },
  {
    title: 'Agenda da Trinks: a IA agenda direto na Trinks (piloto DALU)',
    date: '05/11/2026',
    detail: 'Novo modo de agenda: a IA consulta os horários livres na Trinks e marca, remarca e cancela lá. Antes de gravar, o sistema manda à cliente um resumo com o dia da semana e a data calculados por ele (não pela IA) e só grava depois do "sim". A IA só agenda serviços que a cliente aprovou na tela Agenda (cada serviço da tabela dela ligado ao serviço da Trinks). Os preços continuam vindo da tabela do prompt. No começo, os agendamentos entram como "Aguardando confirmação" na Trinks para a recepção conferir. Se a Trinks falhar ou a cota do mês (5.000 consultas) acabar, a IA diz que a equipe confirma e o salão recebe aviso no WhatsApp. O token fica criptografado e é cadastrado só pelo Admin (card "Integração Trinks" no cliente).',
  },
  {
    title: 'Follow-up do card do lead: agora dá para escolher quantos dias',
    date: '04/11/2026',
    detail: 'No card do lead (Kanban), além de 1h, 4h e 24h, há a opção "Dias": a cliente escolhe de 1 a 90 dias e escreve a mensagem que quiser (ou gera com a IA), individual para aquele lead. A tela mostra a data prevista; se cair fora do horário comercial, sai quando abrir. O menu "Regras de Alertas" passou a se chamar "Follow-up personalizado" (mensagem automática por raia, a mesma para todos os leads).',
  },
  {
    title: 'Relatório de vendas por IA liberado também na conta admin',
    date: '04/11/2026',
    detail: 'O menu "Relatório de vendas" agora aparece também no admin, igual ao da DALU (fica só no CRM, sem PDF no WhatsApp), para gravar o vídeo ensinando a DALU a usar. Os outros clientes continuam sem o relatório.',
  },
  {
    title: 'Vídeo com nome encurtado pela IA agora é encontrado por semelhança (Paraíso Dos Fios)',
    date: '04/11/2026',
    detail: 'A IA às vezes pedia "VIETNAMITA ONDULADO" e o catálogo tinha "CABELO VIETNAMITA LISO ONDULADO 50/55 CM" — o vídeo não saía e a cliente ficava sem ele. Agora, se o nome exato não existir, o sistema procura a mídia que tem todas as palavras pedidas (sem trocar de produto nem de tamanho). Por enquanto só no Paraíso Dos Fios. No Paraíso Dos Fios o prompt também foi ajustado: a IA só oferece vídeo de cabelo que tem vídeo cadastrado; para loiro, cachos personalizados e leves ondulações (ainda sem vídeo) passa o preço e oferece a avaliação por vídeo chamada.',
  },
  {
    title: 'Tempo para a IA responder agora é configurável (e o admin subiu para 35s)',
    date: '31/10/2026',
    detail: 'Em Configurações há um campo "Tempo para a IA responder" (5 a 120 segundos). Ele já abre com o tempo de cada cliente (padrão 15s; Heline 45s, DALU 35s, Mult Festa 30s etc.) e a mudança vale a partir da próxima mensagem. O perfil admin passou de 15s para 35s.',
  },
  {
    title: 'Mídias: agora dá para subir PDF e enviar como documento (todos os clientes)',
    date: '31/10/2026',
    detail: 'A tela de Mídias aceita PDF (até 50 MB). A IA, o envio manual da conversa e o Kanban mandam o PDF como documento no WhatsApp, com o nome da mídia + .pdf. Antes só entrava imagem e vídeo, e um PDF iria como foto e não abriria.',
  },
  {
    title: 'Relatório de vendas da DALU só no CRM (sem PDF no WhatsApp)',
    date: '28/10/2026',
    detail: 'Por enquanto o relatório da DALU fica só na tela Relatório de vendas (com o botão Baixar PDF). O sistema não manda mais o PDF pro WhatsApp de notificações e a tela não pede mais pra cadastrar o número.',
  },
  {
    title: 'Studio Simone: valores de serviços sem duplicidade no prompt',
    date: '28/10/2026',
    detail: 'A lista de serviços que a Simone mandou no grupo (salão, colocação, retirada e confecção) foi colada no prompt sem apagar os valores antigos do formulário, e a IA ficava com dois preços diferentes pro mesmo serviço (ex.: microcápsulas volume médio 650 x 550, Tic Tac 250 x 290). Agora vale só a lista nova; Ponto americano e Entrelace passaram a ser oferecidos (antes o prompt mandava dizer que o Studio não fazia Ponto Americano).',
  },
  {
    title: 'Orçamento só depois da foto do cabelo (Mayara França)',
    date: '27/10/2026',
    detail: 'A Mayara pediu que a cliente mande foto do cabelo e o tamanho antes do orçamento, porque é pela foto que ela indica as gramas. Agora a IA não passa valor de cabelo: pede a foto + tamanho. Reconhecimento de foto ligado: se for foto de referência (o cabelo que a cliente quer), a IA usa pra identificar textura e cor; se for o cabelo da cliente, responde que a especialista vai avaliar, pausa e a Mayara é avisada no número de Configurações com a anotação da IA (cabelo dela + o que ela quer). Se a foto não puder ser baixada, o sistema faz o mesmo encaminhamento com resposta fixa. Antes a IA respondia "não consigo ver imagens" e passava o preço sem a foto.',
  },
  {
    title: 'Follow-up automático escrito pela IA pelo contexto da conversa (piloto DALU)',
    date: '27/10/2026',
    detail: 'Em Regras de Alertas, cada raia (e o pós-venda) ganhou a opção "IA escreve pelo contexto da conversa": em vez do texto fixo, a IA escreve com o prompt da DALU e a conversa da cliente, usando o texto da raia como objetivo (e enviando ele como está se a IA falhar). A IA recebe a data de hoje e da última mensagem, para não repetir "hoje/amanhã" de conversa antiga. Por enquanto só aparece para a DALU.',
  },
  {
    title: 'Relatório de vendas por IA (piloto DALU)',
    date: '26/10/2026',
    detail: 'Novo item "Relatório de vendas" no menu Gestão (só a DALU por enquanto). A cliente clica em "Gerar relatório da semana" e a IA analisa as conversas dos últimos 7 dias: resumo, o que deu certo, o que deu errado, onde a IA precisa melhorar, onde a equipe pode melhorar, clientes para retomar e um plano para a próxima semana — com exemplos reais das conversas. Fica no CRM (com histórico e botão de baixar PDF) e o PDF — com as cores e o logo da Convert Hair, cartões de números, gráfico de mensagens por dia e funil da semana — é enviado ao WhatsApp de notificações (Configurações → Notificação de agendamento). Limite: 1 por semana (admin gera sem limite). Cada geração aparece no Monitoramento com tokens e custo estimado (teste com a semana real da DALU: 129 conversas, ~US$ 0,03, 33 s).',
  },
  {
    title: 'Regras de Alertas: seção "Alertas do sistema" escondida',
    date: '26/10/2026',
    detail: 'Os cards informativos do fim da página (follow-up por raia, lembrete de vencimento, alerta visual no Kanban etc.) saíram da tela por enquanto — ficam só as configurações. O conteúdo continua no código para voltar quando quiser.',
  },
  {
    title: 'Follow-up de pós-venda (raia Vendas) em dias ou meses — pedido da DALU',
    date: '26/10/2026',
    detail: 'Nova opção em Regras de Alertas: "Pós-venda (raia Vendas)", com a mensagem em branco para a cliente escrever (ex.: lembrar da manutenção) e o prazo que ela escolher, em dias ou meses (até 730 dias; 1 mês = 30 dias). Conta a partir do dia em que o lead entrou em Vendas, uma vez por venda — se voltar a comprar, conta de novo. Vale só para quem entrar em Vendas depois de ligar, sai mesmo com a IA desligada na conversa e respeita horário comercial, 1 envio a cada 3 min e o limite diário.',
  },
  {
    title: 'Follow-up sem varredura do banco: tudo por fila (Redis/BullMQ) — todos os clientes',
    date: '26/10/2026',
    detail: 'Follow-up por inatividade (Regras de Alertas), cadência de vários toques e lembrete de agendamento deixaram de depender de crons que perguntavam ao banco a cada 1-10 min "quem está parado?". Agora, quando a IA ou o atendente manda a última mensagem, o sistema agenda um job para o horário exato (mensagem + tempo da raia); se o lead responder, mudar de raia ou a IA for desligada, o job morre sozinho. Agendar/remarcar consulta agenda o lembrete; salvar a regra enfileira quem já estava parado. Fora do horário comercial o job espera a abertura. A IA respondendo não é afetada (o agendamento é em segundo plano). Rollback: QUEUE_ENGINE diferente de bullmq volta pros crons antigos.',
  },
  {
    title: 'Follow-up só para quem parar de responder depois de ligar a raia + limite diário na tela',
    date: '26/10/2026',
    detail: 'Antes, ligar uma regra de follow-up disparava para todo lead antigo parado naquela raia (no teste, 625 de uma vez, alguns de meses atrás) — risco de bloqueio do chip (ex.: DALU, que vai começar a usar). Agora cada raia guarda quando foi ligada e só recebe quem parar de responder depois disso; as regras que já estavam ligadas começaram a contar na hora do deploy. Desligar e religar recomeça do zero. Novo campo "Limite por dia" em Regras de Alertas (1 a 100, padrão 40): a própria cliente escolhe quantos follow-ups o número dela manda por dia; o que passar sai no dia seguinte.',
  },
  {
    title: 'Follow-ups do mesmo cliente saindo juntos (anti-bloqueio)',
    date: '26/10/2026',
    detail: 'A fila de envio processa 5 follow-ups em paralelo e a regra de "3 min entre envios do mesmo cliente" deixava passar rajadas (2 envios com 40 ms de diferença no teste). Agora cada cliente tem uma vaga de envio no Redis: só um follow-up sai a cada 3 min, os outros esperam a vez.',
  },
  {
    title: 'Inbox: "não lidas" + som de mensagem nova',
    date: '25/10/2026',
    detail: 'Conversa em que o cliente escreveu e ninguém abriu nem respondeu fica em destaque com o número de mensagens novas; número total aparece ao lado de "Inbox" no menu e no título da aba ("(3) ..."), em qualquer tela. Abrir a conversa (na Inbox ou no card do Kanban) tira o "não lida" para todos os atendentes; resposta da IA também tira. Novo filtro "Não lidas". Som curto de aviso com 3 opções no topo da Inbox: todas as mensagens, só conversas com a IA desligada, ou desligado (fica salvo no navegador). Conversas antigas começaram como lidas.',
  },
  {
    title: 'Inbox de conversas estilo WhatsApp (todos os clientes)',
    date: '25/10/2026',
    detail: 'Nova página "Inbox" no menu (abaixo do Kanban): lista de conversas com busca por nome/telefone, filtros (Aguardando resposta, IA desligada, IA atendendo) e por raia; conversa aberta com texto, áudio gravado, mídia do catálogo e agora também arquivo do computador (foto, vídeo, PDF — arrastar, colar ou anexar, até 7 MB); painel do contato com raia, IA liga/desliga, etiquetas, observações e "Ficha completa". Mensagens chegam ao vivo sem recarregar. O Kanban continua igual. Com a IA atendendo, a caixa de texto vira o botão "Assumir conversa" (desliga a IA), igual à regra do card.',
  },
  {
    title: 'Menu lateral reorganizado em seções (Operação / Gestão / Sistema)',
    date: '24/10/2026',
    detail: 'O menu estava com itens demais, principalmente no admin. Agora tem seções: Operação (Kanban, Calendário, Envio em Massa, Mídias), Gestão (Dashboard, Tabela de preços) e Sistema, com "Configurações" (Geral, Regras de Alertas, Leads Excluídos, Agentes, Módulos) e "Administração" (só admin: Clientes, Prompts, Onboarding, Status do projeto, Monitoramento, Relatórios de Grupos, Financeiro WhatsApp) que abrem e fecham. O grupo abre sozinho quando você está numa página dele.',
  },
  {
    title: 'Importação de clientes 100x mais rápida + botão "Excluir clientes importados"',
    date: '23/10/2026',
    detail: 'A importação gravava um cliente por vez: a lista de 1.357 clientes do Tiago Adan levaria ~14 min e a tela dava erro no meio (o servidor continuava gravando). Agora grava em lote: ~9 segundos. Na tela de importação há "Excluir clientes importados", com confirmação: apaga só os importados que nunca mandaram mensagem (quem já conversou fica). Também criados índices no banco (mensagens por conversa, histórico por lead), que faltavam e deixavam a exclusão levando minutos.',
  },
  {
    title: 'Importar clientes antigos no Kanban (etiqueta "cliente" + IA desligada)',
    date: '23/10/2026',
    detail: 'Botão "Importar clientes" no Kanban: cola a lista (nome e telefone, um por linha) ou envia um CSV (aceita o export de clientes da Trinks: usa só Nome e Telefone 1/2, ignora CPF, endereço e observações, e lê os acentos do arquivo em Latin-1), escolhe a raia (padrão Vendas). Todos entram com a etiqueta "cliente" e a IA desligada; quem já existe não duplica, só ganha a etiqueta e tem a IA desligada. O telefone é gravado no formato do WhatsApp (DDD 31+ sem o 9), senão a cliente escrevia e virava outro lead com a IA ligada. Importados não contam no dashboard.',
  },
  {
    title: 'Mult Festa: 3 combos novos entram no envio + nomes de 15 anos corrigidos',
    date: '23/10/2026',
    detail: 'Os 3 combos novos (cenário + lembrancinha + pipoqueira e algodão doce, 12x no carnê) agora vão junto quando pedem "combo festa". O prompt também citava 3 artes com nomes antigos (15 anos e "Cenário 3 Metros") que não existiam mais no catálogo, então não eram enviadas — trocadas pelos nomes atuais.',
  },
  {
    title: 'Mult Festa: IA envia as artes de Festa na mesa (5) e Pegue e monte (4) quando pedem',
    date: '23/10/2026',
    detail: 'A cliente cadastrou 5 artes de Festa na mesa e 4 de Pegue e monte, mas o prompt não citava nenhuma pelo nome (Festa na mesa nem tinha regra de envio, e "PEGUE MONTE 03" escapava da busca por "pegue e monte"). Agora, como no combo festa, pediu "festa na mesa" sai o conjunto das 5 de uma vez e pediu "pegue e monte" saem as 4 junto da mensagem automática. Essas artes não têm preço na legenda: a IA não inventa valor e diz que a equipe passa o orçamento.',
  },
  {
    title: 'DALU: trava no código contra saudação repetida ("Oooi" / "Eu sou a Lu")',
    date: '22/10/2026',
    detail: 'Mesmo com a regra no prompt, a IA abriu a 2ª mensagem com "Oooi!" de novo. Agora o sistema corta "Oooi", "Oi", "Olá", "Seja bem-vinda", "bom dia/tarde/noite" e "Eu sou a Lu / me chamo Lu" do começo de qualquer resposta quando a IA já falou com a cliente nas últimas 24h — não depende mais da IA obedecer. Cliente que volta depois de 24h recebe saudação normal. Só na DALU. Vale depois do deploy.',
  },
  {
    title: 'DALU: prompt novo reorganizado (fluxo de venda, métodos, tabelas e objeções)',
    date: '22/10/2026',
    detail: 'Entrou o prompt reescrito (identidade, regras, fluxo de compra com primeira vez/já usa, base dos métodos, tabelas de cabelo, orçamentos sem duplicidade, manutenção, objeções, pagamento, agenda, encaminhamento). Ajustes feitos ao adaptar: regra do vídeo antes do preço agora só vale quando há vídeo cadastrado e a IA não avisa "não tenho vídeo" a cada preço; no máximo 1 emoji por resposta inteira e exemplos sem emoji; apresentação só na 1ª mensagem e "sim"/"ok" solto não reinicia o roteiro; a lista de pendências saiu do prompt e foi para as Pendências. Itens "confirmar" ficaram como estavam. Vale já, sem deploy.',
  },
  {
    title: 'DALU: IA parou de se apresentar duas vezes ("Eu sou a Lu" e depois "me chamo Lu")',
    date: '22/10/2026',
    detail: 'O prompt mandava se apresentar na 1ª mensagem (exemplo "Eu sou a Lu") e de novo na 2ª ("eu me chamo Lu"), e também recomeçava o roteiro quando a cliente respondia só "sim". Agora a apresentação é só na 1ª mensagem, a 2ª usa o nome e vai direto na pergunta, e uma resposta solta ("sim", "ok") não reinicia a conversa. Também menos emoji: no máximo 1 por resposta inteira (antes valia por bolha) e só em 1 de cada 3 respostas; os emojis dos exemplos do prompt foram retirados porque a IA copiava. Vale já, sem deploy.',
  },
  {
    title: 'Studio Simone: IA passa a ler foto do cabelo + pagamento antes do valor + transferir na dúvida',
    date: '22/10/2026',
    detail: 'A Simone entrou na lista de clientes com reconhecimento de foto (depois do deploy): quando a cliente manda foto do cabelo, a IA comenta textura, cor e volume e indica a linha da tabela — sem dizer cm nem gramas pela foto. As fotos, vídeos e documentos que as clientes mandam também passam a aparecer no card. Prompt: a IA pergunta se é à vista (Pix/dinheiro) ou cartão antes de dar o valor e cota só a forma escolhida; na dúvida real transfere para a equipe em vez de responder de cabeça.',
  },
  {
    title: 'Studio Simone: tabela por tamanho agora calcula pelos gramas (valores a cada 100 g)',
    date: '22/10/2026',
    detail: 'Na tela Tabela de preços → Por tamanho, cada cabelo ganhou o campo "Os valores abaixo são para __ g de cabelo" (padrão 100). A IA passa a informar "R$ 550 à vista a cada 100g" e, quando a cliente diz os gramas (de 50 em 50), o sistema calcula o total (200g = dobro; cartão também) e mostra a conta — a IA nunca faz a conta, como no S&A. Gramas fora do passo viram pergunta, nunca preço quebrado. Antes a IA ora calculava de cabeça, ora não (o prompt dela se contradizia) e o "a cada 100g" não aparecia. O prompt novo da Simone está pronto (sem a contradição) e só deve ser aplicado depois do deploy do backend.',
  },
  {
    title: 'CRM: foto, vídeo e documento aparecem na conversa do card (DALU)',
    date: '22/10/2026',
    detail: 'Antes a conversa do card mostrava só "[imagem]" ou "[mídia: nome]". Agora a foto/vídeo aparece na bolha (foto abre em tela cheia, com "Abrir original"), o documento vira um cartão clicável e a legenda vem embaixo. Vale pra mídia que a IA envia e que o operador envia pelo clipe (todos os clientes) e pra foto, vídeo e documento que a cliente manda (só nos clientes com reconhecimento de foto, ex.: DALU — depois do deploy). Várias fotos seguidas viram uma mensagem cada, nenhuma se perde. Vídeo/documento sem legenda só ficam salvos (a IA não responde a eles, como já era); com legenda segue pra IA. Arquivos de até 25 MB. Mensagens antigas com "[mídia: nome]" também mostram a imagem; fotos antigas que chegaram só como "[imagem]" não foram salvas e mostram "Foto não ficou salva no histórico".',
  },  {
    title: 'Modo teste da IA: responde só a um número',
    date: '21/10/2026',
    detail: 'Admin → Clientes → abrir o cliente → "Modo teste da IA". Com um número preenchido, a IA responde só a ele; qualquer outro contato fica salvo no Kanban, sem resposta. Vazio desliga. Aceita com ou sem 55 e 9º dígito. Follow-ups automáticos não passam por essa trava (desligue o follow-up do cliente se for testar com leads reais).',
  },
  {
    title: 'DALU: reconhecimento de foto ligado (igual ao S&A)',
    date: '21/10/2026',
    detail: 'O roteiro da Luísa pede foto de costas da cliente. Antes a IA não via a foto e só pedia pra cliente descrever. Agora ela vê e comenta comprimento atual, textura, cor e se tem química — nunca chuta altura nem cm pela foto (pergunta). Se a foto não chegar, continua pedindo por texto.',
  },
  {
    title: 'DALU: prompt ajustado pelos áudios da Luísa + espera de 35s + no máximo 2 bolhas',
    date: '21/10/2026',
    detail: 'Na conversa de teste dela a IA mandou ir ao salão 4 vezes em 10 minutos, respondeu preço de fita/tela quando ela perguntou do cabelo, falava de personalização sem ela pedir e mandou 5 bolhas depois de "100g". Agora: vende por aqui (a DALU vende muito online — a cliente paga e só vem colocar), visita só se ela pedir ou em caso de cabelo extra curto/cor diferente, roteiro dela pro "quanto é o cabelo?" (já usou? → foto de costas + altura → brasileiro x importado → fotos com valor), cabelo primeiro e serviço depois, uma pergunta por mensagem, e robô/mensagem automática (ex.: Shopee) fica sem resposta. No código: espera de 35s e teto de 2 bolhas só para a DALU.',
  },
  {
    title: 'Tabela de preços por tamanho (cm) — funciona no motor normal (piloto Studio Simone)',
    date: '20/10/2026',
    detail: 'A "Tabela de preços" agora aceita cabelo vendido por tamanho: uma linha por cm com valor à vista e, opcional, valor no cartão. A IA não vê os valores — escreve [[PRECO]] e o sistema coloca o valor da tabela. Tamanho que não existe (ex.: 60cm numa linha de 55/65) vira "esse tamanho não temos, temos 55 e 65cm" em vez de preço inventado. Funciona no motor normal (Simone, DALU…) e no de módulos; as tabelas por 100g (S&A, Heline) continuam iguais. A cliente edita sozinha em Tabela de preços.',
  },
  {
    title: 'Studio Simone Trindade: prompt reescrito mais enxuto + 6 fotos novas na Mídia',
    date: '20/10/2026',
    detail: 'Prompt da Simone reescrito (de ~16 mil para ~13,6 mil caracteres): respostas curtas, foto antes do preço (envia direto, sem perguntar "posso enviar?"), sem os "FALTA" que a IA podia repetir, as duas tabelas de confecção (casa x cliente de fora) consolidadas, horário/prazo/retirada que ela mandou no grupo, e as tabelas novas do cacho vietnamita (cartão x dinheiro). Cada foto da Mídia agora está ligada à tabela de preço certa no prompt. Foram cadastradas 6 fotos que estavam só no grupo (indiano liga rosa, 2 loiros brasileiros, 3 cachos vietnamita) e a "Brasileiro liso preto 65 cm" foi corrigida para 60 cm (a legenda dela dizia 60).',
  },
  {
    title: 'Mult Festa: respostas curtas, espera de 30s e as 16 artes de pacote na Mídia',
    date: '20/10/2026',
    detail: 'Na conversa da Bruna cada resposta tinha 3 bolhas longas e levava ~1 minuto digitando; enquanto isso ela mandava a data e a IA respondia uma mensagem velha (parecia não ter visto). Agora: uma bolha curta, sem repetir o que a cliente disse, pergunta só o que falta, e o tempo de espera dela passou de 15s para 30s. As 16 artes de pacote do formulário (decoração, kit festa, brinquedos, 15 anos, buffet 60/80 pessoas, entrada de R$300 e 12x) foram para a Mídia com legenda (o que inclui + preço), e o prompt diz qual mandar para cada pedido. A arte da decoração de 2 metros está escrita "R$1.6000,00" — a legenda usa R$ 1.600,00.',
  },
  {
    title: 'Admin → Prompts carrega muito mais rápido',
    date: '20/10/2026',
    detail: 'Mesmo problema da lista de clientes: buscava agentes e módulos de um cliente por vez (~40 idas ao banco em sequência). Agora são 3 consultas ao mesmo tempo e o conteúdo da tela é idêntico. Conferimos as outras telas do Admin (Onboarding, Financeiro, Monitoramento, Relatórios de Grupos, Cobranças) e nenhuma tinha esse problema.',
  },
  {
    title: 'Admin → Clientes carrega muito mais rápido',
    date: '20/10/2026',
    detail: 'A lista ia ao banco 2 vezes por cliente, uma depois da outra (70 idas para 35 clientes), e ainda trazia os prompts inteiros de todos (~300 KB) sem usar. Agora são 4 consultas ao mesmo tempo, só com as colunas da tabela. Os números (leads, usuários, e-mail) continuam os mesmos.',
  },
  {
    title: 'Mult Festa: mídias importadas do formulário e prompt manda foto/vídeo',
    date: '20/10/2026',
    detail: 'As 4 mídias que ela anexou no formulário (2 fotos e 2 vídeos de festa) foram para a Mídia dela, com os vídeos convertidos de .mov para MP4 leve (de 41 MB e 18 MB para 3 MB e 1 MB) para o WhatsApp aceitar. O prompt ganhou uma seção de mídias dizendo quando usar cada uma (decoração, bolo, casamento), sem enviar folder de casamento para festa infantil e sem repetir a mesma mídia.',
  },
  {
    title: 'Agenda com profissionais e serviços (piloto: DALU)',
    date: '19/10/2026',
    detail: 'Agenda nova estilo Trinks, ligada por cliente no Admin (ícone de calendário na linha do cliente). O salão cadastra serviços (com duração e preço), profissionais (o que cada um faz e horário próprio) e folgas. A tela mostra o dia com uma coluna por profissional e a semana de cada um; clique num horário vazio agenda e arrastar remarca. Com "A IA pode agendar sozinha" ligado, a IA consulta os horários livres de verdade, marca, remarca e cancela pelo WhatsApp, e o sistema escolhe quem atende. Dois agendamentos nunca pegam o mesmo horário do mesmo profissional. Cada profissional recebe aviso no WhatsApp. O lembrete aceita {servico} e {profissional}. Os outros clientes continuam com o calendário de antes.',
  },
  {
    title: 'Heline / HE Cabelos: mostra 3 mídias da cor e pergunta qual ela gostou',
    date: '19/10/2026',
    detail: 'Antes a IA mandava uma foto ou vídeo só quando a cliente falava a cor (ex.: loiro). Agora manda 3 mídias diferentes da linha de uma vez (variando raiz suave, raiz escura, mel…) e pergunta \"Qual dessas você mais gostou?\"; depois segue a conversa a partir da escolha (tamanho, gramas, valor). Casos específicos continuam com 1 mídia (vídeo da loja, foto de referência, pedido de uma mídia pelo nome). Não repete mídia já enviada. Backup do prompt anterior guardado antes da troca.',
  },
  {
    title: 'Formulário próprio de onboarding (sem Google Forms), com anexos',
    date: '19/10/2026',
    detail: 'Em Admin → Onboarding dá para gerar um link por cliente (primeiro formulário: festas, 12 perguntas, para o Mult Festa). O cliente responde sem login, as respostas ficam salvas automaticamente, ele pode voltar no mesmo link e anexar tabela de preços, fotos, vídeos e prints. No envio, as respostas caem na mesma lista de formulários de Onboarding (e dá para gerar rascunho de prompt a partir delas). Para outro nicho, basta adicionar uma nova definição de perguntas no código. A pergunta dos prints de conversas aparece marcada como opcional.',
  },
  {
    title: 'Heline / HE Cabelos: "Diva" só na 1ª mensagem',
    date: '19/10/2026',
    detail: 'A IA repetia "Diva" em várias respostas seguidas (no teste, 3 vezes seguidas), porque 9 exemplos espalhados pelos módulos do prompt traziam "Diva" no meio da frase e ela copiava. Agora "Diva" só aparece na saudação da 1ª mensagem; depois disso a IA responde sem vocativo, e só usa o nome real da cliente, no máximo 1 vez a cada 4 mensagens. O prompt não pergunta o nome da cliente em nenhum ponto. Backup dos módulos antigos guardado antes da troca.',
  },
  {
    title: 'Heline / HE Cabelos: espera de 45 segundos antes de responder',
    date: '19/10/2026',
    detail: 'O padrão é esperar 15 segundos de silêncio antes de a IA responder. Para a Heline subiu para 45 segundos, a pedido seu, para a IA juntar as mensagens picadas da cliente antes de responder. Cada resposta passa a chegar em cerca de 50 a 60 segundos depois da última mensagem da cliente. Outros clientes continuam em 15 segundos.',
  },
  {
    title: 'Cartão (Stripe) cobra o "Valor do plano" do Admin',
    date: '16/10/2026',
    detail: 'Antes, trocar o preço do cartão exigia criar um preço novo no Stripe e mudar a variável no Railway, e o valor podia ficar diferente do que aparecia na página e no PIX. Agora o checkout do cartão usa o mesmo campo "Valor do plano" do Admin: mudou lá, o próximo checkout já cobra o novo valor. Quem já assina continua no valor antigo.',
  },
  {
    title: 'Aviso "não consigo ver imagens" enviado uma vez só + saudação da Fabiana',
    date: '14/10/2026',
    detail: 'Quando a cliente mandava 3 fotos com mais de 15 segundos entre elas, a IA respondia "não consigo ver imagens" 3 vezes (Kelly Hair, Niltoncabelos e outros). Agora o aviso sai uma vez por conversa a cada 24h. Fabiana: o "Boa tarde" seco virou "Boa tarde! Você já usa mega hair ou seria a primeira vez?"; depois da resposta a IA pergunta se ela procura castanho, loiro ou manutenção e o resto segue só com tabela ou passa pra Fabiana. Foto da cliente da Fabiana agora vai pra IA (que passa pra Fabiana) em vez do aviso fixo com pergunta.',
  },
  {
    title: 'Heline / HE Cabelos: respostas diretas, sem abertura e sem repetir mídia',
    date: '14/10/2026',
    detail: 'No teste, depois da foto a IA mandava um parágrafo elogiando o cabelo antes de perguntar o tamanho, abria toda resposta comentando o que ela disse, repetia "Diva" e às vezes reenviava o mesmo vídeo. Agora a regra é: sem informação nova, uma bolha só com a pergunta; depois de mídia, só a pergunta curta; "Diva" só na saudação e raramente depois. No código: resposta longa depois de mídia é cortada na pergunta final e a mesma mídia não é enviada duas vezes na mesma conversa.',
  },
  {
    title: 'Uma resposta por cliente de cada vez (todos os clientes)',
    date: '14/10/2026',
    detail: 'Quando a cliente mandava mensagens com 15-20s de intervalo, duas respostas da IA rodavam ao mesmo tempo sem ver uma à outra: preço repetido, pergunta já respondida feita de novo, resposta fora de ordem (visto no teste da Heline). Agora, se a IA ainda está respondendo, as mensagens novas esperam e saem juntas numa resposta só logo depois. Se uma resposta travar, a fila é liberada em 3 minutos.',
  },
  {
    title: 'Heline / HE Cabelos: IA vê foto, mídia certa por tipo de raiz e respostas mais curtas',
    date: '14/10/2026',
    detail: 'No teste ela mandou foto do cabelo e a IA dizia que não via (ou inventava a cor); pediu loiro mechado com raiz escura e recebeu loiro inteiro; e reclamou de mensagem demais. Agora a HE Cabelos tem reconhecimento de imagem; as legendas do esfumado foram corrigidas olhando cada foto (raiz escura, raiz suave, quase todo loiro) e o "mechado" aponta pras fotos de iluminado; a IA responde em no máximo 2 bolhas curtas (1 depois de mídia), 1 pergunta por vez, e não repete "já usa mega hair?".',
  },
  {
    title: 'Fabiana (Mega Hair): IA reduzida a "só responde o que perguntaram"',
    date: '13/10/2026',
    detail: 'As clientes reclamaram que a IA falava demais e perguntava demais (até ligando pra Fabiana). O prompt foi trocado: cumprimento vira só cumprimento; pediu valor, recebe só a tabela (castanho, loiro, tecelagem ou manutenção) sem texto; vídeo só se pedir; endereço, horário e curso respondem direto. Agendamento, frete, pagamento, foto da cliente ou qualquer dúvida passa pra Fabiana. Testado em 25 cenários. O número dela está desconectado desde 10/10 e precisa ser reconectado pra valer. Prompt antigo guardado no backup da sessão.',
  },
  {
    title: 'Heline / HE Cabelos: no máximo 2 bolhas depois de enviar foto ou vídeo',
    date: '13/10/2026',
    detail: 'Depois de mandar uma mídia, a IA mandava 3 bolhas de texto e ainda dizia "vou te mostrar" com o cabelo já na tela. Agora a resposta tem no máximo 2 bolhas: uma reação ao que ela está vendo e uma pergunta pra conversa andar. Além do prompt, o sistema corta sozinho as bolhas que só anunciam o envio, porque o modelo não obedecia sempre. Vale só pra HE Cabelos por enquanto.',
  },
  {
    title: 'Heline / HE Cabelos: IA montada com mídias, tabela de preços e o jeito dela de atender',
    date: '13/10/2026',
    detail: 'As 56 fotos e vídeos que a Heline mandou no grupo foram pro CRM com legenda (linha do cabelo e faixa de tamanho, sem preço, porque ela corta sob medida). O prompt foi montado no motor de módulos, igual ao S&A, juntando os templates treinados de venda e serviço com o estilo dela: chama de "Diva" e faz 2 a 4 perguntas de autoestima antes do orçamento. Os preços saíram do prompt e foram pra tabela de preços (castanho, Cabelo do Sul, cacheado por encomenda, loiros e os serviços por grama). Ela não agenda aplicação, só visita à loja; aplicação e pagamento vão pra Heline.',
  },
  {
    title: 'Reconhecimento de imagem ligado na conta de teste (Tiago Adan)',
    date: '09/10/2026',
    detail: 'A conta do Tiago, usada pra demonstrar a IA a clientes, agora recebe as fotos que a cliente manda, igual ao S&A (Alex), que usa isso em produção desde agosto sem erro. A IA identifica textura e cor pela foto, nunca o tamanho e nunca a origem (brasileiro/vietnamita/indiano), que não dá pra saber só olhando. A regra antiga do prompt do Tiago ("você NÃO consegue ver imagens") foi trocada pela nova no mesmo dia; o prompt original ficou salvo como backup.',
  },
  {
    title: 'Áudio: transcrição reserva pelo Gemini quando a OpenAI falha (todos os clientes)',
    date: '09/10/2026',
    detail: 'A transcrição dos áudios usa a OpenAI, e a conta ficou sem crédito em 07/10: desde então ~300 áudios chegaram em branco e a IA respondia sem saber o que a cliente falou (na conta de teste do Tiago chegou a remarcar o agendamento da lead pra sábado). Agora, se a transcrição vier vazia, o áudio vai pro Gemini, que já é a IA principal (testado com o áudio real: "Oi, bom dia. Você tem foto de cabelo castanho?", custo quase zero). Se os dois falharem, a IA recebe um aviso e pede pra cliente escrever, em vez de responder no escuro.',
  },
  {
    title: 'Bolhas no CRM + lembrete de agendamento registrado na conversa',
    date: '08/10/2026',
    detail: 'Nos clientes com "Respostas em bolhas" ligado, a conversa do CRM agora mostra cada bolha da IA como um balão separado, igual ao WhatsApp, e as quebras de linha das mensagens passam a ser respeitadas. O lembrete de agendamento (Regras de alerta) já era enviado ao cliente, mas não ficava gravado: não aparecia no CRM e a IA não sabia que tinha mandado. Agora ele entra na conversa como mensagem do Operador, o card atualiza na hora e a IA enxerga o lembrete se a lead responder.',
  },
  {
    title: 'Respostas da IA em bolhas, ligadas por cliente (teste: Tiago Adan)',
    date: '07/10/2026',
    detail: 'Nova opção "Respostas em bolhas" no painel do cliente (Admin → Clientes → detalhes). Ligada, a IA quebra respostas com mais de uma frase em até 3 mensagens curtas (~150 caracteres cada) e simula uma pessoa digitando: o "digitando…" aparece antes de cada bolha, para um instante e volta (como quem apaga e reescreve), a ~110 ms por caractere — uma frase de 150 caracteres leva uns 15-20s; uma resposta de 3 bolhas pode levar 30-50s. Mesmo modelo do CRM do Marcel, testado e aprovado com o Tiago Adan. Vale pros dois tipos de prompt (único e por módulos), sem precisar reescrever o prompt do cliente. De quebra, corrigido um bug: quando a IA mandava 4 bolhas ou mais, o texto a partir da 4ª se perdia; agora é juntado na última. Listas com "•" também não viram mais uma mensagem por item.',
  },
  {
    title: 'Tabela de preços: confirmação antes de excluir produto (S&A)',
    date: '07/10/2026',
    detail: 'Clicar na lixeira de um produto agora abre uma janela de confirmação com o nome e o preço dele, em vez de apagar direto. Linha nova ainda em branco continua saindo sem perguntar.',
  },
  {
    title: 'Tabela de preços: botão Salvar sumia em tabela grande + preço virou obrigatório (S&A)',
    date: '07/10/2026',
    detail: 'O botão "Salvar tabela" usava um posicionamento que só aparecia quando rolava até o fim da página — numa tabela com muitos produtos, o Alex ficava no meio da tela e nunca via o botão. Agora o botão fica logo abaixo da lista de produtos (junto com um segundo "Adicionar produto") e no fim do card de acréscimos. Também passou a ser obrigatório preencher o preço de cada produto: o campo fica vermelho e o botão de salvar desliga até o preço ser preenchido.',
  },
  {
    title: 'Aviso cruzado entre Mídias e Tabela de Preços (S&A Cabelos Naturais)',
    date: '07/10/2026',
    detail: 'Cada mídia sem produto correspondente na Tabela de Preços ganha a tag "sem preço cadastrado", e cada produto sem mídia correspondente ganha "sem mídia cadastrada". Comparação é só por palavra-chave do nome, direto no navegador — sem custo de IA. Ajuda o cliente a lembrar de cadastrar os dois lados juntos quando chega um cabelo novo.',
  },
  {
    title: 'Tabela de preços editável pelo cliente (S&A Cabelos Naturais)',
    date: '07/10/2026',
    detail: 'Nova página "Tabela de preços" no menu, onde o próprio cliente cadastra e edita os cabelos, o preço por 100g, tela, cartão e espécie, com um simulador que mostra o valor exato que a IA vai passar. Antes essa tabela só dava pra mudar direto no banco, e o Alex não tinha como atualizar o preço dos cabelos que chegaram. O menu só aparece pra quem já tem tabela cadastrada (hoje, o S&A) e pro admin.',
  },
  {
    title: 'Arquivar clientes (aba Clientes do Admin)',
    date: '05/10/2026',
    detail: 'Novo botão de arquivar em cada cliente e "Selecionar para arquivar" pra marcar vários de uma vez. Arquivar suspende a conta (login e IA param), corta lembrete de cobrança, PIX pendente, follow-ups e lembretes de consulta, e a tarja "PIX expirado" some. Os arquivados ficam na aba "Arquivados" com leads e mensagens guardados; desarquivar devolve o cliente suspenso, e você reativa quando quiser.',
  },
  {
    title: 'Claudia Ribeiro: IA parou de pedir foto + aviso de intenção de compra',
    date: '23/09/2026',
    detail: 'A cliente reclamou que a IA pedia foto, a cliente mandava e a IA "não reconhecia". O motivo: o sistema ainda não lê imagens pra essa conta (só a S&A tem), então respondia um texto fixo "não consigo ver imagens" — enquanto o prompt dela continuava mandando pedir foto de novo. Aconteceu 79 vezes em 60 conversas, num caso 4 vezes seguidas (a própria Claudia entrou e escreveu "a IA tá te enlouquecendo"). Pior: quando a cliente só mencionava a foto, a IA chegava a responder "Recebi sua foto" sem ter visto nada. Agora o prompt proíbe pedir foto: informação do cabelo (cor, comprimento, textura) é perguntada por texto, e se a cliente falar de uma foto a IA diz com naturalidade que por aqui ainda não consegue ver e pergunta o que precisa. Também ligado o aviso de intenção de compra pra ela ("quero fechar", "manda o pix", "quero esse"...): só avisa o WhatsApp dela, a IA continua atendendo (diferente da S&A, onde a IA para). O aviso de agendamento também já está ligado. As duas notificações só chegam depois que ela preencher o número no card "Notificação de agendamento" em Configurações.',
  },
  {
    title: 'Minha agenda: IA passa a agendar só em horário realmente livre (beta Kelly)',
    date: '21/09/2026',
    detail: 'Nova aba "Minha agenda" dentro de Calendário (visível por enquanto só pra Kelly Hair e pro admin): o cliente monta os dias e horários de atendimento, quantas vagas por horário, duração padrão e antecedência mínima, além de poder bloquear dias/horários (folga, feriado). Quando ligada, a IA para de agendar sempre às 09:00 e passa a oferecer e marcar só horários que estão realmente livres, descontando agendamentos já existentes e bloqueios — e o sistema confere de novo no momento de salvar, pra evitar dois clientes fechando o mesmo horário. Tenants sem essa agenda configurada continuam exatamente como antes.',
  },
  {
    title: 'Templates de Prompt: 2 modelos novos treinados com a base real de conversas',
    date: '17/09/2026',
    detail: 'Analisei as 236 mil mensagens trocadas com os 12 clientes ativos: os 854 momentos em que um humano precisou assumir da IA (pra achar os erros) e as 168 conversas que a IA fechou sozinha, sem ninguém entrar (pra achar o que funciona). Com isso, criei 2 templates novos em Templates de Prompt — um pra negócios de venda de cabelo e outro pra negócios de serviço/aplicação, os dois já com agendamento — cheios de regras concretas tiradas da própria base (ex: nunca mandar cliente pra outro número, nunca repetir pergunta já respondida, nunca inventar nome de vídeo fora do catálogo). Antes de cadastrar, testei os templates numa simulação lado a lado contra o prompt real de um cliente, nos mesmos cenários difíceis e com o mesmo modelo de IA usado em produção: a nota de qualidade subiu de 2,81 para 4,58 (+63%). Nenhum prompt de cliente existente foi alterado — os templates ficam disponíveis pra usar em clientes novos ou pra atualizar um existente, sempre com confirmação antes de aplicar. Os dados brutos dessa análise (as 857 conversas classificadas, as 168 vendas estudadas e os testes) ficaram salvos na pasta analise-treinamento-ia-2026-09/ na raiz do projeto fisio-secretary, fora do Git (não sobe pro GitHub, só fica local na sua máquina) — pra eu poder consultar de novo se você pedir.',
  },
  {
    title: 'Relatórios de Grupos: botão separado pra enviar o PDF pro grupo',
    date: '16/09/2026',
    detail: '"Gerar agora" estava enviando o PDF pro grupo real toda vez que alguém só queria conferir o relatório sem esperar as 18h. Agora "Gerar agora" só gera/atualiza os relatórios (não manda nada no grupo), e tem um botão novo "Enviar PDF pro grupo" (com confirmação antes de enviar) pra quando realmente quiser mandar. O cron das 18h continua funcionando igual: gera e envia automaticamente todo dia.',
  },
  {
    title: 'Relatórios de Grupos: PDF consolidado do dia enviado pra um grupo do WhatsApp',
    date: '15/09/2026',
    detail: 'Junto com o relatório das 18h, é gerado um PDF único com todos os clientes que tiveram conversa no dia (resumo, sentimento, dúvidas, sinais de risco/oportunidade/sem-resposta), ordenado com os casos de risco e "sem resposta" no topo pra leitura rápida. O PDF é enviado automaticamente pro grupo configurado na tela "Relatórios de Grupos" (mesmo campo de configuração do número de alerta de risco).',
  },
  {
    title: 'Relatórios de Grupos: sinal de "cliente não respondeu" quando a equipe fala e fica sem retorno',
    date: '15/09/2026',
    detail: 'Novo alerta no relatório diário: quando a equipe de suporte fala algo no grupo "Projeto <cliente>" e o cliente não responde ao longo do dia (até o fechamento das 18h), aparece um aviso vermelho discreto na lista e no detalhe do relatório — sinal de possível risco de cancelamento silencioso pra ligar pro cliente e entender o que houve.',
  },
  {
    title: 'Serviços extras: indicador na lista de Clientes + valor refletido no Financeiro',
    date: '15/09/2026',
    detail: 'O botão de olho na aba Clientes agora mostra um selo com a quantidade quando o cliente tem serviço extra lançado (upgrade/upsell), sem precisar abrir o detalhe pra descobrir. Também corrigido: esses valores extras (R$3.397 lançados até agora) apareciam só na receita individual de cada cliente, mas não entravam na Receita Total, Receita do Mês nem no gráfico mensal da tela Financeiro — agora entram nos três.',
  },
  {
    title: 'Fix: pagamento confirmado registrava R$390 fixo em vez do valor real pago',
    date: '15/09/2026',
    detail: 'Achado com a Paraíso Dos Fios: ela pagou R$1.500 via PIX, mas a aba Cobranças e a notificação de venda pro convertHairCRM registraram R$390 — o código usava um valor padrão fixo em vez do valor real do PIX (que já existia salvo no sistema). Corrigido pra sempre usar o valor de verdade do PIX pago; o valor fixo só entra como último recurso, se por algum motivo faltar o registro do PIX. Corrigido também o registro histórico da Paraíso Dos Fios (R$1.500) e cadastrado o plano mensal dela.',
  },
  {
    title: 'Fix: IA respondia "não encontrei esse modelo" em vez do valor da manutenção (Claudia Ribeiro)',
    date: '15/09/2026',
    detail: 'Descoberto pelo Relatórios de Grupos: cliente perguntou sobre manutenção de ponto americano (3 telas) e recebeu a mensagem genérica "ainda não encontrei esse modelo aqui no meu catálogo", em vez do valor (R$ 250). Causa: o prompt mandava enviar uma mídia chamada "manutenção" que nunca existiu no catálogo dela — a IA respondia certo (com o preço), mas o sistema descartava a resposta inteira porque a mídia pedida não foi encontrada. Aconteceu com pelo menos 9 leads diferentes desde 10/09. Removida a instrução de enviar mídia de manutenção do prompt — decisão de usar só texto pra esse fluxo, sem depender de mídia cadastrada.',
  },
  {
    title: 'Relatórios de Grupos: monitoramento dos grupos "Projeto <cliente>" no WhatsApp',
    date: '14/09/2026',
    detail: 'Quando um cliente paga, o sistema já criava automaticamente um grupo "Projeto <cliente>" com ele e a equipe de suporte — mas ninguém acompanhava o que rolava lá depois disso. Agora toda mensagem desses grupos (texto e áudio, com transcrição automática) é capturada, e às 18h um relatório diário por cliente é gerado por IA: resumo do dia, sentimento (positivo/neutro/risco), categorias de dúvida levantadas (pra identificar padrões e melhorar onboarding/prompt) e sinal de bom momento pra pedir indicação. Se a IA detectar risco real de cancelamento (mesmo em paráfrase, não só a palavra "cancelar"), um alerta chega na hora, sem esperar o relatório, pro número que você configurar na nova aba "Relatórios de Grupos" do Admin. Conversas de antes da mudança de número do WhatsApp não puderam ser recuperadas — só a partir de agora.',
  },
  {
    title: 'Mensagens da IA quebradas em bolhas + mais curtas (Claudia Ribeiro)',
    date: '14/09/2026',
    detail: 'Cliente relatou que as respostas da IA estavam muito longas. Reescrito o prompt pra, quando a resposta tiver várias informações (preço + itens inclusos, 2 opções de manutenção, legenda obrigatória de mídia), quebrar em 2-3 mensagens curtas em vez de um parágrafo grande — usando o recurso de "bolhas" que o sistema já suportava, mas o prompt dela não usava. Testado com trechos reais de conversas (respostas que chegavam a 488 caracteres num bloco só agora saem em bolhas de 100-200 caracteres). No caminho, achado e corrigido um bug raro (~1 em 8 respostas) onde a IA vazava o nome de um campo interno ("action=send_media") como se fosse texto pra cliente ler — corrigido tanto no texto do prompt quanto com um filtro de segurança no código que descarta esse tipo de mensagem antes de enviar, protegendo todos os clientes que usarem esse recurso de bolhas, não só a Claudia.',
  },
  {
    title: 'Calendário: botão pra ocultar o número do lead na tela',
    date: '13/09/2026',
    detail: 'Adicionado um botão de olho no topo do Calendário que oculta o telefone do lead nos cards do mês (mostra "••• •••• ••••" no lugar) — pensado pra gravar vídeo/demo da tela sem expor número de cliente real. É só visual, não mexe no dado nem no modal de edição do agendamento; fica lembrado no navegador entre acessos.',
  },
  {
    title: 'Fix: foto e preço trocados no Niltoncabelos (Vietnamita Moreno Iluminado)',
    date: '12/09/2026',
    detail: 'Cliente relatou duas confusões da IA: mandava foto do "Super Draw escuro" quando pediam "Moreno Iluminado", e cotava o preço do Select quando pediam "Moreno Iluminado liso". Achadas as duas causas: (1) o nome da mídia cadastrada misturava "Moreno Iluminado" com "Super Draw" no mesmo nome — o Nilton corrigiu o cadastro depois que apontei o problema; (2) o "Moreno Iluminado" só existe na textura ondulado (confirmado com a loja), mas a IA não tinha instrução pra esse caso e inventava um valor de outro produto. Adicionada regra explícita: se pedirem esse item em liso, a IA agora avisa que só tem ondulado em vez de chutar preço.',
  },
  {
    title: 'Fix: vídeo "não encontrado" pra Telma (Marcele Blz Hair) — raiz do bug achada',
    date: '07/09/2026',
    detail: 'Depois do painel de erros de mídia mostrar vários "vídeo não encontrado" na conta da Telma, achada a causa real: os EXEMPLOS dentro do prompt da IA usavam nomes fictícios com hífen ("video-liso-60cm"), e a IA copiava esse formato em vez do nome de verdade do catálogo ("VIDEO CACHEADO 60CM"), então a busca não achava nada mesmo o vídeo existindo. Reescritos os exemplos do prompt pra não sugerir mais nenhum formato inventado, e a busca de mídia agora também ignora hífen/underscore na comparação (rede de segurança, além do fix do prompt). Sem mudança de comportamento pra quem já funcionava.',
  },
  {
    title: 'Atribuição automática de venda pro Facebook (convertHairCRM)',
    date: '05/09/2026',
    detail: 'Quando um cliente novo paga (PIX ou cartão), o sistema agora avisa automaticamente o convertHairCRM pra ele marcar o lead de origem como convertido e mandar o evento de venda pro Facebook — antes isso exigia entrar lá e clicar em "Converter Lead" na mão, venda por venda. Só dispara na 1ª ativação (renovação mensal não conta). Se o telefone não bater com nenhum lead de lá, chega um aviso por e-mail em vez de passar batido em silêncio.',
  },
  {
    title: 'Financeiro: cadastro de ferramentas e custos operacionais',
    date: '05/09/2026',
    detail: 'A margem do mês só descontava o custo de IA — os custos fixos da operação (Supabase, uazapi, etc.) não entravam na conta. Agora dá pra cadastrar cada ferramenta com valor mensal e, opcionalmente, o dia de vencimento, direto na aba Financeiro (seção "Ferramentas & custos"). O total mensal dessas ferramentas passa a ser descontado automaticamente da margem, junto com o custo de IA.',
  },
  {
    title: 'Financeiro: excluir teste/lead, marcar churn e lançar serviços extras',
    date: '05/09/2026',
    detail: 'A tela Financeiro contava contas de teste do time e leads que nunca pagaram como se fossem clientes reais, inflando o MRR. Agora dá pra marcar uma conta como "teste/lead" e ela some por completo do financeiro (Wesley, claudia_teste_multiagente, Claudia Studio Hair, alex_teste, Is_cabelosnaturais e a conta do Tiago já saíram). Também criada a categoria "Churn": cliente que pagou pelo menos uma vez e saiu — sai do MRR/ativos, mas a receita que já gerou continua contando no histórico, servindo pra medir a saúde da empresa e lembrar de tentar recuperar (Scarlett, Bel e Mayara/Oriah já marcadas). E um jeito de lançar serviço extra além da assinatura (ex.: upgrade pra tráfego pago) — entra na receita do cliente na hora. Tudo isso fica num painel lateral novo ("Ver detalhes" na lista de Clientes, ou clicando numa linha do Financeiro) — primeiro do tipo no admin.',
  },
  {
    title: 'Tela Financeiro: mapeamento de clientes, receita, custo e margem',
    date: '05/09/2026',
    detail: 'Nova aba "Financeiro" no Admin: MRR, receita acumulada, margem do mês, ativos vs perdidos, gráfico de receita por mês, tabela de clientes com origem/campanha, plano, vencimento, receita gerada, custo de IA e margem (filtro Ativos/Em atraso/Perdidos), e ranking de quem mais custa em token. Origem do cliente agora é capturada no checkout (link com ?utm_source=...) e dá pra completar retroativamente com o botão "Atualizar origens" (cruza por telefone com o convertHairCRM). No caminho, corrigidos 3 furos que faziam a receita registrada ficar menor que a real: renovação mensal de cartão nunca era registrada (só a 1ª cobrança — corrigido escutando invoice.payment_succeeded, que também corrige o vencimento exibido pra clientes de cartão), taxa de implantação paga não virava receita confirmada, e implantação não tinha valor nem vínculo com o cliente salvos. Refeito o histórico: achado e registrado R$ 1.410 em pagamentos de cartão reais (Soraia, Claudia, Ricardo) que nunca tinham entrado no banco — conferido fatura por fatura contra o Stripe antes de gravar.',
  },
  {
    title: 'Grupo do projeto criado sozinho quando o pagamento é confirmado',
    date: '04/09/2026',
    detail: 'O onboarding era todo na mão: criar o grupo com a cliente + equipe, mandar boas-vindas, e depois mandar o link do formulário. Agora, assim que o pagamento é confirmado (PIX ou cartão), o sistema cria o grupo "Projeto {nome da cliente}" com ela e os números da equipe, manda a mensagem de boas-vindas, e agenda a segunda mensagem com o link do formulário dela pro tempo que você definir. Tudo editável na nova aba "Onboarding" do Admin: ligar/desligar, números da equipe, os dois textos ({nome} e {link} viram os dados da cliente) e o tempo de espera. Renovação de plano não cria grupo — só cliente novo. Se a cliente tiver privacidade que impede ser adicionada, ela recebe o link de convite no privado e você é avisado.',
  },
  {
    title: 'Alerta automático quando um pagamento por cartão falha',
    date: '04/09/2026',
    detail: 'Uma cliente (Eliene da Silva) avisou que tinha pagado, mas não aparecia em lugar nenhum — investigado: o cartão dela falhou na autenticação (3D Secure recusado pelo banco), nenhuma cobrança foi efetivada, e o Stripe nunca avisava a gente disso porque o evento payment_intent.payment_failed não estava habilitado no webhook. Agora está habilitado e o admin (WhatsApp) recebe um alerta na hora — nome, e-mail, valor tentado e motivo — tanto numa 1ª tentativa de checkout quanto numa renovação que falhar.',
  },
  {
    title: 'Erros de envio de mídia agora aparecem no Monitoramento, por cliente',
    date: '04/09/2026',
    detail: 'Antes, quando um vídeo/imagem falhava no envio (a IA pedia um nome que não existe no catálogo, ou a uazapi rejeitava o arquivo), isso só aparecia no log do Railway — ninguém via até o cliente reclamar (foi assim que o bug da Telma foi descoberto). Agora toda falha é registrada e aparece na aba Mídias do Monitoramento: card com o total do dia, coluna "Erros" na tabela por cliente, e uma lista com lead, mídia, motivo e detalhe de cada erro.',
  },
  {
    title: 'Catálogo de vídeos da Telma (Marcele Blz Hair) comprimido — resolvia o "vídeo não abre"',
    date: '04/09/2026',
    detail: 'Achado o motivo real: os 11 vídeos maiores do catálogo dela eram 4K vertical (2160x3840) a ~13-14 Mbps, filmados direto do celular sem compressão — 12-18s de vídeo virava 17-31MB. Isso falhava na entrega pelo WhatsApp mesmo com o limite de upload liberado (o vídeo era aceito pela uazapi mas não abria no celular do cliente — aconteceu com pelo menos 3 leads no mesmo dia). Recomprimidos pra 1080p com teto de bitrate: caíram pra 3,5-7,8MB cada, mesma qualidade visível numa tela de celular, mesma URL/nome (nada mudou pro prompt). Testado com envio real via API confirmando entrega no WhatsApp.',
  },
  {
    title: 'Assinatura Convert Hair: preço atualizado para R$397/mês',
    date: '03/09/2026',
    detail: 'Novo produto e preço criados no Stripe pro lançamento de hoje. Atualizada a variável STRIPE_PRICE_ID_MONTHLY em produção (o valor cobrado de verdade) e o campo de preço exibido na tela de checkout (que vem de uma fonte separada, no banco) — os dois precisam bater.',
  },
  {
    title: 'Busca do Kanban leva até o card, não só destaca',
    date: '03/09/2026',
    detail: 'Ao buscar por número/nome, o card já ficava destacado com cor, mas se estivesse fora da tela (coluna longa ou fora do lado visível) tinha que catar na mão pra excluir. Agora rola automaticamente até o card certo.',
  },
  {
    title: 'Admin pode editar módulo dinâmico de qualquer cliente sem logar como ele',
    date: '03/09/2026',
    detail: 'Nova rota /admin/prompt-modules/:tenantId (guardada por AdminGuard) + edição inline na tela Prompts. Também corrigido: card de módulos e o menu "Módulos (beta)" só apareciam em localhost ou pra uma lista fixa de e-mails de teste — agora aparecem em produção pra qualquer tenant já em prompt_engine=dynamic_modules (afetava a Joelma/Charm\'s Cabelos, que editava o prompt monólito antigo sem efeito nenhum).',
  },
  {
    title: 'Link + QR Code de pagamento na aba Checkout do admin',
    date: '02/09/2026',
    detail: 'Pra divulgar em lives: QR Code (qrcode.react) + botão de copiar link, ambos apontando pro checkout público (app.converthair.com.br/checkout). QR pode ser baixado como PNG.',
  },
  {
    title: 'Limite de vídeo até 40MB liberado só pra Telma (Marcele Blz Hair)',
    date: '01/09/2026',
    detail: 'Catálogo dela tinha vídeos de até 31MB falhando silenciosamente na entrega pelo WhatsApp ("não consegui visualizar"). Limite de upload sobe de 30MB pra 40MB só nesse tenant até o catálogo ser comprimido.',
  },
  {
    title: 'Prompt do Ricardo/Ingrid Hair: handoff pra Ingrid acontecia cedo demais',
    date: '02/09/2026',
    detail: '"Quero fazer um orçamento" (mensagem padrão de anúncio) disparava handoff imediato pra Ingrid, sem qualificar nada — 100% dos leads recentes caíram nisso. Agora essa frase sozinha vira saudação normal; antes de encaminhar, a IA pergunta o método de colocação e pede as 3 fotos (molhado, frente, trás) que a Ingrid sempre acabava pedindo depois.',
  },
  {
    title: 'Soraia Dias Mega Hair: migração pro motor de módulos dinâmicos',
    date: '27/08/2026',
    detail: 'Os 5 agentes do multiagente (Recepção, Avaliação, Preço, Agendamento, Institucional) viraram 1 bloco fixo (Core) + 4 módulos por palavra-chave — mesmo motor já usado pelo S&A e pela Joelma. Conteúdo revisado trazendo correções já validadas em outros clientes: proibição total de cálculo de preço pela IA (o risco dela é "R$ 8,37 por grama" e o adiantamento de 35% — a IA nunca multiplica, sempre remete pra avaliação), ajuste pra "vou confirmar com a equipe" não encerrar mais o atendimento sozinho (antes perguntas simples como "aceita cartão?" desligavam a IA do lead), e regra explícita dizendo que a IA não vê fotos/links enviados pela cliente. Testado com 59 casos de roteamento de palavra-chave + 29 cenários de conversa completa (preço, agendamento, institucional, foto, link, tentativa de manipulação, cliente rude) antes de ativar. Já ativo no WhatsApp real dela — rollback é 1 update no banco.',
  },
  {
    title: 'Áudio visível/tocável no Kanban + foto de perfil do WhatsApp',
    date: '26/08/2026',
    detail: 'Áudio (do lead e do operador) ficava invisível no CRM — só o texto transcrito aparecia, o arquivo original nunca era persistido. Agora o áudio do lead é baixado em paralelo à transcrição e salvo no R2 (toca com player no Kanban); novo botão de microfone grava e envia áudio do operador como nota de voz. Foto de perfil do WhatsApp também passou a ser buscada uma vez e persistida (a URL da uazapi expira em poucos dias). Todos os tenants são beneficiados, sem configuração.',
  },
  {
    title: 'Reconhecimento de imagem desativado (tenant admin/Cabelô)',
    date: '26/08/2026',
    detail: 'Admin relatou que a IA reconhece textura e cor na foto, mas não a origem do cabelo (Brasileiro/Vietnamita/Indiano) — essa origem é rótulo de fornecedor, não característica visual, então nenhum ajuste de prompt resolveria de verdade. Voltou pro fluxo padrão: "ainda não consigo ver imagens, descreve pra mim".',
  },
  {
    title: 'Preço: legenda da mídia vira fonte de verdade (S&A Cabelos Naturais)',
    date: '26/08/2026',
    detail: 'A legenda do vídeo (o que a cliente lê na tela) agora entra no prompt junto com o preço. Antes só o nome do arquivo ia pro prompt, então a IA anunciava um preço no vídeo e cotava outro no texto — chegou a emprestar o preço de um produto pra outro parecido.',
  },
  {
    title: 'Preço: motor de cálculo determinístico por gramatura (S&A Cabelos Naturais)',
    date: '26/08/2026',
    detail: 'A IA errava a própria conta em ~20% das cotações (multiplicação/soma de tela, cartão, desconto). Agora ela só identifica produto/gramatura/forma de pagamento — quem calcula é código, nunca o modelo. Validado com 18 testes unitários + 35/35 turnos corretos contra a API real. Opt-in por tenant (tabela price_configs) — só o S&A usa hoje, sem efeito nos outros clientes.',
  },
  {
    title: 'Agendamento manual por tenant (handoff humano) — Ricardo Alves de Souza',
    date: '25/08/2026',
    detail: 'Switch em Configurações pra desativar o agendamento automático da IA e sempre encaminhar pra humano quando o lead sinalizar agendamento — a IA primeiro entende o dia, depois faz o handoff.',
  },
  {
    title: 'Prompt do S&A: fluxo de colocação sem pergunta redundante',
    date: '25/08/2026',
    detail: 'Lead que já usa mega hair (intenção de colocação) não é mais perguntado "você já usa mega hair?" — vai direto pra oferta de método. Avaliação (online ou presencial) agora faz handoff direto pra Ingrid, sem pedir foto do cabelo.',
  },
  {
    title: 'Envio em massa: placeholder {{nome}} (convertHairCRM)',
    date: '26/08/2026',
    detail: 'Mensagens de campanha/follow-up manual agora aceitam {{nome}} no texto — substitui pelo primeiro nome do lead (o mesmo que aparece no Kanban). Sem nome salvo, cai pra "tudo bem".',
  },
]

const PENDING = [
  {
    title: 'Sinais de compra: ligar a primeira loja e acompanhar',
    detail: 'Escolher a loja em Clientes monitorados e conferir os primeiros dias. Nas lojas em que o CRM não guarda foto (ex.: Nilton, Paraíso e Joelma) a IA não lê comprovante, então mais vendas caem em "Falta o valor".',
  },
  {
    title: 'Grok: ligar o acesso à tela Clientes',
    detail: 'Falta criar a GROK_OPS_KEY no Railway, colocar a mesma chave no Grok, colar a seção 9 do manual-suporte-grok.md e testar pedindo o link do formulário de um cliente de teste.',
  },
  {
    title: 'Grok: colar a seção B1 do manual (grupos de tráfego/marketing)',
    detail: 'O manual-suporte-grok.md ganhou a seção B1 explicando os grupos de tráfego (sem cadastro, achar pelo nome do grupo). Colar no Grok e conferir a primeira mensagem que entrar de um grupo "Tráfego pago".',
  },
  {
    title: 'DALU: conferir a regra da Luísa em conversa real (dezembro)',
    detail: 'Ver se a IA usa a frase só quando a cliente pede a Luísa para um serviço fora da lista dela. Lembrar que, mesmo pedindo a Luísa num serviço que ela faz, a IA ainda não garante que o horário fique com ela (o sistema escolhe quem está livre).',
  },
  {
    title: 'Tráfego Pago: ligar no Admin e testar',
    detail: 'O item vem desligado. Em Admin > Checkout, ligar "Tráfego pago", ajustar o valor (padrão R$ 1.500) e testar com um número seu em /checkout?tipo=trafego. O pedido de análise da categoria do modelo (Marketing → Utilidade) fica com o Fagner.',
  },
  {
    title: 'Instagram da DALU: ligar em produção',
    detail: 'Falta: (1) IG_FORWARD_SECRET igual no Railway do fisio-secretary e do convertHairCRM, FISIO_IG_FORWARD_URL no convertHairCRM e INTEGRATIONS_ENC_KEY no fisio-secretary; (2) subir os dois sistemas — o repasse do convertHairCRM tem que estar no ar antes de conectar a conta; (3) a DALU aceitar o convite de testadora (@dalucabelos) e fazer login uma vez para gerar o token; (4) colar o token no card do Admin; (5) prova real: uma conta comum, que não seja testadora, comenta num post e confere se o Direct chega.',
  },
  {
    title: 'Relatório de tráfego: acompanhar o primeiro envio automático',
    detail: 'O token da Meta já está no Railway e o teste de 16/11 bateu com o Gerenciador. Falta só acompanhar o primeiro envio de verdade, segunda 23/11 às 19h: o rascunho chega no WhatsApp do Fagner para aprovar. A Silvia fica fora até a conta dela ser conectada; a Adriele só entra nos relatórios quando a conta tiver forma de pagamento e gastar.',
  },
  {
    title: 'DALU / Trinks: ativar a integração',
    detail: 'Falta: configurar INTEGRATIONS_ENC_KEY no Railway antes do deploy, colar o token no card "Integração Trinks", a DALU aprovar os serviços (as durações na Trinks estão diferentes das do CRM, ex.: fita adesiva 60 min lá e 150 min aqui, e "aplicação de 4 telas" está com 0 min), ajustar o prompt dela, testar uma conversa com o número de teste e só então ligar "A IA pode agendar sozinha". Os 2 agendamentos futuros da agenda do CRM precisam ser lançados na Trinks.',
  },
  {
    title: 'Paraíso Dos Fios: subir vídeos de cachos personalizados, leves ondulações e loiro',
    detail: 'Esses cabelos estão na tabela de preços mas não têm vídeo no catálogo. Enquanto não tiverem, a IA oferece a avaliação por vídeo chamada no lugar do vídeo.',
  },
  {
    title: 'Studio Simone: confirmar 3 valores que não vieram na lista nova',
    detail: 'Ponto Micro Screem (é o mesmo que Ponto americano?), Nanocápsulas franja e laterais R$ 350 / só franja R$ 80, e a confecção pra cliente de fora (Tela Slim R$ 450, entrada de 50%). Continuam no prompt com os valores antigos até ela confirmar.',
  },
  {
    title: 'Botão "Novo lead" grava o telefone sem o 55',
    detail: 'Hoje 142 leads cadastrados à mão estão sem o 55 (ex.: 84999998888) e não batem com o número que o WhatsApp manda — quando a pessoa escreve, vira outro lead com a IA ligada. Corrigir usando o mesmo formato da importação de clientes.',
  },
  {
    title: 'DALU: dados para o cliente confirmar (retirados do prompt em 22/10/2026)',
    detail: 'O prompt novo foi aplicado sem mexer nos itens "confirmar". Enviar à DALU: (1) a tabela de "revenda" do brasileiro do Sul vale para a cliente final? Se for diferente, qual o varejo; (2) R$ 420 para manutenção de 4 telas e R$ 450 em mechas topo/contorno estão certos?; (3) vídeos reais de cada técnica, cabelo e serviço (hoje 0 mídias); (4) fichas técnicas de nanopele, ponto americano e nó italiano (funcionamento, indicação, cuidados, intervalo de manutenção); (5) fita R$ 900: até quantas gramas vale e como se relaciona com os avulsos (R$ 6/g + R$ 350); (6) preço de aplicação isolada de tela, se vende; (7) preparo inicial de queratina, nó italiano, Mermaid, nanopele e ponto americano; (8) nó italiano: aplicação nova acima de 200 g; (9) progressiva no cabelo todo, luzes no mega e demais valores ausentes (tic-tac, maquiagem); (10) Pix/link oficial, taxas de parcelamento, como validar pagamento e política do sinal de R$ 50; (11) entrega/frete, estoque consultável, quem da equipe assume a transferência e o ponto de referência; (12) a agenda e a tabela de datas reais. Além disso: passar os preços dos cabelos para a Tabela de preços (hoje a IA calcula de cabeça, direto do prompt).',
  },
  {
    title: 'Simone: aplicar o prompt novo (gramas) logo depois do deploy e conversar com ela',
    detail: 'O prompt ajustado está pronto (com backup do atual) e só deve ser aplicado depois que o backend novo estiver no ar — com o backend antigo a IA diria "200g fica R$ 550". Na reunião confirmar: valores são a cada 100 g em todos os cabelos? A IA dá o total ou só o valor de 100 g? Faltam preços: Indiano cacho permanentado 60 cm, loiros, Vietnamita loiro, peruano. Confecção/colocação ainda são texto do prompt (a IA não multiplica nem soma, a equipe fecha o total).',
  },
  {
    title: 'Mídias dos clientes no R2: definir por quanto tempo ficam guardadas',
    detail: 'Fotos, vídeos e documentos que o cliente manda ficam em links públicos do R2, sem prazo de expiração. Definir tempo de retenção (ex.: apagar após X dias) e se os links passam a ser assinados/privados.',
  },
  {
    title: 'Backend fora do Railway: subir no Render, trocar o DNS e rotacionar as chaves',
    detail: 'O Railway pausou os deploys (incidente de segurança). Plano: serviço Starter no Render (Virginia, Docker, pasta fisio-secretary/backend, QUEUE_ENGINE=legacy-cron), testar com o modo teste da IA, trocar o DNS do api.converthair.com.br e desligar o Railway. Depois, trocar as chaves que o Railway pode ter exposto: senha do banco, Stripe, Efí, UAZAPI_ADMIN_TOKEN, chaves de IA, R2 e JWT_SECRET. INTERNAL_API_TOKEN e FORM_WEBHOOK_SECRET precisam ser trocados também no convertHairCRM. Enquanto isso, DALU (35s/2 bolhas/foto), modo teste e mídia no CRM seguem sem deploy.',
  },
  {
    title: 'CRM: mídia enviada do celular da DALU (fora do sistema) não aparece no card',
    detail: 'Hoje só o texto que a recepção manda pelo próprio WhatsApp é salvo no card. Foto, vídeo e documento enviados do celular ainda não são guardados.',
  },
  { title: 'DALU: falta a tabela de cabelos e as fotos', detail: 'Sem isso a IA não consegue fechar a venda online, que é o que a Luísa quer: só tem a referência "até o ombro R$1.200 a R$1.500". Pedir pra ela: linhas (brasileiro/importado), comprimentos, valor por 100g ou por peça, e fotos dos cabelos com o valor na legenda. Dá pra usar a Tabela de preços por tamanho, como na Simone.' },
  { title: 'Formulário de onboarding: botão "Enviar para Mídia" nos anexos', detail: 'No Admin → Onboarding, ao lado de cada anexo da pergunta de fotos/vídeos, um botão que pede o nome, converte vídeo (.mov) para MP4 H.264 leve, reduz foto e cadastra na Mídia do cliente. Precisa de ffmpeg no servidor (hoje o backend não tem) e conversão em segundo plano para vídeo grande. Não colocar no formulário público nem automatizar no envio. Decidido adiar (20/10/2026); a Mult Festa foi importada na mão.' },
  { title: 'Fabiana: reconectar o WhatsApp e acompanhar as primeiras conversas', detail: 'O número está desconectado desde 10/10 (09:36). Ela precisa ler o QR code de novo. Depois, conferir nas primeiras conversas se a IA só manda a tabela e passa pra ela o que não sabe, e se a Fabiana aprova o novo jeito.' },
  { title: 'Heline: confirmar preços e dados que faltam', detail: 'O formulário e as tabelas que ela mandou não batem: castanho R$800 x R$900, "Loiro do Sul" R$2.000 só no formulário, "Cabelo do Sul" castanho R$1.500 só na tabela. Ficou a tabela mais recente (12/10). Falta: horário da loja, valor do frete, garantia, valor da fita adesiva. Depois, conectar o número e testar.' },
  { title: 'Bolhas: testar com o Tiago e decidir os próximos clientes', detail: 'Ligar a opção no painel do Tiago Adan, conversar pelo WhatsApp dele e conferir tamanho das bolhas e o "digitando…". Ainda não vale pros clientes no multi-agente.' },
  { title: 'Tabela de preços: testar com o Alex em produção', detail: 'Abrir a tela logado como S&A, conferir que os produtos atuais carregaram, mudar um preço e mandar uma mensagem de teste pra ver a IA cotando o valor novo. Lembrar ele de atualizar também a legenda dos vídeos que mostram preço.' },
  { title: 'Arquivar clientes: rodar a migration e testar em produção', detail: 'Falta rodar npm run migration:run (cria a coluna archived_at em whatsapp_config) antes do deploy. Depois, arquivar um cliente de teste e conferir que a tarja de PIX some e nenhum aviso sai.' },
  { title: 'Claudia Ribeiro: preencher o número de aviso em Configurações', detail: 'Sem o número no card "Notificação de agendamento", os avisos de agendamento e de intenção de compra ficam ligados mas não chegam em ninguém.' },
  { title: 'Ativar o recebimento de mensagem de grupo na instância de onboarding', detail: 'O código do "Relatórios de Grupos" está pronto e testado, mas a instância uazapi que cria os grupos ainda precisa ser reconfigurada manualmente (1x) pra mandar mensagem de grupo pro webhook novo — sem isso, nada é capturado ainda em produção.' },
  { title: 'Provisionar Redis em produção + ligar as filas (BullMQ)', detail: 'Código já deployado, mas QUEUE_ENGINE=legacy-cron em prod por falta de Redis no Railway.' },
  { title: 'Webhook Efí Bank com mTLS', detail: 'Substituiria o polling de PIX por confirmação instantânea — precisa de proxy mTLS de entrada (Nginx/Caddy ou Cloudflare) na frente do Railway.' },
  { title: 'Notificações WhatsApp ao vendedor', detail: 'Campo notificationPhone já existe; falta disparar quando stage muda pra lead_quente/agendado/shouldIgnore=true.' },
  { title: 'Lembrete de consulta 1 dia antes (Sofia)', detail: 'Cron diário buscando leads com consulta amanhã, perguntando "sim/não".' },
  { title: 'Follow-up automático por cadência (sem gatilho manual)', detail: 'Base em backend/src/followup/ já pronta — falta o gatilho automático por inatividade.' },
  { title: 'Meta CAPI (Andromeda)', detail: 'Extrair ctwaClid do webhook e enviar evento Lead quando stage=lead_quente.' },
  { title: 'UI de troca de senha pro cliente', detail: 'Endpoint /auth/change-password já existe; falta o formulário em Configurações.' },
  { title: 'Fechar brecha residual do motor de preço (S&A)', detail: 'A IA ainda pode mencionar de forma livre um valor de acréscimo (ex: "no cartão fica +R$75") fora do placeholder — observado correto até agora, mas não é garantido pelo motor. Reforçar prompt se acontecer de novo.' },
  { title: 'Guard-rail de mídia ausente (Niltoncabelos)', detail: 'IA disse "não tenho" pra item sem vídeo mas existente na loja — fix de prompt aplicado; guard-rail em código só se voltar a acontecer.' },
]

const BUGS = [
  {
    title: 'Grupos: alerta de risco para mensagem da própria equipe',
    detail: 'Mensagens suas nos grupos (ex.: "Venceu ontem") viravam alerta de risco no seu WhatsApp.',
    status: 'corrigido',
  },
  {
    title: 'DALU: IA agradecia foto que não tinha chegado',
    detail: 'Em 06/12 a IA disse "Recebi sua foto" 34 minutos antes de a cliente mandar a foto. Houve outros casos em 22/10, 14/11 e 27/11.',
    status: 'corrigido',
  },
  {
    title: 'Grupos de projeto: áudios gravados sem transcrição',
    detail: 'Na tabela de mensagens dos grupos aparecia "[áudio sem transcrição]" ou "[áudio — falha na transcrição]" no lugar do que foi falado.',
    status: 'corrigido',
  },
  {
    title: 'Paraíso Dos Fios: IA prometia vídeo que não existia no catálogo',
    date: '04/11/2026',
    detail: 'Em Monitoramento apareciam vários "não encontrada" (cachos personalizados, leves ondulações, loiro, vietnamita ondulado): a IA oferecia vídeo de cabelos sem vídeo cadastrado ou encurtava o nome da mídia, e a cliente não recebia nada.',
    status: 'corrigido',
  },
  {
    title: 'Follow-ups do mesmo cliente saindo em rajada pela fila',
    date: '26/10/2026',
    detail: 'Com vários follow-ups prontos ao mesmo tempo, a fila enviava até 5 de uma vez para o mesmo número de WhatsApp, ignorando o intervalo de 3 min — risco de bloqueio.',
    status: 'corrigido',
  },
  {
    title: 'Áudios chegando em branco pra IA desde 07/10 (todos os clientes)',
    date: '09/10/2026',
    detail: 'Conta da OpenAI sem crédito: a transcrição voltava vazia sem erro e a IA respondia qualquer coisa. Ex: lead da conta Tiago perguntou por áudio se tinha foto de cabelo castanho e a IA remarcou o agendamento dela.',
    status: 'corrigido',
  },
  {
    title: 'Claudia Ribeiro: IA pedia foto que o sistema nunca lia (loop de "não consigo ver imagens")',
    date: '23/09/2026',
    detail: 'O prompt mandava pedir foto pra avaliação, mas o reconhecimento de imagem não está habilitado pra essa conta: o sistema respondia um texto fixo sem nem passar a mensagem pra IA, que então pedia a foto de novo. 79 respostas fixas em 60 conversas, 13 conversas com repetição. 6 conversas terminaram exatamente nessa mensagem.',
    status: 'corrigido',
  },
  {
    title: 'Paraíso Dos Fios: pagamento de R$1.500 aparecia como R$390 no financeiro',
    date: '15/09/2026',
    detail: 'A confirmação de pagamento usava um valor padrão fixo (R$390) em vez do valor real do PIX que a cliente pagou. Corrigido no código pra sempre usar o valor real pago, e ajustado o registro histórico dela.',
    status: 'corrigido',
  },
  {
    title: 'Claudia Ribeiro: manutenção respondia "modelo não encontrado" em vez do preço',
    date: '15/09/2026',
    detail: 'Achado através do Relatórios de Grupos (a cliente reclamou no grupo de suporte). O prompt mandava enviar uma mídia "manutenção" que não existe no catálogo — a IA calculava o preço certo mas a resposta era descartada e trocada pela mensagem genérica de mídia não encontrada. Pelo menos 9 leads diferentes afetados desde 10/09. Corrigido removendo o pedido de mídia do prompt de manutenção — fluxo passa a ser só texto.',
    status: 'corrigido',
  },
  {
    title: 'IA podia vazar "action=send_media" como texto visível pra cliente',
    date: '14/09/2026',
    detail: 'Descoberto ao testar o recurso de bolhas (quebrar resposta longa em várias mensagens) na Claudia Ribeiro: em ~1 de cada 8 respostas, a IA escrevia o nome de um campo interno do sistema dentro do texto que a cliente leria no WhatsApp. Corrigido em duas camadas: o prompt agora deixa explícito que esses campos nunca vão no texto, e o código passou a filtrar e descartar automaticamente qualquer bolha que vaze isso antes de enviar — vale pra qualquer cliente que use o recurso de bolhas, não só a Claudia.',
    status: 'corrigido',
  },
  {
    title: 'Niltoncabelos: IA mandava foto errada e inventava preço no Vietnamita Moreno Iluminado',
    date: '12/09/2026',
    detail: 'Cliente pedia "Moreno Iluminado" e recebia a foto do "Super Draw escuro" (nome da mídia misturava os dois produtos no cadastro — Nilton corrigiu). Cliente pedia "Moreno Iluminado liso" e a IA cotava o preço do Select por engano, porque esse item só existe em ondulado e a IA não sabia dizer isso. Corrigido: mídia renomeada e prompt com regra explícita pra avisar quando o pedido não existe, em vez de chutar valor de outro produto.',
    status: 'corrigido',
  },
  {
    title: 'Telma (Marcele Blz Hair): IA dizia "vídeo não encontrado" mesmo o vídeo existindo',
    date: '07/09/2026',
    detail: 'Vários leads no mesmo dia (07/09) receberam "ainda não encontrei esse modelo no catálogo" — a IA estava gerando o nome do vídeo no formato "video-cacheado-60cm" (com hífen, copiando um exemplo do prompt) em vez do nome real "VIDEO CACHEADO 60CM". Corrigido o prompt e adicionada uma segunda camada de proteção na busca (ignora hífen/espaço na comparação).',
    status: 'corrigido',
  },
  {
    title: 'Vídeos da Telma (Marcele Blz Hair) não abriam no WhatsApp do cliente',
    date: '04/09/2026',
    detail: 'Vídeos 4K de 17-31MB do catálogo dela chegavam a ser aceitos pela uazapi (status 200) mas não tocavam no celular do cliente — reportado por pelo menos 3 leads no mesmo dia. Causa: filmagem em 4K vertical sem nenhuma compressão. Catálogo recomprimido pra 1080p (3,5-7,8MB cada).',
    status: 'corrigido',
  },
  {
    title: 'Cliente que assinou hoje aparecia com "vence hoje" na tela de Clientes',
    date: '04/09/2026',
    detail: 'O sistema calculava o vencimento como "próxima vez que o dia-do-mês bater com o dia de hoje" — e no dia da assinatura esse dia É hoje, então todo mundo que assinava aparecia precisando renovar imediatamente, mesmo tendo acabado de pagar (afetou os clientes do lançamento de 03/09: Pamylys, Kemily, Lucileia, Adélia, Elizangela). Agora o sistema grava a data real do próximo vencimento (1 mês a partir do pagamento) em vez de recalcular pelo dia do mês — os 5 já foram corrigidos manualmente, e novas assinaturas já nascem certas.',
    status: 'corrigido',
  },
  {
    title: 'Pagamento por cartão não aparecia em Cobranças (Lucileia Santos)',
    detail: 'Assinatura por cartão sempre funcionou (conta era criada e ativada certinho), mas só o PIX registrava um evento na aba "Cobranças" — cartão nunca gerava esse registro, dando a impressão de que o pagamento tinha sumido. Lucileia (lucileiareis@hotmail.com) comprou no lançamento de hoje e não aparecia lá; registro dela adicionado manualmente e o cadastro corrigido pra próximos pagamentos por cartão aparecerem sozinhos.',
    status: 'corrigido',
  },
  {
    title: 'Redeploy não pegava a variável de preço nova (checkout continuava com valor antigo)',
    detail: 'Rodar o restart do serviço em produção não estava de fato reiniciando o processo — o preço antigo (R$310) continuava aparecendo mesmo depois de trocar o valor e reiniciar. Precisou repetir o restart pra sair um deployment novo de verdade.',
    status: 'corrigido',
  },
  {
    title: 'Módulo dinâmico ativo mas sem tela de edição em produção (Joelma)',
    detail: 'Admin editava o prompt "Lindona (Mega Hair)" em Configurações, mas esse campo é ignorado quando prompt_engine=dynamic_modules — dava impressão de "não salvar". Card de módulos e menu ficavam ocultos em produção.',
    status: 'corrigido',
  },
  {
    title: 'Vídeo grande falha silenciosa no envio (Telma/Marcele Blz Hair)',
    detail: 'sendMediaByUrl engolia erro da uazapi sem lançar exceção — vídeo de 21MB era registrado como "enviado" no banco mesmo sem tocar no celular da cliente.',
    status: 'corrigido',
  },
  {
    title: 'Notificação de agendamento disparava mesmo com handoff só por intenção de compra (S&A)',
    detail: 'notifyAppointmentScheduled() ignorava o switch schedulingHandoffEnabled — cliente recebia aviso de "novo agendamento" toda vez que a IA auto-agendava.',
    status: 'corrigido',
  },
  {
    title: 'Preço emprestado de outro produto (S&A Cabelos Naturais)',
    detail: 'Pelo menos 2 leads no mesmo dia (25-26/08) receberam preço de um cabelo diferente do que estava sendo anunciado no vídeo — chegou a acontecer da IA dizer que o preço do próprio anúncio "não corresponde" quando a cliente contestou.',
    status: 'corrigido',
  },
  {
    title: 'Erro aritmético da IA em cotações de gramatura (S&A Cabelos Naturais)',
    detail: 'Multiplicação/soma de preço×gramas, tela, cartão e desconto saindo errada em ~20% dos casos medidos (ex: 389,90×1,5 = 583,35 em vez de 584,85).',
    status: 'corrigido',
  },
  {
    title: 'Follow-up agendado não disparava (raia "qualificado")',
    detail: 'Checkbox por etapa em Alertas estava desmarcado mesmo com o toggle geral ligado — o disparo dependia dos dois.',
    status: 'corrigido',
  },
  {
    title: 'Créditos da OpenAI esgotados (convertHairCRM / convertHairCrmMarcel)',
    detail: 'Chat ao vivo e follow-up pararam de responder por falta de crédito na conta OpenAI — cliente adicionou crédito, confirmado funcionando nos dois projetos.',
    status: 'corrigido',
  },
]

function Section({ icon: Icon, iconClass, title, count, children }) {
  return (
    <section className="mb-8">
      <div className="flex items-center gap-2 mb-3">
        <Icon className={`w-5 h-5 ${iconClass}`} />
        <h2 className="text-base font-semibold text-gray-800">{title}</h2>
        <span className="text-xs text-gray-400 font-medium">({count})</span>
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  )
}

export default function AdminChangelogPage() {
  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="mb-6">
        <h1 className="text-xl font-bold text-gray-900">Status do projeto</h1>
        <p className="text-sm text-gray-500 mt-1">Resumo curado — implementações feitas, pendências e bugs encontrados. Atualizado manualmente.</p>
      </div>

      <Section icon={CheckCircle2} iconClass="text-emerald-600" title="Implementado" count={DONE.length}>
        {DONE.map((item, i) => (
          <div key={i} className="bg-white border border-gray-100 rounded-lg p-4">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-sm font-semibold text-gray-800">{item.title}</h3>
              <span className="text-xs text-gray-400 whitespace-nowrap">{item.date}</span>
            </div>
            <p className="text-sm text-gray-500 mt-1">{item.detail}</p>
          </div>
        ))}
      </Section>

      <Section icon={Clock} iconClass="text-amber-600" title="Pendente" count={PENDING.length}>
        {PENDING.map((item, i) => (
          <div key={i} className="bg-white border border-gray-100 rounded-lg p-4">
            <h3 className="text-sm font-semibold text-gray-800">{item.title}</h3>
            <p className="text-sm text-gray-500 mt-1">{item.detail}</p>
          </div>
        ))}
      </Section>

      <Section icon={Bug} iconClass="text-red-600" title="Bugs encontrados" count={BUGS.length}>
        {BUGS.map((item, i) => (
          <div key={i} className="bg-white border border-gray-100 rounded-lg p-4">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-sm font-semibold text-gray-800">{item.title}</h3>
              <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-emerald-100 text-emerald-700 whitespace-nowrap">
                {item.status}
              </span>
            </div>
            <p className="text-sm text-gray-500 mt-1">{item.detail}</p>
          </div>
        ))}
      </Section>
    </div>
  )
}

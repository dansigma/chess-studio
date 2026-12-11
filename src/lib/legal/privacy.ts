// SIG-1057: Privacy Policy text (LGPD, Lei 13.709/2018).
// Every statement here must stay accurate to what the code does; update together with the code.
import { LEGAL_COMPANY as P, type LegalText } from "./config";

export const PRIVACY_PT: LegalText = {
  lang: "pt-BR",
  title: "Política de Privacidade",
  updated: `Última atualização: ${P.privacyDate}`,
  intro: [
    "Esta Política explica como o Xadrez Digital (o “Serviço”) trata dados pessoais, em conformidade com a Lei Geral de Proteção de Dados (Lei nº 13.709/2018 – LGPD). Escrevemos em linguagem simples e descrevemos apenas o que o Serviço realmente faz.",
    "Você pode usar a análise de partidas como visitante, sem criar conta. Neste caso, seus dados ficam apenas no seu dispositivo (veja a seção “Cookies e armazenamento no dispositivo”).",
  ],
  sections: [
    {
      id: "controlador",
      title: "1. Controlador e contato",
      paragraphs: [
        `O controlador dos dados pessoais é ${P.company}, que utiliza o nome fantasia ${P.tradeName}, inscrita no CNPJ sob o nº ${P.cnpj}, com sede em ${P.address}.`,
        `Para dúvidas, solicitações sobre seus dados ou contato com o encarregado pelo tratamento de dados (DPO): ${P.contact}.`,
      ],
    },
    {
      id: "dados",
      title: "2. Dados que coletamos",
      paragraphs: ["Coletamos apenas os dados necessários para oferecer o Serviço:"],
      items: [
        "Dados de conta: e-mail e senha (armazenada somente como hash pelo provedor de autenticação, nunca em texto puro). Se você entrar com o Google, recebemos do Google os dados básicos do perfil autorizados por você, como e-mail e identificador da conta; não recebemos sua senha do Google.",
        "Perfil e permissões: um registro por usuário com o identificador da conta, o e-mail e o papel (aluno ou administrador).",
        "Conteúdo que você cria: tabuleiros e análises, partidas e arquivos PGN importados, bases de partidas e pastas, anotações, e jogadores marcados como favoritos (nome de usuário e site de origem).",
        "Progresso e preferências: progresso em cursos, exercícios e repertórios; configurações do Serviço (tema, peças, profundidade da engine, layout e idioma do site).",
        "Atividade de estudo por lance: quando você conclui uma aula (Aprender, Treinar ou Revisar) com a conta ativa, registramos cada lance respondido — curso, linha, lance, modo, número de erros e data — para melhorar os cursos. Esses registros são apenas nossos (primeira parte), não são compartilhados com terceiros e são apagados com a sua conta.",
        "Comunidade dos cursos: o nome de exibição público que você escolher para comentários e ranking (nunca seu nome real, e-mail ou identificador interno), comentários que você publica nas linhas de um curso (públicos, visíveis aos alunos do curso, ou notas privadas que só você vê) e denúncias de comentários. Antes da publicação, os comentários públicos e o nome de exibição passam por moderação automática (veja a seção 4); notas privadas não são enviadas para essa verificação. Se você optar por entrar no ranking, seus pontos (lances aprendidos e revisados) também ficam visíveis sob esse nome de exibição.",
        "Pergunte ao Mestre: as perguntas que você envia sobre uma posição, a posição consultada e as respostas recebidas, salvas na sua conta como histórico de conversas, que você pode apagar. Ao fazer uma pergunta, também enviamos a posição, o histórico da conversa e o nível escolhido a um provedor de IA contratado (seção 4), sem o seu e-mail ou o identificador da sua conta.",
        "Dados técnicos: endereço IP e cabeçalhos da requisição, tratados pela infraestrutura de hospedagem e usados no limite de tentativas de login (rate limiting) e nos registros (logs) de operação e segurança. Não usamos o IP para criar perfil de comportamento.",
        "Uso agregado e eventos anônimos de produto: contagem agregada de visualizações de página e de origem (referenciador) pelo Cloudflare Web Analytics, sem cookies, e eventos anônimos de primeira parte sobre o uso do Serviço — por exemplo, a visualização da página inicial, o clique em um botão (identificado apenas pelo botão, nunca por você) e a primeira aula, análise ou puzzle neste navegador — gravados em nossa infraestrutura Cloudflare (Workers Analytics Engine). Cada evento registra também a página (caminho), o idioma do site, o domínio de origem (referenciador, sem o endereço completo) e o tipo de dispositivo (celular ou computador). Esses eventos não contêm seu e-mail, identificador de conta, endereço IP ou texto livre (o IP da requisição é usado apenas no limite de requisições contra abuso, como nos dados técnicos acima, e não é gravado no evento); o navegador guarda apenas, em localStorage, a marca de que um evento de “primeira vez” já foi enviado.",
        "Termos pesquisados: quando você busca um jogador ou consulta aberturas, o nome de usuário buscado ou a posição consultada é enviado pelo nosso servidor a serviços de terceiros (veja a seção 4). Não enviamos seu e-mail ou identificador de conta a eles.",
        "Índice de jogadores online: mantemos um índice com dados dos perfis públicos do Chess.com e do Lichess — nome de usuário, nome real, título, país, última vez online, vínculo com o perfil da FIDE (quando houver) e nomes de usuário antigos — incluindo de pessoas que não têm conta no Serviço, para que seja possível encontrar as contas online de um jogador pelo nome real (veja a seção 3).",
      ],
      after: [
        "Não coletamos dados pessoais sensíveis (art. 5º, II, da LGPD) de forma intencional. Evite incluir dados sensíveis em anotações ou arquivos que você salvar na sua conta.",
      ],
    },
    {
      id: "finalidades",
      title: "3. Finalidades e bases legais (LGPD, art. 7º)",
      items: [
        "Criar e manter sua conta, autenticar você e sincronizar seu conteúdo entre dispositivos. Base legal: execução de contrato ou de procedimentos preliminares a pedido do titular (art. 7º, V).",
        "Salvar suas preferências, seu progresso e seu idioma. Base legal: execução de contrato (art. 7º, V).",
        "Enviar e-mails transacionais de autenticação (confirmação de cadastro e redefinição de senha). Base legal: execução de contrato (art. 7º, V).",
        "Proteger o Serviço contra abuso e tentativas de acesso indevido, incluindo limite de tentativas de login por IP e por e-mail. Base legal: legítimo interesse (art. 7º, IX).",
        "Medir o uso agregado do Serviço e o funil da página inicial (visualização → clique em botão → cadastro → primeira aula, análise ou puzzle), de forma agregada e sem cookies, para saber se as páginas funcionam e melhorá-las. Base legal: legítimo interesse (art. 7º, IX). Não criamos perfil individual nem usamos os eventos para publicidade.",
        "Cumprir obrigações legais ou regulatórias e exercer direitos em processos. Base legal: art. 7º, II e VI.",
        "Cursos publicados por autores: o progresso de aula do aluno é tratado para exibir seu andamento (execução de contrato).",
        "Comunidade dos cursos: exibir seus comentários públicos com seu nome de exibição aos alunos do curso, permitir denúncias e a moderação por administradores (execução de contrato e legítimo interesse, art. 7º, V e IX). Erros por lance são somados de forma anônima entre os alunos e só aparecem quando pelo menos 3 alunos erraram o mesmo lance; nunca mostramos quem errou. O ranking é opcional: só entra quem escolhe participar (consentimento, art. 7º, I), sob seu nome de exibição público, e pode sair a qualquer momento, o que remove sua participação e seus pontos do ranking.",
        "Atividade de estudo por lance: registramos cada lance respondido nas aulas (curso, linha, lance, modo, erros e data) para medir o aproveitamento dos cursos e melhorá-los, e para mostrar aos administradores quem treinou e voltou a revisar. Base legal: legítimo interesse (art. 7º, IX).",
        "Painel administrativo de cursos: administradores do Serviço consultam, em área restrita, dados agregados e por aluno (nome, e-mail, datas de abertura e atividade, progresso e compras do curso) para acompanhar o uso e a receita dos cursos (legítimo interesse, art. 7º, IX).",
        "Pergunte ao Mestre: responder às suas perguntas sobre a posição consultada e manter o histórico das conversas na sua conta, para você revisitar e apagar quando quiser. Base legal: execução de contrato ou de procedimentos preliminares a pedido do titular (art. 7º, V).",
        "Moderação automática da comunidade: verificar comentários públicos de cursos e nomes de exibição públicos antes da publicação quanto a spam e conteúdo ofensivo, antes de qualquer análise por administradores. Base legal: legítimo interesse (art. 7º, IX). Notas privadas não são enviadas para essa verificação.",
        "Índice de jogadores online: encontrar as contas do Chess.com e do Lichess de um jogador pelo nome real, a partir de dados de perfis públicos. Base legal: legítimo interesse (art. 7º, IX) sobre dados que o próprio titular tornou manifestamente públicos (art. 7º, § 4º).",
      ],
      after: [
        `O índice de jogadores online guarda nome de usuário, nome real, título, país, última vez online, o vínculo com a FIDE quando houver e nomes de usuário antigos, retirados dos perfis públicos. Um nome de usuário antigo só aparece quando a busca corresponde exatamente a ele. Se você é a pessoa desse perfil e não quer aparecer no índice, envie um pedido de remoção para ${P.contact} informando a conta: removeremos seus dados do índice e sua conta não voltará a ser incluída.`,
        "Se no futuro usarmos seus dados para outra finalidade, atualizaremos esta Política e, quando necessário, pediremos seu consentimento (art. 7º, I).",
      ],
    },
    {
      id: "compartilhamento",
      title: "4. Com quem compartilhamos (operadores e terceiros)",
      paragraphs: ["Não vendemos seus dados pessoais. Usamos prestadores que tratam dados em nosso nome ou que você aciona ao usar o Serviço:"],
      items: [
        "Supabase: banco de dados e autenticação (armazena sua conta e o conteúdo salvo na conta).",
        `Cloudflare: hospedagem e rede de entrega (Workers/CDN), armazenamento de arquivos da engine de análise (R2) e limite de requisições. Recebe seu IP ao processar o tráfego. Também processa, sem cookies, as contagens agregadas de visualizações de página do Cloudflare Web Analytics e os eventos anônimos de produto descritos na seção 2, armazenados no Workers Analytics Engine. As mensagens enviadas para ${P.contact} também são roteadas pelo Cloudflare Email Routing.`,
        "Google: somente se você escolher “Continuar com o Google”; o login é feito na página do Google, sujeita à política de privacidade do Google.",
        "Resend: envio dos e-mails transacionais de autenticação (confirmação de cadastro e redefinição de senha), que o Supabase Auth envia por meio do Resend. O Resend recebe o endereço do destinatário e a mensagem, incluindo o link de confirmação ou de redefinição.",
        "Pergunte ao Mestre — provedor de IA contratado: recebe sua pergunta, a posição consultada (em notação FEN, com um conjunto de informações sobre a posição), o histórico da conversa e o nível escolhido, identificados apenas pelo código da conversa (um identificador aleatório), sem seu e-mail ou identificador de conta, para gerar a resposta.",
        "OpenRouter: moderação automática de conteúdo. Recebe o texto de comentários públicos dos cursos e o nome de exibição público, antes da publicação, para verificar spam, conteúdo ofensivo e propaganda. As solicitações são feitas apenas a endpoints sem retenção de dados (zero data retention). Notas privadas não são enviadas, e ele não recebe seu e-mail ou identificador de conta.",
        "Lichess, Chess.com e FIDE: consultados pelo nosso servidor para busca de jogadores, partidas e abertura (explorador). Recebem apenas o termo pesquisado (por exemplo, um nome de usuário) ou a posição consultada, além do IP do nosso servidor.",
        "Vídeos de aulas incorporados (YouTube em modo de privacidade aprimorada e Vimeo) e imagens das peças do tabuleiro (cdn.jsdelivr.net): quando você abre uma aula com vídeo ou exporta o tabuleiro, seu navegador se conecta diretamente a esses serviços, que recebem seu IP.",
      ],
      after: [
        "Também podemos compartilhar dados por determinação legal ou de autoridade competente, ou, de forma agregada e sem identificar você, para fins estatísticos.",
        "Não usamos cookies ou ferramentas de publicidade ou de rastreamento para publicidade. A medição de audiência é agregada e sem cookies (Cloudflare Web Analytics) e os eventos de produto são anônimos e de primeira parte (seção 2).",
      ],
    },
    {
      id: "transferencia",
      title: "5. Transferência internacional (LGPD, art. 33)",
      paragraphs: [
        "Nossos prestadores (por exemplo Supabase, Cloudflare, Google, Resend e OpenRouter) e o provedor de IA contratado do Pergunte ao Mestre podem tratar dados em servidores fora do Brasil. Nesses casos, a transferência ocorre com base nas hipóteses do art. 33 da LGPD, como a execução de contrato e cláusulas contratuais com os prestadores. Mais detalhes podem ser solicitados pelo contato indicado na seção 1.",
      ],
    },
    {
      id: "retencao",
      title: "6. Por quanto tempo guardamos os dados",
      paragraphs: [
        "Mantemos os dados da conta e o conteúdo salvo enquanto a conta existir. Ao excluir a conta, o conteúdo associado (tabuleiros, partidas, pastas, favoritos, progresso, atividade de estudo, conversas do Pergunte ao Mestre e configurações) é apagado do banco de dados, salvo o que precisarmos guardar para cumprir obrigação legal ou defender direitos. Cursos que você tenha publicado como autor podem continuar disponíveis aos alunos, sem vínculo com a sua conta. Registros técnicos (logs) são mantidos pelo período necessário à segurança e operação, conforme as configurações dos prestadores de infraestrutura.",
        "As conversas do Pergunte ao Mestre são mantidas apenas até você apagá-las ou excluir sua conta, quando são apagadas junto com ela. Os comentários públicos e o resultado da moderação automática ficam guardados com o comentário e são apagados quando a conta do autor é excluída, salvo o que precisarmos guardar para obrigação legal ou defesa de direitos. Os dados do índice de jogadores online são mantidos no índice e removidos quando a pessoa pede a remoção pelo contato da seção 1.",
      ],
    },
    {
      id: "seguranca",
      title: "7. Segurança",
      paragraphs: [
        "Adotamos medidas técnicas e organizacionais razoáveis: conexão criptografada (HTTPS), senhas armazenadas apenas como hash, controle de acesso por linha no banco de dados para que cada usuário acesse somente os próprios dados, cabeçalhos de segurança, política de segurança de conteúdo e limite de tentativas de login. Nenhum sistema é totalmente seguro; em caso de incidente que possa causar risco ou dano relevante, comunicaremos você e a Autoridade Nacional de Proteção de Dados (ANPD) conforme a LGPD.",
      ],
    },
    {
      id: "direitos",
      title: "8. Seus direitos (LGPD, art. 18)",
      paragraphs: ["Você pode, a qualquer momento e mediante requisição:"],
      items: [
        "confirmar a existência de tratamento e acessar seus dados;",
        "corrigir dados incompletos, inexatos ou desatualizados;",
        "solicitar anonimização, bloqueio ou eliminação de dados desnecessários, excessivos ou tratados em desconformidade;",
        "solicitar a portabilidade dos dados;",
        "solicitar a eliminação dos dados tratados com base em consentimento;",
        "obter informação sobre com quem compartilhamos seus dados;",
        "ser informado sobre a possibilidade de não consentir e suas consequências, e revogar o consentimento;",
        "peticionar à ANPD.",
      ],
      after: [
        `Para exercer seus direitos, incluindo a exclusão da conta e dos dados associados, envie uma mensagem para ${P.contact} a partir do e-mail cadastrado. Podemos pedir informações para confirmar sua identidade. Responderemos no prazo previsto em lei.`,
      ],
    },
    {
      id: "cookies",
      title: "9. Cookies e armazenamento no dispositivo",
      paragraphs: ["O Serviço usa armazenamento essencial ao funcionamento e, para a medição anônima descrita na seção 2, uma única marca local:"],
      items: [
        "Cookies de sessão de autenticação (Supabase), necessários para mantê-lo conectado.",
        "localStorage do navegador: configurações (incluindo idioma do site), layout dos painéis, arquivos e partidas do modo visitante, favoritos e cache de progresso de cursos e repertórios.",
        "IndexedDB do navegador: cache local das revisões de partidas.",
        "localStorage do navegador (medição anônima): apenas a marca de que um evento anônimo de “primeira vez” (primeira aula, análise ou puzzle) já foi enviado neste navegador; nenhum identificador é guardado.",
      ],
      after: [
        "Esses dados ficam no seu dispositivo e podem ser apagados nas configurações do navegador (isso pode remover seus dados de visitante). Não usamos cookies de publicidade nem de análise: o Cloudflare Web Analytics e os eventos anônimos de produto da seção 2 funcionam sem cookies e não identificam você.",
      ],
    },
    {
      id: "criancas",
      title: "10. Crianças e adolescentes (LGPD, art. 14)",
      paragraphs: [
        "O tratamento de dados de crianças e adolescentes deve ser feito em seu melhor interesse. Menores de 18 anos devem usar o Serviço com ciência e autorização de um responsável legal; para crianças (até 12 anos incompletos), o cadastro depende de consentimento específico e em destaque de ao menos um dos pais ou responsável. Se você é responsável e acredita que um menor se cadastrou sem autorização, entre em contato para que possamos excluir os dados.",
      ],
    },
    {
      id: "alteracoes",
      title: "11. Alterações desta Política",
      paragraphs: [
        "Podemos atualizar esta Política. A data de “Última atualização” no topo indica a versão vigente. Em mudanças relevantes, avisaremos de forma destacada no Serviço ou por e-mail.",
      ],
    },
  ],
};

export const PRIVACY_EN: LegalText = {
  lang: "en",
  title: "Privacy Policy (English version)",
  updated: `Last updated: ${P.privacyDateEn}`,
  intro: [
    "This is an English version of the Portuguese Privacy Policy above, provided for convenience. It explains how Xadrez Digital (the “Service”) processes personal data under the Brazilian General Data Protection Law (Law No. 13,709/2018, “LGPD”). If the two versions differ, the Portuguese version prevails.",
    "You can use game analysis as a guest without an account. In that case your data stays on your device only (see “Cookies and on-device storage”).",
  ],
  sections: [
    {
      id: "controller",
      title: "1. Controller and contact",
      paragraphs: [
        `The data controller is ${P.company}, trading as ${P.tradeName}, CNPJ ${P.cnpj}, headquartered at ${P.address}.`,
        `Questions, data requests or contact with the data protection officer (DPO): ${P.contact}.`,
      ],
    },
    {
      id: "data",
      title: "2. Data we collect",
      items: [
        "Account data: email and password (stored only as a hash by the authentication provider, never in plain text). If you sign in with Google, we receive basic profile data you authorize, such as your email and account identifier; we never receive your Google password.",
        "Profile and permissions: one record per user with the account identifier, email and role (student or admin).",
        "Content you create: boards and analyses, imported games and PGN files, game databases and folders, notes, and bookmarked players (username and source site).",
        "Progress and preferences: progress in courses, puzzles and repertoires; Service settings (theme, pieces, engine depth, layout and site language).",
        "Study activity per move: when you finish a lesson (Learn, Train or Review) while signed in, we record each answered move — course, line, move, mode, number of mistakes and date — to improve the courses. These records are first-party only, are not shared with third parties, and are deleted with your account.",
        "Course community: the public display name you choose for comments and the leaderboard (never your real name, email, or internal identifier), comments you post on a course line (public, visible to the course's students, or private notes only you can see), and reports of comments. Before publication, public comments and the display name go through automatic moderation (see section 4); private notes are not sent for that check. If you choose to join the leaderboard, your points (moves learned and reviewed) are also shown under that display name.",
        "Ask the Master: the questions you send about a position, the consulted position and the answers received, saved to your account as conversation history, which you can delete. When you ask a question, we also send the position, the conversation history and the chosen level to a contracted AI provider (section 4), without your email or account identifier.",
        "Technical data: IP address and request headers, handled by the hosting infrastructure and used for login rate limiting and for operational and security logs. We do not use IP addresses to build behavioral profiles.",
        "Aggregate usage and anonymous product events: aggregate page-view and referrer counts from Cloudflare Web Analytics, with no cookies, and first-party anonymous product events about use of the Service — for example, viewing the home page, clicking a button (identified only by the button, never by you), and the first lesson, analysis or puzzle in this browser — stored on our Cloudflare infrastructure (Workers Analytics Engine). Each event also records the page (path), the site language, the referring domain (not the full address) and the device type (mobile or desktop). These events contain no email, account identifier, IP address or free text (the request's IP address is used only for abuse rate limiting, as in the technical data above, and is not stored with the event); the browser stores only, in localStorage, a flag that a “first time” event was already sent.",
        "Search terms: when you search for a player or look up openings, the searched username or position is sent by our server to third-party services (section 4). We do not send your email or account identifier to them.",
        "Online players index: we keep an index of data from public Chess.com and Lichess profiles — username, real name, title, country, last online, FIDE profile link (when available) and former usernames — including people who do not have an account with the Service, so that a player's online accounts can be found by real name (see section 3).",
      ],
      after: [
        "We do not intentionally collect sensitive personal data (LGPD art. 5, II). Avoid including sensitive data in notes or files you save to your account.",
      ],
    },
    {
      id: "purposes",
      title: "3. Purposes and legal bases (LGPD art. 7)",
      items: [
        "Create and maintain your account, authenticate you and sync your content across devices. Legal basis: performance of a contract (art. 7, V).",
        "Save your preferences, progress and language. Legal basis: performance of a contract (art. 7, V).",
        "Send transactional authentication emails (sign-up confirmation and password reset). Legal basis: performance of a contract (art. 7, V).",
        "Protect the Service against abuse and unauthorized access, including login rate limiting by IP and email. Legal basis: legitimate interest (art. 7, IX).",
        "Measure aggregate Service usage and the home-page funnel (view → button click → sign-up → first lesson, analysis or puzzle), in aggregate and without cookies, to know whether the pages work and to improve them. Legal basis: legitimate interest (art. 7, IX). We build no individual profile and do not use the events for advertising.",
        "Comply with legal or regulatory obligations and exercise rights in proceedings. Legal basis: art. 7, II and VI.",
        "Courses published by authors: a student's lesson progress is processed to show their progress (performance of a contract).",
        "Course community: show your public comments with your display name to the course's students, allow reports and moderation by administrators (performance of a contract and legitimate interest, art. 7, V and IX). Mistakes per move are added up anonymously across students and shown only when at least 3 students missed the same move; we never show who. The leaderboard is optional: only students who choose to take part appear (consent, art. 7, I), under their public display name, and can leave at any time, which removes their entry and points from the ranking.",
        "Study activity per move: we record each answered move in lessons (course, line, move, mode, mistakes and date) to measure how well courses work and improve them, and to show administrators who trained and came back to review. Legal basis: legitimate interest (art. 7, IX).",
        "Course admin dashboard: Service administrators view, in a restricted area, aggregate and per-student data (name, e-mail, opening and activity dates, progress and course purchases) to monitor course usage and revenue (legitimate interest).",
        "Ask the Master: answer your questions about the consulted position and keep the conversation history in your account, so you can revisit and delete it when you want. Legal basis: performance of a contract or pre-contractual procedures at the data subject's request (art. 7, V).",
        "Automatic community moderation: check public course comments and public display names before publication for spam and offensive content, before any review by administrators. Legal basis: legitimate interest (art. 7, IX). Private notes are not sent for this check.",
        "Online players index: find a player's Chess.com and Lichess accounts by real name, from public profile data. Legal basis: legitimate interest (art. 7, IX) over data the person themselves made manifestly public (art. 7, § 4).",
      ],
      after: [
        `The online players index stores username, real name, title, country, last online, the FIDE link when there is one, and former usernames taken from public profiles. A former username is shown only when the search exactly matches that old username. If you are that person and do not want to appear in the index, email ${P.contact} asking for removal and identifying the account: we will remove your data from the index and your account will not be added back.`,
        "If we later use your data for another purpose, we will update this Policy and, where required, ask for your consent (art. 7, I).",
      ],
    },
    {
      id: "sharing",
      title: "4. Who we share data with (processors and third parties)",
      paragraphs: ["We do not sell personal data. We use providers that process data on our behalf, or that you trigger when using the Service:"],
      items: [
        "Supabase: database and authentication (stores your account and saved content).",
        `Cloudflare: hosting and delivery network (Workers/CDN), storage of analysis-engine files (R2) and request rate limiting. It receives your IP address when handling traffic. It also processes, without cookies, the aggregate page-view counts from Cloudflare Web Analytics and the anonymous product events described in section 2, stored in Workers Analytics Engine. Messages sent to ${P.contact} are also routed by Cloudflare Email Routing.`,
        "Google: only if you choose “Continue with Google”; sign-in happens on Google's page, under Google's privacy policy.",
        "Resend: delivery of transactional authentication emails (sign-up confirmation and password reset), which Supabase Auth sends through Resend. Resend receives the recipient address and the message, including the confirmation or reset link.",
        "Ask the Master — contracted AI provider: receives your question, the consulted position (in FEN notation, with a pack of information about the position), the conversation history and the chosen level, identified only by the conversation code (a random identifier), without your email or account identifier, to generate the answer.",
        "OpenRouter: automatic content moderation. It receives the text of public course comments and the public display name, before publication, to check for spam, offensive content and advertising. Requests are made only to endpoints with zero data retention. Private notes are not sent, and it does not receive your email or account identifier.",
        "Lichess, Chess.com and FIDE: queried by our server for player, game and opening explorer lookups. They receive only the searched term (for example a username) or the position, plus our server's IP address.",
        "Embedded lesson videos (YouTube in privacy-enhanced mode and Vimeo) and board piece images (cdn.jsdelivr.net): when you open a lesson with video or export the board, your browser connects directly to these services, which receive your IP address.",
      ],
      after: [
        "We may also disclose data when required by law or a competent authority, or in aggregated form that does not identify you.",
        "We do not use advertising or ad-tracking cookies or tools. Audience measurement is aggregate and cookieless (Cloudflare Web Analytics) and product events are anonymous and first-party (section 2).",
      ],
    },
    {
      id: "transfers",
      title: "5. International transfers (LGPD art. 33)",
      paragraphs: [
        "Our providers (for example Supabase, Cloudflare, Google, Resend and OpenRouter) and the contracted AI provider behind Ask the Master may process data on servers outside Brazil. Such transfers rely on the grounds in art. 33 of the LGPD, such as performance of a contract and contractual clauses with the providers. You can request more details through the contact in section 1.",
      ],
    },
    {
      id: "retention",
      title: "6. Retention",
      paragraphs: [
        "We keep account data and saved content while your account exists. When the account is deleted, the associated content (boards, games, folders, bookmarks, progress, study activity, Ask the Master conversations and settings) is removed from the database, except what we must keep to comply with legal obligations or defend rights. Courses you published as an author may remain available to students, no longer linked to your account. Technical logs are kept for the period needed for security and operations, according to our infrastructure providers' settings.",
        "Ask the Master conversations are kept only until you delete them or delete your account, when they are deleted with it. Public comments and the automatic moderation result are kept with the comment and are deleted when the author's account is deleted, except what we must keep for legal obligations or to defend rights. Online players index data is kept in the index and removed when the person asks for removal through the contact in section 1.",
      ],
    },
    {
      id: "security",
      title: "7. Security",
      paragraphs: [
        "We adopt reasonable technical and organizational measures: encrypted connections (HTTPS), passwords stored only as hashes, row-level access control in the database so each user can only access their own data, security headers, a content security policy and login rate limiting. No system is fully secure; if an incident that may cause relevant risk or harm occurs, we will notify you and the Brazilian data protection authority (ANPD) as required by the LGPD.",
      ],
    },
    {
      id: "rights",
      title: "8. Your rights (LGPD art. 18)",
      paragraphs: ["You may, at any time and upon request:"],
      items: [
        "confirm that processing exists and access your data;",
        "correct incomplete, inaccurate or outdated data;",
        "request anonymization, blocking or deletion of unnecessary, excessive or unlawfully processed data;",
        "request data portability;",
        "request deletion of data processed on the basis of consent;",
        "obtain information about who we share your data with;",
        "be informed about the possibility of refusing consent and its consequences, and revoke consent;",
        "lodge a complaint with the ANPD.",
      ],
      after: [
        `To exercise your rights, including deleting your account and associated data, email ${P.contact} from the address registered on your account. We may ask for information to confirm your identity. We will answer within the period set by law.`,
      ],
    },
    {
      id: "cookies",
      title: "9. Cookies and on-device storage",
      paragraphs: ["The Service uses storage essential to its operation and, for the anonymous measurement described in section 2, a single local flag:"],
      items: [
        "Authentication session cookies (Supabase), needed to keep you signed in.",
        "Browser localStorage: settings (including site language), panel layout, guest files and games, bookmarks, and cached course and repertoire progress.",
        "Browser IndexedDB: local cache of game reviews.",
        "Browser localStorage (anonymous measurement): only a flag that an anonymous “first time” event (first lesson, analysis or puzzle) was already sent in this browser; no identifier is stored.",
      ],
      after: [
        "This data stays on your device and can be cleared in your browser settings (this may remove your guest data). We do not use advertising or analytics cookies: Cloudflare Web Analytics and the anonymous product events in section 2 work without cookies and do not identify you.",
      ],
    },
    {
      id: "children",
      title: "10. Children and teenagers (LGPD art. 14)",
      paragraphs: [
        "Processing data of children and teenagers must be in their best interest. Users under 18 must use the Service with the knowledge and authorization of a legal guardian; for children (under 12), sign-up requires specific and prominent consent from at least one parent or guardian. If you are a guardian and believe a minor signed up without authorization, contact us so we can delete the data.",
      ],
    },
    {
      id: "changes",
      title: "11. Changes to this Policy",
      paragraphs: [
        "We may update this Policy. The “Last updated” date at the top shows the current version. For relevant changes, we will give prominent notice in the Service or by email.",
      ],
    },
  ],
};

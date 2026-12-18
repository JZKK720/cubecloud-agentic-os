export default {
  title: "Ferramentas",
  subtitle:
    "Active ou desactive os conjuntos de ferramentas que o seu agente pode usar durante as conversas",
  empty: "Nenhum conjunto de ferramentas disponível",
  emptyHint: "Os conjuntos de ferramentas aparecerão aqui assim que o gateway estiver em execução.",
  web: {
    label: "Pesquisa na Web",
    description: "Pesquisa na web e extrai conteúdo de URLs",
  },
  browser: {
    label: "Navegador",
    description: "Navegar, clicar, escrever e interagir com páginas web",
  },
  terminal: {
    label: "Terminal",
    description: "Executar comandos de shell e scripts",
  },
  file: {
    label: "Operações de Ficheiro",
    description: "Lê, escreve, pesquisa e gere ficheiros",
  },
  code_execution: {
    label: "Execução de Código",
    description: "Executa código Python e shell diretamente",
  },
  vision: { label: "Visão", description: "Analisa imagens e conteúdo visual" },
  image_gen: {
    label: "Geração de Imagens",
    description: "Gera imagens com DALL-E e outros modelos",
  },
  tts: {
    label: "Texto para Voz",
    description: "Converte texto em áudio falado",
  },
  skills: {
    label: "Competências/Skills",
    description: "Cria, gere e executa competências reutilizáveis",
  },
  memory: {
    label: "Memória",
    description: "Armazena e recupera conhecimento persistente",
  },
  session_search: {
    label: "Pesquisa de Sessão",
    description: "Pesquisa em conversas passadas",
  },
  clarify: {
    label: "Perguntas de Esclarecimento",
    description: "Pede esclarecimentos ao utilizador quando necessário",
  },
  delegation: {
    label: "Delegação",
    description: "Inicia sub-agentes para tarefas paralelas",
  },
  cronjob: {
    label: "Cron Jobs",
    description: "Cria e gere tarefas agendadas",
  },
  moa: {
    label: "Mistura de Agentes",
    description: "Coordena vários modelos de IA em conjunto",
  },
  todo: {
    label: "Planeamento de Tarefas",
    description: "Cria e gere listas de afazeres para tarefas complexas",
  },
  file_to_markdown: {
    label: "Ficheiro para Markdown",
    description:
      "Converte os ficheiros arrastados (PDF, DOCX, PPTX, imagem, HTML, ...) em Markdown limpo para o agente consumir.",
  },
  mcpServers: "Servidores MCP",
  workspace: {
    subtitle:
      "O tecido operacional conversacional — sessões, ficheiros e o tecido do runner que aciona os adaptadores de CLI. Anexe quando quiser que a consola o governe.",
    start: "Iniciar",
    stop: "Parar",
    probing: "A sondar…",
    reachable: "Acessível",
    unreachable: "AI Workspace não acessível em",
    attachedAt: "Anexado em",
  },
  mcpDescription:
    "Servidores Model Context Protocol configurados no config.yaml. Faça a gestão via <code>hermes mcp add/remove</code> no terminal.",
  http: "HTTP",
  stdio: "stdio",
  disabled: "desactivado",
  // V2.10.77 — Painéis de ferramentas
  panels: {
    foundry: {
      title: "Helix Foundry (ontologia de dados)",
      subtitle: "Opcional. Liga as suas bases de dados e documentos numa única ontologia, rastreia cada valor até à sua linha ou citação de origem e responde a perguntas com citações. Opcional: nunca é iniciado por si nem acedido a partir de um turno de chat.",
      probing: "a sondar…",
      running: "Em execução, imagem fixada",
      ontologies: "Ontologias",
      connectors: "conectores disponíveis",
      dataBlocked: "Não legível",
      unpinned: "Em execução com uma imagem diferente da fixada — verifique antes de utilizar",
      noDocker: "O Docker não está disponível",
      stopped: "Não está em execução",
    },
    wigolo: {
      title: "Wigolo (inteligência web local)",
      subtitle: "Inteligência web local-first — pesquisa, obtenção, rastreio, extração e investigação. 10 ferramentas MCP, sem chaves de API nas ferramentas base. Complemento local gratuito do Firecrawl (pago). Disponível como servidor MCP.",
      hint: "Adicione através do ecrã MCP: procure \"wigolo\". Não precisa de instalação — o npx descarrega na primeira execução.",
    },
    watchSkill: {
      title: "Watch-Skill (inteligência de vídeo)",
      subtitle: "Inteligência de vídeo para agentes — observar, memorizar, verificar. 23 ferramentas MCP para análise de vídeo, transcrição, OCR e THE LOOP (verificação de navegador/UI). Disponível como servidor MCP.",
      hint: "Adicione através do ecrã MCP: procure \"watch-skill\". Instale com: <code>uv tool install watch-skill</code> (Python 3.13+).",
    },
    laya: {
      subtitle:
        "Motor de decisão local System-1 — decisões tipadas de escolha/pontuação/noul com confiança e abstenção, expostos à consola via MCP.",
      ready: "Pronto",
      broken: "Instalado mas a sondagem de versão falhou",
    },
    weknora: {
      subtitle:
        "Plataforma RAG empresarial opcional. Apenas leitura no lado da consola; o seu servidor WeKnora é dono dos seus dados.",
      reachable: "Acessível",
      unreachable: "Não acessível",
    },
    governance: {
      title: "Governação do espaço de trabalho",
      subtitle:
        "Registo de políticas, tarefas agendadas e partilha a partir do AI Workspace — a vista de governação da consola. Os veredictos de aprovação são entregues por si, ao endpoint de resolução do espaço de trabalho.",
      visible: "Visível",
      unavailable: "Superfícies de governação não acessíveis",
    },
    openviking: {
      subtitle:
        "Base de dados de contexto de agente opcional — recursos, memórias e competências num sistema de ficheiros viking:// navegável (apenas interoperabilidade; núcleo AGPL).",
      reachable: "Acessível",
      unreachable: "Não acessível",
      configTitle:
        "Ligação OpenViking",
      configUrl:
        "URL do OpenViking",
      configKey:
        "Chave API do utilizador",
      configKeySet:
        "Chave API guardada - deixe em branco para a manter",
      configKeyHint:
        "Guardada na configuração local do ambiente de trabalho. A chave nunca é mostrada novamente.",
      configSave:
        "Guardar",
      configProbe:
        "Testar ligação",
      configClearKey:
        "Limpar chave",
      configSaved:
        "Ligação OpenViking guardada.",
      configSaveError:
        "Não foi possível guardar a ligação OpenViking.",
      configProbeError:
        "Não foi possível sondar o OpenViking.",
      configCleared:
        "Chave API do OpenViking limpa.",
      configInvalidUrl:
        "Introduza um URL http(s) válido (apenas origem).",
      configBrokerHint:
        "Registe o broker MCP só de leitura do OpenViking numa sessão em Integrações.",
    },
    gbrain: {
      title: "GBrain (Memória Persistente)",
      subtitle:
        "Cérebro de conhecimento pessoal nativo do Postgres com mais de 30 ferramentas MCP — pesquisa híbrida, síntese, grafo de conhecimento e ciclo de sonhos. Local-first via PGLite (sem configuração, sem Docker). A camada de memória com a qual o seu agente deixa de ser amnésico.",
      healthy: "Saudável",
      unhealthy: "Não saudável",
      notInstalled:
        'GBrain não está instalado. Instale com: <code>bun install -g github:garrytan/gbrain</code> depois inicialize com <code>gbrain init --pglite --no-embedding</code>.',
    },
    browserHarness: {
      title: "Browser Harness + Browser Use",
      subtitle:
        "Automação de navegador controlada por LLM via Chrome DevTools Protocol. O agente abre páginas, clica, escreve, preenche formulários, extrai dados e testa sites. browser-harness é o conector CDP leve; browser-use é o cérebro do agente.",
      installed: "Instalado",
      "doctorOk": "— doctor: 正常",
      doctorIssues: " — doctor: problemas encontrados",
      doctorNotRun: " — doctor: não executado",
      hint: 'Adicione browser-use como servidor MCP: procure "browser-use" no ecrã MCP. Configure BU_CDP_URL nas Definições para ligar ao Chrome via CDP.',
      notInstalled:
        'Browser Harness não está instalado. Instale com: <code>uv tool install browser-harness</code> (Python 3.12+). Depois ative a depuração remota no Chrome via <code>chrome://inspect/#remote-debugging</code>.',
    },
    officecli: {
      title: "OfficeCLI (Automação de Documentos Office)",
      subtitle:
        "Crie, leia, edite e renderize documentos Word (.docx), Excel (.xlsx) e PowerPoint (.pptx) — sem necessidade de instalar Office. Binário único com renderização HTML/PNG integrada, mais de 350 fórmulas Excel, união de modelos e tabelas dinâmicas. O complemento de escrita para a conversão de leitura do markitdown.",
      installed: "Instalado",
      hint: 'Adicione como servidor MCP: procure "officecli" no ecrã MCP. O agente pode criar, editar e renderizar documentos Office via CLI ou MCP.',
      notInstalled:
        'OfficeCLI não está instalado. Instale com: <code>npm install -g @officecli/officecli</code> ou descarregue de <code>https://github.com/iOfficeAI/OfficeCLI</code>. Binário único, sem .NET runtime necessário.',
      run: {
        title: "Executar um comando de documento",
        fileLabel: "Caminho do documento",
        filePlaceholder: "Caminho absoluto para um .docx, .xlsx ou .pptx",
        verbLabel: "Comando",
        argsLabel: "Argumentos",
        argsPlaceholder: "Argumentos extra, por ex. --page 1-3 (opcional)",
        submit: "Executar",
        running: "A executar…",
        outputLabel: "Saída",
        emptyHint: "Indique um caminho dentro da sua pasta pessoal ou temporária. Caminhos fora dessas raízes são recusados.",
        notInstalled: "O OfficeCLI não está instalado, pelo que não há nada a executar.",
      },
      view: {
        button: "Ver como folha de cálculo",
        loading: "A carregar pré-visualização…",
        loadingUniver: "A carregar o Univer…",
        previewHint: "Execute `officecli view <ficheiro> text --json` para pré-visualizar uma folha de cálculo aqui.",
      },
    },
    graphify: {
      title: "Graphify (Grafo de Conhecimento Conceitual)",
      subtitle:
        "Transforme qualquer pasta (código, documentos, artigos, imagens) num grafo de conhecimento conceitual navegável com deteção de comunidades. Encontra ligações entre documentos que nunca pensaria em perguntar. Complementa CodeGraph (estrutura AST de código) com grafos conceituais semânticos. Gera HTML interativo, JSON GraphRAG e relatório de auditoria.",
      installed: "Instalado",
      hint: 'Adicione como servidor MCP: procure "graphify" no ecrã MCP. Execute <code>graphify &lt;caminho&gt;</code> para construir um grafo, depois consulte com <code>graphify query "&lt;pergunta&gt;"</code>.',
      notInstalled:
        "Graphify não está instalado. Instale com: <code>uv tool install 'graphifyy[mcp]'</code> (Python 3.12+).",
    },
  },
  agentReachTitle: "Capacidades de Internet (Agent-Reach)",
  agentReachSubtitle:
    "O Agent-Reach dá ao seu agente de runtime acesso à internet — Twitter, Reddit, YouTube, GitHub, RSS, pesquisa na web e mais. Instale-o na máquina do gateway com: python -m pip install --user git+https://github.com/Panniantong/Agent-Reach.git",
  agentReachRefresh: "Atualizar",
  agentReachScanning: "A analisar...",
  agentReachInstalled: "Instalado",
  agentReachNotInstalled:
    "O Agent-Reach não está instalado. O agente de runtime não tem ferramentas de capacidade de internet.",
  managedApps: {
    title: "Aplicações geridas",
    subtitle:
      "Todas as aplicações às quais o ambiente de trabalho se pode ligar, com o estado que o seu adaptador reporta. Apenas leitura: o ambiente de trabalho espelha estes serviços, não os gere.",
    refresh: "Atualizar",
    loading: "A ler a lista…",
    empty: "Nenhuma aplicação gerida está registada.",
    needsSetup: "precisa de configuração",
    needsAuth: "precisa de configuração",
    unavailable: "A lista de aplicações geridas não está disponível nesta compilação.",
  },
  cliOnPath: "CLI no PATH",
  scriptLabel: "Script:",
  last30DaysTitle: "Last 30 Days (motor de pesquisa)",
  last30DaysSubtitle: "Motor de pesquisa orientado por agentes de IA que agrega o que as pessoas dizem sobre qualquer assunto nos ultimos 30 dias, pontuado por envolvimento. Sem dependencias pip; apenas a biblioteca padrao do Python 3.12+. Fontes: Reddit, HN, YouTube, GitHub, Polymarket, arXiv, Digg, StockTwits - todas sem chaves.",
  aiWorkspaceTitle: "AI Workspace (cubecloud-agent)",
  hermesApiRemote: "Hermes API (remoto)",
  last30DaysNotInstalled: "O Last 30 Days não está instalado. Clone o repositório em .agents/skills/last30days/ ou instale pelo pip. As fontes principais não precisam de chaves de API.",
} as const;

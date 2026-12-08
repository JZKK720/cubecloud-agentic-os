export default {
  title: "Gateway",
    toggleUnsupported: "Esta plataforma é configurada no Hermes; o desktop não consegue alterná-la.",
  messagingGateway: "Gateway de Mensagens",
  platforms: "Plataformas",
  status: "Status",
  running: "Em execução",
  stopped: "Parado",
  confirmStopTitle: "Parar o gateway?",
  confirmStopBody:
    "Todas as plataformas de IM ativas perdem a conexão e o agente deixa de receber mensagens até você iniciá-lo novamente.",
  confirmStopConfirm: "Parar gateway",
  gatewayHint:
    "Conecta o Hermes ao Telegram, Discord, Slack e outras plataformas",
  kicker: "Plano de controle pós-configuração",
  heroSummary:
    "Mantenha as credenciais do gateway locais no Hermes, habilite apenas as pontes de plataforma necessárias e gerencie as mesmas faixas de runtime apresentadas durante o onboarding a partir de um único plano de controle do desktop.",
  platformsHint:
    "O onboarding define o primeiro runtime e modelo. Esta tela mantém o serviço do gateway e as entregas de plataforma alinhados depois.",
  supportedBridgesHint:
    "As pontes compatíveis permanecem desativadas até você optar por ativá-las. Habilite apenas os provedores e as faixas de mensageria que esta máquina deve expor.",
  platformsEnabled: "{{enabled}}/{{total}} plataformas habilitadas",
  imChannels: {
    title: "Canais IM",
    summary:
      "Feishu, DingTalk e WeCom são canais de gateway planejados. Ainda não estão conectados a este desktop. Configure-os no Hermes; este painel é uma prévia somente leitura.",
    previewBadge: "Prévia",
    managedByHermes: "Gerenciado no Hermes",
    feishu: "Feishu (Lark)",
    dingtalk: "DingTalk",
    wecom: "WeCom",
  },
  group: {
    messaging: "Mensageria",
    eastern: "Plataformas asiáticas",
    async: "Canais assíncronos",
    home: "Automação residencial",
  },
  runtimes: {
    title: "Runtimes",
    summary:
      "O mesmo registro de runtimes exibido na tela de boas-vindas. Cada linha mostra se o runtime está pronto nesta máquina.",
    registryLabel: "Registro de runtimes",
    refreshAria: "Re-escanear o registro de runtimes",
    empty: "Nenhum runtime instalado ainda. A tela de boas-vindas instala o Hermes por padrão.",
    statusReady: "Runtime pronto para hospedar o gateway.",
    statusUnavailable: "Runtime ainda não disponível nesta máquina.",
    detected: "Detectado",
    responded: "Respondeu",
    scanning: "Escaneando…",
    localProbesLabel: "Sondagens do gateway local",
    localProbesRefreshAria: "Sondar portas do gateway local",
    localProbesEmpty:
      "Nenhum gateway local respondeu. Volte à tela de boas-vindas para instalar ou conectar.",
    discoveryHint:
      "Este runtime expõe uma superfície de descoberta que pode ser chamada da tela de boas-vindas.",
  },
  container: {
    title: "Descoberta de contêineres",
    summary:
      "Examina o Docker Desktop em busca de runtimes pareados (qualquer provedor com gateway Docker).",
    sharedHint:
      "Mesmo registro da tela de boas-vindas. Faça uma nova varredura aqui após iniciar ou parar um contêiner.",
    statusLabel: "Status da varredura Docker",
    refreshAria: "Re-escanear os runtimes do Docker Desktop",
    rescan: "Re-escanear",
    empty: "Nenhum runtime Docker foi detectado. Instale o Docker Desktop ou inicie um contêiner pareado.",
    scannedAt: "Última varredura {{value}}",
  },
} as const;

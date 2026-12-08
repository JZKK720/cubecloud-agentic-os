export default {
  title: "Gateway",
    toggleUnsupported: "Esta plataforma se configura en Hermes; el escritorio no puede activarla.",
  messagingGateway: "Gateway de mensajería",
  platforms: "Plataformas",
  status: "Estado",
  running: "En ejecución",
  stopped: "Detenido",
  confirmStopTitle: "¿Detener la pasarela?",
  confirmStopBody:
    "Todas las plataformas de mensajería habilitadas perderán la conexión y el agente dejará de recibir mensajes hasta que la inicies de nuevo.",
  confirmStopConfirm: "Detener pasarela",
  gatewayHint:
    "Conecta Hermes con Telegram, Discord, Slack y otras plataformas",
  kicker: "Plano de control post-configuración",
  heroSummary:
    "Mantén las credenciales del gateway locales en Hermes, habilita solo los puentes de plataforma que necesites y gestiona los mismos carriles de runtime presentados durante el onboarding desde un único plano de control de escritorio.",
  platformsHint:
    "El onboarding establece el primer runtime y modelo. Esta pantalla mantiene alineados el servicio del gateway y las entregas de plataforma después.",
  supportedBridgesHint:
    "Los puentes compatibles permanecen deshabilitados hasta que optes por ellos. Habilita solo los proveedores y los carriles de mensajería que esta máquina deba exponer.",
  platformsEnabled: "{{enabled}}/{{total}} plataformas habilitadas",
  imChannels: {
    title: "Canales IM",
    summary:
      "Feishu, DingTalk y WeCom son canales de pasarela planificados. Aún no están conectados a este escritorio. Configúralos en Hermes; este panel es una vista previa de solo lectura.",
    previewBadge: "Vista previa",
    managedByHermes: "Gestionado en Hermes",
    feishu: "Feishu (Lark)",
    dingtalk: "DingTalk",
    wecom: "WeCom",
  },
  group: {
    messaging: "Mensajería",
    eastern: "Plataformas asiáticas",
    async: "Canales asíncronos",
    home: "Automatización del hogar",
  },
  runtimes: {
    title: "Runtimes",
    summary:
      "El mismo registro de runtimes que aparece en la bienvenida. Cada fila muestra si el runtime está disponible en esta máquina.",
    registryLabel: "Registro de runtimes",
    refreshAria: "Volver a escanear el registro de runtimes",
    empty:
      "Todavía no hay runtimes instalados. La bienvenida instalará Hermes por defecto.",
    statusReady: "El runtime está listo para hospedar el gateway.",
    statusUnavailable: "El runtime aún no está disponible en esta máquina.",
    detected: "Detectado",
    responded: "Respondió",
    scanning: "Escaneando…",
    localProbesLabel: "Sondeos del gateway local",
    localProbesRefreshAria: "Sondear los puertos del gateway local",
    localProbesEmpty:
      "Ningún gateway local respondió. Vuelve a la bienvenida para instalar o conectar uno.",
    discoveryHint:
      "Este runtime expone una superficie de descubrimiento a la que puedes llamar desde la bienvenida.",
  },
  container: {
    title: "Descubrimiento de contenedores",
    summary:
      "Escanea Docker Desktop en busca de runtimes emparejados (cualquier proveedor que exponga un gateway Docker).",
    sharedHint:
      "Mismo registro que la pantalla de bienvenida. Vuelve a escanear aquí después de iniciar o detener un contenedor.",
    statusLabel: "Estado del escaneo Docker",
    refreshAria: "Volver a escanear los runtimes de Docker Desktop",
    rescan: "Re-escanear",
    empty:
      "No se detectaron runtimes en Docker. Instala Docker Desktop o inicia un contenedor emparejado.",
    scannedAt: "Último escaneo {{value}}",
  },
} as const;

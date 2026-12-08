export default {
  "eyebrow": "Memória",
  "title": "EverOS",
  "summary": "EverOS é uma plataforma de memória de longo prazo apoiada por um servidor EverCore auto-hospedado. Aponte o shell para o URL base do seu EverOS para recordar o que o utilizador disse em sessões anteriores.",
  "notWired": {
    "title": "Não ligado",
    "body": "A integração com o EverOS está a ser adicionada. A especificação do backend já está implementada na main; este ecrã ficará ativo quando a ponte preload estiver finalizada.",
    "addHarness": "Adicionar harness (em breve)"
  },
  "scope": {
    "label": "Âmbito",
    "hint": "Esta consola lê e escreve apenas o âmbito de app agentic-os no EverOS. Outros âmbitos (workspace, outras apps) nunca são tocados."
  },
  "health": {
    "title": "Servidor",
    "reachable": "Acessível",
    "unreachable": "Inacessível",
    "probing": "A verificar…",
    "scannedAt": "Última verificação"
  },
  "config": {
    "title": "Ligação",
    "body": "O EverOS corre em http://localhost:8000 por defeito. O shell aponta para o URL base configurado sempre que o utilizador pede memória de longo prazo.",
    "baseUrl": "URL base",
    "apiKey": "Chave de API",
    "userId": "ID do utilizador",
    "groupId": "ID do grupo",
    "topK": "Top K",
    "method": "Método de recuperação",
    "save": "Guardar",
    "edit": "Configurar",
    "cancel": "Fechar"
  },
  "add": {
    "title": "Lembrar",
    "body": "Anote um facto que o agente deve guardar. É guardado no utilizador/grupo configurado.",
    "placeholder": "ex. O utilizador prefere modo escuro e respostas curtas.",
    "cta": "Guardar",
    "sending": "A guardar…",
    "success": "{{count}} memória(s) guardada(s).",
    "failed": "Falha ao guardar: {{error}}"
  },
  "search": {
    "title": "Recordar",
    "body": "Pesquisa híbrida sobre a memória episódica do utilizador.",
    "placeholder": "O que prefere o utilizador?",
    "cta": "Procurar",
    "searching": "A procurar…",
    "empty": "Ainda sem memórias correspondentes."
  },
  "recent": {
    "title": "Recentes",
    "empty": "Nenhuma memória guardada ainda."
  },
  "setup": {
    "title": "Executar localmente",
    "body": "O EverOS é um serviço Python apoiado em Postgres + Milvus. Levante com Docker Compose e o runner baseado em uv.",
    "healthCheck": "Verifique se está em execução:"
  },
  "error": {
    "searchFailed": "Pesquisa falhou.",
    "recentFailed": "Não foi possível listar memórias recentes."
  },
  "sidecar": {
    "title": "Sidecar local",
    "body": "O EverOS não está em execução em {{baseUrl}}. Inicie o sidecar para manter a memória nesta máquina.",
    "reason": "Motivo",
    "lastError": "Último erro",
    "pid": "PID",
    "port": "Porta",
    "crashCount": "Falhas",
    "uptime": "Tempo de atividade",
    "start": "Iniciar sidecar",
    "stop": "Parar sidecar",
    "restart": "Reiniciar",
    "refreshLogs": "Atualizar registos",
    "logsSummary": "Registos ({{count}} linhas)",
    "clearLogs": "Limpar registos"
  },
  "windowsNote": {
    "title": "Nota para Windows",
    "body": "O EverOS local gerido pode ainda exigir WSL ou um host remoto no Windows. Se o sidecar local não iniciar, continue a usar este ecrã com um URL base do EverOS alojado em WSL ou remoto."
  }
};

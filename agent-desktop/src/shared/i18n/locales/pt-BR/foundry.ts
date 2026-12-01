// pt-BR — foundry
export default {
  eyebrow: "Plataforma de dados",
  title: "Helix Foundry",
  summary: "Status de ontologias e conectores da plataforma de dados, lido da API ao vivo. O token do site fica no processo principal, então esta tela nunca manipula credenciais.",
  refresh: "Atualizar",
  workspaces: "Espaços de trabalho",
  owner: "Conectado como",
  ontologies: "Ontologias",
  connectors: "Tipos de conector disponíveis",
  unavailable: "Foundry não está acessível",
  unavailableHint: "Inicie a pilha unificada com docker compose -f compose.stack.yaml up -d. O console lê o token do site do volume de secrets montado, então não há configuração aqui.",
  noWorkspaces: "Nenhum espaço de trabalho ainda. Crie um no Foundry e atualize.",
  noOntologies: "Nenhuma ontologia ainda. Uma aparece aqui depois que um conector sincronizar e uma geração rodar.",
  noKinds: "A API não reportou nenhum tipo de conector."
};

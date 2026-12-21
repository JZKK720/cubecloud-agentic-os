export default {
  "title": "Planos",
  "subtitle": "Esboce um RFC em markdown. Cada título torna-se uma tarefa do Kanban ao despachar.",
  "savedPlans": "Plans guardados",
  "empty": "Ainda sem plans. Componha um à direita.",
  "composer": "Compositor",
  "titlePlaceholder": "Título do plan",
  "parse": "Analisar",
  "save": "Guardar plan",
  "parsedSteps": "Steps analisados",
  "confirmDelete": "Eliminar este plan?",
  "dispatched": "Despachado",
  "dispatchedAt": "Ultimo despacho {{when}}",
  "dispatch": "Despachar para o Kanban",
  "dispatchResult": "Resultado do despacho",
  "dispatchResultSummary": "{{count}} step(s) enviados para o quadro Kanban.",
  "noTaskId": "(sem task id devolvido)",
  "emptyDetail": "Selecione um plan à esquerda ou componha um novo.",
  "owner": "responsável: {{name}}",
  "dependsOn": "depende de {{ids}}",
  "stepSingular": "etapa",
  "stepPlural": "etapas",
  "remoteUnsupported": "Os plans sóo apenas locais. Mude para o modo local ou SSH-tunnel para usar esta surface.",


  // Autoplan briefs (V2 Step 15 — gstack /autoplan)
  "briefsTitle": "Resumos de decisão",
  "briefsHint": "Passos que contêm a habilidade plan-tune foram analisados em busca de perguntas inline. Preencha para refinar o plano antes de enviar.",
  "noBriefs": "Não há resumos de decisão para este plano.",
  "buildBriefs": "Procurar resumos",
  "applyAnswers": "Aplicar respostas",
  "answersApplied": "Respostas incorporadas no plano.",
  "briefRequired": "Obrigatório",

  // Careful precheck (V2 Step 9 — gstack /careful)
  carefulWarning: "O plano contém um comando destrutivo",
  carefulVerdict: "Veredicto: {{verdict}}",
  carefulReason: "{{reason}}",
  carefulReview: "Rever comando",
  carefulDismiss: "Dispensar",  samplePlan: `# Plano de boas-vindas

Este é um plano inicial para ajudar você a transformar ideias em passos
acionáveis. Edite o markdown abaixo e clique em **Analisar** para atualizar a
lista de passos.

## Visão geral
Um tour rápido pela superfície do orquestrador. Usamos markdown simples: cada
título se torna um passo. Use as linhas \`Owner:\` e \`Depends on:\` para indicar
responsável e ordem. Tags como \`#mvp\` aparecem como filtros no quadro.

## Preparar a tela de boas-vindas
Owner: joey
Um passo pequeno que liga o diálogo de boas-vindas ao fluxo de integração. Na
primeira execução, os controles são inicializados a partir da skill
design-taste-frontend #mvp.

## Conectar os controles deslizantes
Depends on: Preparar a tela de boas-vindas
Gravamos variação / estrutura / densidade em um arquivo JSON do perfil e os
injetamos no prompt do sistema.

## Integrar o modal de boas-vindas ao layout
O modal deve ser uma das superfícies que o usuário pode dispensar e memorizar
por perfil.
`,

  kanban: {
    title: "Quadro Kanban",
    placeholder: "Título da nova tarefa",
    add: "Adicionar tarefa",
    empty: "Ainda não há tarefas nesta coluna.",
    complete: "Concluir",
    block: "Bloquear",
  },
} as const;

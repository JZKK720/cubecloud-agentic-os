export default {
  "title": "Planes",
  "subtitle": "Esboza un RFC en markdown. Cada encabezado se convierte en una tarea de Kanban al despachar.",
  "savedPlans": "Plans guardados",
  "empty": "Aún no hay plans. Compón uno a la derecha.",
  "composer": "Compositor",
  "titlePlaceholder": "Título del plan",
  "parse": "Parsear",
  "save": "Guardar plan",
  "parsedSteps": "Pasos parseados",
  "confirmDelete": "¿Borrar este plan?",
  "dispatched": "Despachado",
  "dispatchedAt": "Último despacho {{when}}",
  "dispatch": "Despachar al Kanban",
  "dispatchResult": "Resultado del despacho",
  "dispatchResultSummary": "{{count}} paso(s) enviados al tablero Kanban.",
  "noTaskId": "(no se devolvió task id)",
  "emptyDetail": "Selecciona un plan a la izquierda o compone uno nuevo.",
  "owner": "responsable: {{name}}",
  "dependsOn": "depende de {{ids}}",
  "stepSingular": "paso",
  "stepPlural": "pasos",
  "remoteUnsupported": "Los planes son solo locales. Cambia a modo local o SSH para usar esta superficie.",


  // Autoplan briefs (V2 Step 15 — gstack /autoplan)
  "briefsTitle": "Resúmenes de decisión",
  "briefsHint": "Los pasos que llevan la habilidad plan-tune fueron escaneados en busca de preguntas en línea. Respóndelas para refinar el plan antes de enviar.",
  "noBriefs": "No hay resúmenes de decisión para este plan.",
  "buildBriefs": "Buscar resúmenes",
  "applyAnswers": "Aplicar respuestas",
  "answersApplied": "Respuestas integradas en el plan.",
  "briefRequired": "Obligatorio",

  // Careful precheck (V2 Step 9 — gstack /careful)
  carefulWarning: "El plan contiene un comando destructivo",
  carefulVerdict: "Veredicto: {{verdict}}",
  carefulReason: "{{reason}}",
  carefulReview: "Revisar comando",
  carefulDismiss: "Descartar",  samplePlan: `# Plan de bienvenida

Este es un plan inicial para ayudarte a convertir ideas en pasos accionables.
Edita el markdown de abajo y pulsa **Analizar** para actualizar la lista de pasos.

## Descripción general
Un recorrido rápido por la superficie del orquestador. Usamos markdown simple:
cada encabezado se convierte en un paso. Usa las líneas \`Owner:\` y
\`Depends on:\` para asignar responsabilidad y orden. Etiquetas como \`#mvp\`
aparecen como filtros en el tablero.

## Preparar la pantalla de bienvenida
Owner: joey
Un paso pequeño que conecta el diálogo de bienvenida con el flujo de
incorporación. La primera ejecución inicializa los controles desde la
skill design-taste-frontend #mvp.

## Conectar los deslizadores
Depends on: Preparar la pantalla de bienvenida
Guardamos variación / estructura / densidad en un archivo JSON del perfil y los
inyectamos en el prompt del sistema.

## Integrar el modal de bienvenida en el diseño
El modal debe ser una de las superficies que el usuario puede descartar y
recordar por perfil.
`,

  kanban: {
    title: "Tablero Kanban",
    placeholder: "Título de la nueva tarea",
    add: "Añadir tarea",
    empty: "Aún no hay tareas en esta columna.",
    complete: "Completar",
    block: "Bloquear",
  },
} as const;

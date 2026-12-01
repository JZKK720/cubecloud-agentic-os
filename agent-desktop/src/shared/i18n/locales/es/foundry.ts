// es — foundry
export default {
  eyebrow: "Plataforma de datos",
  title: "Helix Foundry",
  summary: "Estado de ontologías y conectores de la plataforma de datos, leído de la API en vivo. El token del sitio permanece en el proceso principal, así que esta pantalla nunca maneja credenciales.",
  refresh: "Actualizar",
  workspaces: "Espacios de trabajo",
  owner: "Sesión iniciada como",
  ontologies: "Ontologías",
  connectors: "Tipos de conector disponibles",
  unavailable: "Foundry no está accesible",
  unavailableHint: "Inicia la pila unificada con docker compose -f compose.stack.yaml up -d. La consola lee el token del sitio desde el volumen de secretos montado, así que no hay configuración aquí.",
  noWorkspaces: "Aún no hay espacios de trabajo. Crea uno en Foundry y actualiza.",
  noOntologies: "Aún no hay ontologías. Aparecerá una aquí cuando un conector se sincronice y se ejecute una generación.",
  noKinds: "La API no reportó ningún tipo de conector."
};

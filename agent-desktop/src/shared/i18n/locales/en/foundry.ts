export default {
  eyebrow: "Data platform",
  title: "Helix Foundry",
  summary:
    "Ontology and connector status for the data platform, read from the live API. The site token stays in the main process, so this screen never handles a credential.",
  refresh: "Refresh",
  workspaces: "Workspaces",
  owner: "Signed in as",
  ontologies: "Ontologies",
  connectors: "Available connector kinds",
  unavailable: "Foundry is not reachable",
  unavailableHint:
    "Start the joined stack with docker compose -f compose.stack.yaml up -d. The console reads the site token from the mounted secrets volume, so no configuration is needed here.",
  noWorkspaces: "No workspace yet. Create one in Foundry, then refresh.",
  noOntologies:
    "No ontologies yet. One appears here once a connector has synced and a generation has run.",
  noKinds: "The API reported no connector kinds.",
};

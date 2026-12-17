export const WORKSPACE_CONSOLE_SCOPES = [
  "console.read",
  "workspace.sessions.read",
  "workspace.agents.read",
  "workspace.governance.read",
  "workspace.governance.resolve",
] as const;

export const WORKSPACE_MCP_MANAGE_SCOPE = "workspace.mcp.manage" as const;
export const WORKSPACE_BUNDLE_PROMOTE_SCOPE =
  "workspace.bundle.promote" as const;

export const WORKSPACE_CONSOLE_MCP_SCOPES = [
  ...WORKSPACE_CONSOLE_SCOPES,
  WORKSPACE_MCP_MANAGE_SCOPE,
] as const;

export const WORKSPACE_CONSOLE_BUNDLE_SCOPES = [
  ...WORKSPACE_CONSOLE_SCOPES,
  WORKSPACE_BUNDLE_PROMOTE_SCOPE,
] as const;

export const WORKSPACE_CONSOLE_MCP_BUNDLE_SCOPES = [
  ...WORKSPACE_CONSOLE_SCOPES,
  WORKSPACE_MCP_MANAGE_SCOPE,
  WORKSPACE_BUNDLE_PROMOTE_SCOPE,
] as const;

export const WORKSPACE_CONSOLE_SCOPE_PROFILES = [
  WORKSPACE_CONSOLE_SCOPES,
  WORKSPACE_CONSOLE_MCP_SCOPES,
  WORKSPACE_CONSOLE_BUNDLE_SCOPES,
  WORKSPACE_CONSOLE_MCP_BUNDLE_SCOPES,
] as const;

export type WorkspaceDelegatedScope =
  (typeof WORKSPACE_CONSOLE_MCP_BUNDLE_SCOPES)[number];

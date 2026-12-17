import { dirname, join, posix, win32 } from "path";

const SENSITIVE_COMPONENTS = new Set([
  ".aws",
  ".azure",
  ".gnupg",
  ".ssh",
  "browser",
  "browser-data",
  "browser-profile",
  "credentials",
  "mcp-tokens",
  "oauth",
  "oauth-tokens",
  "pairing",
  "secrets",
  "token-cache",
  "tokens",
  "vault",
]);

const SENSITIVE_COMPONENT_SEQUENCES = [
  ["desktop", "audit"],
  ["platforms", "pairing"],
  ["webui", "sessions"],
] as const;

const SENSITIVE_PROFILE_STORE_BASENAMES = new Set([
  ".credentials.json",
  ".op.env",
  "auth.json",
  "config.yaml",
  "config.yml",
  "console-kernel-token",
  "cookies.json",
  "credentials.json",
  "desktop.json",
  "oauth-tokens.json",
  "oauth.json",
  "operator-token",
  "session.json",
  "token.json",
  "tokens.json",
  "workspace-actions.jsonl",
  "workspace-adoption.json",
  "workspace-lifecycle-authority.json",
  "workspace-credentials.json",
]);

const PRIVATE_KEY_AND_CERTIFICATE_SUFFIXES = new Set([
  ".cer",
  ".cert",
  ".crt",
  ".der",
  ".jks",
  ".keystore",
  ".key",
  ".p8",
  ".p12",
  ".p7b",
  ".p7c",
  ".pem",
  ".pfx",
  ".pkcs8",
  ".pkcs12",
  ".ppk",
]);

const PRIVATE_KEY_BASENAMES = new Set([
  "id_dsa",
  "id_ecdsa",
  "id_ed25519",
  "id_rsa",
  "id_xmss",
  "private-key",
  "private_key",
  "privkey",
  "ssh_host_dsa_key",
  "ssh_host_ecdsa_key",
  "ssh_host_ed25519_key",
  "ssh_host_rsa_key",
]);

const SQLITE_DATABASE_AND_SIDECAR_SUFFIX =
  /\.(?:db|sqlite|sqlite3)(?:-(?:wal|shm|journal))?$/i;

type PathApi = typeof posix | typeof win32;

function pathApi(path: string): PathApi {
  return /^[A-Za-z]:[\\/]/.test(path) || /^\\\\/.test(path) ? win32 : posix;
}

function canonicalPath(path: string): string {
  const api = pathApi(path);
  const resolved = api.resolve(path);
  return api === win32 ? resolved.toLowerCase() : resolved;
}

function portableComponents(path: string): string[] {
  return path.replace(/\\/g, "/").split("/").filter(Boolean);
}

function portableBasename(path: string): string {
  const components = portableComponents(path);
  return components.at(-1)?.toLowerCase() ?? "";
}

function hasPrivateKeyOrCertificateName(path: string): boolean {
  const basename = portableBasename(path);
  if (PRIVATE_KEY_BASENAMES.has(basename)) return true;
  if (/(?:^|[._-])private(?:[._-]?key)(?:[._-]|$)/i.test(basename)) {
    return true;
  }
  return [...PRIVATE_KEY_AND_CERTIFICATE_SUFFIXES].some((suffix) =>
    basename.endsWith(suffix),
  );
}

function isWorkspaceCredentialSidecarName(basename: string): boolean {
  return (
    basename === "workspace-credentials.json.lock" ||
    /^workspace-credentials\.[a-f0-9]{64}\.lock$/i.test(basename) ||
    /^workspace-credentials\.json\..+\.tmp$/i.test(basename)
  );
}

/** Pure, case-insensitive policy classification for renderer-visible paths. */
export function isSensitiveRendererReadPath(path: string): boolean {
  const components = portableComponents(path).map((component) =>
    component.toLowerCase(),
  );
  if (components.some((component) => SENSITIVE_COMPONENTS.has(component))) {
    return true;
  }
  for (const sequence of SENSITIVE_COMPONENT_SEQUENCES) {
    for (let index = 0; index <= components.length - sequence.length; index++) {
      if (
        sequence.every(
          (component, offset) => component === components[index + offset],
        )
      ) {
        return true;
      }
    }
  }

  const basename = portableBasename(path);
  if (
    basename === ".env" ||
    basename === ".envrc" ||
    /^\.env[.-].+$/i.test(basename) ||
    SENSITIVE_PROFILE_STORE_BASENAMES.has(basename) ||
    isWorkspaceCredentialSidecarName(basename) ||
    SQLITE_DATABASE_AND_SIDECAR_SUFFIX.test(basename)
  ) {
    return true;
  }

  return hasPrivateKeyOrCertificateName(path);
}

/** Segment-aware containment; the target and roots must already be real paths. */
export function isInsideRendererReadRoots(
  target: string,
  roots: readonly string[],
): boolean {
  if (!target || roots.length === 0) return false;
  const targetApi = pathApi(target);
  const canonicalTarget = canonicalPath(target);
  for (const root of roots) {
    if (!root || pathApi(root) !== targetApi) continue;
    const canonicalRoot = canonicalPath(root);
    if (canonicalTarget === canonicalRoot) return true;
    const prefix = canonicalRoot.endsWith(targetApi.sep)
      ? canonicalRoot
      : `${canonicalRoot}${targetApi.sep}`;
    if (canonicalTarget.startsWith(prefix)) return true;
  }
  return false;
}

export interface RendererReadGuardInput {
  requestedPath: string;
  resolvedPath: string;
  allowedRoots: readonly string[];
  deniedPaths?: readonly string[];
}

/**
 * Both the spelling supplied by the renderer and the canonical target are
 * checked. That blocks a sensitive alias as well as a safe-looking symlink
 * whose real target is sensitive.
 */
export function canReadRendererPath(input: RendererReadGuardInput): boolean {
  if (
    !input.requestedPath ||
    !input.resolvedPath ||
    isSensitiveRendererReadPath(input.requestedPath) ||
    isSensitiveRendererReadPath(input.resolvedPath)
  ) {
    return false;
  }

  const resolved = canonicalPath(input.resolvedPath);
  const requested = canonicalPath(input.requestedPath);
  if (
    input.deniedPaths?.some((path) => {
      const denied = canonicalPath(path);
      return resolved === denied || requested === denied;
    })
  ) {
    return false;
  }

  return isInsideRendererReadRoots(input.resolvedPath, input.allowedRoots);
}

/**
 * Exact Hermes renderer-private locations in addition to the name-component policy.
 * `workspaceCredentialPath` may point at a named profile rather than the base
 * profile, so its parent is included as a second profile home.
 */
export function hermesRendererCredentialPaths(
  hermesHome: string,
  workspaceCredentialPath?: string,
  consoleTokenPath?: string,
): string[] {
  const profileHomes = new Set([hermesHome]);
  if (workspaceCredentialPath) {
    profileHomes.add(dirname(dirname(workspaceCredentialPath)));
  }
  const paths = new Set(
    [...profileHomes].flatMap((home) => [
      join(home, ".env"),
      join(home, ".credentials.json"),
      join(home, ".op.env"),
      join(home, "auth.json"),
      join(home, "browser"),
      join(home, "browser-data"),
      join(home, "browser-profile"),
      join(home, "config.yaml"),
      join(home, "config.yml"),
      join(home, "console-kernel-token"),
      join(home, "desktop", "console-kernel-token"),
      join(home, "cookies.json"),
      join(home, "credentials"),
      join(home, "credentials.json"),
      join(home, "desktop.json"),
      join(home, "desktop", "audit"),
      join(home, "desktop", "audit", "workspace-actions.jsonl"),
      join(home, "desktop", "workspace-adoption.json"),
      join(home, "desktop", "workspace-lifecycle-authority.json"),
      join(home, "desktop", "workspace-credentials.json"),
      join(home, "desktop", "workspace-credentials.json.lock"),
      join(home, "mcp-tokens"),
      join(home, "oauth"),
      join(home, "oauth-tokens"),
      join(home, "oauth-tokens.json"),
      join(home, "oauth.json"),
      join(home, "pairing"),
      join(home, "platforms", "pairing"),
      join(home, "session.json"),
      join(home, "token-cache"),
      join(home, "token.json"),
      join(home, "tokens"),
      join(home, "tokens.json"),
      join(home, "vault"),
      join(home, "webui", "sessions"),
    ]),
  );
  if (workspaceCredentialPath) {
    paths.add(workspaceCredentialPath);
    paths.add(`${workspaceCredentialPath}.lock`);
  }
  if (consoleTokenPath) paths.add(consoleTokenPath);
  return [...paths];
}

import {
  mkdirSync,
  mkdtempSync,
  existsSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "fs";
import { open as openFileHandle } from "fs/promises";
import { dirname, join } from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seedGenericBridge } from "../console-backend/generic-bridge";
import { ConsoleRouteRegistry } from "../console-backend/registry";
import {
  authorizeRendererFileReadRoot,
  readRendererFileBytes,
  readRendererFileBinary,
  readRendererDirectory,
  readRendererImageFile,
  readRendererTextFile,
  rendererFileExists,
  resolveRendererFilePath,
  stageRendererFileForConversion,
} from "../src/main/renderer-file-read";
import {
  canReadRendererPath,
  hermesRendererCredentialPaths,
  isSensitiveRendererReadPath,
} from "../src/main/renderer-file-read-policy";

const scratchDirs: string[] = [];
const originalConsoleRoots = process.env.CONSOLE_FS_ROOTS;
const SENSITIVE_PROFILE_STORES = [
  {
    name: "desktop.json",
    content: '{"remoteApiKey":"desktop-json-secret"}',
    secret: "desktop-json-secret",
  },
  {
    name: "Desktop.JSON",
    content: '{"remoteApiKey":"desktop-json-case-secret"}',
    secret: "desktop-json-case-secret",
  },
  {
    name: "config.yaml",
    content: "api_server:\n  token: config-yaml-secret\n",
    secret: "config-yaml-secret",
  },
  {
    name: "CONFIG.YAML",
    content: "api_server:\n  token: config-yaml-case-secret\n",
    secret: "config-yaml-case-secret",
  },
  {
    name: "config.yml",
    content: "api_server:\n  token: config-yml-secret\n",
    secret: "config-yml-secret",
  },
  {
    name: "Config.YML",
    content: "api_server:\n  token: config-yml-case-secret\n",
    secret: "config-yml-case-secret",
  },
  {
    name: "credentials.json",
    content: '{"accessToken":"credentials-json-secret"}',
    secret: "credentials-json-secret",
  },
  {
    name: "CREDENTIALS.JSON",
    content: '{"accessToken":"credentials-json-case-secret"}',
    secret: "credentials-json-case-secret",
  },
  {
    name: ".credentials.json",
    content: '{"accessToken":"dot-credentials-json-secret"}',
    secret: "dot-credentials-json-secret",
  },
  {
    name: ".CREDENTIALS.JSON",
    content: '{"accessToken":"dot-credentials-json-case-secret"}',
    secret: "dot-credentials-json-case-secret",
  },
  {
    name: "AUTH.JSON",
    content: '{"accessToken":"auth-json-case-secret"}',
    secret: "auth-json-case-secret",
  },
  {
    name: "WORKSPACE-CREDENTIALS.JSON",
    content: '{"accessToken":"workspace-credentials-case-secret"}',
    secret: "workspace-credentials-case-secret",
  },
  {
    name: "workspace-credentials.json.lock",
    content: '{"pid":1234}',
    secret: "1234",
  },
  {
    name: "workspace-credentials.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.lock",
    content: '{"pid":1234}',
    secret: "1234",
  },
  {
    name: "workspace-credentials.json.1234.aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.tmp",
    content: '{"accessToken":"workspace-credentials-temp-secret"',
    secret: "workspace-credentials-temp-secret",
  },
  {
    name: "workspace-adoption.json",
    content: '{"version":1,"adoption":"workspace-adoption-secret"}',
    secret: "workspace-adoption-secret",
  },
  {
    name: "WORKSPACE-ADOPTION.JSON",
    content: '{"version":1,"adoption":"workspace-adoption-case-secret"}',
    secret: "workspace-adoption-case-secret",
  },
  {
    name: "workspace-lifecycle-authority.json",
    content: '{"version":1,"authority":"workspace-authority-secret"}',
    secret: "workspace-authority-secret",
  },
  {
    name: "WORKSPACE-LIFECYCLE-AUTHORITY.JSON",
    content: '{"version":1,"authority":"workspace-authority-case-secret"}',
    secret: "workspace-authority-case-secret",
  },
  {
    name: "workspace-actions.jsonl",
    content: '{"action":"workspace-actions-secret"}',
    secret: "workspace-actions-secret",
  },
  {
    name: "WORKSPACE-ACTIONS.JSONL",
    content: '{"action":"workspace-actions-case-secret"}',
    secret: "workspace-actions-case-secret",
  },
] as const;

const HERMES_CREDENTIAL_COMPONENT_PATHS = [
  "mcp-tokens/record.json",
  "credentials/record.json",
  "pairing/record.json",
  "platforms/pairing/record.json",
  "vault/record.json",
  "webui/sessions/record.json",
  "oauth/record.json",
  "oauth-tokens/record.json",
  "browser/record.json",
  "browser-data/record.json",
  "browser-profile/record.json",
  "token-cache/record.json",
  "tokens/record.json",
] as const;

const HERMES_CREDENTIAL_BASENAMES = [
  ".op.env",
  "oauth.json",
  "oauth-tokens.json",
  "token.json",
  "tokens.json",
  "session.json",
  "cookies.json",
  "console-kernel-token",
  "operator-token",
  "workspace-credentials.json.lock",
  "workspace-credentials.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.lock",
  "workspace-credentials.json.1234.aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.tmp",
] as const;

const HERMES_CREDENTIAL_RELATIVE_PATHS = [
  ...HERMES_CREDENTIAL_COMPONENT_PATHS,
  ...HERMES_CREDENTIAL_BASENAMES,
] as const;

const RAW_DATABASE_BASENAMES = [
  "state.db",
  "sessions.db",
  "shared-state.db",
  "projects.db",
  "response_store.db",
  "kanban.db",
  "archive.sqlite",
  "thread.sqlite3",
] as const;

const RAW_DATABASE_SIDECAR_SUFFIXES = ["-wal", "-shm", "-journal"] as const;

const RAW_DATABASE_AND_SIDECAR_BASENAMES = [
  ...RAW_DATABASE_BASENAMES,
  ...["state.db", "sessions.sqlite", "thread.sqlite3"].flatMap((basename) =>
    RAW_DATABASE_SIDECAR_SUFFIXES.map((suffix) => `${basename}${suffix}`),
  ),
] as const;

const SAFE_DATABASE_NEAR_MATCH_PATHS = [
  "state.db.json",
  "sessions.db.backup",
  "shared-state.sqlite.example.json",
  "projects.sqlite3.schema.yml",
  "response_store.db-export.yaml",
  "kanban.db-wal.json",
  "project-state.csv",
  "session-index.json",
  "shared-settings.yaml",
] as const;

const SAFE_PROJECT_DOCUMENT_PATHS = [
  "config.json",
  "settings.json",
  "data.json",
  "data.csv",
  "data.yaml",
  "sessions/record.json",
  "webui/session-cache/record.json",
  "oauth-client/config.json",
  "browser-profile.schema.json",
  "mcp-tokens.example.json",
  "platforms/pairing-guide/config.json",
  "webui/sessions-archive/record.json",
  "oauth-tokens.example.json",
  "browser-utils/config.json",
  "browser-data.schema.json",
  "token-cache.notes.json",
  "token.schema.json",
  "tokens.example.json",
  "credentials.example.json",
  ".op.env.example",
  "console-kernel-token.txt",
  "session.schema.json",
  "cookies.schema.json",
  "audit/record.jsonl",
  "audit/workspace-actions.schema.json",
  "desktop/audit-notes/workspace-adoption.example.json",
  "workspace-actions.jsonl.example",
  "workspace-adoption.json.backup",
] as const;

function pathWithSeparator(
  root: string,
  relativePath: string,
  separator: "/" | "\\",
): string {
  return `${root}${separator}${relativePath.replaceAll("/", separator)}`;
}

function mixedCase(value: string): string {
  let letterIndex = 0;
  return [...value]
    .map((character) => {
      if (!/[a-z]/i.test(character)) return character;
      const next =
        letterIndex++ % 2 === 0
          ? character.toUpperCase()
          : character.toLowerCase();
      return next;
    })
    .join("");
}

function scratchRoot(): string {
  const root = mkdtempSync(join(__dirname, ".renderer-file-read-"));
  scratchDirs.push(root);
  return root;
}

async function kernelRegistry(root: string): Promise<ConsoleRouteRegistry> {
  process.env.CONSOLE_FS_ROOTS = root;
  const registry = new ConsoleRouteRegistry();
  await seedGenericBridge(registry, new Map());
  return registry;
}

type FileHandleReadPrototype = {
  read(
    buffer: Buffer,
    offset: number,
    length: number,
    position: number,
  ): Promise<{ bytesRead: number; buffer: Buffer }>;
};

async function rendererReadPrototype(
  filePath: string,
): Promise<FileHandleReadPrototype> {
  const probe = await openFileHandle(filePath, "r");
  try {
    return Object.getPrototypeOf(probe) as FileHandleReadPrototype;
  } finally {
    await probe.close();
  }
}

async function expectRendererFileDeniedEverywhere(
  filePath: string,
  options: {
    allowedRoots: readonly string[];
    deniedPaths?: readonly string[];
  },
  registry: ConsoleRouteRegistry,
  secret: string,
): Promise<void> {
  await expect(resolveRendererFilePath(filePath, options)).resolves.toBeNull();
  await expect(
    readRendererTextFile(filePath, undefined, options),
  ).resolves.toBeNull();
  await expect(readRendererFileBytes(filePath, options)).resolves.toBeNull();
  await expect(readRendererFileBinary(filePath, options)).resolves.toBeNull();
  await expect(rendererFileExists(filePath, options)).resolves.toBe(false);
  await expect(readRendererImageFile(filePath, options)).resolves.toBeNull();
  await expect(
    stageRendererFileForConversion(filePath, options),
  ).resolves.toBeNull();

  await expect(
    registry.get("readFile")!.handler([filePath]),
  ).resolves.toBeNull();
  await expect(
    registry.get("readImageFile")!.handler([filePath]),
  ).resolves.toBeNull();
  await expect(
    registry.get("readMediaFile")!.handler([filePath]),
  ).resolves.toBeNull();
  await expect(
    registry.get("mediaFileExists")!.handler([filePath]),
  ).resolves.toBe(false);
  await expect(
    registry
      .get("saveMediaFile")!
      .handler([filePath, "renderer-secret-copy.json"]),
  ).resolves.toBe(false);

  for (const channel of ["convertFileToMarkdown", "wikiIngestFileAsMarkdown"]) {
    const outcome = await registry.get(channel)!.handler([filePath]);
    expect(outcome, `${channel}: ${filePath}`).toMatchObject({
      success: false,
    });
    expect(JSON.stringify(outcome)).not.toContain(secret);
    expect(JSON.stringify(outcome)).not.toContain(filePath);
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  if (originalConsoleRoots === undefined) {
    delete process.env.CONSOLE_FS_ROOTS;
  } else {
    process.env.CONSOLE_FS_ROOTS = originalConsoleRoots;
  }
  for (const dir of scratchDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("renderer file reads", () => {
  it("blocks credential JSON from every kernel converter and media route", async () => {
    const root = scratchRoot();
    const credentialPath = join(root, "workspace-credentials.json");
    const secret = "renderer-exfiltration-must-not-happen";
    writeFileSync(
      credentialPath,
      JSON.stringify({ accessToken: secret }),
      "utf-8",
    );
    const registry = await kernelRegistry(root);

    const converted = await registry
      .get("convertFileToMarkdown")!
      .handler([credentialPath]);
    expect(converted).toMatchObject({
      success: false,
    });
    expect(JSON.stringify(converted)).not.toContain(secret);
    expect(JSON.stringify(converted)).not.toContain(credentialPath);

    const ingested = await registry
      .get("wikiIngestFileAsMarkdown")!
      .handler([credentialPath]);
    expect(ingested).toMatchObject({ success: false });
    expect(JSON.stringify(ingested)).not.toContain(secret);
    expect(JSON.stringify(ingested)).not.toContain(credentialPath);

    await expect(
      registry.get("readMediaFile")!.handler([credentialPath]),
    ).resolves.toBeNull();
    await expect(
      registry.get("mediaFileExists")!.handler([credentialPath]),
    ).resolves.toBe(false);
    await expect(
      registry
        .get("saveMediaFile")!
        .handler([credentialPath, "workspace-credentials.json"]),
    ).resolves.toBe(false);
  });

  it("keeps an authorized JSON converter route working through staging", async () => {
    const root = scratchRoot();
    const sourcePath = join(root, "notes.json");
    writeFileSync(sourcePath, '{"safe":true}', "utf-8");
    const registry = await kernelRegistry(root);

    const converted = await registry
      .get("convertFileToMarkdown")!
      .handler([sourcePath]);
    expect(converted).toMatchObject({ success: true });
    expect(JSON.stringify(converted)).toContain("safe");
  });

  it("blocks a workspace credential file inside an allowed kernel root", async () => {
    const root = scratchRoot();
    const credentialPath = join(root, "desktop", "workspace-credentials.json");
    mkdirSync(join(root, "desktop"));
    writeFileSync(
      credentialPath,
      JSON.stringify({ accessToken: "renderer-must-not-see-this" }),
    );
    const registry = await kernelRegistry(root);

    const handler = registry.get("readFile");
    expect(handler).toBeDefined();
    await expect(handler!.handler([credentialPath])).resolves.toBeNull();
  });

  it("blocks sensitive paths on the kernel image channel", async () => {
    const root = scratchRoot();
    const envImage = join(root, ".env.preview.png");
    writeFileSync(envImage, "not a real image, but a secret-bearing payload");
    const registry = await kernelRegistry(root);

    const handler = registry.get("readImageFile");
    expect(handler).toBeDefined();
    await expect(handler!.handler([envImage])).resolves.toBeNull();
  });

  it("filters sensitive directory entries and keeps safe entries sorted", async () => {
    const root = scratchRoot();
    mkdirSync(join(root, "z-dir"));
    mkdirSync(join(root, "a-dir"));
    mkdirSync(join(root, ".ssh"));
    mkdirSync(join(root, "secrets"));
    writeFileSync(join(root, "z.ts"), "z");
    writeFileSync(join(root, "a.ts"), "a");
    writeFileSync(join(root, ".env.local"), "SECRET=x");
    writeFileSync(join(root, "auth.json"), '{"accessToken":"secret"}');
    const registry = await kernelRegistry(root);

    const handler = registry.get("readDirectory");
    expect(handler).toBeDefined();
    await expect(handler!.handler([root])).resolves.toEqual([
      { name: "a-dir", isDirectory: true },
      { name: "z-dir", isDirectory: true },
      { name: "a.ts", isDirectory: false },
      { name: "z.ts", isDirectory: false },
    ]);
  });

  it("keeps legitimate workspace text readable", async () => {
    const root = scratchRoot();
    const filePath = join(root, "README.md");
    writeFileSync(filePath, "legitimate workspace content");
    const registry = await kernelRegistry(root);

    const handler = registry.get("readFile");
    expect(handler).toBeDefined();
    await expect(handler!.handler([filePath])).resolves.toEqual({
      content: "legitimate workspace content",
      truncated: false,
    });
  });

  it("applies the pure policy to sensitive names regardless of casing", () => {
    for (const path of [
      "profile/desktop.json",
      "profile/Desktop.JSON",
      "profile/config.yaml",
      "profile/CONFIG.YAML",
      "profile/config.yml",
      "profile/Config.YML",
      "profile/credentials.json",
      "profile/CREDENTIALS.JSON",
      "profile/.credentials.json",
      "workspace-credentials.json",
      "nested/AUTH.JSON",
      ".env",
      ".env.production.local",
      ".envrc",
      ".ssh/id_ed25519",
      ".gnupg/private-keys-v1.d",
      "profile/.aws/credentials",
      "profile/.azure/azureProfile.json",
      "repo/SECRETS/config.json",
      "repo/server-private-key.pem",
      "repo/id_rsa",
      "repo/server.crt",
      "repo/keystore.p12",
      "repo/signing-key.p8",
      "repo/deploy.ppk",
    ]) {
      expect(isSensitiveRendererReadPath(path), path).toBe(true);
    }

    for (const path of [
      "src/auth.json-schema.ts",
      "src/desktop.schema.json",
      "src/config.example.yaml",
      "src/config.schema.yml",
      "src/credentials.example.json",
      "src/environment.ts",
      "docs/certificates.md",
      "README.md",
      "package.json",
      "settings.yaml",
      "notes.yml",
      "assets/public-key.pub",
    ]) {
      expect(isSensitiveRendererReadPath(path), path).toBe(false);
    }
  });

  it("recognizes actual Hermes credential stores without broad JSON or YAML bans", () => {
    for (const relativePath of HERMES_CREDENTIAL_RELATIVE_PATHS) {
      for (const renderedPath of [
        pathWithSeparator("/data/profile", relativePath, "/"),
        pathWithSeparator("C:\\data\\profile", mixedCase(relativePath), "\\"),
      ]) {
        expect(isSensitiveRendererReadPath(renderedPath), renderedPath).toBe(
          true,
        );
      }
    }

    for (const relativePath of SAFE_PROJECT_DOCUMENT_PATHS) {
      for (const renderedPath of [
        pathWithSeparator("/work/repo", relativePath, "/"),
        pathWithSeparator("C:\\work\\repo", mixedCase(relativePath), "\\"),
      ]) {
        expect(isSensitiveRendererReadPath(renderedPath), renderedPath).toBe(
          false,
        );
      }
    }
  });

  it("recognizes lifecycle and raw audit stores without broadly banning audit project files", () => {
    for (const relativePath of [
      "workspace-adoption.json",
      "workspace-lifecycle-authority.json",
      "workspace-actions.jsonl",
      "desktop/audit",
      "desktop/audit/workspace-actions.jsonl",
      "desktop/audit/events.jsonl",
    ]) {
      for (const renderedPath of [
        pathWithSeparator("/data/profile", relativePath, "/"),
        pathWithSeparator("C:\\data\\profile", mixedCase(relativePath), "\\"),
      ]) {
        expect(isSensitiveRendererReadPath(renderedPath), renderedPath).toBe(
          true,
        );
      }
    }

    for (const relativePath of [
      "audit/record.jsonl",
      "audit/workspace-actions.schema.json",
      "desktop/audit-notes/workspace-adoption.example.json",
      "workspace-actions.jsonl.example",
      "workspace-adoption.json.backup",
      "workspace-lifecycle-authority.json.backup",
    ]) {
      for (const renderedPath of [
        pathWithSeparator("/work/repo", relativePath, "/"),
        pathWithSeparator("C:\\work\\repo", mixedCase(relativePath), "\\"),
      ]) {
        expect(isSensitiveRendererReadPath(renderedPath), renderedPath).toBe(
          false,
        );
      }
    }
  });

  it("checks requested and resolved paths for every Hermes credential marker", () => {
    for (const relativePath of HERMES_CREDENTIAL_RELATIVE_PATHS) {
      for (const [root, allowedRoot, separator] of [
        ["/data/profile", "/data", "/"],
        ["C:\\data\\profile", "C:\\data", "\\"],
      ] as const) {
        for (const candidate of [relativePath, mixedCase(relativePath)]) {
          const sensitivePath = pathWithSeparator(root, candidate, separator);
          const safeAlias = pathWithSeparator(
            root,
            "attachments/preview.txt",
            separator,
          );
          expect(
            canReadRendererPath({
              requestedPath: sensitivePath,
              resolvedPath: sensitivePath,
              allowedRoots: [allowedRoot],
            }),
            `direct: ${sensitivePath}`,
          ).toBe(false);
          expect(
            canReadRendererPath({
              requestedPath: safeAlias,
              resolvedPath: sensitivePath,
              allowedRoots: [allowedRoot],
            }),
            `resolved: ${sensitivePath}`,
          ).toBe(false);
          expect(
            canReadRendererPath({
              requestedPath: sensitivePath,
              resolvedPath: pathWithSeparator(
                root,
                "attachments/safe.txt",
                separator,
              ),
              allowedRoots: [allowedRoot],
            }),
            `requested: ${sensitivePath}`,
          ).toBe(false);
        }
      }
    }
  });

  it("checks requested and resolved paths for lifecycle stores and the desktop audit subtree", () => {
    for (const relativePath of [
      "desktop/workspace-adoption.json",
      "desktop/workspace-lifecycle-authority.json",
      "desktop/audit/workspace-actions.jsonl",
      "desktop/audit/events.jsonl",
    ]) {
      for (const [root, allowedRoot, separator] of [
        ["/data/profile", "/data", "/"],
        ["C:\\data\\profile", "C:\\data", "\\"],
      ] as const) {
        const sensitivePath = pathWithSeparator(
          root,
          mixedCase(relativePath),
          separator,
        );
        const safeAlias = pathWithSeparator(
          root,
          "attachments/preview.txt",
          separator,
        );

        expect(
          canReadRendererPath({
            requestedPath: sensitivePath,
            resolvedPath: sensitivePath,
            allowedRoots: [allowedRoot],
          }),
          `direct: ${sensitivePath}`,
        ).toBe(false);
        expect(
          canReadRendererPath({
            requestedPath: safeAlias,
            resolvedPath: sensitivePath,
            allowedRoots: [allowedRoot],
          }),
          `resolved: ${sensitivePath}`,
        ).toBe(false);
        expect(
          canReadRendererPath({
            requestedPath: sensitivePath,
            resolvedPath: safeAlias,
            allowedRoots: [allowedRoot],
          }),
          `requested: ${sensitivePath}`,
        ).toBe(false);
      }
    }
  });

  it("refuses exact sensitive profile stores in canReadRendererPath", () => {
    for (const { name } of SENSITIVE_PROFILE_STORES) {
      for (const paths of [
        {
          requestedPath: `/data/profile/${name}`,
          resolvedPath: `/data/profile/${name}`,
          allowedRoots: ["/data/profile"],
        },
        {
          requestedPath: `C:\\data\\profile\\${name}`,
          resolvedPath: `C:\\data\\profile\\${name}`,
          allowedRoots: ["C:\\data\\profile"],
        },
      ]) {
        expect(canReadRendererPath(paths), name).toBe(false);
      }
    }
  });

  it("refuses a safe-looking alias whose real target is a profile store", () => {
    for (const { name } of SENSITIVE_PROFILE_STORES) {
      for (const paths of [
        {
          requestedPath: "/data/attachments/preview.txt",
          resolvedPath: `/data/profile/${name}`,
          allowedRoots: ["/data"],
        },
        {
          requestedPath: "C:\\data\\attachments\\preview.txt",
          resolvedPath: `C:\\data\\profile\\${name}`,
          allowedRoots: ["C:\\data"],
        },
      ]) {
        expect(canReadRendererPath(paths), name).toBe(false);
      }
    }
  });

  it("classifies SQLite databases and sidecars case-insensitively without blocking near matches", () => {
    for (const name of RAW_DATABASE_AND_SIDECAR_BASENAMES) {
      for (const renderedName of [name, mixedCase(name)]) {
        for (const path of [
          `/data/profile/${renderedName}`,
          `C:\\data\\profile\\${renderedName}`,
        ]) {
          expect(isSensitiveRendererReadPath(path), path).toBe(true);
        }
      }
    }

    for (const path of SAFE_DATABASE_NEAR_MATCH_PATHS) {
      for (const renderedPath of [
        `/work/repo/${path}`,
        `C:\\work\\repo\\${mixedCase(path)}`,
      ]) {
        expect(isSensitiveRendererReadPath(renderedPath), renderedPath).toBe(
          false,
        );
      }
    }
  });

  it("checks requested and resolved paths for SQLite databases and sidecars", () => {
    for (const name of RAW_DATABASE_AND_SIDECAR_BASENAMES) {
      for (const [root, allowedRoot, separator] of [
        ["/data/profile", "/data", "/"],
        ["C:\\data\\profile", "C:\\data", "\\"],
      ] as const) {
        const sensitivePath = pathWithSeparator(
          root,
          mixedCase(name),
          separator,
        );
        const safeAlias = pathWithSeparator(
          root,
          "attachments/preview.png",
          separator,
        );

        expect(
          canReadRendererPath({
            requestedPath: sensitivePath,
            resolvedPath: sensitivePath,
            allowedRoots: [allowedRoot],
          }),
          `direct: ${sensitivePath}`,
        ).toBe(false);
        expect(
          canReadRendererPath({
            requestedPath: safeAlias,
            resolvedPath: sensitivePath,
            allowedRoots: [allowedRoot],
          }),
          `resolved: ${sensitivePath}`,
        ).toBe(false);
        expect(
          canReadRendererPath({
            requestedPath: sensitivePath,
            resolvedPath: safeAlias,
            allowedRoots: [allowedRoot],
          }),
          `requested: ${sensitivePath}`,
        ).toBe(false);
      }
    }
  });

  it("enumerates exact credential stores for default and named profile homes", () => {
    const configuredTokenPath =
      "/run/cubecloud-console/configured-operator-token";
    const paths = hermesRendererCredentialPaths(
      "/data/hermes",
      "/data/hermes/profiles/work/desktop/workspace-credentials.json",
      configuredTokenPath,
    );
    expect(paths).toContain(configuredTokenPath);

    for (const home of ["/data/hermes", "/data/hermes/profiles/work"]) {
      for (const name of [
        ".env",
        ".credentials.json",
        "auth.json",
        "config.yaml",
        "config.yml",
        "credentials.json",
        "desktop.json",
      ]) {
        expect(paths).toContain(join(home, name));
      }
      expect(paths).toContain(
        join(home, "desktop", "workspace-credentials.json"),
      );
      expect(paths).toContain(
        join(home, "desktop", "workspace-credentials.json.lock"),
      );
      expect(paths).toContain(join(home, "desktop", "workspace-adoption.json"));
      expect(paths).toContain(
        join(home, "desktop", "workspace-lifecycle-authority.json"),
      );
      expect(paths).toContain(join(home, "desktop", "audit"));
      expect(paths).toContain(
        join(home, "desktop", "audit", "workspace-actions.jsonl"),
      );
      expect(paths).toContain(join(home, "desktop", "console-kernel-token"));
      for (const relativePath of [
        "mcp-tokens",
        "pairing",
        "platforms/pairing",
        "webui/sessions",
        "vault",
        "token-cache",
        "console-kernel-token",
      ]) {
        expect(paths).toContain(join(home, ...relativePath.split("/")));
      }
    }
  });

  it("rejects a safe-looking alias when its resolved target is sensitive", () => {
    expect(
      canReadRendererPath({
        requestedPath: "/work/repo/preview.png",
        resolvedPath: "/work/repo/.env.preview.png",
        allowedRoots: ["/work/repo"],
      }),
    ).toBe(false);
  });

  it("rejects symlinks to sensitive files inside an allowed root", async () => {
    const root = scratchRoot();
    const targetDirectory = join(root, "target");
    const credentialPath = join(targetDirectory, "auth.json");
    const aliasPath = join(root, "attachment", "auth.json");
    mkdirSync(targetDirectory);
    writeFileSync(credentialPath, '{"accessToken":"secret"}', "utf-8");
    symlinkSync(
      targetDirectory,
      join(root, "attachment"),
      process.platform === "win32" ? "junction" : "dir",
    );

    await expect(
      readRendererTextFile(aliasPath, undefined, { allowedRoots: [root] }),
    ).resolves.toBeNull();
  });

  it("stages a stable converter copy with the original extension and cleans it up", async () => {
    const root = scratchRoot();
    const sourceDirectory = join(root, "source");
    const swappedDirectory = join(root, "swapped");
    mkdirSync(sourceDirectory);
    mkdirSync(swappedDirectory);
    const sourcePath = join(sourceDirectory, "report.json");
    const aliasDirectory = join(root, "attachment");
    const aliasPath = join(aliasDirectory, "report.json");
    const original = '{"safe":"snapshot"}';
    const swappedSecret = '{"accessToken":"swapped-secret"}';
    writeFileSync(sourcePath, original, "utf-8");
    symlinkSync(
      sourceDirectory,
      aliasDirectory,
      process.platform === "win32" ? "junction" : "dir",
    );

    const staged = await stageRendererFileForConversion(aliasPath, {
      allowedRoots: [root],
    });
    expect(staged).not.toBeNull();
    expect(staged!.path.endsWith(".json")).toBe(true);
    expect(staged!.path).not.toBe(sourcePath);
    expect(readFileSync(staged!.path, "utf-8")).toBe(original);

    rmSync(aliasDirectory);
    symlinkSync(
      swappedDirectory,
      aliasDirectory,
      process.platform === "win32" ? "junction" : "dir",
    );
    writeFileSync(
      join(swappedDirectory, "report.json"),
      swappedSecret,
      "utf-8",
    );
    expect(readFileSync(staged!.path, "utf-8")).toBe(original);

    await staged!.cleanup();
    expect(existsSync(staged!.path)).toBe(false);
  });

  it("denies binary reads and converter staging for secret extensions", async () => {
    const root = scratchRoot();
    const privateKey = join(root, "deployment.pem");
    writeFileSync(privateKey, "PRIVATE KEY", "utf-8");
    const options = { allowedRoots: [root] };

    await expect(
      readRendererFileBinary(privateKey, options),
    ).resolves.toBeNull();
    await expect(
      stageRendererFileForConversion(privateKey, options),
    ).resolves.toBeNull();
  });

  it("bounds default text reads without allocating the full sparse file", async () => {
    const root = scratchRoot();
    const filePath = join(root, "large.txt");
    const defaultLimit = 100 * 1024;
    writeFileSync(filePath, "");
    truncateSync(filePath, defaultLimit + 4096);
    const prototype = await rendererReadPrototype(filePath);
    const readSpy = vi.spyOn(prototype, "read");

    const result = await readRendererTextFile(filePath, undefined, {
      allowedRoots: [root],
    });

    expect(result).not.toBeNull();
    expect(result!.content).toHaveLength(defaultLimit);
    expect(result!.truncated).toBe(true);
    expect(readSpy).toHaveBeenCalled();
    for (const [buffer] of readSpy.mock.calls) {
      expect(buffer.byteLength).toBeLessThanOrEqual(defaultLimit + 1);
    }
  });

  it("clamps renderer text requests to the absolute one MiB cap", async () => {
    const root = scratchRoot();
    const filePath = join(root, "oversized-request.txt");
    const absoluteLimit = 1024 * 1024;
    writeFileSync(filePath, "");
    truncateSync(filePath, absoluteLimit + 4096);

    const result = await readRendererTextFile(filePath, absoluteLimit * 4, {
      allowedRoots: [root],
    });

    expect(result).not.toBeNull();
    expect(result!.content).toHaveLength(absoluteLimit);
    expect(result!.truncated).toBe(true);
  });

  it("rejects oversized binary files from verified handle metadata", async () => {
    const root = scratchRoot();
    const filePath = join(root, "large.bin");
    writeFileSync(filePath, "");
    truncateSync(filePath, 25 * 1024 * 1024 + 1);
    const prototype = await rendererReadPrototype(filePath);
    const readSpy = vi.spyOn(prototype, "read");

    await expect(
      readRendererFileBinary(filePath, { allowedRoots: [root] }),
    ).resolves.toBeNull();
    expect(readSpy).not.toHaveBeenCalled();
  });

  it("bounds binary reads when an authorized file grows after fstat", async () => {
    const root = scratchRoot();
    const filePath = join(root, "growing.bin");
    const limit = 16;
    writeFileSync(filePath, "tiny");
    const prototype = await rendererReadPrototype(filePath);
    const originalRead = prototype.read;
    const readSpy = vi.spyOn(prototype, "read");
    readSpy.mockImplementationOnce(function (
      this: FileHandleReadPrototype,
      buffer,
      offset,
      length,
      position,
    ) {
      truncateSync(filePath, limit + 32);
      return originalRead.call(this, buffer, offset, length, position);
    });

    await expect(
      readRendererFileBinary(filePath, { allowedRoots: [root] }, limit),
    ).resolves.toBeNull();
    expect(readSpy).toHaveBeenCalled();
    for (const [buffer] of readSpy.mock.calls) {
      expect(buffer.byteLength).toBeLessThanOrEqual(limit + 1);
    }
  });

  it("marks text truncated when an authorized file grows after fstat", async () => {
    const root = scratchRoot();
    const filePath = join(root, "growing.txt");
    const limit = 8;
    writeFileSync(filePath, "tiny");
    const prototype = await rendererReadPrototype(filePath);
    const originalRead = prototype.read;
    const readSpy = vi.spyOn(prototype, "read");
    readSpy.mockImplementationOnce(function (
      this: FileHandleReadPrototype,
      buffer,
      offset,
      length,
      position,
    ) {
      truncateSync(filePath, limit + 16);
      return originalRead.call(this, buffer, offset, length, position);
    });

    const result = await readRendererTextFile(filePath, limit, {
      allowedRoots: [root],
    });

    expect(result).toEqual({
      content: "tiny\0\0\0\0",
      truncated: true,
    });
    expect(readSpy).toHaveBeenCalled();
    for (const [buffer] of readSpy.mock.calls) {
      expect(buffer.byteLength).toBeLessThanOrEqual(limit + 1);
    }
  });

  it("rejects sparse files above the binary consumer caps in the console", async () => {
    const root = scratchRoot();
    const registry = await kernelRegistry(root);
    const textPath = join(root, "large.txt");
    const imagePath = join(root, "large.png");
    const conversionPath = join(root, "large-conversion.txt");
    writeFileSync(textPath, "");
    truncateSync(textPath, 100 * 1024 + 1);
    writeFileSync(imagePath, "");
    truncateSync(imagePath, 25 * 1024 * 1024 + 1);
    writeFileSync(conversionPath, "");
    truncateSync(conversionPath, 64 * 1024 * 1024 + 1);

    await expect(
      registry.get("readFile")!.handler([textPath]),
    ).resolves.toEqual({
      content: expect.any(String),
      truncated: true,
    });
    await expect(
      registry.get("readImageFile")!.handler([imagePath]),
    ).resolves.toBeNull();
    await expect(
      registry.get("readMediaFile")!.handler([imagePath]),
    ).resolves.toBeNull();
    await expect(
      registry.get("saveMediaFile")!.handler([imagePath, "large-copy.png"]),
    ).resolves.toBe(false);
    await expect(
      registry.get("convertFileToMarkdown")!.handler([conversionPath]),
    ).resolves.toMatchObject({ success: false });
    await expect(
      registry.get("wikiIngestFileAsMarkdown")!.handler([conversionPath]),
    ).resolves.toMatchObject({ success: false });
  });

  it("rejects exact Hermes credential paths even with a nonstandard name", () => {
    expect(
      canReadRendererPath({
        requestedPath: "/data/profile/desktop/credential-store.bin",
        resolvedPath: "/data/profile/desktop/credential-store.bin",
        allowedRoots: ["/data/profile"],
        deniedPaths: ["/data/profile/desktop/credential-store.bin"],
      }),
    ).toBe(false);
  });

  it("Electron-shared handlers resolve symlinks and block outside targets", async () => {
    const root = scratchRoot();
    const outside = scratchRoot();
    const outsideFile = join(outside, "outside.txt");
    writeFileSync(outsideFile, "outside");
    const link = join(root, "outside-link");
    symlinkSync(
      outside,
      link,
      process.platform === "win32" ? "junction" : "dir",
    );

    await expect(
      readRendererTextFile(join(link, "outside.txt"), undefined, {
        allowedRoots: [root],
      }),
    ).resolves.toBeNull();
    await expect(
      readRendererDirectory(link, { allowedRoots: [root] }),
    ).resolves.toBeNull();
    await expect(
      readRendererDirectory(root, { allowedRoots: [root] }),
    ).resolves.toEqual([]);
  });

  it("Electron-shared handlers keep safe files readable and listings filtered", async () => {
    const root = scratchRoot();
    writeFileSync(join(root, "safe.txt"), "safe");
    writeFileSync(join(root, "auth.json"), '{"accessToken":"secret"}');
    writeFileSync(join(root, ".env.preview.png"), "secret");
    const options = { allowedRoots: [root] };

    await expect(
      readRendererTextFile(join(root, "safe.txt"), 2, options),
    ).resolves.toEqual({ content: "sa", truncated: true });
    await expect(
      readRendererTextFile(join(root, "auth.json"), undefined, options),
    ).resolves.toBeNull();
    await expect(
      readRendererImageFile(join(root, ".env.preview.png"), options),
    ).resolves.toBeNull();
    await expect(readRendererDirectory(root, options)).resolves.toEqual([
      { name: "safe.txt", isDirectory: false },
    ]);
  });

  it("Electron-shared reads, directory, exists, image, and staging reject profile stores", async () => {
    const root = scratchRoot();
    const safeFiles = [
      "package.json",
      "settings.yaml",
      "notes.yml",
      "desktop.schema.json",
      "config.example.yaml",
    ];
    for (const name of safeFiles) {
      writeFileSync(join(root, name), '{"safe":true}', "utf-8");
    }
    for (const { name, content } of SENSITIVE_PROFILE_STORES) {
      writeFileSync(join(root, name), content, "utf-8");
    }
    const options = { allowedRoots: [root] };

    for (const { name } of SENSITIVE_PROFILE_STORES) {
      const filePath = join(root, name);
      await expect(
        readRendererTextFile(filePath, undefined, options),
      ).resolves.toBeNull();
      expect(await readRendererFileBinary(filePath, options)).toBeNull();
      expect(await rendererFileExists(filePath, options)).toBe(false);
      expect(await readRendererImageFile(filePath, options)).toBeNull();
      expect(
        await stageRendererFileForConversion(filePath, options),
      ).toBeNull();
    }

    const expectedEntries = safeFiles
      .map((name) => ({ name, isDirectory: false }))
      .sort((a, b) => a.name.localeCompare(b.name));
    await expect(readRendererDirectory(root, options)).resolves.toEqual(
      expectedEntries,
    );
  });

  it("rejects every Hermes credential marker on renderer and console file routes", async () => {
    const root = scratchRoot();
    const registry = await kernelRegistry(root);
    const options = {
      allowedRoots: [root],
      deniedPaths: hermesRendererCredentialPaths(root),
    };

    for (const [variant, renderPath] of [
      ["lower", (value: string) => value],
      ["mixed", mixedCase],
    ] as const) {
      for (const [
        index,
        relativePath,
      ] of HERMES_CREDENTIAL_RELATIVE_PATHS.entries()) {
        const renderedPath = renderPath(relativePath);
        const sampleRoot = join(root, `${variant}-${index}`);
        const filePath = join(sampleRoot, ...renderedPath.split("/"));
        const secret = `renderer-${variant}-${index}-secret`;
        mkdirSync(dirname(filePath), { recursive: true });
        writeFileSync(filePath, JSON.stringify({ secret }), "utf-8");

        await expectRendererFileDeniedEverywhere(
          filePath,
          options,
          registry,
          secret,
        );

        const directoryPath = dirname(filePath);
        if (relativePath.includes("/")) {
          await expect(
            authorizeRendererFileReadRoot(directoryPath),
          ).resolves.toBeNull();
          await expect(
            readRendererDirectory(directoryPath, options),
          ).resolves.toBeNull();
          await expect(
            registry.get("readDirectory")!.handler([directoryPath]),
          ).resolves.toBeNull();
        } else {
          await expect(
            readRendererDirectory(directoryPath, options),
          ).resolves.toEqual([]);
          await expect(
            registry.get("readDirectory")!.handler([directoryPath]),
          ).resolves.toEqual([]);
        }
      }
    }

    for (const [index, relativePath] of SAFE_PROJECT_DOCUMENT_PATHS.entries()) {
      const filePath = join(root, "safe", index.toString(), relativePath);
      mkdirSync(dirname(filePath), { recursive: true });
      writeFileSync(filePath, '{"safe":true}\n', "utf-8");
      await expect(
        readRendererTextFile(filePath, undefined, options),
      ).resolves.toEqual({ content: '{"safe":true}\n', truncated: false });
      await expect(rendererFileExists(filePath, options)).resolves.toBe(true);
      await expect(
        registry.get("readFile")!.handler([filePath]),
      ).resolves.toEqual({ content: '{"safe":true}\n', truncated: false });
    }
  });

  it("denies lifecycle and audit stores across directory, text, converter, wiki, and media routes", async () => {
    const root = scratchRoot();
    const desktopDirectory = join(root, "desktop");
    const auditDirectory = join(desktopDirectory, "audit");
    const registry = await kernelRegistry(root);
    const options = {
      allowedRoots: [root],
      deniedPaths: hermesRendererCredentialPaths(root),
    };
    const files = [
      {
        path: join(desktopDirectory, "workspace-adoption.json"),
        secret: "renderer-lifecycle-secret",
      },
      {
        path: join(desktopDirectory, "workspace-lifecycle-authority.json"),
        secret: "renderer-lifecycle-authority-secret",
      },
      {
        path: join(auditDirectory, "workspace-actions.jsonl"),
        secret: "renderer-audit-secret",
      },
      {
        path: join(auditDirectory, "unpublished-events.jsonl"),
        secret: "renderer-audit-subtree-secret",
      },
    ];

    for (const file of files) {
      mkdirSync(dirname(file.path), { recursive: true });
      writeFileSync(file.path, file.secret, "utf-8");
      await expectRendererFileDeniedEverywhere(
        file.path,
        options,
        registry,
        file.secret,
      );
    }

    const safeDesktopFile = join(desktopDirectory, "audit-notes.md");
    const safeProjectAuditFile = join(
      root,
      "project",
      "audit",
      "review-notes.jsonl",
    );
    mkdirSync(dirname(safeProjectAuditFile), { recursive: true });
    writeFileSync(safeDesktopFile, "audit notes\n", "utf-8");
    writeFileSync(safeProjectAuditFile, '{"safe":true}\n', "utf-8");

    await expect(
      readRendererDirectory(desktopDirectory, options),
    ).resolves.toEqual([{ name: "audit-notes.md", isDirectory: false }]);
    await expect(
      registry.get("readDirectory")!.handler([desktopDirectory]),
    ).resolves.toEqual([{ name: "audit-notes.md", isDirectory: false }]);
    await expect(
      authorizeRendererFileReadRoot(auditDirectory),
    ).resolves.toBeNull();
    await expect(
      readRendererDirectory(auditDirectory, options),
    ).resolves.toBeNull();
    await expect(
      registry.get("readDirectory")!.handler([auditDirectory]),
    ).resolves.toBeNull();

    for (const safePath of [safeDesktopFile, safeProjectAuditFile]) {
      await expect(
        readRendererTextFile(safePath, undefined, options),
      ).resolves.not.toBeNull();
      await expect(rendererFileExists(safePath, options)).resolves.toBe(true);
      await expect(
        registry.get("readFile")!.handler([safePath]),
      ).resolves.not.toBeNull();
    }
  });

  it("denies SQLite databases and sidecars on every renderer and console file route", async () => {
    const root = scratchRoot();
    const registry = await kernelRegistry(root);
    const options = { allowedRoots: [root] };

    for (const path of SAFE_DATABASE_NEAR_MATCH_PATHS) {
      writeFileSync(join(root, path), `safe:${path}\n`, "utf-8");
    }

    for (const [index, name] of RAW_DATABASE_AND_SIDECAR_BASENAMES.entries()) {
      const renderedName = index % 2 === 0 ? name : mixedCase(name);
      const filePath = join(root, renderedName);
      const secret = `raw-database-${index}-secret`;
      writeFileSync(filePath, secret, "utf-8");
      await expectRendererFileDeniedEverywhere(
        filePath,
        options,
        registry,
        secret,
      );
    }

    const expectedSafeEntries = SAFE_DATABASE_NEAR_MATCH_PATHS.map((name) => ({
      name,
      isDirectory: false,
    })).sort((a, b) => a.name.localeCompare(b.name));
    await expect(readRendererDirectory(root, options)).resolves.toEqual(
      expectedSafeEntries,
    );
    await expect(
      registry.get("readDirectory")!.handler([root]),
    ).resolves.toEqual(expectedSafeEntries);

    for (const name of SAFE_DATABASE_NEAR_MATCH_PATHS) {
      const filePath = join(root, name);
      const content = `safe:${name}\n`;
      await expect(
        readRendererTextFile(filePath, undefined, options),
      ).resolves.toEqual({ content, truncated: false });
      await expect(rendererFileExists(filePath, options)).resolves.toBe(true);
      await expect(
        registry.get("readFile")!.handler([filePath]),
      ).resolves.toEqual({ content, truncated: false });
    }
  });

  it("rejects safe-looking symlink aliases whose resolved paths use Hermes markers", async () => {
    const root = scratchRoot();
    const registry = await kernelRegistry(root);
    const options = {
      allowedRoots: [root],
      deniedPaths: hermesRendererCredentialPaths(root),
    };

    for (const [variant, renderPath] of [
      ["lower", (value: string) => value],
      ["mixed", mixedCase],
    ] as const) {
      for (const [
        index,
        relativePath,
      ] of HERMES_CREDENTIAL_COMPONENT_PATHS.entries()) {
        const renderedPath = renderPath(relativePath);
        const targetFile = join(
          root,
          `target-${variant}-${index}`,
          ...renderedPath.split("/"),
        );
        mkdirSync(dirname(targetFile), { recursive: true });
        const secret = `resolved-${variant}-${index}-secret`;
        writeFileSync(targetFile, JSON.stringify({ secret }), "utf-8");
        const targetImage = join(dirname(targetFile), "preview.png");
        writeFileSync(targetImage, secret, "utf-8");

        const aliasDirectory = join(root, `alias-${variant}-${index}`);
        symlinkSync(
          dirname(targetFile),
          aliasDirectory,
          process.platform === "win32" ? "junction" : "dir",
        );

        await expect(
          authorizeRendererFileReadRoot(aliasDirectory),
        ).resolves.toBeNull();
        await expect(
          readRendererDirectory(aliasDirectory, options),
        ).resolves.toBeNull();
        await expect(
          registry.get("readDirectory")!.handler([aliasDirectory]),
        ).resolves.toBeNull();

        for (const requestedPath of [
          join(aliasDirectory, renderedPath.split("/").at(-1)!),
          join(aliasDirectory, "preview.png"),
        ]) {
          await expectRendererFileDeniedEverywhere(
            requestedPath,
            options,
            registry,
            secret,
          );
        }
      }
    }

    if (process.platform !== "win32") {
      for (const [index, name] of HERMES_CREDENTIAL_BASENAMES.entries()) {
        const renderedName = mixedCase(name);
        const targetFile = join(root, `file-target-${index}`, renderedName);
        mkdirSync(dirname(targetFile), { recursive: true });
        const secret = `resolved-file-${index}-secret`;
        writeFileSync(targetFile, JSON.stringify({ secret }), "utf-8");
        const aliasFile = join(root, `file-alias-${index}.png`);
        symlinkSync(targetFile, aliasFile, "file");

        await expectRendererFileDeniedEverywhere(
          aliasFile,
          options,
          registry,
          secret,
        );
      }
    }
  });

  it("console direct, directory, exists, media, converter, wiki, and save reject profile stores", async () => {
    const root = scratchRoot();
    const safePath = join(root, "project-settings.yaml");
    writeFileSync(safePath, "feature: enabled\n", "utf-8");
    for (const { name, content } of SENSITIVE_PROFILE_STORES) {
      writeFileSync(join(root, name), content, "utf-8");
    }
    const registry = await kernelRegistry(root);

    await expect(
      registry.get("readDirectory")!.handler([root]),
    ).resolves.toEqual([{ name: "project-settings.yaml", isDirectory: false }]);

    for (const { name, secret } of SENSITIVE_PROFILE_STORES) {
      const filePath = join(root, name);
      const direct = await registry.get("readFile")!.handler([filePath]);
      expect(direct, name).toBeNull();

      await expect(
        registry.get("mediaFileExists")!.handler([filePath]),
      ).resolves.toBe(false);
      await expect(
        registry.get("readImageFile")!.handler([filePath]),
      ).resolves.toBeNull();
      await expect(
        registry.get("readMediaFile")!.handler([filePath]),
      ).resolves.toBeNull();
      await expect(
        registry.get("saveMediaFile")!.handler([filePath, "copy.json"]),
      ).resolves.toBe(false);

      for (const channel of [
        "convertFileToMarkdown",
        "wikiIngestFileAsMarkdown",
      ]) {
        const outcome = await registry.get(channel)!.handler([filePath]);
        expect(outcome, `${channel}: ${name}`).toMatchObject({
          success: false,
        });
        expect(JSON.stringify(outcome)).not.toContain(secret);
        expect(JSON.stringify(outcome)).not.toContain(filePath);
      }
    }

    await expect(
      registry.get("readFile")!.handler([safePath]),
    ).resolves.toEqual({ content: "feature: enabled\n", truncated: false });
  });

  it("keeps raw desktop and API token values out of direct and converter results", async () => {
    const root = scratchRoot();
    const desktopPath = join(root, "desktop.json");
    const configPath = join(root, "config.yaml");
    const desktopSecret = "remote-api-key-must-not-leak";
    const configSecret = "api-server-token-must-not-leak";
    writeFileSync(
      desktopPath,
      JSON.stringify({ remoteApiKey: desktopSecret }),
      "utf-8",
    );
    writeFileSync(
      configPath,
      `api_server:\n  token: ${configSecret}\n`,
      "utf-8",
    );
    const options = { allowedRoots: [root] };
    const registry = await kernelRegistry(root);

    for (const [filePath, secret] of [
      [desktopPath, desktopSecret],
      [configPath, configSecret],
    ] as const) {
      const direct = await readRendererTextFile(filePath, undefined, options);
      expect(direct).toBeNull();
      expect(JSON.stringify(direct)).not.toContain(secret);

      const converted = await registry
        .get("convertFileToMarkdown")!
        .handler([filePath]);
      expect(converted).toMatchObject({ success: false });
      expect(JSON.stringify(converted)).not.toContain(secret);
      expect(JSON.stringify(converted)).not.toContain(filePath);
    }
  });

  it("Electron IPC grants roots only through the native picker helper", () => {
    const indexSource = readFileSync(
      join(__dirname, "..", "src", "main", "index.ts"),
      "utf-8",
    );
    expect(indexSource).toContain("rendererFileReadRoots = new Set<string>()");
    expect(indexSource).toContain(
      "const root = await authorizeRendererFileReadRoot(result.filePaths[0])",
    );
    expect(indexSource).toContain("rendererFileReadRoots.add(root)");
    expect(indexSource).toContain("allowedRoots: [...rendererFileReadRoots]");
    expect(indexSource).toMatch(
      /ipcMain\.handle\(\s*"read-directory",[\s\S]*?readElectronRendererDirectory\(dirPath\)/,
    );
    expect(indexSource).toMatch(
      /ipcMain\.handle\(\s*"read-file",[\s\S]*?readElectronRendererTextFile\(filePath, maxBytes\)/,
    );
    expect(indexSource).toMatch(
      /ipcMain\.handle\(\s*"read-image-file",[\s\S]*?readElectronRendererImageFile\(filePath\)/,
    );
    expect(indexSource).not.toContain("readdir(dirPath");
    expect(indexSource).not.toContain("readFile(filePath");
  });

  it("Electron IPC never sends renderer-controlled paths to converter or media modules", () => {
    const indexSource = readFileSync(
      join(__dirname, "..", "src", "main", "index.ts"),
      "utf-8",
    );

    expect(indexSource).not.toContain("convertFileToMarkdown(filePath)");
    expect(indexSource).not.toContain("readMediaAsDataUrl(filePath)");
    expect(indexSource).not.toContain("mediaFileExists(filePath)");
    expect(indexSource).not.toContain(
      "saveMedia(src, name, BrowserWindow.fromWebContents(event.sender))",
    );
    expect(indexSource).toContain("RENDERER_MEDIA_MAX_BYTES");
    expect(indexSource).toContain("RENDERER_LOCAL_SAVE_MAX_BYTES");
    expect(indexSource).toMatch(
      /stageRendererFileForConversion\(\s*filePath,\s*rendererFileReadOptions\(\),\s*RENDERER_CONVERSION_MAX_BYTES,?\s*\)/,
    );
    expect(indexSource).toMatch(
      /readRendererImageFile\(\s*filePath,\s*rendererFileReadOptions\(\),\s*RENDERER_MEDIA_MAX_BYTES,\s*\)/,
    );
    expect(indexSource).toMatch(
      /readRendererFileBinary\(\s*filePath,\s*rendererFileReadOptions\(\),\s*RENDERER_MEDIA_MAX_BYTES,\s*\)/,
    );
    expect(indexSource).toMatch(
      /readRendererFileBinary\(\s*src,\s*rendererFileReadOptions\(\),\s*RENDERER_LOCAL_SAVE_MAX_BYTES,\s*\)/,
    );
  });

  it("keeps the generated routes behind the guarded manual filesystem surface", () => {
    const bridgeSource = readFileSync(
      join(__dirname, "..", "console-backend", "generic-bridge.ts"),
      "utf-8",
    );
    for (const channel of [
      "convert-file-to-markdown",
      "wiki-ingest-file-as-markdown",
      "read-media-file",
      "media-file-exists",
      "save-media-file",
    ]) {
      expect(bridgeSource).toContain(`case "${channel}":`);
    }
    expect(bridgeSource).toContain("RENDERER_MEDIA_MAX_BYTES");
    expect(bridgeSource).toContain("RENDERER_LOCAL_SAVE_MAX_BYTES");
    expect(bridgeSource).toContain("RENDERER_CONVERSION_MAX_BYTES");
    expect(bridgeSource).toMatch(
      /readRendererImageFile\(\s*target,\s*options,\s*RENDERER_MEDIA_MAX_BYTES,\s*\)/,
    );
    expect(bridgeSource).toMatch(
      /readRendererFileBinary\(\s*target,\s*options,\s*RENDERER_MEDIA_MAX_BYTES,\s*\)/,
    );
    expect(bridgeSource).toMatch(
      /readRendererFileBinary\(\s*source,[\s\S]{0,160}RENDERER_LOCAL_SAVE_MAX_BYTES,\s*\)/,
    );
    expect(
      bridgeSource.match(
        /stageRendererFileForConversion\(\s*source,[\s\S]{0,200}RENDERER_CONVERSION_MAX_BYTES,\s*\)/g,
      ),
    ).toHaveLength(2);
    expect(
      existsSync(
        join(__dirname, "..", "console-backend", "dispatch-table.json"),
      ),
    ).toBe(true);
  });
});

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HTTP_METHODS = new Set([
  "DELETE",
  "GET",
  "HEAD",
  "OPTIONS",
  "PATCH",
  "POST",
  "PUT",
  "TRACE",
]);
const COMPONENT_REFERENCE_PREFIX = "#/components/";

const scriptPath = fileURLToPath(import.meta.url);
const workspaceRoot = resolve(dirname(scriptPath), "..");
const defaultSourcePath = join(
  workspaceRoot,
  "resources",
  "workspace-openapi.json",
);
const defaultOutputPath = join(
  workspaceRoot,
  "src",
  "shared",
  "workspace-contract.generated.ts",
);

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function compareStrings(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function canonicalContractValue(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalContractValue);
  }
  if (!isRecord(value)) {
    return value;
  }

  return Object.fromEntries(
    Object.keys(value)
      .filter((key) => key !== "description" || typeof value[key] !== "string")
      .sort(compareStrings)
      .map((key) => [key, canonicalContractValue(value[key])]),
  );
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function contentSchemas(value) {
  if (!isRecord(value)) {
    return {};
  }
  if (Object.hasOwn(value, "$ref")) {
    return { $ref: canonicalContractValue(value.$ref) };
  }

  if (isRecord(value.content)) {
    const schemas = {};
    for (const [mediaType, entry] of Object.entries(value.content).sort(
      ([left], [right]) => compareStrings(left, right),
    )) {
      if (!isRecord(entry)) {
        continue;
      }
      const schemaKey = Object.hasOwn(entry, "schema")
        ? "schema"
        : Object.hasOwn(entry, "itemSchema")
          ? "itemSchema"
          : null;
      if (schemaKey !== null) {
        schemas[mediaType] = canonicalContractValue(entry[schemaKey]);
      }
    }
    return schemas;
  }

  if (Object.hasOwn(value, "schema")) {
    return { schema: canonicalContractValue(value.schema) };
  }
  return {};
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function requestBodySchema(value) {
  if (!isRecord(value)) {
    return {};
  }
  if (Object.hasOwn(value, "$ref")) {
    return { $ref: canonicalContractValue(value.$ref) };
  }

  const result = {};
  if (Object.hasOwn(value, "required")) {
    result.required = canonicalContractValue(value.required);
  }
  const schemas = contentSchemas(value);
  if (Object.keys(schemas).length > 0) {
    result.content = schemas;
  }
  return Object.fromEntries(
    Object.keys(result)
      .sort(compareStrings)
      .map((key) => [key, result[key]]),
  );
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function responseSchemas(value) {
  if (!isRecord(value)) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => compareStrings(left, right))
      .map(([status, response]) => [status, contentSchemas(response)]),
  );
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function resolveComponentReference(document, reference) {
  if (!reference.startsWith(COMPONENT_REFERENCE_PREFIX)) {
    return { tokens: [], value: document };
  }

  const tokens = reference
    .slice(2)
    .split("/")
    .map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"));
  let current = document;
  for (const token of tokens) {
    if (isRecord(current) && Object.hasOwn(current, token)) {
      current = current[token];
      continue;
    }
    if (
      Array.isArray(current) &&
      /^\d+$/.test(token) &&
      Number(token) < current.length
    ) {
      current = current[Number(token)];
      continue;
    }
    const qualifier =
      tokens.length >= 2 && tokens[1] === "schemas" ? "schema " : "";
    throw new Error(`Unresolved component ${qualifier}reference: ${reference}`);
  }
  return { tokens, value: current };
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function reachableComponentSchemas(document, values) {
  const reachable = Object.create(null);
  const visitedReferences = new Set();
  const components = isRecord(document.components) ? document.components : {};
  const schemas = isRecord(components.schemas) ? components.schemas : null;

  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type
  function visit(value) {
    if (isRecord(value)) {
      const reference = value.$ref;
      if (
        typeof reference === "string" &&
        reference.startsWith(COMPONENT_REFERENCE_PREFIX)
      ) {
        const { tokens, value: resolved } = resolveComponentReference(
          document,
          reference,
        );
        if (
          tokens.length >= 2 &&
          tokens[0] === "components" &&
          tokens[1] === "schemas"
        ) {
          if (tokens.length < 3) {
            throw new Error(
              `Unresolved component schema reference: ${reference}`,
            );
          }
          const schemaName = tokens[2];
          if (schemas === null || !Object.hasOwn(schemas, schemaName)) {
            throw new Error(
              `Unresolved component schema reference: ${reference}`,
            );
          }
          if (!Object.hasOwn(reachable, schemaName)) {
            reachable[schemaName] = schemas[schemaName];
            visit(schemas[schemaName]);
          }
        } else if (!visitedReferences.has(reference)) {
          visitedReferences.add(reference);
          visit(resolved);
        }
      }
      for (const nested of Object.values(value)) {
        visit(nested);
      }
    } else if (Array.isArray(value)) {
      for (const nested of value) {
        visit(nested);
      }
    }
  }

  for (const value of values) {
    visit(value);
  }
  return canonicalContractValue(reachable);
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function parseOpenApi(source) {
  let document;
  try {
    document = JSON.parse(source);
  } catch (error) {
    const detail = error instanceof Error ? `: ${error.message}` : "";
    throw new Error(`Workspace OpenAPI source is not valid JSON${detail}`);
  }

  if (!isRecord(document) || !isRecord(document.paths)) {
    throw new Error("Workspace OpenAPI source must contain a paths object");
  }
  if (
    typeof document.openapi !== "string" ||
    document.openapi.trim().length === 0
  ) {
    throw new Error("Workspace OpenAPI source must declare a version");
  }

  return document;
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export function generateWorkspaceContract(source) {
  if (typeof source !== "string") {
    throw new TypeError("Workspace OpenAPI source must be a JSON string");
  }

  const document = parseOpenApi(source);
  const operations = [];
  const operationLocations = new Map();

  for (const [path, pathItem] of Object.entries(document.paths)) {
    if (!isRecord(pathItem)) {
      continue;
    }

    for (const [methodName, operation] of Object.entries(pathItem)) {
      const method = methodName.toUpperCase();
      if (
        !HTTP_METHODS.has(method) ||
        !isRecord(operation) ||
        !Object.hasOwn(operation, "x-cubecloud-operation")
      ) {
        continue;
      }

      const rawName = operation["x-cubecloud-operation"];
      if (typeof rawName !== "string" || rawName.trim().length === 0) {
        throw new Error(
          `x-cubecloud-operation for ${method} ${path} must be a nonempty string`,
        );
      }
      const name = rawName.trim();

      const rawScopes = operation["x-cubecloud-scopes"];
      if (
        !Array.isArray(rawScopes) ||
        rawScopes.some((scope) => typeof scope !== "string")
      ) {
        throw new Error(
          `x-cubecloud-scopes for ${method} ${path} must be an array of strings`,
        );
      }

      const previousLocation = operationLocations.get(name);
      if (previousLocation) {
        throw new Error(
          `Duplicate x-cubecloud-operation "${name}" for ${method} ${path}; ` +
            `already used by ${previousLocation}`,
        );
      }
      operationLocations.set(name, `${method} ${path}`);

      const parameters = canonicalContractValue(
        Object.hasOwn(operation, "parameters") ? operation.parameters : [],
      );
      const requestBody = requestBodySchema(operation.requestBody);
      const responses = responseSchemas(operation.responses);
      const security = canonicalContractValue(
        Object.hasOwn(operation, "security")
          ? operation.security
          : Object.hasOwn(document, "security")
            ? document.security
            : [],
      );
      const componentSchemas = reachableComponentSchemas(document, [
        parameters,
        requestBody,
        responses,
        security,
      ]);
      operations.push({
        method,
        name,
        path,
        scopes: [...rawScopes].sort(compareStrings),
        parameters,
        requestBody,
        responses,
        security,
        components: { schemas: componentSchemas },
        readOnly: method === "GET" || method === "HEAD",
      });
    }
  }

  operations.sort((left, right) => compareStrings(left.name, right.name));

  // Keep this record shape and canonicalization in lockstep with the 6767
  // server's ControlManifest._contract_metadata implementation.
  const fingerprintRecords = operations.map(
    ({
      method,
      name,
      path,
      scopes,
      parameters,
      requestBody,
      responses,
      security,
      components,
    }) => ({
      method,
      name,
      path,
      scopes,
      parameters,
      requestBody,
      responses,
      security,
      components,
    }),
  );
  const fingerprint = `sha256:${createHash("sha256")
    .update(
      JSON.stringify({
        openapi: document.openapi,
        operations: fingerprintRecords,
      }),
    )
    .digest("hex")}`;

  const entries = operations
    .map(
      ({ method, name, path, scopes, readOnly }) =>
        `  [${JSON.stringify(name)}]: Object.freeze({\n` +
        `    method: ${JSON.stringify(method)},\n` +
        `    path: ${JSON.stringify(path)},\n` +
        `    scopes: Object.freeze(${JSON.stringify(scopes)} as const),\n` +
        `    readOnly: ${readOnly},\n` +
        "  }),",
    )
    .join("\n");

  return `// Generated by scripts/generate-workspace-contract.mjs. Do not edit.

type WorkspaceOperationDefinition = Readonly<{
  method:
    | "DELETE"
    | "GET"
    | "HEAD"
    | "OPTIONS"
    | "PATCH"
    | "POST"
    | "PUT"
    | "TRACE";
  path: string;
  scopes: readonly string[];
  readOnly: boolean;
}>;

export const WORKSPACE_CONTRACT_FINGERPRINT =
  ${JSON.stringify(fingerprint)};
export const WORKSPACE_CONTRACT_OPERATION_COUNT = ${operations.length};
export const WORKSPACE_CONTRACT_OPENAPI_VERSION = ${JSON.stringify(document.openapi)};

export const WORKSPACE_OPERATIONS = Object.freeze({${entries ? `\n${entries}\n` : ""}} as const satisfies Record<string, WorkspaceOperationDefinition>);

export type WorkspaceOperationName = keyof typeof WORKSPACE_OPERATIONS;

export type WorkspaceOperationPathParams = Readonly<
  Record<string, string | number>
>;

export function workspaceOperationPath(
  operationName: WorkspaceOperationName,
  params: WorkspaceOperationPathParams = {},
): string {
  return WORKSPACE_OPERATIONS[operationName].path.replace(
    /\\{([^}]+)\\}/g,
    (_match, parameter: string) => {
      const value = params[parameter];
      if (value === undefined) {
        throw new Error(
          \`Missing path parameter "\${parameter}" for \${operationName}\`,
        );
      }
      return encodeURIComponent(String(value));
    },
  );
}
`;
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function parseCliArguments(argv) {
  const options = {
    check: false,
    outputPath: defaultOutputPath,
    sourcePath: defaultSourcePath,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--check") {
      options.check = true;
      continue;
    }

    const [name, inlineValue] = argument.split("=", 2);
    if (name !== "--source" && name !== "--out") {
      throw new Error(`Unknown argument: ${argument}`);
    }

    const value = inlineValue === undefined ? argv[(index += 1)] : inlineValue;
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing path for ${name}`);
    }

    const path = resolve(process.cwd(), value);
    if (name === "--source") {
      options.sourcePath = path;
    } else {
      options.outputPath = path;
    }
  }

  return options;
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function runCli() {
  const { check, outputPath, sourcePath } = parseCliArguments(
    process.argv.slice(2),
  );
  const generated = generateWorkspaceContract(readFileSync(sourcePath, "utf8"));

  if (check) {
    if (!existsSync(outputPath)) {
      throw new Error(`Generated workspace contract is missing: ${outputPath}`);
    }
    const current = readFileSync(outputPath, "utf8").replaceAll("\r\n", "\n");
    if (current !== generated) {
      throw new Error(
        `Generated workspace contract is out of date: ${outputPath}`,
      );
    }
    console.log(`Workspace contract is up to date: ${outputPath}`);
    return;
  }

  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, generated);
  console.log(`Generated workspace contract: ${outputPath}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(scriptPath)) {
  try {
    runCli();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

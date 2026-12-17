import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// @ts-expect-error - The generator is introduced in Task 6.
import { generateWorkspaceContract } from "../scripts/generate-workspace-contract.mjs";

function generatedFingerprint(generated: string): string {
  const match = generated.match(
    /export const WORKSPACE_CONTRACT_FINGERPRINT =\n {2}"([^"]+)";/,
  );
  expect(match).not.toBeNull();
  return match![1];
}

describe("generateWorkspaceContract", () => {
  it("generates a stable operation registry from OpenAPI", async () => {
    const source = JSON.stringify({
      openapi: "3.2.0",
      info: {
        title: "Cubecloud workspace control",
        version: "1.0.0",
      },
      paths: {
        "/v1/unrelated": {
          get: {
            operationId: "unrelated",
            responses: {
              "200": {
                description: "Unrelated operation",
              },
            },
          },
        },
        "/v1/workspace/state": {
          post: {
            operationId: "workspace_state",
            "x-cubecloud-operation": "workspaceState",
            "x-cubecloud-scopes": ["workspace.read", "console.read"],
            requestBody: {
              required: true,
              content: {
                "application/json": {
                  schema: {
                    z: true,
                    a: {
                      type: "object",
                    },
                  },
                },
              },
            },
            responses: {
              "200": {
                content: {
                  "application/json": {
                    schema: {
                      type: "object",
                      properties: {
                        id: { type: "string" },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        "/v1/control/manifest": {
          get: {
            operationId: "control_manifest_v1_control_manifest_get",
            "x-cubecloud-operation": "controlManifest",
            "x-cubecloud-scopes": ["console.read"],
            responses: {
              "200": {
                description: "Control manifest",
              },
            },
          },
        },
      },
    });

    const generated = await generateWorkspaceContract(source);
    const fingerprint = `sha256:${createHash("sha256")
      .update(
        JSON.stringify({
          openapi: "3.2.0",
          operations: [
            {
              method: "GET",
              name: "controlManifest",
              path: "/v1/control/manifest",
              scopes: ["console.read"],
              parameters: [],
              requestBody: {},
              responses: {
                "200": {},
              },
              security: [],
              components: {
                schemas: {},
              },
            },
            {
              method: "POST",
              name: "workspaceState",
              path: "/v1/workspace/state",
              scopes: ["console.read", "workspace.read"],
              parameters: [],
              requestBody: {
                content: {
                  "application/json": {
                    a: {
                      type: "object",
                    },
                    z: true,
                  },
                },
                required: true,
              },
              responses: {
                "200": {
                  "application/json": {
                    properties: {
                      id: {
                        type: "string",
                      },
                    },
                    type: "object",
                  },
                },
              },
              security: [],
              components: {
                schemas: {},
              },
            },
          ],
        }),
      )
      .digest("hex")}`;

    expect(generated).toContain('"controlManifest"');
    expect(generated).toContain('method: "GET"');
    expect(generated).toContain('path: "/v1/control/manifest"');
    expect(generated).toContain("console.read");
    expect(generated).toContain(
      `export const WORKSPACE_CONTRACT_FINGERPRINT =\n  ${JSON.stringify(fingerprint)};`,
    );
    expect(generated).toContain(
      "export const WORKSPACE_CONTRACT_OPERATION_COUNT = 2;",
    );
    expect(generated).toContain(
      'export const WORKSPACE_CONTRACT_OPENAPI_VERSION = "3.2.0";',
    );
    expect(generated).toContain("function workspaceOperationPath");
  });

  it("changes the fingerprint when the OpenAPI version changes", async () => {
    const source = (openapi: string): string =>
      JSON.stringify({
        openapi,
        paths: {
          "/v1/example": {
            get: {
              "x-cubecloud-operation": "example",
              "x-cubecloud-scopes": ["console.read"],
            },
          },
        },
      });

    expect(generatedFingerprint(await generateWorkspaceContract(source("3.1.0")))).not.toBe(
      generatedFingerprint(await generateWorkspaceContract(source("3.2.0"))),
    );
  });

  it("changes the fingerprint when a referenced component schema changes", async () => {
    const source = (payloadType: string): string =>
      JSON.stringify({
        openapi: "3.2.0",
        paths: {
          "/v1/example": {
            get: {
              "x-cubecloud-operation": "example",
              "x-cubecloud-scopes": ["console.read"],
              responses: {
                "200": {
                  content: {
                    "application/json": {
                      schema: {
                        $ref: "#/components/schemas/Envelope",
                      },
                    },
                  },
                },
              },
            },
          },
        },
        components: {
          schemas: {
            Envelope: {
              type: "object",
              properties: {
                payload: {
                  $ref: "#/components/schemas/Payload",
                },
              },
            },
            Payload: { type: payloadType },
          },
        },
      });

    const baseline = await generateWorkspaceContract(source("object"));
    const componentChanged = await generateWorkspaceContract(source("string"));

    expect(generatedFingerprint(componentChanged)).not.toBe(
      generatedFingerprint(baseline),
    );
  });

  it("preserves object-valued description properties", () => {
    const source = (descriptionType: string, annotation: string): string =>
      JSON.stringify({
        openapi: "3.2.0",
        paths: {
          "/v1/example": {
            get: {
              "x-cubecloud-operation": "example",
              "x-cubecloud-scopes": ["console.read"],
              responses: {
                "200": {
                  content: {
                    "application/json": {
                      schema: {
                        $ref: "#/components/schemas/Envelope",
                      },
                    },
                  },
                },
              },
            },
          },
        },
        components: {
          schemas: {
            Envelope: {
              type: "object",
              properties: {
                description: {
                  description: annotation,
                  type: descriptionType,
                },
              },
            },
          },
        },
      });

    const baseline = generateWorkspaceContract(source("string", "live"));
    const propertyChanged = generateWorkspaceContract(
      source("integer", "live"),
    );
    const annotationChanged = generateWorkspaceContract(
      source("string", "published"),
    );

    expect(generatedFingerprint(propertyChanged)).not.toBe(
      generatedFingerprint(baseline),
    );
    expect(generatedFingerprint(annotationChanged)).toBe(
      generatedFingerprint(baseline),
    );
  });

  it("ignores nested schema description changes", () => {
    const source = (description: string): string =>
      JSON.stringify({
        openapi: "3.2.0",
        paths: {
          "/v1/example": {
            get: {
              "x-cubecloud-operation": "example",
              "x-cubecloud-scopes": ["console.read"],
              responses: {
                "200": {
                  content: {
                    "application/json": {
                      schema: {
                        $ref: "#/components/schemas/Envelope",
                      },
                    },
                  },
                },
              },
            },
          },
        },
        components: {
          schemas: {
            Envelope: {
              description: `${description} envelope`,
              type: "object",
              properties: {
                payload: {
                  description: `${description} payload reference`,
                  $ref: "#/components/schemas/Payload",
                },
              },
            },
            Payload: {
              description: `${description} payload`,
              type: "object",
              properties: {
                value: {
                  description: `${description} value`,
                  type: "string",
                },
              },
            },
          },
        },
      });

    const live = generateWorkspaceContract(source("live"));
    const published = generateWorkspaceContract(source("published"));

    expect(generatedFingerprint(published)).toBe(generatedFingerprint(live));
  });

  it("rejects unresolved component schema references", async () => {
    const source = JSON.stringify({
      openapi: "3.2.0",
      paths: {
        "/v1/example": {
          get: {
            "x-cubecloud-operation": "example",
            "x-cubecloud-scopes": ["console.read"],
            responses: {
              "200": {
                content: {
                  "application/json": {
                    schema: {
                      $ref: "#/components/schemas/Missing",
                    },
                  },
                },
              },
            },
          },
        },
      },
      components: {
        schemas: {},
      },
    });

    expect(() => generateWorkspaceContract(source)).toThrow(
      "Unresolved component schema reference",
    );
  });

  it("tracks the checked-in 20-operation 6767 control contract", async () => {
    const source = readFileSync(
      join(__dirname, "..", "resources", "workspace-openapi.json"),
      "utf8",
    );
    const generated = await generateWorkspaceContract(source);
    const output = await import("../src/shared/workspace-contract.generated");

    expect(output.WORKSPACE_CONTRACT_OPERATION_COUNT).toBe(20);
    expect(Object.keys(output.WORKSPACE_OPERATIONS)).toHaveLength(20);
    expect(output.WORKSPACE_OPERATIONS.createSession.scopes).toEqual([
      "workspace.bundle.promote",
    ]);
    expect(output.WORKSPACE_CONTRACT_FINGERPRINT).toBe(
      "sha256:49163937a591101eff02b922e776e6a5b00f9ad347c0bb24b10f8bd23fe3dda7",
    );
    expect(output.WORKSPACE_CONTRACT_OPENAPI_VERSION).toBe("3.2.0");
    expect(generated).toContain(
      `export const WORKSPACE_CONTRACT_FINGERPRINT =\n  ${JSON.stringify(output.WORKSPACE_CONTRACT_FINGERPRINT)};`,
    );
    expect(generated).toContain(
      "export const WORKSPACE_CONTRACT_OPERATION_COUNT = 20;",
    );
    expect(
      output.workspaceOperationPath("resolveElicitation", {
        session_id: "session/with spaces",
        elicitation_id: "elicit_1",
      }),
    ).toBe(
      "/v1/sessions/session%2Fwith%20spaces/elicitations/elicit_1/resolve",
    );
  });
});

// @vitest-environment jsdom

// Guard: the click-path harness must probe the labels the sidebar actually renders.
//
// Root cause this guards against: `scripts/verify-click-paths.js` keeps its own
// list of nav labels. The first version used "Agents" — but
// `navigation.agents` renders as "Profiles" — so that screen was silently
// never visited while the suite still reported a clean pass. A harness that
// silently skips a screen is worse than no harness.
//
// The rail and hub label lists are derived from Layout.tsx and catalog.ts,
// resolved against their English locales, so the test fails if either drifts.
//
// Cubecloud original work (2026). Distributed under the repo's dual
// license per `LICENSE`; see `BRANDING_AND_LICENSE.md` for provenance.

import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { createRequire } from "module";
import navigation from "../src/shared/i18n/locales/en/navigation";
import runtime from "../src/shared/i18n/locales/en/runtime";

const ROOT = join(__dirname, "..");
const layoutSrc = readFileSync(
  join(ROOT, "src/renderer/src/screens/Layout/Layout.tsx"),
  "utf-8",
);
const scriptSrc = readFileSync(
  join(ROOT, "scripts/verify-click-paths.js"),
  "utf-8",
);
const catalogSrc = readFileSync(
  join(ROOT, "src/renderer/src/screens/RuntimeHub/catalog.ts"),
  "utf-8",
);
const requireCjs = createRequire(import.meta.url);
const { clickTab, findDeadEnabledButtons } = requireCjs(
  join(ROOT, "scripts/verify-click-paths.js"),
) as {
  clickTab: (page: unknown, label: string) => Promise<boolean>;
  findDeadEnabledButtons: (page: unknown) => Promise<{
    dead: string[];
    examined: number;
    unprovable: number;
  }>;
};

/** Nav labelKeys in primary rail order, from Layout.tsx's NAV_ITEMS. */
function layoutNavKeys(): string[] {
  const keys: string[] = [];
  const re = /labelKey:\s*"navigation\.(\w+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(layoutSrc)) !== null) keys.push(m[1]);
  return keys;
}

/** Runtime Hub card labelKeys, in catalog order. */
function runtimeHubNavKeys(): string[] {
  return [...catalogSrc.matchAll(/titleKey:\s*"(\w+)"/g)].map((m) => m[1]);
}

/** A rendered-label array declared by the harness. */
function scriptLabels(variable: string): string[] {
  const escaped = variable.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const block = scriptSrc.match(
    new RegExp(`const ${escaped} = \\[([\\s\\S]*?)\\];`),
  )?.[1];
  if (!block) return [];
  return [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

const MAIN_SHELL_SELECTOR = ".cc-sidenav, .sidebar-nav, .sidebar";
const RUNTIME_HUB_SCOPE = ".runtime-hub";

function clickPathPage(failures: Record<string, number> = {}): {
  page: unknown;
  events: string[];
  roleLookups: Array<{ scope: string; label: string; exact: boolean }>;
  textLookups: Array<{ scope: string; label: string; exact: boolean }>;
} {
  const primary = new Set([
    "Foundry Assistant",
    "Plans",
    "Runtime",
    "Settings",
  ]);
  const events: string[] = [];
  const roleLookups: Array<{
    scope: string;
    label: string;
    exact: boolean;
  }> = [];
  const textLookups: Array<{
    scope: string;
    label: string;
    exact: boolean;
  }> = [];
  const remainingFailures = new Map(Object.entries(failures));
  const page = {
    locator(scope: string) {
      return {
        getByRole(
          _role: string,
          options: { name: string; exact: boolean },
        ) {
          const available =
            scope === MAIN_SHELL_SELECTOR && primary.has(options.name);
          roleLookups.push({
            scope,
            label: options.name,
            exact: options.exact,
          });
          const target = {
            count: async () => (available ? 1 : 0),
            scrollIntoViewIfNeeded: async () => {},
            click: async () => {
              const key = `${scope}|${options.name}`;
              events.push(`click:${key}`);
              const remaining = remainingFailures.get(key) ?? 0;
              if (remaining > 0) {
                remainingFailures.set(key, remaining - 1);
                throw new Error("stale locator");
              }
            },
          };
          return { first: () => target };
        },
        getByText(label: string, options: { exact: boolean }) {
          const available = scope === RUNTIME_HUB_SCOPE;
          textLookups.push({ scope, label, exact: options.exact });
          const target = {
            count: async () => (available ? 1 : 0),
            scrollIntoViewIfNeeded: async () => {},
            click: async () => {
              const key = `${scope}|${label}`;
              events.push(`click:${key}`);
              const remaining = remainingFailures.get(key) ?? 0;
              if (remaining > 0) {
                remainingFailures.set(key, remaining - 1);
                throw new Error("stale locator");
              }
            },
          };
          return { first: () => target };
        },
        waitFor: async ({ state }: { state: string }) => {
          events.push(`wait:${scope}:${state}`);
        },
      };
    },
    waitForTimeout: async () => {},
  };
  return { page, events, roleLookups, textLookups };
}

describe("click-path harness coverage", () => {
  it("pins the current main-shell selector with legacy fallbacks", () => {
    expect(scriptSrc).toContain(
      `const MAIN_SHELL_SELECTOR = "${MAIN_SHELL_SELECTOR}";`,
    );
  });

  it("separates the primary rail views from Runtime Hub card views", () => {
    const navigationLocale = navigation as unknown as Record<string, string>;
    const runtimeLocale = runtime as unknown as Record<string, string>;
    const expectedPrimary = layoutNavKeys()
      .map((key) => navigationLocale[key])
      .filter((v): v is string => typeof v === "string");
    const expectedRuntimeHub = runtimeHubNavKeys()
      .map((key) => runtimeLocale[key])
      .filter((v): v is string => typeof v === "string");

    expect(expectedPrimary).toHaveLength(4);
    expect(expectedRuntimeHub.length).toBeGreaterThan(15);
    expect(scriptLabels("PRIMARY_RAIL_VIEWS")).toEqual(expectedPrimary);
    expect(scriptLabels("RUNTIME_HUB_VIEWS")).toEqual(expectedRuntimeHub);
    expect(scriptLabels("PRIMARY_RAIL_VIEWS")).not.toEqual(
      expect.arrayContaining(["Xerj", "Helix Foundry"]),
    );
    expect(scriptLabels("RUNTIME_HUB_VIEWS")).toEqual(
      expect.arrayContaining(["Xerj", "Helix Foundry"]),
    );
  });

  it("does not probe labels that do not exist (typos skip silently)", () => {
    const navigationLocale = navigation as unknown as Record<string, string>;
    const runtimeLocale = runtime as unknown as Record<string, string>;
    const rendered = new Set(
      [
        ...layoutNavKeys().map((key) => navigationLocale[key]),
        ...runtimeHubNavKeys().map((key) => runtimeLocale[key]),
      ]
        .filter((v): v is string => typeof v === "string"),
    );
    const views = [
      ...scriptLabels("PRIMARY_RAIL_VIEWS"),
      ...scriptLabels("RUNTIME_HUB_VIEWS"),
    ];
    const bogus = views.filter((v) => !rendered.has(v));
    expect(
      bogus,
      "verify-click-paths.js contains labels the rail or Runtime Hub never renders",
    ).toEqual([]);
  });
});

describe("click-path button interactivity", () => {
  it("recognizes keyboard comboboxes without exempting other popup roles", async () => {
    document.body.replaceChildren();
    const addButton = (
      label: string,
      attributes: Record<string, string>,
      props: Record<string, unknown>,
    ): void => {
      const button = document.createElement("button");
      button.textContent = label;
      for (const [name, value] of Object.entries(attributes)) {
        button.setAttribute(name, value);
      }
      Object.assign(button, { __reactProps$test: props });
      Object.defineProperty(button, "getBoundingClientRect", {
        value: () =>
          ({
            width: 40,
            height: 20,
            top: 0,
            right: 40,
            bottom: 20,
            left: 0,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          }) as DOMRect,
      });
      document.body.append(button);
    };
    const onKeyDown = (): void => {};

    addButton(
      "view",
      { role: "combobox", "aria-haspopup": "listbox" },
      { onClick: undefined, onKeyDown },
    );
    addButton("save", {}, { onClick: () => {} });
    addButton("submit", {}, { type: "submit" });
    addButton(
      "menu trigger",
      { role: "menu", "aria-haspopup": "true" },
      { onClick: undefined, onKeyDown },
    );
    addButton(
      "combobox without popup",
      { role: "combobox" },
      { onClick: undefined, onKeyDown },
    );
    addButton(
      "combobox without keyboard",
      { role: "combobox", "aria-haspopup": "listbox" },
      { onClick: undefined, onKeyDown: undefined },
    );

    const page = {
      evaluate: async (callback: () => unknown) => callback(),
    };
    await expect(findDeadEnabledButtons(page)).resolves.toEqual({
      dead: [
        "menu trigger",
        "combobox without popup",
        "combobox without keyboard",
      ],
      examined: 6,
      unprovable: 0,
    });
  });
});

describe("click-path navigation", () => {
  it.each(["Xerj", "Helix Foundry"])(
    "opens %s through Runtime and the exact Runtime Hub card without a pin",
    async (label) => {
      const { page, events, roleLookups, textLookups } = clickPathPage();

      expect(await clickTab(page, label)).toBe(true);
      expect(events).toEqual([
        `click:${MAIN_SHELL_SELECTOR}|Runtime`,
        `wait:${RUNTIME_HUB_SCOPE}:visible`,
        `click:${RUNTIME_HUB_SCOPE}|${label}`,
      ]);
      expect(roleLookups).toEqual([
        { scope: MAIN_SHELL_SELECTOR, label: "Runtime", exact: true },
      ]);
      expect(textLookups).toEqual([
        { scope: RUNTIME_HUB_SCOPE, label, exact: true },
      ]);
    },
  );

  it("retries a stale primary-rail locator three times", async () => {
    const key = `${MAIN_SHELL_SELECTOR}|Foundry Assistant`;
    const { page, events, roleLookups, textLookups } = clickPathPage({
      [key]: 3,
    });

    expect(await clickTab(page, "Foundry Assistant")).toBe(false);
    expect(events.filter((event) => event === `click:${key}`)).toHaveLength(3);
    expect(roleLookups).toHaveLength(3);
    expect(textLookups).toEqual([]);
  });

  it("retries a stale Runtime Hub card locator three times", async () => {
    const key = `${RUNTIME_HUB_SCOPE}|Xerj`;
    const { page, events, roleLookups, textLookups } = clickPathPage({
      [key]: 3,
    });

    expect(await clickTab(page, "Xerj")).toBe(false);
    expect(events.filter((event) => event === `click:${key}`)).toHaveLength(3);
    expect(roleLookups).toEqual([
      { scope: MAIN_SHELL_SELECTOR, label: "Runtime", exact: true },
    ]);
    expect(textLookups).toHaveLength(3);
    expect(textLookups).toEqual(
      Array.from({ length: 3 }, () => ({
        scope: RUNTIME_HUB_SCOPE,
        label: "Xerj",
        exact: true,
      })),
    );
  });
});

import { useCallback, useEffect, useMemo, useState } from "react";
import { PROVIDERS } from "../../../constants";
import { useI18n } from "../../../components/useI18n";
import type { ModelGroup } from "../types";

interface UseModelConfigResult {
  currentModel: string;
  currentProvider: string;
  currentBaseUrl: string;
  modelGroups: ModelGroup[];
  displayModel: string;
  reload: () => Promise<void>;
  selectModel: (
    provider: string,
    model: string,
    baseUrl: string,
  ) => Promise<void>;
}

function groupModelsByProvider(
  models: { provider: string; model: string; name: string; baseUrl?: string }[],
): ModelGroup[] {
  const groupMap = new Map<string, ModelGroup>();
  for (const m of models) {
    if (!groupMap.has(m.provider)) {
      groupMap.set(m.provider, {
        provider: m.provider,
        providerLabel: PROVIDERS.labels[m.provider] || m.provider,
        models: [],
      });
    }
    groupMap.get(m.provider)!.models.push({
      provider: m.provider,
      model: m.model,
      label: m.name,
      baseUrl: m.baseUrl || "",
    });
  }
  return Array.from(groupMap.values());
}

type SavedModel = { provider: string; model: string; name: string; baseUrl?: string };

/**
 * Ask each reachable local runtime what it has pulled. Returns the same shape
 * as a saved model so it can be merged straight into the picker.
 *
 * Everything here is best-effort: any failure yields `[]` rather than throwing,
 * because the picker must still open with the saved models when no local
 * runtime is running.
 */
async function discoverLocalModels(): Promise<SavedModel[]> {
  const out: SavedModel[] = [];
  try {
    const scan = await window.hermesAPI.scanLocalServers();
    for (const hit of scan.reachable ?? []) {
      const result = await window.hermesAPI.discoverProviderModels(
        hit.provider,
        hit.baseUrl,
        "",
      );
      for (const model of result.models ?? []) {
        out.push({
          provider: hit.provider,
          model,
          name: model,
          baseUrl: hit.baseUrl,
        });
      }
    }
  } catch {
    // Local discovery unavailable — saved models are still shown.
  }
  return out;
}

/** Saved entries win: a configured model keeps its label and base URL, and a
 *  discovered duplicate only fills in a provider the user has not saved yet. */
function mergeDiscovered(
  saved: SavedModel[],
  discovered: SavedModel[],
): SavedModel[] {
  const seen = new Set(saved.map((m) => `${m.provider}\u0000${m.model}`));
  const merged = [...saved];
  for (const m of discovered) {
    const key = `${m.provider}\u0000${m.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(m);
  }
  return merged;
}

export function useModelConfig(profile?: string): UseModelConfigResult {
  const { t } = useI18n();
  const [currentModel, setCurrentModel] = useState("");
  const [currentProvider, setCurrentProvider] = useState("auto");
  const [currentBaseUrl, setCurrentBaseUrl] = useState("");
  const [modelGroups, setModelGroups] = useState<ModelGroup[]>([]);

  const reload = useCallback(async (): Promise<void> => {
    const [mc, savedModels] = await Promise.all([
      window.hermesAPI.getModelConfig(profile),
      window.hermesAPI.listModels(),
    ]);
    setCurrentModel(mc.model);
    setCurrentProvider(mc.provider);
    setCurrentBaseUrl(mc.baseUrl);

    // Saved models are the primary source, but a local runtime that is running
    // and has models pulled should be selectable before the operator has saved
    // anything: otherwise "Ollama is up but the picker is empty" is the honest
    // reading of the UI. Scanning is best-effort — a failure here must not take
    // the picker down with it.
    const discovered = await discoverLocalModels();
    setModelGroups(groupModelsByProvider(mergeDiscovered(savedModels, discovered)));
  }, [profile]);

  // Initial load + reload whenever the profile changes (canonical
  // load-on-mount; setState happens inside `reload` via an awaited IPC call).
  useEffect(() => {
    reload();
  }, [reload]);

  const selectModel = useCallback(
    async (provider: string, model: string, baseUrl: string): Promise<void> => {
      // Named providers (deepseek, groq, anthropic, …) have a hardcoded
      // canonical base_url in `hermes-agent`'s PROVIDER_REGISTRY.  A stored
      // model entry that carries a stale `baseUrl` from an earlier confused
      // save (e.g. a deepseek-tagged entry whose baseUrl points at the codex
      // endpoint) would route the request to the wrong host.  Drop the
      // baseUrl whenever the entry isn't `custom`; the gateway falls back
      // to the provider's canonical URL.
      const effectiveBaseUrl = provider === "custom" ? baseUrl : "";
      await window.hermesAPI.setModelConfig(
        provider,
        model,
        effectiveBaseUrl,
        profile,
      );
      setCurrentModel(model);
      setCurrentProvider(provider);
      setCurrentBaseUrl(effectiveBaseUrl);
    },
    [profile],
  );

  const displayModel = useMemo(
    () =>
      currentModel
        ? currentModel.split("/").pop() || currentModel
        : currentProvider === "auto"
          ? t("chat.auto")
          : t("chat.noModel"),
    [currentModel, currentProvider, t],
  );

  return {
    currentModel,
    currentProvider,
    currentBaseUrl,
    modelGroups,
    displayModel,
    reload,
    selectModel,
  };
}

import type {
  RuntimeProviderActionId,
  RuntimeProviderActionResult,
  RuntimeProviderId,
} from "../shared/runtime-orchestration";

type ProgressReporter = (progress: unknown) => void;

/**
 * Runtime provider actions.
 *
 * OpenClaw and IronClaw were removed from the runtime catalog, so the
 * scan/install/import/migrate actions they owned are gone too. Only the
 * Hermes Docker-gateway rescan remains, and it is handled by the renderer's
 * registry refresh rather than by this dispatcher — hence the explicit
 * unsupported result.
 */
export async function runRuntimeProviderAction(
  providerId: RuntimeProviderId,
  actionId: RuntimeProviderActionId,
  _reportProgress?: ProgressReporter,
): Promise<RuntimeProviderActionResult> {
  return {
    success: false,
    error: `Unsupported runtime provider action: ${providerId}/${actionId}`,
  };
}

// Workspace-probe timing contract — the ONE place the probe's per-request
// bound and the renderer's outer wait budget are defined together.
//
// Why this file exists: the two were previously independent and had drifted
// into an impossible combination. The renderer wrapped the probe in a
// 3_000 ms race (`FirstRunScan.tsx`), while the probe's own internal bound was
// `CUBECLOUD_AGENT_PROBE_TIMEOUT_MS + 2_000` = 6_000 ms. Because the outer
// budget was HALF the inner one, the client always won the race and the
// probe's graceful "unreachable" result could never be produced.
//
// Measured impact on a live stack: the full probe path is ~2.1-2.3 s, because
// `/v1/stack/status` (one of the two optional "desktop extras") takes ~1.9 s
// on its own. Against a 3_000 ms client budget that left ~700 ms of headroom;
// any jitter made the client time out and the workspace render as "not found"
// even though it was healthy and answering. The probe's own result shape
// (reachable + error) was never seen.
//
// Invariant: each request is independently bounded; the probe can spend one
// request budget on /health and then another on the concurrent optional
// probes. Callers wait beyond both phases so a successful late /health result
// can never be replaced by an aggregate-deadline transport failure.

/** Timeout for each individual probe request (`/health`, `/v1/info`,
 *  `/v1/stack/status`). */
export const WORKSPACE_PROBE_REQUEST_TIMEOUT_MS = 2_000;

/** The probe's worst case: health, then the optional requests in parallel. */
export const WORKSPACE_PROBE_INNER_BUDGET_MS =
  WORKSPACE_PROBE_REQUEST_TIMEOUT_MS * 2;

/** Credential discovery is deliberately independent from the network probe.
 *  The probe can continue unauthenticated if a caller still supplies an
 *  asynchronous lookup, without spending its 5 s network budget waiting. */
export const WORKSPACE_PROBE_AUTHORIZATION_TIMEOUT_MS = 250;

/** How long a caller may wait before concluding the probe is wedged. Strictly
 *  greater than the two bounded request phases so the probe's degradation
 *  always lands first — a caller never sees a bare "timeout" instead of the
 *  probe's `{ reachable, error }` verdict. */
export const WORKSPACE_PROBE_CLIENT_TIMEOUT_MS =
  WORKSPACE_PROBE_INNER_BUDGET_MS + 1_000;

/** Whole IPC budget: a separately bounded auth lookup plus the 5 s probe. */
export const WORKSPACE_PROBE_TOTAL_TIMEOUT_MS =
  WORKSPACE_PROBE_AUTHORIZATION_TIMEOUT_MS +
  WORKSPACE_PROBE_CLIENT_TIMEOUT_MS;

/** A manual "connect to this URL" attempt probes a user-supplied origin that
 *  may not exist at all, so it gets a longer leash than the background scan. */
export const WORKSPACE_MANUAL_PROBE_TIMEOUT_MS =
  WORKSPACE_PROBE_TOTAL_TIMEOUT_MS + 2_000;

// Filesystem confinement for the kernel's read family.
//
// WHY THIS EXISTS
// ---------------
// Both Electron and the kernel confine renderer reads to explicit, canonical
// roots. Electron's roots come from the native folder picker; the kernel's
// come from CONSOLE_FS_ROOTS. A separate shared pure policy module applies the
// same sensitive-path rules to both surfaces.
//
//   CONSOLE_FS_ROOTS  colon/semicolon-separated absolute paths
//   default           HERMES_HOME (the mounted profile)
//
// A symlink is resolved before the check, so a link planted inside a root
// cannot be used to walk out of it. Comparison is path-segment based, never
// string-prefix based: `/data/hermes-evil` must not pass for `/data/hermes`.

import { realpathSync } from "fs";
import { isAbsolute } from "path";
import { isInsideRendererReadRoots } from "../src/main/renderer-file-read-policy.ts";

/** Split a roots list on the platform separator and both common delimiters. */
function parseRoots(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[;:](?=[A-Za-z]:[\\/]|[\\/])|;/)
    .flatMap((s) => s.split(";"))
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((s) => isAbsolute(s));
}

/** The roots the kernel may read from, resolved to real paths. */
export function allowedFsRoots(home: string | undefined = process.env.HERMES_HOME): string[] {
  const configured = parseRoots(process.env.CONSOLE_FS_ROOTS);
  const candidates = configured.length > 0 ? configured : home ? [home] : [];
  const out: string[] = [];
  for (const c of candidates) {
    try {
      out.push(realpathSync(c));
    } catch {
      // A root that does not exist yet cannot contain anything; skip it
      // rather than failing closed on the whole list.
    }
  }
  return out;
}

/**
 * True when `target` is the same path as, or inside, one of `roots`.
 * Both sides are expected to be already-real (symlinks resolved).
 */
export function isInsideRoots(target: string, roots: string[]): boolean {
  return isInsideRendererReadRoots(target, roots);
}

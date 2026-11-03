// Filesystem confinement for the kernel's read family.
//
// WHY THIS EXISTS
// ---------------
// The Electron handlers behind read-file / read-directory / read-image-file
// pass the caller's path straight to fs, with no confinement. That was
// tolerable because the renderer was our own bundle inside a desktop window.
// The kernel is different in kind: it listens on an HTTP port, so "read any
// path I name" stops being an internal convenience and becomes a
// file-disclosure primitive for anything that can reach the port.
//
// Rather than reproduce the loose behaviour, the kernel confines reads to an
// explicit root list. That is a deliberate behavioural difference from the
// desktop build, and it is the safer side to differ on.
//
//   CONSOLE_FS_ROOTS  colon/semicolon-separated absolute paths
//   default           HERMES_HOME (the mounted profile)
//
// A symlink is resolved before the check, so a link planted inside a root
// cannot be used to walk out of it. Comparison is path-segment based, never
// string-prefix based: `/data/hermes-evil` must not pass for `/data/hermes`.

import { realpathSync } from "fs";
import { resolve, sep, isAbsolute } from "path";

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
  if (!target || roots.length === 0) return false;
  const normalised = resolve(target);
  for (const root of roots) {
    const r = resolve(root);
    if (normalised === r) return true;
    // Segment-aware: require the separator so `/a/bc` is not "inside" `/a/b`.
    if (normalised.startsWith(r.endsWith(sep) ? r : r + sep)) return true;
  }
  return false;
}

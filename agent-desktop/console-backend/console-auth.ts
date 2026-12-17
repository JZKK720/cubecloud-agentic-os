import {
  chmodSync,
  closeSync,
  constants,
  fchmodSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  sep,
} from "path";
import { randomBytes } from "crypto";

type TokenStorageEnvironment = Readonly<Record<string, string | undefined>>;

/**
 * Resolve the operator bootstrap secret without accepting the deprecated
 * host-scoped token name.
 */
export function resolveConsoleKernelBootstrapToken(
  env: TokenStorageEnvironment = process.env,
  mintToken: () => string = () => randomBytes(32).toString("hex"),
  warn: (message: string) => void = (message) => console.warn(message),
): string {
  if (env.CONSOLE_KERNEL_TOKEN !== undefined) {
    warn(
      "[console-kernel] CONSOLE_KERNEL_TOKEN is deprecated and ignored; " +
        "use CONSOLE_KERNEL_BOOTSTRAP_TOKEN for an explicit bootstrap token.",
    );
  }
  return env.CONSOLE_KERNEL_BOOTSTRAP_TOKEN?.trim() || mintToken();
}

function lstatIfPresent(path: string): ReturnType<typeof lstatSync> | null {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function isPathInside(parent: string, child: string): boolean {
  const childRelative = relative(parent, child);
  return (
    childRelative === "" ||
    (!isAbsolute(childRelative) &&
      childRelative !== ".." &&
      !childRelative.startsWith(`..${sep}`))
  );
}

function assertSafeDirectory(path: string, description: string): void {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error(`${description} is not a directory`);
  }
}

function ensurePrivateDirectory(path: string): void {
  const resolvedPath = resolve(path);
  mkdirSync(resolvedPath, { recursive: true, mode: 0o700 });
  assertSafeDirectory(resolvedPath, "console kernel token parent");
  chmodSync(resolvedPath, 0o700);
  if (
    process.platform !== "win32" &&
    (lstatSync(resolvedPath).mode & 0o777) !== 0o700
  ) {
    throw new Error("console kernel token parent mode is not 0700");
  }
}

function assertSafeRegularFile(path: string, description: string): void {
  const stat = lstatIfPresent(path);
  if (!stat) return;
  if (stat.isSymbolicLink() || !stat.isFile() || stat.nlink !== 1) {
    throw new Error(`${description} is not a regular file`);
  }
}

function unlinkTemporaryFile(path: string): void {
  try {
    unlinkSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

function validateDefaultPathOutsideHermesHome(
  hermesHome: string,
  tokenPath: string,
): void {
  const resolvedHome = resolve(hermesHome);
  if (isPathInside(resolvedHome, resolve(tokenPath))) {
    throw new Error(
      "default console kernel token path must be outside HERMES_HOME",
    );
  }

  const realHome = lstatIfPresent(hermesHome) ? realpathSync(hermesHome) : null;
  const tokenParent = dirname(tokenPath);
  const realParent = lstatIfPresent(tokenParent)
    ? realpathSync(tokenParent)
    : realpathSync(tmpdir());
  if (realHome && isPathInside(realHome, realParent)) {
    throw new Error(
      "default console kernel token path must be outside HERMES_HOME",
    );
  }
}

function replaceConsoleKernelToken(path: string, token: string): void {
  assertSafeRegularFile(path, "console kernel token path");
  const temporaryPath = join(
    dirname(path),
    `.${basename(path)}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`,
  );
  let descriptor: number | null = null;
  try {
    descriptor = openSync(
      temporaryPath,
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        constants.O_NOFOLLOW,
      0o600,
    );
    fchmodSync(descriptor, 0o600);
    writeFileSync(descriptor, token, { encoding: "utf8" });
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = null;

    assertSafeRegularFile(temporaryPath, "temporary console kernel token path");
    assertSafeRegularFile(path, "console kernel token path");
    renameSync(temporaryPath, path);

    assertSafeRegularFile(path, "console kernel token path");
    if (
      process.platform !== "win32" &&
      (lstatSync(path).mode & 0o777) !== 0o600
    ) {
      throw new Error("console kernel token file mode is not 0600");
    }
  } catch (error) {
    if (descriptor !== null) closeSync(descriptor);
    unlinkTemporaryFile(temporaryPath);
    throw error;
  }
}

/** Resolve the console-private token file, allowing only absolute overrides. */
export function resolveConsoleKernelTokenPath(
  port: number,
  env: TokenStorageEnvironment = process.env,
): string {
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`invalid console kernel port: ${port}`);
  }

  const configuredPath = env.CONSOLE_KERNEL_TOKEN_FILE?.trim();
  if (configuredPath) {
    if (!isAbsolute(configuredPath)) {
      throw new Error("CONSOLE_KERNEL_TOKEN_FILE must be absolute");
    }
    return configuredPath;
  }
  return join(tmpdir(), "cubecloud-console", String(port), "operator-token");
}

/**
 * Remove the pre-isolation token location without following a symlink.
 * A symlink, non-regular file, symlinked home, or desktop directory fails
 * startup.
 */
export function removeLegacyConsoleKernelToken(hermesHome: string): boolean {
  const homeStat = lstatIfPresent(hermesHome);
  if (!homeStat) return false;
  if (homeStat.isSymbolicLink() || !homeStat.isDirectory()) {
    throw new Error("legacy console kernel token home is not a directory");
  }

  const desktopPath = join(hermesHome, "desktop");
  const desktopStat = lstatIfPresent(desktopPath);
  if (!desktopStat) return false;
  if (desktopStat.isSymbolicLink() || !desktopStat.isDirectory()) {
    throw new Error("legacy console kernel token directory is not a directory");
  }

  const legacyPath = join(desktopPath, "console-kernel-token");
  const legacyStat = lstatIfPresent(legacyPath);
  if (!legacyStat) return false;
  if (
    legacyStat.isSymbolicLink() ||
    !legacyStat.isFile() ||
    legacyStat.nlink !== 1
  ) {
    throw new Error("legacy console kernel token path is not a regular file");
  }
  unlinkSync(legacyPath);
  return true;
}

/** Persist the active operator token without exposing it in process logs. */
export function storeConsoleKernelToken(
  hermesHome: string,
  token: string,
  port = Number(process.env.CONSOLE_KERNEL_PORT ?? 6770),
  env: TokenStorageEnvironment = process.env,
): string {
  if (!token) {
    throw new Error("console kernel token must not be empty");
  }

  removeLegacyConsoleKernelToken(hermesHome);
  const configuredPath = env.CONSOLE_KERNEL_TOKEN_FILE?.trim();
  const tokenPath = resolveConsoleKernelTokenPath(port, env);
  const parent = dirname(tokenPath);
  assertSafeRegularFile(tokenPath, "console kernel token path");
  if (parent === tokenPath || resolve(parent) === parse(parent).root) {
    throw new Error(
      "console kernel token file must have a private parent directory",
    );
  }
  if (!configuredPath) {
    validateDefaultPathOutsideHermesHome(hermesHome, tokenPath);
    ensurePrivateDirectory(join(tmpdir(), "cubecloud-console"));
  }
  ensurePrivateDirectory(parent);
  replaceConsoleKernelToken(tokenPath, token);
  return tokenPath;
}

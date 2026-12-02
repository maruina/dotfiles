import { createHash, randomUUID } from "node:crypto";
import * as fs from "node:fs";
import path from "node:path";

export function decode(b: Buffer): string {
  return new TextDecoder("utf8", { fatal: true }).decode(b);
}
export function safe(s: string): string {
  return s.replace(/[^\x20-\x7e]/g, "?").slice(0, 500);
}

export function privateFile(file: string, value: string | Buffer): void {
  fs.writeFileSync(file, value, { mode: 0o600, flag: "wx" });
}

export function prune(root: string, preserve?: string) {
  const completed = fs
    .readdirSync(root)
    .filter((n) => /^run-\d+-[0-9a-f-]+$/.test(n) && fs.existsSync(path.join(root, n, "completed")))
    .sort()
    .reverse();
  for (const name of completed.slice(100)) {
    if (name !== preserve) fs.rmSync(path.join(root, name), { recursive: true, force: true });
  }
}

export function acquireRun(o: { cwd: string; root: string; signal: AbortSignal }, preserve?: string) {
  const { cwd } = o;
  o.signal.throwIfAborted();
  fs.mkdirSync(o.root, { recursive: true, mode: 0o700 });
  const root = fs.realpathSync(o.root),
    stat = fs.statSync(root);
  if (root === cwd || root.startsWith(cwd + path.sep) || stat.mode & 0o077 || stat.uid !== process.getuid?.())
    throw Error("Run root must be private and outside Git");
  const lock = lockPath(root, cwd);
  const dir = path.join(root, "run-" + Date.now() + "-" + randomUUID());
  privateFile(lock, JSON.stringify({ pid: process.pid, dir, cwd }));
  const owned = fs.statSync(lock);
  let uncertain = false;
  const controller = new AbortController(),
    cancel = () => controller.abort();
  process.on("SIGTERM", cancel);
  process.on("SIGINT", cancel);
  const signal = AbortSignal.any([o.signal, controller.signal]);
  const ownsLock = () => fs.lstatSync(lock).ino === owned.ino;
  const owner = (state: object | null) => {
    uncertain = !!state;
    if (!ownsLock()) throw Error("Lost lock ownership");
    fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, cwd, dir, recovery: state }));
  };
  const complete = (message: string) => {
    privateFile(path.join(dir, "completed"), message);
    prune(root, preserve);
  };
  const failure = (error: unknown, detail = "") => {
    if (!uncertain && fs.existsSync(dir) && !fs.existsSync(path.join(dir, "completed"))) complete(safe(String(error)));
    return Error(safe(String(error)) + detail + "; evidence " + dir + (uncertain ? "; uncertain recovery: inspect lock " + lock : ""));
  };
  const release = () => {
    process.off("SIGTERM", cancel);
    process.off("SIGINT", cancel);
    if (!uncertain) {
      try {
        if (ownsLock()) fs.unlinkSync(lock);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
    }
  };
  try {
    fs.mkdirSync(dir, { mode: 0o700 });
  } catch (error) {
    try { throw failure(error); }
    finally { release(); }
  }
  return { dir, signal, owner, ownsLock, complete, failure, release, lock,
    markUncertain: () => { uncertain = true; }, isUncertain: () => uncertain };
}

export function finalizeRun(release: () => void, lock: string, primary?: Error): void {
  try {
    release();
  } catch (error) {
    if (!primary) throw error;
    primary.message += `; failed to release lock ${lock}: ${safe(String(error))}`;
  }
}

export const runIdPattern = /^run-\d{1,16}-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export const objectId = (value: unknown): value is string => typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
export const lockPath = (root: string, cwd: string) => path.join(root, "lock-" + createHash("sha256").update(cwd).digest("hex"));

export function evidenceStat(file: string): fs.Stats | undefined {
  try { return fs.lstatSync(file); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export function privateDirectory(dir: string) {
  const stat = evidenceStat(dir);
  if (!stat?.isDirectory() || stat.uid !== process.getuid?.() || stat.mode & 0o077)
    throw Error("Expected a private run directory: " + path.basename(dir));
}

export function evidence(file: string): Record<string, unknown> {
  const name = path.basename(file);
  // Check the open file, not just its pathname, and bound the read even if it grows.
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    const bytes = Buffer.alloc(65537);
    if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.mode & 0o077 || stat.size >= bytes.length)
      throw Error("Invalid private evidence: " + name);
    const length = fs.readSync(fd, bytes);
    if (length !== stat.size) throw Error("Evidence changed: " + name);
    const data: unknown = JSON.parse(decode(bytes.subarray(0, length)));
    if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("Invalid evidence: " + name);
    return data as Record<string, unknown>;
  } finally { fs.closeSync(fd); }
}

export function sanitizeControlChars(text: string): string {
  return text.replace(/[\x00-\x1f\x7f-\x9f]+/g, " ");
}

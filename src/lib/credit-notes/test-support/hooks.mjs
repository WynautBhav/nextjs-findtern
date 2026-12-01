// Module hooks for the DB-backed credit note route test (test-only, never imported by the app):
//  "@/x" -> src/x(.ts); next/server -> a tiny NextResponse; the session guard -> a stand-in that applies the REAL role check and the
//  REAL permission rule of the path (src/lib/admin/permissions.ts) to `globalThis.__session`. The database is REAL (scratch Postgres).
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PERM = pathToFileURL(path.join(SRC, "lib/admin/permissions.ts")).href;
const FAKES = "file:///__credit_notes_test_fakes__";
const MAP = { "next/server": "next-server", "server-only": "empty", "@/lib/guards-mutation": "guard" };

export async function resolve(specifier, context, next) {
  if (MAP[specifier]) return { url: `${FAKES}?${MAP[specifier]}`, shortCircuit: true };
  if (/^next\/[a-z-]+$/.test(specifier)) return next(`${specifier}.js`, context);
  if (specifier.startsWith("@/")) {
    const base = path.join(SRC, specifier.slice(2));
    for (const c of [`${base}.ts`, path.join(base, "index.ts")]) if (existsSync(c)) return next(pathToFileURL(c).href, context);
  }
  if (specifier.startsWith(".") && !path.extname(specifier) && context.parentURL?.startsWith("file:")) {
    const b = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier);
    for (const c of [`${b}.ts`, path.join(b, "index.ts")]) if (existsSync(c)) return next(pathToFileURL(c).href, context);
  }
  return next(specifier, context);
}

export async function load(url, context, next) {
  if (url.startsWith(FAKES)) {
    const kind = new URL(url).search.slice(1);
    const src = {
      "next-server": `export const NextResponse = { json: (body, init) => ({ status: init?.status ?? 200, body }) };`,
      empty: `export {};`,
      guard: `import { allows, requiredPermissions } from ${JSON.stringify(PERM)};
        const no = (status, error) => ({ ok: false, response: { status, body: { error } } });
        export const requireMutation = async ({ req, roles }) => {
          const s = globalThis.__session;
          if (!s) return no(401, "Unauthenticated");
          if (!roles.includes(s.role)) return no(403, "Forbidden");
          if (s.role === "admin" && !allows(s.permissions, requiredPermissions(new URL(req.url).pathname, req.method))) return no(403, "Forbidden");
          return { ok: true, session: s };
        };`,
    }[kind];
    return { format: "module", source: src, shortCircuit: true };
  }
  return next(url, context);
}

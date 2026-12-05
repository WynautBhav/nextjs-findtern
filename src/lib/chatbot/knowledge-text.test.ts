import assert from "node:assert/strict";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { PRICING_DEFAULTS, feeSettingOf } from "../pricing-config.ts";
import { brandContext, platformHelpContext, systemPrompt } from "./knowledge-text.ts";

const APP = join(import.meta.dirname, "..", "..", "app");
const all = () => [brandContext(feeSettingOf(PRICING_DEFAULTS), PRICING_DEFAULTS), platformHelpContext(PRICING_DEFAULTS), systemPrompt(PRICING_DEFAULTS)].join("\n");

/** Every folder that holds a page, as its URL (route groups dropped, dynamic segments kept as [x]). */
function pageRoutes(dir = APP, url = ""): string[] {
  const out: string[] = [];
  if (existsSync(join(dir, "page.tsx"))) out.push(url || "/");
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (!statSync(full).isDirectory() || name === "api" || name.startsWith("_")) continue;
    out.push(...pageRoutes(full, /^\(.*\)$/.test(name) ? url : `${url}/${name}`));
  }
  return out;
}

function resolves(path: string, routes: string[]): boolean {
  const parts = path.split("/").filter(Boolean);
  return routes.some((r) => {
    const rp = r.split("/").filter(Boolean);
    return rp.length === parts.length && rp.every((seg, i) => seg.startsWith("[") || seg === parts[i]);
  });
}

test("every page Findy links to exists", () => {
  const routes = pageRoutes();
  const paths = new Set([...all().matchAll(/(?<![\w./:])\/(?:[a-z][a-z0-9-]*)(?:\/[a-z][a-z0-9-]*)*/g)].map((m) => m[0]));
  // "/drive/..." is spoken as a pattern (a college's own link).
  paths.delete("/drive");
  assert.ok(paths.size > 30, `expected many links, got ${paths.size}`);
  const missing = [...paths].filter((p) => !resolves(p, routes));
  assert.deepEqual(missing, []);
});

test("Findy covers interns, employers and colleges, and keeps money it must not say out", () => {
  const text = all();
  for (const must of ["/college/drives/new", "/college/seats", "/employer/subscription", "/employer/checkout", "/intern/timesheets", "/login?as=college", "campus drive", "8.33%", "1%", "not covered by"]) assert.ok(text.includes(must), must);
  assert.doesNotMatch(text, /Skill Filter Toggler|business hours|\/employer\/cart → \/employer\/checkout/);
  assert.doesNotMatch(text, /₹\s?8,000|₹\s?15,000|₹\s?1,500|₹\s?2,000|₹\s?2,500|₹\s?800\b/);
});

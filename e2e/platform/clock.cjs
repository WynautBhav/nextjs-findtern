// Simulation clock for e2e/platform: shifts Date in this process by the offset (ms) in SIM_CLOCK_FILE.
// Preloaded into the QA server (NODE_OPTIONS=--require) and the simulator, so app code "lives" on the simulated day.
// The database side is simclock.now() (see e2e/platform/sim-db.mjs). Local test servers only.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- a --require preload runs before ESM, so it must be CommonJS
const fs = require("node:fs");
const FILE = process.env.SIM_CLOCK_FILE;
if (FILE) {
  const Real = Date;
  let cached = 0, readAt = 0;
  const off = () => {
    const t = Real.now();
    if (t - readAt > 100) { readAt = t; try { cached = Number(fs.readFileSync(FILE, "utf8")) || 0; } catch { cached = 0; } }
    return cached;
  };
  // A Proxy keeps every static (parse, UTC, prototype) of the real Date; only `new Date()` and Date.now() move.
  const SimDate = new Proxy(Real, {
    construct(target, args, newTarget) { return Reflect.construct(target, args.length === 0 ? [Real.now() + off()] : args, newTarget === SimDate ? target : newTarget); },
    apply() { return new Real(Real.now() + off()).toString(); },
    get(target, prop, recv) { if (prop === "now") return () => Real.now() + off(); return Reflect.get(target, prop, recv); },
  });
  globalThis.Date = SimDate;
}

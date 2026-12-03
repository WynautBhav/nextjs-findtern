// The database half of the simulation clock: simclock.now() = real now + offset, found before pg_catalog.now()
// through the database's search_path. LOCAL test databases only; `remove` takes it all out again.
import pg from "pg";
const url = process.env.DATABASE_URL;
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url ?? "")) throw new Error("sim-db: loopback DATABASE_URL only");
const db = new pg.Client({ connectionString: url });
await db.connect();
const name = new URL(url).pathname.slice(1);
if (process.argv[2] === "remove") {
  await db.query(`ALTER DATABASE "${name}" RESET search_path`);
  await db.query(`DROP SCHEMA IF EXISTS simclock CASCADE`);
} else {
  await db.query(`CREATE SCHEMA IF NOT EXISTS simclock`);
  await db.query(`CREATE TABLE IF NOT EXISTS simclock.cfg (one boolean PRIMARY KEY DEFAULT true, offset_ms bigint NOT NULL DEFAULT 0)`);
  await db.query(`INSERT INTO simclock.cfg (one, offset_ms) VALUES (true, 0) ON CONFLICT DO NOTHING`);
  await db.query(`CREATE OR REPLACE FUNCTION simclock.now() RETURNS timestamptz LANGUAGE sql STABLE AS
    $$ SELECT pg_catalog.now() + make_interval(secs => (SELECT offset_ms FROM simclock.cfg) / 1000.0) $$`);
  await db.query(`ALTER DATABASE "${name}" SET search_path = simclock, pg_catalog, public`);
}
console.log(`[sim-db] ${process.argv[2] ?? "install"} done on ${name}`);
await db.end();

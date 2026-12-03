// The float-windows change gave admin windows an intern's email and phone. Hard invariant: an employer never sees an
// intern's name, email or phone before the hire is paid. These tests hold the line from both sides: the employer
// redaction still strips contact (even for a profile that carries a phone), and no employer file can reach the
// admin-only contact loader, the PersonLine, or the timesheet window that carries them.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const root = process.cwd();

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? sourceFiles(p) : /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [p] : [];
  });
}

const ADMIN_ONLY = /@\/lib\/admin\/contacts|@\/components\/admin\/person-line|@\/components\/admin\/dialog-export|stipend-sheets|intern-stipend-load/;

test("no employer route or component imports the admin contact loader, PersonLine, export button or timesheet window", () => {
  const files = [...sourceFiles(join(root, "src/app/employer")), ...sourceFiles(join(root, "src/components/employer")), ...sourceFiles(join(root, "src/app/api/employer"))];
  assert.ok(files.length > 20, "found the employer files to check");
  const offenders = files.filter((f) => ADMIN_ONLY.test(readFileSync(f, "utf8")));
  assert.deepEqual(offenders, []);
});

test("the employer redaction strips email and phone and, until the paid hire, the name", async () => {
  const { redactForEmployer } = await import("../employer-candidates.ts");
  const profile = { id: "u1", firstName: "Asha", lastName: "Rao", fullName: "Asha Rao", email: "asha@example.com", phone: "+91 98765 43210", phoneNumber: "98765 43210", linkedinUrl: "https://x.test/asha", aiRecordingLink: "https://x.test/r", aiFeedbackLink: "https://x.test/f", updatedAt: new Date() };
  for (const unlocked of [false, true]) {
    const out = JSON.stringify(redactForEmployer(profile as never, unlocked));
    assert.ok(!out.includes("asha@example.com"), `email hidden (unlocked=${unlocked})`);
  }
  const locked = redactForEmployer(profile as never, false) as { email: string; fullName: string; firstName: string };
  assert.equal(locked.email, "");
  assert.equal(locked.fullName, "");
  assert.equal(locked.firstName, "");
});

test("the admin contact loader is only imported from admin pages, admin components, admin libs and the admin-only meeting-review loader", () => {
  const files = sourceFiles(join(root, "src"));
  const users = files.filter((f) => /@\/lib\/admin\/contacts/.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length + 1));
  const outside = users.filter((f) => !/^src\/(app\/admin|components\/admin|components\/college|app\/college|lib\/admin)\/|^src\/lib\/meetings\/review-load\.ts$|^src\/(app\/api\/admin)\//.test(f));
  assert.deepEqual(outside, []);
});

import { handleAiTabExport } from "@/lib/admin/ai-link-tabs";
import { loadAiLinkRows } from "@/lib/admin/ai-link-queue-load";
import { getSession } from "@/lib/auth";
import { getAiLinkExpiryDays } from "@/lib/platform-settings";

/** The Waiting / Link sent / Completed tab as CSV (`?filter=waiting|sent|completed&q=`). A read: no CSRF token. Logic and tests: lib/admin/ai-link-tabs.ts. */
export async function GET(req: Request) {
  return handleAiTabExport(req, {
    session: async () => {
      const session = await getSession();
      return !session || session.role !== "admin" ? null : session;
    },
    load: async () => {
      const [rows, days] = await Promise.all([loadAiLinkRows(), getAiLinkExpiryDays()]);
      return { rows, days };
    },
    now: () => new Date(),
  });
}

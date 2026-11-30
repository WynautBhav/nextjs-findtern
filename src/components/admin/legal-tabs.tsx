import { AdminTabs } from "@/components/admin/admin-tabs";

import { LEGAL_PAGES } from "@/lib/admin/nav-sections";

export { LEGAL_PAGES };

export function LegalTabs({ current }: { current: (typeof LEGAL_PAGES)[number]["key"] }) {
  return <AdminTabs label="Legal texts" active={current} items={LEGAL_PAGES.map((p) => ({ ...p, href: p.key }))} />;
}

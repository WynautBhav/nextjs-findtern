import { Panel, PanelBody, PanelHeader } from "@/components/admin/panel";
import { Funnel } from "@/components/admin/reports/funnel";

import { analyticsOrNull, AnalyticsError, windowWord } from "../analytics-section";
import type { TabProps } from "../types";

/** Conversion Funnel (the old report's): signup to hire, each intern counted once at the furthest step reached. */
export default async function ConversionFunnel({ window: w, params }: TabProps) {
  const a = await analyticsOrNull(w);
  if (!a) return <AnalyticsError params={params} what="the conversion funnel" />;
  return (
    <Panel data-rp="performance-funnel">
      <PanelHeader title="Conversion funnel" description={`Signup to hire: interns who signed up ${windowWord(w)}, by the furthest step they reached. Shares are of signups.`} />
      <PanelBody>
        <Funnel ariaLabel="Conversion funnel" steps={a.funnel.map((f) => ({ label: f.stage, count: f.value }))} />
      </PanelBody>
    </Panel>
  );
}

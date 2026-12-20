import { AgentScreen } from "@/components/support/inbox-shell";
import { SupportInsights } from "@/components/support/support-insights";

export default function Page() {
  return (
    <AgentScreen>
      <div className="space-y-5">
        <h1 className="text-2xl font-semibold tracking-tight">Insights</h1>
        <SupportInsights />
      </div>
    </AgentScreen>
  );
}

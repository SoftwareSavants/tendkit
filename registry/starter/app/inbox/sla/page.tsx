import { AgentScreen } from "@/components/support/inbox-shell";
import { SupportSlaSettings } from "@/components/support/sla";

export default function Page() {
  return (
    <AgentScreen>
      <div className="space-y-5">
        <h1 className="text-2xl font-semibold tracking-tight">SLAs</h1>
        <SupportSlaSettings />
      </div>
    </AgentScreen>
  );
}

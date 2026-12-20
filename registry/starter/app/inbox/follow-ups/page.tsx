import { AgentScreen } from "@/components/support/inbox-shell";
import { SupportFollowUpSettings } from "@/components/support/follow-ups";

export default function Page() {
  return (
    <AgentScreen>
      <div className="space-y-5">
        <h1 className="text-2xl font-semibold tracking-tight">Follow-ups</h1>
        <SupportFollowUpSettings />
      </div>
    </AgentScreen>
  );
}

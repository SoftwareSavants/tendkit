import { AgentScreen } from "@/components/support/inbox-shell";
import { SupportWorkspace } from "@/components/support/support-workspace";

/** The list, with the open ticket beside it on wide screens. */
export default function Page() {
  return (
    <AgentScreen>
      <SupportWorkspace />
    </AgentScreen>
  );
}

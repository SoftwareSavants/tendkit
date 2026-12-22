import { AgentScreen } from "@/components/support/inbox-shell";
import { SupportLibrary } from "@/components/support/library";

export default function Page() {
  return (
    <AgentScreen>
      <div className="space-y-5">
        <h1 className="text-2xl font-semibold tracking-tight">Library</h1>
        <SupportLibrary />
      </div>
    </AgentScreen>
  );
}

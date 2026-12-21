import { AgentScreen } from "@/components/support/inbox-shell";
import { SupportAuditLog } from "@/components/support/audit-log";

export default function Page() {
  return (
    <AgentScreen>
      <div className="space-y-5">
        <h1 className="text-2xl font-semibold tracking-tight">Audit log</h1>
        <SupportAuditLog />
      </div>
    </AgentScreen>
  );
}

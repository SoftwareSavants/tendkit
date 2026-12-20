"use client";

import { AgentScreen } from "@/components/support/inbox-shell";
import { useSupport } from "@/components/support/provider";
import { SupportAiSettings } from "@/components/support/support-ai-settings";

export default function Page() {
  return (
    <AgentScreen>
      <div className="space-y-5">
        <h1 className="text-2xl font-semibold tracking-tight">AI</h1>
        <AiSettings />
      </div>
    </AgentScreen>
  );
}

function AiSettings() {
  const { client } = useSupport();
  if (client.ai) return <SupportAiSettings />;
  return (
    <p className="max-w-prose text-sm text-muted-foreground">
      Copilot is off. Set SUPPORT_AI_MODEL and AI_GATEWAY_API_KEY, or pass your own model in lib/support/index.ts, then
      restart the server.
    </p>
  );
}

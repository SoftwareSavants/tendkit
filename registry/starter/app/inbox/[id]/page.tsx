"use client";

import { useParams } from "next/navigation";
import { AgentScreen } from "@/components/support/inbox-shell";
import { SupportWorkspace } from "@/components/support/support-workspace";

/** A ticket, beside the list on wide screens and on its own on narrow ones. */
export default function Page() {
  const { id } = useParams<{ id: string }>();
  return (
    <AgentScreen>
      <SupportWorkspace ticketId={id} />
    </AgentScreen>
  );
}

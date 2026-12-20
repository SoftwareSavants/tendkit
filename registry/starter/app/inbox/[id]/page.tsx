"use client";

import { useParams } from "next/navigation";
import { AgentScreen } from "@/components/support/inbox-shell";
import { SupportTicket } from "@/components/support/support-ticket";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return (
    <AgentScreen>
      <SupportTicket key={id} ticketId={id} />
    </AgentScreen>
  );
}

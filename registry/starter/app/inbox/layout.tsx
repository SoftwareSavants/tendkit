import type { Metadata } from "next";
import { InboxShell } from "@/components/support/inbox-shell";

export const metadata: Metadata = { title: "Support inbox" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <InboxShell>{children}</InboxShell>;
}

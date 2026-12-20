import type { Metadata } from "next";
import { PortalShell } from "@/components/support/portal-shell";

export const metadata: Metadata = { title: "Support" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <PortalShell>{children}</PortalShell>;
}

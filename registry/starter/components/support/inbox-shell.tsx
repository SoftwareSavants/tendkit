"use client";

import { Suspense, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { createSupportClient, getSupportSession } from "@/components/support/fetch-client";
import type { SupportPermission } from "@/components/support/client";
import { SupportProvider } from "@/components/support/provider";

/** Where the inbox is mounted. Change it here and move app/inbox to match. */
const BASE = "/inbox";

/** The screens, each shown to the roles with its permission. */
const LINKS: { href: string; label: string; needs?: SupportPermission }[] = [
  { href: BASE, label: "Inbox" },
  { href: `${BASE}/insights`, label: "Insights" },
  { href: `${BASE}/ai`, label: "AI" },
  { href: `${BASE}/follow-ups`, label: "Follow-ups", needs: "settings" },
  { href: `${BASE}/audit`, label: "Audit log", needs: "audit" },
];

const useSession = () => useQuery({ queryKey: ["support-session"], queryFn: () => getSupportSession(), retry: false, staleTime: Infinity });

/** The layout of the agent's screens: data fetching and the links between them. */
export function InboxShell({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={queryClient}>
      <main className="mx-auto w-full max-w-6xl px-4 py-6">
        {/* The screens read the URL, which is only known when a request comes in. */}
        <Suspense fallback={<Loading />}>
          <Nav />
          {children}
        </Suspense>
      </main>
    </QueryClientProvider>
  );
}

/** One agent screen, for the signed-in agent: the inbox's client and who is viewing. */
export function AgentScreen({ children }: { children: ReactNode }) {
  const session = useSession();
  const ai = session.data?.ai ?? false;
  const client = useMemo(() => createSupportClient({ ai }), [ai]);

  if (session.error) return <p className="py-24 text-center text-sm text-muted-foreground">{session.error.message}</p>;
  if (!session.data) return <Loading />;
  return (
    <SupportProvider
      client={client}
      viewerId={session.data.id}
      permissions={session.data.permissions}
      inboxHref={BASE}
      ticketHref={(id) => `${BASE}/${id}`}
      aiSettingsHref={`${BASE}/ai`}
    >
      {children}
    </SupportProvider>
  );
}

function Nav() {
  const pathname = usePathname();
  const permissions = useSession().data?.permissions ?? [];
  const links = LINKS.filter((link) => !link.needs || permissions.includes(link.needs));
  // Tickets belong to the inbox.
  const current = links.findLast((link) => pathname.startsWith(link.href))?.href;
  return (
    <nav className="mb-6 flex gap-1 border-b">
      {links.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          aria-current={link.href === current ? "page" : undefined}
          className={cn(
            "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors",
            link.href === current ? "border-foreground text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
          )}
        >
          {link.label}
        </Link>
      ))}
    </nav>
  );
}

function Loading() {
  return (
    <div className="space-y-3">
      <Skeleton className="h-9 w-48" />
      <Skeleton className="h-96" />
    </div>
  );
}

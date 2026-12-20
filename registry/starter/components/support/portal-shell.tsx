"use client";

import { Suspense, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createSupportPortalClient } from "@/components/support/fetch-client";
import { SupportPortalProvider } from "@/components/support/provider";

/** Where the portal is mounted. Change it here and move app/support to match. */
const BASE = "/support";

/** The customer's screens: data fetching and the portal's client, for the signed-in customer. */
export function PortalShell({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  const [client] = useState(() => createSupportPortalClient());
  return (
    <QueryClientProvider client={queryClient}>
      <SupportPortalProvider client={client} listHref={BASE} requestHref={(id) => `${BASE}/${id}`}>
        <main className="mx-auto w-full max-w-3xl px-4 py-8">
          <Suspense>{children}</Suspense>
        </main>
      </SupportPortalProvider>
    </QueryClientProvider>
  );
}

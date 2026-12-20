"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SupportRequests } from "@/components/support/support-requests";

export default function Page() {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Support</h1>
          <p className="mt-1 text-sm text-muted-foreground">Your requests, and our replies.</p>
        </div>
        <Button onClick={() => setOpen(true)}>
          <Plus />
          New request
        </Button>
      </div>
      <SupportRequests newRequestOpen={open} onNewRequestOpenChange={setOpen} />
    </div>
  );
}

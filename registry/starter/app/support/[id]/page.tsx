"use client";

import { useParams } from "next/navigation";
import { SupportRequest } from "@/components/support/support-requests";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <SupportRequest key={id} id={id} />;
}

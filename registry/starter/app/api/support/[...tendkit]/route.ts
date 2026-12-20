// The support API: the inbox, the portal, webhooks, cron and file downloads. Set up in lib/support.
import { handler } from "@/lib/support";

export { handler as GET, handler as POST };

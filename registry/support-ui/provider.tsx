"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { DateLike, SupportAiClient, SupportClient, SupportPermission, SupportPortalClient, TicketDetail } from "./client";
import en from "./messages/en.json";

type Values = Record<string, string | number>;
export type Translate = (key: string, values?: Values) => string;

/** English defaults, for apps without an i18n library. With next-intl, pass useTranslations("support"). */
export function createTranslator(messages: Record<string, unknown> = en): Translate {
  return (key, values) => {
    const template = key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages);
    if (typeof template !== "string") return key;
    return template.replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? `{${name}}`));
  };
}

type SupportContextValue = {
  client: SupportClient;
  t: Translate;
  locale: string;
  /**
   * The language voice listens in, when the browser does the listening. Speech recognition wants
   * a region ("fr-FR") where a UI locale is often bare ("fr"). Defaults to `locale`.
   */
  speechLocale: string;
  /** The signed-in agent. */
  viewerId: string;
  ticketHref: (id: string) => string;
  inboxHref: string;
  /** Where `SupportAiSettings` is mounted, so Insights can link a gap to the list it is in. */
  aiSettingsHref?: string;
  /** Your product's view of the customer next to a ticket: their account, orders, payments… */
  customerPanel?: (detail: TicketDetail) => ReactNode;
  /** Minutes a customer may wait before "Waiting" shows as late (destructive). It is emphasised from three quarters of it. */
  responseTargetMinutes: number;
  /**
   * What the signed-in agent's role allows (`agent/session`'s `permissions`). The screens hide
   * what it doesn't; the server refuses it either way. Leave it out and every control shows.
   */
  permissions?: readonly SupportPermission[];
};

/** The optional client methods each permission unlocks. A role without it gets a client without them. */
const GATED: Partial<Record<keyof SupportClient, SupportPermission>> = {
  startTicket: "start",
  uploadForNewTicket: "start",
  scheduleReply: "reply",
  editScheduledReply: "reply",
  sendScheduledReply: "reply",
  cancelScheduledReply: "reply",
  updateFollowUpSettings: "settings",
  updateBusinessHours: "settings",
  updateSlaSettings: "settings",
  saveMacro: "library",
  deleteMacro: "library",
  updateTags: "library",
  saveField: "library",
  deleteField: "library",
  setTags: "tag",
  setField: "tag",
  setFollowUp: "follow_up",
  listAudit: "audit",
  exportAudit: "audit",
  getAuditSettings: "audit",
  updateAuditSettings: "audit",
};

const GATED_AI: Partial<Record<keyof SupportAiClient, SupportPermission>> = {
  answerQuestions: "copilot",
  transcribe: "copilot",
  dismissGap: "copilot",
  draftArticle: "copilot",
  acknowledgeSpike: "copilot",
  saveApprovedAnswer: "answers",
  generaliseAnswer: "answers",
  deleteApprovedAnswer: "delete",
  decideGuidanceSuggestion: "settings",
  setActionEnabled: "settings",
  runAction: "actions",
  declineAction: "actions",
  setAutopilot: "brakes",
  setAutopilotTopic: "brakes",
  holdAutopilotReply: "brakes",
  flagAutopilotReply: "brakes",
  setOutreachKind: "brakes",
  holdOutreach: "brakes",
  flagOutreach: "brakes",
  sendOutreach: "outreach",
  dismissOutreach: "outreach",
  previewBroadcast: "broadcast",
  draftBroadcast: "broadcast",
  sendBroadcast: "broadcast",
  draftOpening: "start",
};

/** The client without the optional methods `permissions` doesn't allow, so the screens leave them out. */
function gate(client: SupportClient, permissions: readonly SupportPermission[] | undefined): SupportClient {
  if (!permissions) return client;
  const allowed = (p: SupportPermission | undefined) => !p || permissions.includes(p);
  const keep = <T extends object>(source: T, rules: Partial<Record<keyof T, SupportPermission>>) =>
    Object.fromEntries(Object.entries(source).filter(([key]) => allowed(rules[key as keyof T]))) as T;
  const gated = keep(client, GATED);
  if (client.ai) gated.ai = keep(client.ai, GATED_AI);
  return gated;
}

const SupportContext = createContext<SupportContextValue | null>(null);

export function SupportProvider({
  children,
  t = createTranslator(),
  locale = "en",
  speechLocale = locale,
  responseTargetMinutes = 240,
  client: given,
  permissions,
  ...value
}: Omit<SupportContextValue, "t" | "locale" | "speechLocale" | "responseTargetMinutes"> & {
  t?: Translate;
  locale?: string;
  speechLocale?: string;
  responseTargetMinutes?: number;
  children: ReactNode;
}) {
  const key = permissions?.join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the list's contents, not its identity
  const client = useMemo(() => gate(given, permissions), [given, key]);
  return (
    <SupportContext.Provider value={{ ...value, client, permissions, t, locale, speechLocale, responseTargetMinutes }}>{children}</SupportContext.Provider>
  );
}

export function useSupport() {
  const value = useContext(SupportContext);
  if (!value) throw new Error("Wrap support screens in <SupportProvider>.");
  return value;
}

/**
 * Inside a composed screen such as `SupportWorkspace`: the same provider with some of its values
 * replaced, such as where ticket links go. Screens outside it are unaffected.
 */
export function SupportScope({ children, ...override }: Partial<Pick<SupportContextValue, "ticketHref" | "inboxHref">> & { children: ReactNode }) {
  const outer = useSupport();
  return <SupportContext.Provider value={{ ...outer, ...override }}>{children}</SupportContext.Provider>;
}

/** Whether the signed-in agent may do something. True when the provider has no `permissions`. */
export function useCan() {
  const { permissions } = useSupport();
  return (permission: SupportPermission) => !permissions || permissions.includes(permission);
}

type PortalContextValue = { client: SupportPortalClient; t: Translate; locale: string; requestHref: (id: string) => string; listHref: string };

const PortalContext = createContext<PortalContextValue | null>(null);

export function SupportPortalProvider({
  children,
  t = createTranslator(),
  locale = "en",
  ...value
}: Omit<PortalContextValue, "t" | "locale"> & { t?: Translate; locale?: string; children: ReactNode }) {
  return <PortalContext.Provider value={{ ...value, t, locale }}>{children}</PortalContext.Provider>;
}

export function usePortal() {
  const value = useContext(PortalContext);
  if (!value) throw new Error("Wrap customer support screens in <SupportPortalProvider>.");
  return value;
}

export const toDate = (value: DateLike) => (value instanceof Date ? value : new Date(value));

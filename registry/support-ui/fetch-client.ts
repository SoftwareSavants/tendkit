/**
 * `SupportClient` and `SupportPortalClient` over the support route (`createSupportHandler`): each
 * method posts to it with fetch, from your own origin, with the header the route asks for.
 *
 *   const session = await getSupportSession();
 *   <SupportProvider client={createSupportClient({ ai: session.ai })} viewerId={session.id} permissions={session.permissions} … />
 *
 * Dates go as ISO strings and come back as ISO strings, which the screens accept. A refused call
 * throws a `SupportApiError` whose message the screens show as it is.
 */

import type { SupportAiClient, SupportClient, SupportPortalClient, SupportSession } from "./client";

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export type SupportClientOptions = {
  /** Where the support route is mounted. Default "/api/support". */
  baseUrl?: string;
  /** Adds the AI methods: turn it on when `createSupport` has `ai`. `getSupportSession` says whether it does. */
  ai?: boolean;
  /**
   * Voice replies are transcribed by `support.ai.transcribe` on your server, which needs a
   * `transcriptionModel`. Off, the browser's own speech recognition listens, where there is one.
   */
  transcribe?: boolean;
  /** Your own fetch, such as one that adds a header. */
  fetch?: Fetch;
};

/** The support route refused a call. `message` is written for the person using the screen. */
export class SupportApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string
  ) {
    super(message);
    this.name = "SupportApiError";
  }
}

/** The inbox's client: every `SupportClient` method, and with `ai`, every `SupportAiClient` method. */
export function createSupportClient(options: SupportClientOptions = {}): SupportClient {
  const call = caller(options);
  const agent = <T>(method: string, input?: unknown) => call<T>(`agent/${method}`, input);
  const client: SupportClient = {
    listTickets: (query) => agent("listTickets", query),
    counts: () => agent("counts"),
    getTicket: (id) => agent("getTicket", { id }),
    reply: (input) => agent("reply", input),
    scheduleReply: (input) => agent("scheduleReply", input),
    editScheduledReply: (input) => agent("editScheduledReply", input),
    sendScheduledReply: (input) => agent("sendScheduledReply", input),
    cancelScheduledReply: (input) => agent("cancelScheduledReply", input),
    getFollowUpSettings: () => agent("getFollowUpSettings"),
    updateFollowUpSettings: (input) => agent("updateFollowUpSettings", input),
    setFollowUp: (input) => agent("setFollowUp", input),
    getBusinessHours: () => agent("getBusinessHours"),
    updateBusinessHours: (input) => agent("updateBusinessHours", input),
    getSlaSettings: () => agent("getSlaSettings"),
    updateSlaSettings: (input) => agent("updateSlaSettings", input),
    listSavedReplies: () => agent("listSavedReplies"),
    saveSavedReply: (input) => agent("saveSavedReply", input),
    deleteSavedReply: (input) => agent("deleteSavedReply", input),
    listMacros: () => agent("listMacros"),
    saveMacro: (input) => agent("saveMacro", input),
    deleteMacro: (input) => agent("deleteMacro", input),
    applyMacro: (input) => agent("applyMacro", input),
    listTags: () => agent("listTags"),
    updateTags: (input) => agent("updateTags", input),
    setTags: (input) => agent("setTags", input),
    listFields: () => agent("listFields"),
    saveField: (input) => agent("saveField", input),
    deleteField: (input) => agent("deleteField", input),
    setField: (input) => agent("setField", input),
    addNote: (input) => agent("addNote", input),
    assign: (input) => agent("assign", input),
    setStatus: (input) => agent("setStatus", input),
    linkCustomer: (input) => agent("linkCustomer", input),
    changeContact: (input) => agent("changeContact", input),
    retry: (input) => agent("retry", input),
    upload: ({ ticketId, file }) => agent("upload", form({ ticketId, file })),
    attachmentUrl: async (input) => (await agent<{ url: string }>("attachmentUrl", input)).url,
    listAgents: () => agent("listAgents"),
    searchCustomers: (query) => agent("searchCustomers", { query }),
    startTicket: (input) => agent("startTicket", input),
    listChannels: () => agent("listChannels"),
    listContacts: (input) => agent("listContacts", input),
    uploadForNewTicket: ({ file }) => agent("uploadForNewTicket", form({ file })),
    stats: (input) => agent("stats", input),
    listAudit: (input) => agent("listAudit", input),
    exportAudit: (input) => agent("exportAudit", input),
    getAuditSettings: () => agent("getAuditSettings"),
    updateAuditSettings: (input) => agent("updateAuditSettings", input),
  };
  if (options.ai) client.ai = aiClient(<T>(method: string, input?: unknown) => agent<T>(`ai/${method}`, input), options.transcribe === true);
  return client;
}

/** The portal's client, for the signed-in customer. */
export function createSupportPortalClient(options: Pick<SupportClientOptions, "baseUrl" | "fetch"> = {}): SupportPortalClient {
  const call = caller(options);
  const portal = <T>(method: string, input?: unknown) => call<T>(`portal/${method}`, input);
  return {
    list: () => portal("list"),
    get: (id) => portal("get", { id }),
    create: (input) => portal("create", input),
    reply: (input) => portal("reply", input),
    upload: ({ file }) => portal("upload", form({ file })),
    attachmentUrl: async (input) => (await portal<{ url: string }>("attachmentUrl", input)).url,
    ask: (input) => portal("ask", input),
    rateAnswer: (input) => portal("rateAnswer", input),
    escalate: (input) => portal("escalate", input),
  };
}

/**
 * The signed-in agent's id, for `viewerId`, whether the server has AI, and their role and
 * permissions, for `permissions`. Throws for anyone who isn't an agent.
 */
export function getSupportSession(options: Pick<SupportClientOptions, "baseUrl" | "fetch"> = {}): Promise<SupportSession> {
  return caller(options)("agent/session");
}

function aiClient(ai: <T>(method: string, input?: unknown) => Promise<T>, transcribe: boolean): SupportAiClient {
  return {
    refine: (input) => ai("refine", input),
    writeUp: (input) => ai("writeUp", input),
    translate: (input) => ai("translate", input),
    draft: (input) => ai("draft", input),
    discardSuggestion: (input) => ai("discardSuggestion", input),
    answerQuestions: (input) => ai("answerQuestions", input),
    setInsight: (input) => ai("setInsight", input),
    getSettings: () => ai("getSettings"),
    updateSettings: (input) => ai("updateSettings", input),
    syncKnowledge: () => ai("syncKnowledge"),
    ...(transcribe ? { transcribe: ({ audio, language }: { audio: Blob; language?: string }) => ai<{ text: string }>("transcribe", form({ audio, language })) } : {}),
    listApprovedAnswers: () => ai("listApprovedAnswers"),
    saveApprovedAnswer: (input) => ai("saveApprovedAnswer", input),
    deleteApprovedAnswer: (input) => ai("deleteApprovedAnswer", input),
    generaliseAnswer: (input) => ai("generaliseAnswer", input),
    listGuidanceSuggestions: () => ai("listGuidanceSuggestions"),
    decideGuidanceSuggestion: (input) => ai("decideGuidanceSuggestion", input),
    listGaps: () => ai("listGaps"),
    dismissGap: (input) => ai("dismissGap", input),
    draftArticle: (input) => ai("draftArticle", input),
    listActions: (input) => ai("listActions", input),
    runAction: (input) => ai("runAction", input),
    declineAction: (input) => ai("declineAction", input),
    setActionEnabled: (input) => ai("setActionEnabled", input),
    getAutopilot: () => ai("getAutopilot"),
    setAutopilotTopic: (input) => ai("setAutopilotTopic", input),
    setAutopilot: (input) => ai("setAutopilot", input),
    autopilotExamples: (input) => ai("autopilotExamples", input),
    holdAutopilotReply: (input) => ai("holdAutopilotReply", input),
    flagAutopilotReply: (input) => ai("flagAutopilotReply", input),
    insights: (input) => ai("insights", input),
    listSpikes: () => ai("listSpikes"),
    acknowledgeSpike: (input) => ai("acknowledgeSpike", input),
    draftOpening: (input) => ai("draftOpening", input),
    listOutreach: (input) => ai("listOutreach", input),
    sendOutreach: (input) => ai("sendOutreach", input),
    dismissOutreach: (input) => ai("dismissOutreach", input),
    holdOutreach: (input) => ai("holdOutreach", input),
    flagOutreach: (input) => ai("flagOutreach", input),
    getOutreachKinds: () => ai("getOutreachKinds"),
    setOutreachKind: (input) => ai("setOutreachKind", input),
    previewBroadcast: (input) => ai("previewBroadcast", input),
    draftBroadcast: (input) => ai("draftBroadcast", input),
    sendBroadcast: (input) => ai("sendBroadcast", input),
  };
}

function caller(options: Pick<SupportClientOptions, "baseUrl" | "fetch">) {
  const base = (options.baseUrl ?? "/api/support").replace(/\/+$/, "");
  const send: Fetch = options.fetch ?? ((url, init) => fetch(url, init));
  return async <T>(path: string, input?: unknown): Promise<T> => {
    const upload = input instanceof FormData;
    const response = await send(`${base}/${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: upload ? { "x-tendkit": "1" } : { "x-tendkit": "1", "content-type": "application/json" },
      body: upload ? input : JSON.stringify(input ?? {}),
    });
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const error = (data as { error?: { code?: unknown; message?: unknown } } | null)?.error;
      throw new SupportApiError(
        typeof error?.message === "string" ? error.message : `Something went wrong (${response.status}). Try again.`,
        response.status,
        typeof error?.code === "string" ? error.code : "unknown"
      );
    }
    return data as T;
  };
}

function form(fields: Record<string, string | Blob | undefined>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) if (value !== undefined) data.append(name, value);
  return data;
}

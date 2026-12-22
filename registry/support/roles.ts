/**
 * Roles and permissions: who on your team may do what. Model-free and database-free.
 *
 * Each agent's role comes from your directory (`Agent.role`). An agent without one has the
 * `defaultRole` you pass to `createSupport`, "admin" unless you say otherwise, so an inbox that
 * upgrades without setting roles works exactly as before. The service checks the role of the
 * agent behind every write (`SupportError` "forbidden" when it isn't allowed), so an API layer of
 * your own is held to the same rules as `createSupportHandler`. Reading (lists, tickets, stats,
 * settings) is open to every role.
 */

export const SUPPORT_ROLES = ["admin", "agent", "viewer"] as const;

/**
 * admin: everything, including settings, Autopilot, broadcasts, deleting, the audit log and the
 * team's saved replies, macros, fields and tags.
 * agent: the day-to-day work and Copilot. viewer: reads every ticket and writes internal notes.
 */
export type SupportRole = (typeof SUPPORT_ROLES)[number];

export const SUPPORT_PERMISSIONS = [
  /** Reply, schedule a reply (and edit, send now or cancel one), retry a failed message. */
  "reply",
  /** Write an internal note. */
  "note",
  /** Upload a file to a ticket, for a reply or a note. */
  "upload",
  "assign",
  /** Open, waiting, solved. */
  "status",
  /** Add or remove a ticket's tags, set its custom fields and its customer's. */
  "tag",
  /** Mark a ticket as spam, which blocks its sender, and undo it. */
  "spam",
  /** Link a ticket to a customer, change its contact. */
  "link",
  /** Move or turn off one ticket's follow-ups. */
  "follow_up",
  /** Write to a customer first (with its uploads and a drafted opening). */
  "start",
  /** Copilot on a ticket: drafts, rewrites, voice, answering its questions, discarding a draft, correcting topic or urgency, gaps, articles, acknowledging a spike. */
  "copilot",
  /** Save and edit approved answers. Deleting one needs "delete". */
  "answers",
  /** Run an action, approve or skip one Copilot proposed. */
  "actions",
  /** Send, dismiss or stop a proposed outreach message. */
  "outreach",
  /** Stop: the Autopilot kill switch, a topic or outreach kind off, a held reply, flagging what went out on its own. */
  "brakes",
  /** AI settings, guidance, knowledge sync, actions on or off, follow-up settings. */
  "settings",
  /** Switch Autopilot topics and outreach kinds on, start Autopilot again, change its thresholds. */
  "autopilot",
  /** Message every customer behind a spike. */
  "broadcast",
  /** Delete an approved answer. */
  "delete",
  /** Read and export the audit log, change its settings. */
  "audit",
  /** Manage the team's saved replies, macros, custom fields and tag list. Anyone may keep personal saved replies. */
  "library",
] as const;

export type SupportPermission = (typeof SUPPORT_PERMISSIONS)[number];

/** Which roles may do what, before your overrides. Admins may do everything. */
export const DEFAULT_PERMISSIONS: Record<SupportPermission, readonly SupportRole[]> = {
  reply: ["admin", "agent"],
  note: ["admin", "agent", "viewer"],
  upload: ["admin", "agent", "viewer"],
  assign: ["admin", "agent"],
  status: ["admin", "agent"],
  tag: ["admin", "agent"],
  spam: ["admin", "agent"],
  link: ["admin", "agent"],
  follow_up: ["admin", "agent"],
  start: ["admin", "agent"],
  copilot: ["admin", "agent"],
  answers: ["admin", "agent"],
  actions: ["admin", "agent"],
  outreach: ["admin", "agent"],
  brakes: ["admin", "agent"],
  settings: ["admin"],
  autopilot: ["admin"],
  broadcast: ["admin"],
  delete: ["admin"],
  audit: ["admin"],
  library: ["admin"],
};

/** `createSupport({ permissions })`: the roles allowed for each permission you change. Admins keep every permission. */
export type PermissionOverrides = Partial<Record<SupportPermission, readonly SupportRole[]>>;

export type PermissionMatrix = Record<SupportPermission, readonly SupportRole[]>;

export const isRole = (value: unknown): value is SupportRole => SUPPORT_ROLES.includes(value as SupportRole);

/** The matrix with your overrides applied. Throws for a permission or role it doesn't know. */
export function permissionMatrix(overrides: PermissionOverrides = {}): PermissionMatrix {
  const matrix: PermissionMatrix = { ...DEFAULT_PERMISSIONS };
  for (const [permission, roles] of Object.entries(overrides)) {
    if (!SUPPORT_PERMISSIONS.includes(permission as SupportPermission)) {
      throw new Error(`createSupport: "${permission}" isn't a permission. Use one of ${SUPPORT_PERMISSIONS.join(", ")}.`);
    }
    if (!Array.isArray(roles) || roles.some((role) => !isRole(role))) {
      throw new Error(`createSupport: permissions.${permission} must list roles among ${SUPPORT_ROLES.join(", ")}.`);
    }
    matrix[permission as SupportPermission] = [...new Set<SupportRole>(["admin", ...roles])];
  }
  return matrix;
}

/**
 * An agent's role: the directory's, else `defaultRole`. A value that isn't one of the three roles
 * counts as "viewer": a typo never gives more than reading.
 */
export function roleOf(agent: { role?: string | null }, defaultRole: SupportRole = "admin"): SupportRole {
  if (agent.role === undefined || agent.role === null || agent.role === "") return defaultRole;
  return isRole(agent.role) ? agent.role : "viewer";
}

export function can(role: SupportRole, permission: SupportPermission, matrix: PermissionMatrix = DEFAULT_PERMISSIONS): boolean {
  return matrix[permission].includes(role);
}

/** Every permission a role has, in the order of `SUPPORT_PERMISSIONS`. */
export function permissionsOf(role: SupportRole, matrix: PermissionMatrix = DEFAULT_PERMISSIONS): SupportPermission[] {
  return SUPPORT_PERMISSIONS.filter((permission) => can(role, permission, matrix));
}

const DOING: Record<SupportPermission, string> = {
  reply: "reply to customers",
  note: "write notes",
  upload: "upload files",
  assign: "assign tickets",
  status: "change a ticket's status",
  tag: "change a ticket's tags or fields",
  spam: "mark tickets as spam",
  link: "change a ticket's customer or contact",
  follow_up: "change a ticket's follow-ups",
  start: "start conversations",
  copilot: "use Copilot",
  answers: "change approved answers",
  actions: "run actions",
  outreach: "send or dismiss outreach",
  brakes: "stop Autopilot or flag what it sent",
  settings: "change settings",
  autopilot: "switch Autopilot on or change its thresholds",
  broadcast: "message customers about an incident",
  delete: "delete approved answers",
  audit: "see the audit log",
  library: "change the team's saved replies, macros, fields or tags",
};

const PLURAL: Record<SupportRole, string> = { admin: "Admins", agent: "Agents", viewer: "Viewers" };

/** The `SupportError` message when a role can't do something, written for the person refused. */
export function forbiddenMessage(role: SupportRole, permission: SupportPermission) {
  return `${PLURAL[role]} can't ${DOING[permission]}. Ask an admin.`;
}

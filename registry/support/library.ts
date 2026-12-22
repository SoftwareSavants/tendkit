/**
 * Saved replies, macros, tags and custom fields: the shapes, their checks and the template
 * renderer. Model-free and database-free.
 *
 * - A saved reply is text a person wrote once for the team (or for themselves) to insert into the
 *   reply box: `{customer.firstName}` and the other variables below are filled in for the ticket.
 *   Copilot's approved answers are a different thing: answers it drafts from and learns with.
 * - A macro is a named list of actions applied in one go: reply text and a note, tags, fields,
 *   an assignee and a status. Reply text only ever fills the reply box for the agent to read and
 *   send; everything else goes through the service's own methods, so roles and the audit log apply.
 * - Tags are free-form labels on tickets, kept lowercase and trimmed. The team's tag list only
 *   suggests: any tag can be added.
 * - Custom fields are defined by the team (text, choice, number, date) for tickets or for
 *   customers. Customer values are kept by `customerId`, so every ticket of a customer shows them.
 *
 * Tables: `0016_library.sql` (core).
 */

export type FieldType = "text" | "choice" | "number" | "date";
export const FIELD_TYPES: readonly FieldType[] = ["text", "choice", "number", "date"];

/** "ticket": each ticket has its own value. "customer": one value per customer, shown on each of its tickets. */
export type FieldScope = "ticket" | "customer";

export type FieldDefinition = {
  /** Lowercase letters, digits and underscores, starting with a letter: `{field.plan}` in a template. Never changes. */
  key: string;
  label: string;
  /** Never changes once created: values already saved are in its format. */
  type: FieldType;
  appliesTo: FieldScope;
  /** The options of a choice field, in order. Empty for the other types. */
  choices: string[];
  /** Where it shows: lowest first. */
  position: number;
  createdAt: Date;
  updatedAt: Date;
};

/** A field's value, stored as text: a number as written by `String(number)`, a date as YYYY-MM-DD. */
export type FieldValue = { subjectType: FieldScope; subjectId: string; key: string; value: string; updatedBy: string | null; updatedAt: Date };

/** A field with its value, as a ticket shows it. */
export type FieldView = Pick<FieldDefinition, "key" | "label" | "type" | "appliesTo" | "choices"> & { value: string | null };

export type SavedReply = {
  id: string;
  title: string;
  /** The text inserted, with variables such as {customer.firstName}. */
  body: string;
  /** Typed after "/" in the reply box to find it at once, such as "refund". Lowercase, no spaces. */
  shortcut: string | null;
  /** Null: shared with the team. Set: only this agent sees and uses it. */
  ownerId: string | null;
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type NewSavedReply = Pick<SavedReply, "title" | "body" | "shortcut" | "ownerId" | "createdBy">;

/**
 * One step of a macro. "reply" fills the reply box (never sent on its own) and "note" adds an
 * internal note; both may hold variables. "assign": "me" for whoever applies it, an agent's id, or
 * null to unassign. "status": with "reply" in the reply box, it's the status the reply is sent with.
 */
export type MacroAction =
  | { type: "reply"; text: string }
  | { type: "note"; text: string }
  | { type: "addTags"; tags: string[] }
  | { type: "removeTags"; tags: string[] }
  | { type: "setField"; key: string; value: string | null }
  | { type: "assign"; assignee: "me" | string | null }
  | { type: "status"; status: "open" | "waiting" | "solved" };

export type MacroActionType = MacroAction["type"];
export const MACRO_ACTION_TYPES: readonly MacroActionType[] = ["reply", "note", "addTags", "removeTags", "setField", "assign", "status"];

export type Macro = {
  id: string;
  name: string;
  /** Applied in this order: tags and fields first, then the assignee and status, then the note; reply text goes to the reply box. */
  actions: MacroAction[];
  createdBy: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type NewMacro = Pick<Macro, "name" | "actions" | "createdBy">;

/** A tag the team knows: on its list, in use on tickets, or both. */
export type TagSummary = { tag: string; team: boolean; tickets: number };

export const LIBRARY_LIMITS = {
  title: 120,
  body: 10_000,
  shortcut: 40,
  savedReplies: 500,
  macros: 200,
  macroActions: 20,
  tag: 50,
  ticketTags: 20,
  teamTags: 200,
  fields: 50,
  fieldKey: 40,
  fieldLabel: 80,
  choices: 50,
  choice: 80,
  textValue: 500,
} as const;

// ------------------------------------------------------------------- tags

/** A tag as it's stored: trimmed, lowercase, inner spaces collapsed. Null when nothing is left, it's too long or holds a comma. */
export function normalizeTag(value: string): string | null {
  const tag = value.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
  if (!tag || tag.length > LIBRARY_LIMITS.tag || /[,\p{Cc}]/u.test(tag)) return null;
  return tag;
}

/** Each tag normalized, without duplicates, in the order given. Refuses the list when one can't be a tag. */
export function normalizeTags(values: string[]): { tags: string[] } | { error: string } {
  const tags: string[] = [];
  for (const value of values) {
    const tag = normalizeTag(value);
    if (!tag) return { error: `"${value.trim().slice(0, 60)}" can't be a tag. Use up to ${LIBRARY_LIMITS.tag} characters, without commas.` };
    if (!tags.includes(tag)) tags.push(tag);
  }
  return { tags };
}

// ----------------------------------------------------------------- fields

const FIELD_KEY = /^[a-z][a-z0-9_]*$/;

/** A key from a label: "Order ID" becomes "order_id". */
export function fieldKeyFrom(label: string) {
  const key = label
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+|_+$/g, "")
    .slice(0, LIBRARY_LIMITS.fieldKey);
  return key || "field";
}

/** A definition as saved: trimmed, with only what its type takes. */
export function checkFieldDefinition(input: { key: string; label: string; type: string; appliesTo: string; choices?: string[] }):
  | { field: Pick<FieldDefinition, "key" | "label" | "type" | "appliesTo" | "choices"> }
  | { error: string } {
  const key = input.key.trim();
  if (!FIELD_KEY.test(key) || key.length > LIBRARY_LIMITS.fieldKey) {
    return { error: `A field's key uses lowercase letters, digits and underscores, starts with a letter and has up to ${LIBRARY_LIMITS.fieldKey} characters.` };
  }
  const label = input.label.trim();
  if (!label || label.length > LIBRARY_LIMITS.fieldLabel) return { error: `Give the field a name of up to ${LIBRARY_LIMITS.fieldLabel} characters.` };
  if (!FIELD_TYPES.includes(input.type as FieldType)) return { error: `A field's type is one of ${FIELD_TYPES.join(", ")}.` };
  if (input.appliesTo !== "ticket" && input.appliesTo !== "customer") return { error: `A field applies to tickets or to customers.` };
  const type = input.type as FieldType;
  const choices: string[] = [];
  if (type === "choice") {
    for (const raw of input.choices ?? []) {
      const choice = raw.trim();
      if (!choice) continue;
      if (choice.length > LIBRARY_LIMITS.choice) return { error: `Keep each option to ${LIBRARY_LIMITS.choice} characters.` };
      if (!choices.includes(choice)) choices.push(choice);
    }
    if (!choices.length) return { error: "Add at least one option." };
    if (choices.length > LIBRARY_LIMITS.choices) return { error: `A field can have up to ${LIBRARY_LIMITS.choices} options.` };
  }
  return { field: { key, label, type, appliesTo: input.appliesTo, choices } };
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * A value as stored for a field, or null to clear it (null, or an empty string). Text is trimmed,
 * a number is kept as `String(number)`, a date must be a real YYYY-MM-DD and a choice one of the
 * field's options.
 */
export function checkFieldValue(field: Pick<FieldDefinition, "label" | "type" | "choices">, raw: string | number | null | undefined): { value: string | null } | { error: string } {
  if (raw === null || raw === undefined) return { value: null };
  const text = String(raw).trim();
  if (!text) return { value: null };
  switch (field.type) {
    case "text":
      return text.length > LIBRARY_LIMITS.textValue ? { error: `Keep ${field.label} to ${LIBRARY_LIMITS.textValue} characters.` } : { value: text };
    case "number": {
      const number = typeof raw === "number" ? raw : /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text) ? Number(text) : NaN;
      return Number.isFinite(number) ? { value: String(number) } : { error: `${field.label} must be a number.` };
    }
    case "date": {
      const match = DATE.exec(text);
      const date = match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
      return date && date.toISOString().slice(0, 10) === text ? { value: text } : { error: `${field.label} must be a date written as YYYY-MM-DD.` };
    }
    case "choice":
      return field.choices.includes(text) ? { value: text } : { error: `${field.label} must be one of ${field.choices.map((c) => `"${c}"`).join(", ")}.` };
  }
}

// ---------------------------------------------------------- saved replies

/** A shortcut as stored: lowercase, without the "/" or spaces. Null when there's none. */
export function normalizeShortcut(value: string | null | undefined): string | null {
  const shortcut = (value ?? "").trim().replace(/^\/+/, "").toLowerCase();
  return shortcut || null;
}

export function checkSavedReply(input: { title: string; body: string; shortcut?: string | null }):
  | { reply: Pick<SavedReply, "title" | "body" | "shortcut"> }
  | { error: string } {
  const title = input.title.trim();
  if (!title || title.length > LIBRARY_LIMITS.title) return { error: `Give the reply a title of up to ${LIBRARY_LIMITS.title} characters.` };
  const body = input.body.trim();
  if (!body) return { error: "Write the reply first." };
  if (body.length > LIBRARY_LIMITS.body) return { error: `Keep a saved reply to ${LIBRARY_LIMITS.body.toLocaleString("en")} characters.` };
  const shortcut = normalizeShortcut(input.shortcut);
  if (shortcut && (shortcut.length > LIBRARY_LIMITS.shortcut || !/^[\p{L}\p{N}_-]+$/u.test(shortcut))) {
    return { error: `A shortcut is one word of letters, digits, "-" or "_", up to ${LIBRARY_LIMITS.shortcut} characters.` };
  }
  return { reply: { title, body, shortcut } };
}

// ------------------------------------------------------------------ macros

/**
 * A macro as saved: its name trimmed and each action checked. `fields` are the team's
 * definitions, `agentIds` who can be assigned. Refused when an action is empty, a field or agent
 * doesn't exist, or a single-use action (reply, note, assign, status) appears twice.
 */
export function checkMacro(
  input: { name: string; actions: MacroAction[] },
  context: { fields: Pick<FieldDefinition, "key" | "label" | "type" | "choices">[]; agentIds: string[] }
): { macro: Pick<Macro, "name" | "actions"> } | { error: string } {
  const name = input.name.trim();
  if (!name || name.length > LIBRARY_LIMITS.title) return { error: `Give the macro a name of up to ${LIBRARY_LIMITS.title} characters.` };
  if (!input.actions.length) return { error: "Add at least one action." };
  if (input.actions.length > LIBRARY_LIMITS.macroActions) return { error: `A macro can have up to ${LIBRARY_LIMITS.macroActions} actions.` };
  const once = new Set<string>();
  const fieldsSet = new Set<string>();
  const actions: MacroAction[] = [];
  for (const action of input.actions) {
    if (["reply", "note", "assign", "status"].includes(action.type)) {
      if (once.has(action.type)) return { error: `A macro can only ${ONCE[action.type as keyof typeof ONCE]} once.` };
      once.add(action.type);
    }
    switch (action.type) {
      case "reply":
      case "note": {
        const text = action.text.trim();
        if (!text) return { error: action.type === "reply" ? "Write the reply text." : "Write the note." };
        if (text.length > LIBRARY_LIMITS.body) return { error: `Keep a macro's text to ${LIBRARY_LIMITS.body.toLocaleString("en")} characters.` };
        actions.push({ type: action.type, text });
        break;
      }
      case "addTags":
      case "removeTags": {
        const checked = normalizeTags(action.tags);
        if ("error" in checked) return checked;
        if (!checked.tags.length) return { error: "Choose the tags to add or remove." };
        if (checked.tags.length > LIBRARY_LIMITS.ticketTags) return { error: `A macro can add or remove up to ${LIBRARY_LIMITS.ticketTags} tags at a time.` };
        actions.push({ type: action.type, tags: checked.tags });
        break;
      }
      case "setField": {
        const field = context.fields.find((f) => f.key === action.key);
        if (!field) return { error: `There's no field "${action.key}". Create it first.` };
        if (fieldsSet.has(field.key)) return { error: `A macro can only set ${field.label} once.` };
        fieldsSet.add(field.key);
        const value = checkFieldValue(field, action.value);
        if ("error" in value) return value;
        actions.push({ type: "setField", key: field.key, value: value.value });
        break;
      }
      case "assign": {
        if (action.assignee !== null && action.assignee !== "me" && !context.agentIds.includes(action.assignee)) {
          return { error: "Choose someone on your team to assign to." };
        }
        actions.push({ type: "assign", assignee: action.assignee });
        break;
      }
      case "status": {
        if (!["open", "waiting", "solved"].includes(action.status)) return { error: 'A macro sets the status to "open", "waiting" or "solved".' };
        actions.push({ type: "status", status: action.status });
        break;
      }
      default:
        return { error: `"${(action as { type: string }).type}" isn't an action a macro can take.` };
    }
  }
  return { macro: { name, actions } };
}

const ONCE = { reply: "insert reply text", note: "add a note", assign: "assign", status: "set the status" } as const;

/** Whether a macro does anything besides filling the reply box: what bulk actions can apply. */
export const hasTicketActions = (macro: Pick<Macro, "actions">) => macro.actions.some((action) => action.type !== "reply");

// -------------------------------------------------------------- templates

/**
 * The variables a saved reply, a macro's reply and its note can hold. "Customer" here is the
 * person who wrote in; their company is the linked customer. `{field.<key>}` is a custom field's
 * value, the ticket's or its customer's. {name} and {ticket} are short for {customer.firstName}
 * and {ticket.number}, as in follow-ups.
 */
export const TEMPLATE_VARIABLES = [
  "customer.name",
  "customer.firstName",
  "customer.company",
  "agent.name",
  "agent.firstName",
  "ticket.number",
  "ticket.subject",
] as const;

const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] ?? "";

/**
 * What each variable stands for on one ticket. A known variable with nothing to fill it (a
 * customer without a name) is an empty string, so the renderer writes around it. A custom field
 * without a value isn't in the map at all: `{field.order_id}` stays visible for the agent to fill.
 */
export function templateValues(input: {
  contact: { name: string | null } | null;
  customer: { name: string } | null;
  agent: { name: string } | null;
  ticket: { number: number; subject: string | null };
  fields?: { key: string; value: string | null }[];
}): Record<string, string> {
  const values: Record<string, string> = {
    "customer.name": input.contact?.name?.trim() ?? "",
    "customer.firstName": firstName(input.contact?.name),
    "customer.company": input.customer?.name.trim() ?? "",
    "agent.name": input.agent?.name.trim() ?? "",
    "agent.firstName": firstName(input.agent?.name),
    "ticket.number": `#${input.ticket.number}`,
    "ticket.subject": input.ticket.subject?.trim() ?? "",
  };
  values.name = values["customer.firstName"]!;
  values.ticket = values["ticket.number"]!;
  for (const field of input.fields ?? []) if (field.value !== null && field.value !== "") values[`field.${field.key}`] = field.value;
  return values;
}

/**
 * Fills a template's variables from `values` (see `templateValues`). An empty value is taken out
 * with the spaces before it, so "Hi {name}," becomes "Hi," for a customer without a name. A
 * variable `values` doesn't have, a typo or a field with no value, stays as written so the agent
 * sees it before sending.
 */
export function renderTemplate(text: string, values: Record<string, string>) {
  return text.replace(/([ \t]*)\{([a-zA-Z][\w]*(?:\.[\w]+)?)\}/g, (match, space: string, key: string) => {
    if (!Object.hasOwn(values, key)) return match;
    const value = values[key]!;
    return value ? `${space}${value}` : "";
  });
}

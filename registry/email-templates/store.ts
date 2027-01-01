import type { EmailContent, EmailTemplate } from "./blocks";

export type NewEmailTemplate = EmailContent & { name: string };

/** Where templates are kept. `postgres/store.ts` and `d1/store.ts` implement it; so can you. */
export interface EmailTemplateStore {
  /** Every template, the last changed first. */
  list(): Promise<EmailTemplate[]>;
  get(id: string): Promise<EmailTemplate | null>;
  count(): Promise<number>;
  insert(input: NewEmailTemplate, by: string | null, at: Date): Promise<EmailTemplate>;
  /** Null when there's no such template. */
  update(id: string, input: NewEmailTemplate, by: string | null, at: Date): Promise<EmailTemplate | null>;
  /** False when there was nothing to delete. */
  delete(id: string): Promise<boolean>;
}

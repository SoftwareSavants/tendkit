"use client";

import { createContext, useContext, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { EmailTemplatesClient } from "./client";
import en from "./messages/en.json";

export type Translate = (key: string, values?: Record<string, string | number>) => string;

/** For apps without an i18n library: pass `messages/fr.json`, `messages/ar.json` or your own. */
export function createEmailTemplatesTranslator(messages: Record<string, unknown> = en): Translate {
  return (key, values) => {
    const text = key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages);
    if (typeof text !== "string") return key;
    return text.replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? `{${name}}`));
  };
}

type Value = {
  client: EmailTemplatesClient;
  t: Translate;
  /** For dates, and the language a blank template starts in. */
  locale: string;
  /** The languages a template can be written in. Default English, French and Arabic. */
  languages: string[];
};

const Context = createContext<Value | null>(null);
const translate = createEmailTemplatesTranslator();
const LANGUAGES = ["en", "fr", "ar"];

/** Wrap the screens in it, inside a TanStack `QueryClientProvider`. */
export function EmailTemplatesProvider({ client, t = translate, locale = "en", languages = LANGUAGES, children }: Partial<Value> & Pick<Value, "client"> & { children: ReactNode }) {
  return <Context.Provider value={{ client, t, locale, languages }}>{children}</Context.Provider>;
}

export function useEmailTemplates() {
  const value = useContext(Context);
  if (!value) throw new Error("Wrap the email template screens in <EmailTemplatesProvider>.");
  return value;
}

export function useEmailTemplatesConfig() {
  const { client } = useEmailTemplates();
  return useQuery({ queryKey: ["email-templates", "config"], queryFn: () => client.config(), staleTime: 5 * 60_000 });
}

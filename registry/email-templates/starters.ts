import type { EmailStarter } from "./service";

/**
 * Three emails to start from, one in each style. They're yours to rewrite: pass what you keep to
 * `createEmailTemplates({ starters })`. The variables they use must be among your `variables`.
 */
export const emailStarters: EmailStarter[] = [
  {
    id: "announcement",
    name: "Announcement",
    subject: "New: reports you can schedule",
    preview: "Pick a day, and the numbers reach your inbox.",
    lang: "en",
    style: "banner",
    blocks: [
      { type: "heading", text: "Reports you can schedule" },
      { type: "text", text: "Hi {firstName|there},\n\nYou can now have any report sent to your team on the day you choose." },
      { type: "list", ordered: false, items: ["**Any report**, with the filters you saved", "**Weekly or monthly**, in your time zone", "**To anyone** on your team"] },
      { type: "button", label: "Schedule a report", href: "https://example.com/reports", secondary: false },
    ],
  },
  {
    id: "action-needed",
    name: "Action needed",
    subject: "Your plan ends on Friday",
    preview: "Choose a plan to keep your account running.",
    lang: "en",
    style: "card",
    blocks: [
      { type: "heading", text: "Choose a plan to keep going" },
      { type: "text", text: "Hi {firstName|there},\n\nYour current plan ends this week. Choose a new one and nothing changes for you or your team." },
      { type: "callout", text: "Without a plan, your account becomes read-only on **Friday**. Nothing is deleted." },
      { type: "button", label: "See the plans", href: "https://example.com/plans", secondary: false },
      { type: "text", text: "Not sure which one fits? Reply to this email and we'll help." },
    ],
  },
  {
    id: "personal-note",
    name: "Personal note",
    subject: "How is it going so far?",
    preview: "",
    lang: "en",
    style: "plain",
    blocks: [
      { type: "text", text: "Hi {firstName|there},\n\nYou've been with us for a month. Is there anything you expected to find and didn't?\n\nReply to this email: it comes straight to me." },
      { type: "text", text: "Priya\nAcme" },
    ],
  },
];

import type { NotSentReason } from "../service";

/**
 * What the alert emails say, in each language. To add a language, add its block to
 * `alertMessages` below: nothing else changes. An agent whose `locale` is "pt-BR" gets "pt", and
 * a language that isn't here gets English.
 *
 * Words in braces, such as {name}, are filled in for you (and escaped). Counts are functions,
 * because each language has its own plural rules.
 */
export type AlertMessages = {
  /** "rtl" for languages written right to left. */
  dir: "ltr" | "rtl";
  /** How dates and numbers are written, for Intl. "ar-u-nu-latn" keeps Latin digits in Arabic. */
  intl: string;
  /** Between a label and what follows, as in "Open ticket: https://…" in the plain-text part. */
  colon: string;
  noSubject: string;

  /* A customer wrote, or Copilot drafted again: at the top of the alert. */
  newTicket: string;
  newReply: string;
  newSuggestion: string;
  /** Under "New suggested reply". */
  redrafted: string;
  /** Next to the sender, when they aren't linked to one of your customers. */
  notLinked: string;
  /** Under a message too long to show whole. */
  shortened: string;
  /** "2 attachments: invoice.pdf, receipt.png". */
  attachments: (count: number, names: string[]) => string;
  suggested: string;
  sentByAutopilot: string;
  /** {time}: when Autopilot sends the reply it's holding. */
  held: string;
  editAndSend: string;
  /** Under the suggested reply, with Edit and send above it. */
  orReply: string;
  /** Under the suggested reply, when the link would be too long for mail apps. */
  reply: string;
  /** Above Copilot's questions. */
  questions: string;
  answer: string;
  answerHint: string;
  openInInbox: string;
  openTicket: string;

  /* Assigned to an agent. {name}: who assigned it. */
  assigned: string;
  assignedBy: string;

  /* A reply didn't reach the customer. {to}: where it was going. */
  failed: string;
  failedTo: string;
  failedRetry: string;

  /* An email to the alert's address scheduled a reply. {time}: when it goes, in the agent's time zone. */
  scheduled: string;
  scheduledFor: string;
  scheduledHint: string;

  /* An SLA target is close, or was missed. {target}: which (`slaTargets`). {time}: when it's due, or was. */
  slaWarning: string;
  slaWarningDue: string;
  slaBreached: string;
  slaBreachedDue: string;
  slaTargets: Record<"firstReply" | "nextReply" | "resolution", string>;
  /** What the escalation did. {name}: who the ticket was assigned to. {urgency}: what it was raised to. */
  slaAssigned: string;
  slaRaised: string;
  urgencies: Record<"low" | "normal" | "high" | "urgent", string>;

  /* An email to the alert's address, or a scheduled reply, didn't reach the customer. */
  notSent: { reply: string; answer: string; scheduled: string };
  /** When it may not have been the agent: another sender, or one that couldn't be verified. */
  notSentUnsure: { reply: string; answer: string };
  /** Why, and what to do. {from}: the address it came from. */
  reasons: Record<NotSentReason, string>;
  /** Why a scheduled reply held back at its time. */
  scheduledReasons: Record<"customer_wrote" | "already_replied" | "not_sent" | "failed", string>;
  /** "unclear", for a "send at …" line that couldn't be read. {command}: that line. */
  unclearTime: string;
  /** "empty", for Edit and send and for answers: their emails end with a "{line}" line. */
  emptyAboveLine: string;
  /** "failed", for answers. */
  failedAnswers: string;
  noted: string;

  /* Many customers raised one topic in a short time. */
  incident: string;
  /** {topic}. */
  incidentSubject: string;
  incidentCount: (customers: number, tickets: number, since: { date: string; time: string }) => string;
  incidentUsual: (usual: number) => string;
  incidentQuiet: string;
  incidentNext: string;
  viewTickets: string;

  /* Under the alert: where replies go, when they reach the customer, and why it came. {team}: your `teamName`. */
  footerReplies: string;
  /** Under it: how to send later. */
  footerLater: string;
  footerTeam: string;
  footerNoTeam: string;
};

const number = (value: number, intl: string) => new Intl.NumberFormat(intl, { maximumFractionDigits: 1 }).format(value);

/** Arabic nouns take a different form for one, two, three to ten, and eleven and up. */
function arabicCount(n: number, forms: Record<"one" | "two" | "few" | "many" | "other", string>) {
  const form = forms[new Intl.PluralRules("ar").select(n) as keyof typeof forms] ?? forms.other;
  return form.replace("{n}", number(n, "ar-u-nu-latn"));
}

const en: AlertMessages = {
  dir: "ltr",
  intl: "en",
  colon: ": ",
  noSubject: "(no subject)",

  newTicket: "New ticket",
  newReply: "New reply",
  newSuggestion: "New suggested reply",
  redrafted: "Drafted again with your answers.",
  notLinked: "Not linked to a customer",
  shortened: "The message is shortened. Read it in full in the inbox.",
  attachments: (count, names) => `${count === 1 ? "1 attachment" : `${count} attachments`}: ${names.join(", ")}`,
  suggested: "Suggested reply",
  sentByAutopilot: "Sent by Autopilot",
  held: "Autopilot sends it at {time} unless you reply first.",
  editAndSend: "Edit and send",
  orReply: "Or reply with your own words, or with “send” to send it as it is.",
  reply: "Reply with your own words, or with “send” to send it as it is.",
  questions: "Needed to answer in full",
  answer: "Answer",
  answerHint: "You'll get a new suggested reply. Nothing goes to the customer.",
  openInInbox: "Open in inbox",
  openTicket: "Open ticket",

  assigned: "Assigned to you",
  assignedBy: "{name} assigned this ticket to you.",

  failed: "Reply not delivered",
  failedTo: "The reply to {to} couldn't be delivered.",
  failedRetry: "You can retry it from the ticket.",

  scheduled: "Reply scheduled",
  scheduledFor: "Your reply goes out on {time}.",
  scheduledHint: "It isn't sent if the customer writes again or someone else replies first. Change or cancel it from the ticket.",

  slaWarning: "SLA target due soon",
  slaWarningDue: "The {target} target is due at {time}.",
  slaBreached: "SLA target missed",
  slaBreachedDue: "The {target} target was due at {time}.",
  slaTargets: { firstReply: "first reply", nextReply: "next reply", resolution: "resolution" },
  slaAssigned: "Assigned to {name}.",
  slaRaised: "Urgency raised to {urgency}.",
  urgencies: { low: "low", normal: "normal", high: "high", urgent: "urgent" },
  notSent: { reply: "Your reply wasn't sent.", answer: "Your answers weren't used.", scheduled: "Your scheduled reply wasn't sent." },
  notSentUnsure: { reply: "A reply to this alert wasn't sent.", answer: "Answers to this alert weren't used." },
  reasons: {
    customer_wrote: "The customer wrote again after the message you answered. Read what they added, then reply.",
    already_replied: "Someone replied to the customer after the message you answered. Read their reply on the ticket before you add to it.",
    empty: "Nothing was written above the quoted email. Write your reply above it.",
    no_draft: "There's no suggested reply to send: it was sent or changed after this alert, or there wasn't one. Reply with your own words instead.",
    draft_sent: "The suggested reply you edited was already sent. Open the ticket to see what the customer got.",
    unclear: "It started with “send” and went on, so it wasn't clear what to send. To send the suggested reply, reply with “send” alone.",
    not_sent: "The inbox couldn't send it. Reply from the ticket instead.",
    failed: "It couldn't be delivered to the customer. Retry it from the ticket.",
    no_answers: "No answers to the questions were found in your email. Try again, with each answer under its question.",
    wrong_sender: "It came from {from}, not the address this alert was sent to. If it was you, send it from that address.",
    unverified: "It couldn't be verified as sent from your address. If it was you, reply from the ticket instead.",
    expired: "This alert is more than 30 days old. Reply from the ticket instead.",
    not_allowed: "Your role in the inbox doesn't allow this. Ask an admin if you need it.",
  },
  scheduledReasons: {
    customer_wrote: "The customer wrote after you scheduled it. Read what they added, then reply.",
    already_replied: "Someone replied to the customer after you scheduled it. Read their reply on the ticket before you add to it.",
    not_sent: "The inbox couldn't send it at its time. Reply from the ticket instead.",
    failed: "It couldn't be delivered to the customer. Retry it from the ticket.",
  },
  unclearTime: "“{command}” isn't a time the inbox can read. Write it like “send tomorrow at 9:00”, alone on the first line.",
  emptyAboveLine: "Nothing was written above the “{line}” line. Write above that line.",
  failedAnswers: "Copilot couldn't draft again with them. Write the reply from the ticket.",
  noted: "What you wrote is saved on the ticket as an internal note.",

  incident: "Likely incident",
  incidentSubject: "Likely incident: {topic}",
  incidentCount: (customers, tickets, since) =>
    `${customers === 1 ? "1 customer has" : `${customers} customers have`} opened ${tickets === 1 ? "1 ticket" : `${tickets} tickets`} on this topic since ${since.time} on ${since.date}.`,
  incidentUsual: (usual) => `Usual for this time of day: ${number(usual, "en")}.`,
  incidentQuiet: "This topic is usually quiet at this time of day.",
  incidentNext: "Review the tickets, then acknowledge the alert in the inbox.",
  viewTickets: "View tickets",

  footerReplies: "Replies to this email go to the customer.",
  footerLater: "To send yours later, start it with a line such as “send tomorrow at 9:00”.",
  footerTeam: "You're receiving this because you're on the {team} team.",
  footerNoTeam: "You're receiving this because you're on the support team.",
};

export const alertMessages = {
  en,

  fr: {
    dir: "ltr",
    intl: "fr",
    colon: "\u00a0: ",
    noSubject: "(sans objet)",

    newTicket: "Nouveau ticket",
    newReply: "Nouvelle réponse",
    newSuggestion: "Nouvelle réponse suggérée",
    redrafted: "Rédigée à nouveau avec vos réponses.",
    notLinked: "Non associé à un client",
    shortened: "Le message est raccourci. Lisez-le en entier dans la boîte de réception.",
    attachments: (count, names) => `${count === 1 ? "1 pièce jointe" : `${count} pièces jointes`} : ${names.join(", ")}`,
    suggested: "Réponse suggérée",
    sentByAutopilot: "Envoyée par Autopilot",
    held: "Autopilot l'enverra à {time}, sauf si vous répondez avant.",
    editAndSend: "Modifier et envoyer",
    orReply: "Ou répondez avec vos propres mots, ou par « envoyer » pour l'envoyer telle quelle.",
    reply: "Répondez avec vos propres mots, ou par « envoyer » pour l'envoyer telle quelle.",
    questions: "À préciser pour répondre complètement",
    answer: "Répondre aux questions",
    answerHint: "Vous recevrez une nouvelle réponse suggérée. Rien n'est envoyé au client.",
    openInInbox: "Ouvrir dans la boîte de réception",
    openTicket: "Ouvrir le ticket",

    assigned: "Ticket attribué",
    assignedBy: "{name} vous a attribué ce ticket.",

    failed: "Réponse non distribuée",
    failedTo: "La réponse envoyée à {to} n'a pas pu être distribuée.",
    failedRetry: "Vous pouvez la renvoyer depuis le ticket.",

    scheduled: "Réponse programmée",
    scheduledFor: "Votre réponse partira le {time}.",
    scheduledHint: "Elle ne sera pas envoyée si le client écrit à nouveau ou si quelqu'un d'autre répond avant. Modifiez-la ou annulez-la depuis le ticket.",

    slaWarning: "Objectif SLA bientôt atteint",
    slaWarningDue: "L'objectif de {target} arrive à échéance à {time}.",
    slaBreached: "Objectif SLA manqué",
    slaBreachedDue: "L'objectif de {target} arrivait à échéance à {time}.",
    slaTargets: { firstReply: "première réponse", nextReply: "réponse suivante", resolution: "résolution" },
    slaAssigned: "Assigné à {name}.",
    slaRaised: "Urgence relevée à {urgency}.",
    urgencies: { low: "faible", normal: "normale", high: "élevée", urgent: "urgente" },
    notSent: { reply: "Votre réponse n'a pas été envoyée.", answer: "Vos réponses n'ont pas été utilisées.", scheduled: "Votre réponse programmée n'a pas été envoyée." },
    notSentUnsure: { reply: "Une réponse à cette alerte n'a pas été envoyée.", answer: "Des réponses à cette alerte n'ont pas été utilisées." },
    reasons: {
      customer_wrote: "Le client a écrit à nouveau après le message auquel vous avez répondu. Lisez ce qu'il a ajouté, puis répondez.",
      already_replied: "Quelqu'un a répondu au client après le message auquel vous avez répondu. Lisez cette réponse dans le ticket avant de la compléter.",
      empty: "Rien n'était écrit au-dessus de l'e-mail cité. Écrivez votre réponse au-dessus.",
      no_draft: "Il n'y a pas de réponse suggérée à envoyer : elle a été envoyée ou modifiée depuis cette alerte, ou il n'y en avait pas. Répondez plutôt avec vos propres mots.",
      draft_sent: "La réponse suggérée que vous avez modifiée avait déjà été envoyée. Ouvrez le ticket pour voir ce que le client a reçu.",
      unclear: "Elle commençait par « envoyer » suivi d'autre texte : impossible de savoir quoi envoyer. Pour envoyer la réponse suggérée, répondez simplement « envoyer ».",
      not_sent: "La boîte de réception n'a pas pu l'envoyer. Répondez plutôt depuis le ticket.",
      failed: "Elle n'a pas pu être distribuée au client. Renvoyez-la depuis le ticket.",
      no_answers: "Aucune réponse aux questions n'a été trouvée dans votre e-mail. Réessayez en écrivant chaque réponse sous sa question.",
      wrong_sender: "L'e-mail provenait de {from}, et non de l'adresse à laquelle cette alerte a été envoyée. Si c'était vous, envoyez-le depuis cette adresse.",
      unverified: "Impossible de vérifier que l'e-mail provient bien de votre adresse. Si c'était vous, répondez plutôt depuis le ticket.",
      expired: "Cette alerte date de plus de 30 jours. Répondez plutôt depuis le ticket.",
      not_allowed: "Votre rôle dans la boîte de réception ne le permet pas. Demandez à un administrateur si vous en avez besoin.",
    },
    scheduledReasons: {
      customer_wrote: "Le client a écrit après que vous l'avez programmée. Lisez ce qu'il a ajouté, puis répondez.",
      already_replied: "Quelqu'un a répondu au client après que vous l'avez programmée. Lisez cette réponse dans le ticket avant de la compléter.",
      not_sent: "La boîte de réception n'a pas pu l'envoyer à l'heure prévue. Répondez plutôt depuis le ticket.",
      failed: "Elle n'a pas pu être distribuée au client. Renvoyez-la depuis le ticket.",
    },
    unclearTime: "Impossible de lire l'heure dans « {command} ». Écrivez par exemple « envoyer demain à 9h », seul sur la première ligne.",
    emptyAboveLine: "Rien n'était écrit au-dessus de la ligne « {line} ». Écrivez au-dessus de cette ligne.",
    failedAnswers: "Copilot n'a pas pu rédiger une nouvelle réponse avec elles. Rédigez la réponse depuis le ticket.",
    noted: "Ce que vous avez écrit est enregistré dans le ticket comme note interne.",

    incident: "Incident probable",
    incidentSubject: "Incident probable : {topic}",
    incidentCount: (customers, tickets, since) =>
      `${customers === 1 ? "1 client a" : `${customers} clients ont`} ouvert ${tickets === 1 ? "1 ticket" : `${tickets} tickets`} sur ce sujet depuis le ${since.date} à ${since.time}.`,
    incidentUsual: (usual) => `D'habitude, à cette heure-ci : ${number(usual, "fr")}.`,
    incidentQuiet: "Ce sujet est d'habitude calme à cette heure-ci.",
    incidentNext: "Consultez les tickets, puis accusez réception de l'alerte dans la boîte de réception.",
    viewTickets: "Voir les tickets",

    footerReplies: "Les réponses à cet e-mail sont envoyées au client.",
    footerLater: "Pour envoyer la vôtre plus tard, commencez-la par une ligne comme « envoyer demain à 9h ».",
    footerTeam: "Vous recevez cet e-mail car vous faites partie de l'équipe {team}.",
    footerNoTeam: "Vous recevez cet e-mail car vous faites partie de l'équipe support.",
  },

  ar: {
    dir: "rtl",
    intl: "ar-u-nu-latn",
    colon: ": ",
    noSubject: "(بدون موضوع)",

    newTicket: "تذكرة جديدة",
    newReply: "رد جديد",
    newSuggestion: "رد مقترح جديد",
    redrafted: "أُعيدت صياغة الرد بناءً على إجاباتك.",
    notLinked: "غير مرتبط بأي عميل",
    shortened: "الرسالة مختصرة هنا. اقرأها كاملة في صندوق الوارد.",
    attachments: (count, names) =>
      `${arabicCount(count, { one: "مرفق واحد", two: "مرفقان", few: "{n} مرفقات", many: "{n} مرفقًا", other: "{n} مرفق" })}: ${names.join("، ")}`,
    suggested: "الرد المقترح",
    sentByAutopilot: "أرسله Autopilot",
    held: "سيرسله Autopilot الساعة {time} ما لم تردّ قبل ذلك.",
    editAndSend: "تعديل وإرسال",
    orReply: "أو ردّ بكلماتك، أو بكلمة «أرسل» لإرساله كما هو.",
    reply: "ردّ بكلماتك، أو بكلمة «أرسل» لإرساله كما هو.",
    questions: "ما يلزم لإجابة كاملة",
    answer: "أجب عن الأسئلة",
    answerHint: "سيصلك رد مقترح جديد، ولن يُرسَل شيء إلى العميل.",
    openInInbox: "فتح في صندوق الوارد",
    openTicket: "فتح التذكرة",

    assigned: "تذكرة مُسندة إليك",
    assignedBy: "أُسندت إليك هذه التذكرة بواسطة {name}.",

    failed: "لم يُسلَّم الرد",
    failedTo: "تعذّر تسليم الرد المرسل إلى {to}.",
    failedRetry: "يمكنك إعادة إرساله من التذكرة.",

    scheduled: "رد مجدول",
    scheduledFor: "سيُرسَل ردك في {time}.",
    scheduledHint: "لن يُرسَل إذا كتب العميل مجددًا أو ردّ أحد آخر قبله. يمكنك تعديله أو إلغاؤه من التذكرة.",

    slaWarning: "موعد هدف مستوى الخدمة يقترب",
    slaWarningDue: "يحين موعد هدف {target} في {time}.",
    slaBreached: "فات موعد هدف مستوى الخدمة",
    slaBreachedDue: "كان موعد هدف {target} في {time}.",
    slaTargets: { firstReply: "الرد الأول", nextReply: "الرد التالي", resolution: "الحل" },
    slaAssigned: "أُسندت إلى {name}.",
    slaRaised: "رُفعت الأولوية إلى {urgency}.",
    urgencies: { low: "منخفضة", normal: "عادية", high: "عالية", urgent: "عاجلة" },
    notSent: { reply: "لم يُرسَل ردك.", answer: "لم تُستخدم إجاباتك.", scheduled: "لم يُرسَل ردك المجدول." },
    notSentUnsure: { reply: "لم يُرسَل رد على هذا التنبيه.", answer: "لم تُستخدم إجابات على هذا التنبيه." },
    reasons: {
      customer_wrote: "كتب العميل مجددًا بعد الرسالة التي رددت عليها. اقرأ ما أضافه ثم ردّ.",
      already_replied: "ردّ أحدهم على العميل بعد الرسالة التي رددت عليها. اقرأ ذلك الرد في التذكرة قبل أن تضيف إليه.",
      empty: "لم يُكتب شيء فوق الرسالة المقتبسة. اكتب ردك فوقها.",
      no_draft: "لا يوجد رد مقترح لإرساله: إما أنه أُرسل أو تغيّر بعد هذا التنبيه، وإما أنه لم يكن هناك رد. ردّ بكلماتك بدلًا من ذلك.",
      draft_sent: "الرد المقترح الذي عدّلته أُرسل من قبل. افتح التذكرة لترى ما وصل إلى العميل.",
      unclear: "بدأ بكلمة «أرسل» وتلاها نص آخر، فلم يتضح ما يجب إرساله. لإرسال الرد المقترح، ردّ بكلمة «أرسل» وحدها.",
      not_sent: "تعذّر على صندوق الوارد إرساله. ردّ من التذكرة بدلًا من ذلك.",
      failed: "تعذّر تسليمه إلى العميل. أعد إرساله من التذكرة.",
      no_answers: "لم نجد في رسالتك إجابات عن الأسئلة. أعد المحاولة واكتب كل إجابة تحت سؤالها.",
      wrong_sender: "وصلت الرسالة من {from}، وليس من العنوان الذي أُرسل إليه هذا التنبيه. إن كنت أنت من أرسلها، فأرسلها من ذلك العنوان.",
      unverified: "تعذّر التحقق من أن الرسالة أُرسلت من عنوانك. إن كنت أنت من أرسلها، فردّ من التذكرة بدلًا من ذلك.",
      expired: "مضى على هذا التنبيه أكثر من 30 يومًا. ردّ من التذكرة بدلًا من ذلك.",
      not_allowed: "دورك في صندوق الوارد لا يسمح بذلك. اطلب ذلك من أحد المسؤولين إن احتجت إليه.",
    },
    scheduledReasons: {
      customer_wrote: "كتب العميل بعد أن جدولت الرد. اقرأ ما أضافه ثم ردّ.",
      already_replied: "ردّ أحدهم على العميل بعد أن جدولت الرد. اقرأ ذلك الرد في التذكرة قبل أن تضيف إليه.",
      not_sent: "تعذّر على صندوق الوارد إرساله في موعده. ردّ من التذكرة بدلًا من ذلك.",
      failed: "تعذّر تسليمه إلى العميل. أعد إرساله من التذكرة.",
    },
    unclearTime: "تعذّر فهم الموعد في «{command}». اكتبه مثل «أرسل غدا الساعة 9» وحده في السطر الأول.",
    emptyAboveLine: "لم يُكتب شيء فوق السطر «{line}». اكتب فوق ذلك السطر.",
    failedAnswers: "تعذّر على Copilot إعادة الصياغة بها. اكتب الرد من التذكرة.",
    noted: "حُفظ ما كتبته في التذكرة كملاحظة داخلية.",

    incident: "حادث محتمل",
    incidentSubject: "حادث محتمل: {topic}",
    incidentCount: (customers, tickets, since) =>
      `منذ ${since.date}، الساعة ${since.time}، وصلت ${arabicCount(tickets, { one: "تذكرة واحدة", two: "تذكرتان", few: "{n} تذاكر", many: "{n} تذكرة", other: "{n} تذكرة" })} من ${arabicCount(customers, { one: "عميل واحد", two: "عميلين", few: "{n} عملاء", many: "{n} عميلًا", other: "{n} عميل" })} حول هذا الموضوع.`,
    incidentUsual: (usual) => `المعتاد في هذا الوقت من اليوم: ${number(usual, "ar-u-nu-latn")}.`,
    incidentQuiet: "هذا الموضوع هادئ عادةً في هذا الوقت من اليوم.",
    incidentNext: "راجع التذاكر، ثم أكّد اطلاعك على التنبيه في صندوق الوارد.",
    viewTickets: "عرض التذاكر",

    footerReplies: "الردود على هذه الرسالة تصل إلى العميل.",
    footerLater: "لإرسال ردك لاحقًا، ابدأه بسطر مثل «أرسل غدا الساعة 9».",
    footerTeam: "تصلك هذه الرسالة لأنك عضو في فريق {team}.",
    footerNoTeam: "تصلك هذه الرسالة لأنك عضو في فريق الدعم.",
  },
} satisfies Record<string, AlertMessages>;

/** "en", "fr", "ar": the languages above. */
export type AlertLocale = keyof typeof alertMessages;

/** The messages for a locale such as "fr" or "fr-CA". Anything else, null included, gets English. */
export function messagesFor(locale: string | null | undefined): { locale: AlertLocale; messages: AlertMessages } {
  const base = (locale ?? "").trim().toLowerCase().split(/[-_]/)[0] ?? "";
  const known = Object.hasOwn(alertMessages, base) ? (base as AlertLocale) : "en";
  return { locale: known, messages: alertMessages[known] };
}

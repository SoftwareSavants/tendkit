"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookmarkPlus, Loader2, Lock, Paperclip, Plus, Sparkles, TriangleAlert, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useSupport, useCan } from "./provider";
import type { Address, FileInfo, Macro, TicketDetail } from "./client";
import { contactLabel, fillPlaceholders, formatBytes } from "./format";
import { ApprovedAnswerDialog, matchAnswers } from "./memory";
import { MACRO_EVENT, MacroMenu, ReplyPicker, fillVariables, matchSavedReplies, pickerOptionId, type PickerOption } from "./macros";
import { DraftBar, DraftQuestions, RefineRow, foreignLanguage, type RefineAction } from "./ai";
import { ProposedActions, undecidedActions } from "./actions";
import { HeldReply, useAutopilotReason } from "./autopilot";
import { VoiceButton, VoicePanel, useVoice, useVoiceEngine, type VoiceIntent } from "./voice";
import { SendLaterMenu } from "./send-later";
import { COMPOSE_EVENT, Kbd, useModKey, useShortcuts } from "./parts";

type Mode = "reply" | "note";

export function SupportComposer({ detail }: { detail: TicketDetail }) {
  const { client, t, locale, viewerId } = useSupport();
  const queryClient = useQueryClient();
  const ticketId = detail.ticket.id;
  const blocked = detail.replyBlockedReason;
  const can = useCan();
  // A viewer writes notes only, and Copilot is for those who reply.
  const modes: Mode[] = can("reply") ? ["reply", "note"] : ["note"];
  const [mode, setMode] = useState<Mode>(blocked || !modes.includes("reply") ? "note" : "reply");
  const [text, setText] = useState("");
  // The box grows with what's in it, up to 60% of the screen, so a whole draft reads and edits in place.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const scrollY = window.scrollY;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, Math.round(window.innerHeight * 0.6))}px`;
    // Shrinking to measure can scroll the page; put it back.
    if (window.scrollY !== scrollY) window.scrollTo({ top: scrollY });
  }, [text]);
  const [files, setFiles] = useState<FileInfo[]>([]);
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  const limits = detail.channel?.capabilities;
  const maxLength = mode === "reply" ? limits?.maxTextLength ?? null : null;
  const attachmentsAllowed = mode === "note" || Boolean(limits?.attachments);
  const to = detail.recipients.to;
  const recipient = to ? to.name || to.address : contactLabel(detail.contact);
  const isEmail = detail.channel?.kind === "email";
  // null until the agent changes who's copied; the server's default applies until then.
  const [ccEdit, setCcEdit] = useState<Address[] | null>(null);
  const cc = ccEdit ?? detail.recipients.cc;
  const [ccDraft, setCcDraft] = useState<string | null>(null);

  const addCc = () => {
    const value = (ccDraft ?? "").trim();
    if (!value) return setCcDraft(null);
    if (!EMAIL.test(value)) return setError(t("composer.invalidCc", { address: value }));
    setError(null);
    const known = value.toLowerCase();
    if (!cc.some((a) => a.address.toLowerCase() === known) && known !== to?.address.toLowerCase()) setCcEdit([...cc, { address: value }]);
    setCcDraft(null);
  };

  // AI, when the client has it: the suggested reply, rewrites of what's in the box, and Undo.
  const ai = can("copilot") ? client.ai : undefined;
  const suggestion = ai && !blocked ? detail.suggestion ?? null : null;
  const [discarded, setDiscarded] = useState<string | null>(null);
  /** A suggestion a saved reply or a macro replaced: hidden here, not thrown away, so it doesn't count against the draft. */
  const [setAside, setSetAside] = useState<string | null>(null);
  // A reply Autopilot is holding isn't offered for the box: it goes out by itself unless the agent stops it.
  const held = suggestion?.kind === "draft" && suggestion.autopilot === "held" ? suggestion : null;
  // Questions come before the draft: it isn't offered, and doesn't fill the box, until they're answered or skipped.
  const [skipped, setSkipped] = useState<string | null>(null);
  const asking = ai?.answerQuestions && suggestion?.questions?.length && suggestion.id !== skipped && suggestion.id !== discarded && !held ? suggestion : null;
  const draft = suggestion?.kind === "draft" && suggestion.text && suggestion.id !== discarded && suggestion.id !== setAside && !held && !asking ? suggestion : null;
  const leftToAgent = useAutopilotReason(draft);
  /** The suggestion the text in the box started from. */
  const [draftId, setDraftId] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const offered = useRef<string | null>(null);
  const applied = Boolean(draft && draftId === draft.id && text.trim());
  /** Whether `value` is the suggested reply as it came, so nothing of the agent's would be lost by replacing it. */
  const isUntouchedDraft = (value: string) => Boolean(draft && draftId === draft.id && value.trim() === (draft.text ?? "").trim());
  /** Text from a saved reply or a macro takes the place of the suggestion: its bar, sources and actions go. */
  const replaceDraft = () => {
    if (!draft) return;
    setSetAside(draft.id);
    setDraftId(null);
  };
  // What the suggested reply assumes was done and nobody has approved or skipped yet.
  const undecided = applied && ai?.runAction ? undecidedActions(draft?.actions) : [];
  /** Set when the agent pressed Send with those still open: how they wanted it sent, and when. */
  const [confirming, setConfirming] = useState<{ status: SendStatus; sendAt?: Date } | null>(null);
  /** The status a macro set for the reply it filled in: Send uses it instead of "waiting". */
  const [macroStatus, setMacroStatus] = useState<SendStatus | null>(null);
  // Send later, when the client can schedule and this agent has no reply waiting on the ticket already.
  const canSchedule = Boolean(client.scheduleReply) && !detail.scheduledReplies?.some((r) => r.authorId === viewerId);
  const lastMessage = detail.timeline.filter((e) => e.type === "message" && e.message.kind !== "note" && !e.message.auto).at(-1);
  const canSuggest = Boolean(ai && !blocked && !suggestion && lastMessage?.type === "message" && lastMessage.message.kind === "inbound");

  const applyDraft = () => {
    if (!draft) return;
    if (text.trim()) setHistory((h) => [...h, text]);
    setText(draft.text ?? "");
    setDraftId(draft.id);
    setMode("reply");
    requestAnimationFrame(() => box.current?.focus());
  };
  // A suggestion fills an empty reply box once. Text the agent already wrote is never replaced.
  useEffect(() => {
    if (!draft || offered.current === draft.id) return;
    offered.current = draft.id;
    if (!text.trim() && mode === "reply") {
      setText(draft.text ?? "");
      setDraftId(draft.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.id]);

  const discardDraft = () => {
    if (!draft || !ai) return;
    if (applied) {
      setHistory((h) => [...h, text]);
      setText("");
    }
    setDiscarded(draft.id);
    setDraftId(null);
    ai.discardSuggestion({ id: draft.id })
      .catch(() => setDiscarded(null))
      .finally(() => {
        queryClient.invalidateQueries({ queryKey: ["support", "ticket", ticketId] });
        queryClient.invalidateQueries({ queryKey: ["support", "tickets"] });
      });
  };

  const runAi = async (action: RefineAction | "suggest") => {
    if (!ai || busy) return;
    setBusy(typeof action === "string" ? action : "custom");
    setError(null);
    try {
      if (action === "suggest") {
        await ai.draft({ ticketId });
        await queryClient.invalidateQueries({ queryKey: ["support", "ticket", ticketId] });
        return;
      }
      const before = text;
      const result =
        action === "writeUp"
          ? await ai.writeUp({ ticketId, notes: before })
          : await ai.refine({ ticketId, text: before, instruction: action, ...(action === "translate" && translateTo ? { language: translateTo } : {}) });
      setHistory((h) => [...h, before]);
      setText(result.text);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t("ai.failed"));
    } finally {
      setBusy(null);
    }
  };
  const translateTo = foreignLanguage(detail, locale);
  const undo = () => {
    setText(history.at(-1) ?? "");
    setHistory((h) => h.slice(0, -1));
  };

  // Saved replies and approved answers, when the client lists them: "/" at the start of a line opens
  // the list, and the chosen one goes in filled in for this ticket. No model is involved.
  const savedReplies = useQuery({
    queryKey: ["support", "saved-replies"],
    queryFn: () => client.listSavedReplies!(),
    enabled: Boolean(client.listSavedReplies),
    staleTime: 60_000,
  }).data;
  const answers = useQuery({
    queryKey: ["support", "ai", "answers"],
    queryFn: () => ai!.listApprovedAnswers!(),
    enabled: Boolean(ai?.listApprovedAnswers),
    staleTime: 60_000,
  }).data;
  const hasSaved = Boolean(savedReplies?.length);
  const hasAnswers = Boolean(answers?.length);
  const agents = useQuery({ queryKey: ["support", "agents"], queryFn: () => client.listAgents(), staleTime: 5 * 60_000, enabled: hasAnswers });
  const [slash, setSlash] = useState<{ start: number; end: number; query: string } | null>(null);
  const [activeAnswer, setActiveAnswer] = useState(0);
  /** Where the agent closed the list with Escape, so it stays closed while they finish that line. */
  const closedSlash = useRef<number | null>(null);
  const trackSlash = (value: string, at: number | null) => {
    const found = (hasAnswers || hasSaved) && mode === "reply" && at !== null ? /(^|\n)\/([^\n]*)$/.exec(value.slice(0, at)) : null;
    const start = found ? found.index + found[1]!.length : null;
    if (start === null) closedSlash.current = null;
    const next = found && start !== closedSlash.current ? { start: start!, end: at!, query: found[2]! } : null;
    if (next?.query !== slash?.query) setActiveAnswer(0);
    setSlash(next);
  };
  const matches: PickerOption[] = slash
    ? [
        ...matchSavedReplies(savedReplies ?? [], slash.query).map((reply) => ({ kind: "saved" as const, reply })),
        ...matchAnswers(answers ?? [], slash.query, detail.insight?.language ?? null).map((answer) => ({ kind: "answer" as const, answer })),
      ]
    : [];
  // A line that starts with "/" and goes on without matching anything is just a line.
  const picking = slash !== null && (matches.length > 0 || slash.query.length <= 30);
  const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] ?? null;
  const chooseAnswer = (option: PickerOption) => {
    if (!slash) return;
    const filled =
      option.kind === "saved"
        ? fillVariables(option.reply.body, detail.variables)
        : fillPlaceholders(option.answer.text, {
            name: firstName(detail.contact.name),
            company: detail.customer?.name,
            agent: firstName(agents.data?.find((a) => a.id === viewerId)?.name),
          });
    const around = `${text.slice(0, slash.start)}${text.slice(slash.end)}`;
    // Into an empty box, or one holding only the untouched suggestion, it replaces the suggestion:
    // the reply no longer starts from it. Words the agent wrote stay where they are.
    if (!around.trim() || isUntouchedDraft(around)) {
      replaceDraft();
      setText(filled);
      caret.current = filled.length;
    } else {
      setText(`${text.slice(0, slash.start)}${filled}${text.slice(slash.end)}`);
      caret.current = slash.start + filled.length;
    }
    setSlash(null);
  };
  /** The reply to save as an approved answer, while its dialog is open. */
  const [answerFrom, setAnswerFrom] = useState<string | null>(null);

  // Voice, when there's a way to listen. An empty reply box takes what's said as notes to write up;
  // one with text takes it as a change to make. Either way the agent can have their words inserted as spoken.
  const { engine, shortcut } = useVoiceEngine();
  const caret = useRef<number | null>(null);
  const [plainVoice, setPlainVoice] = useState(false);
  useEffect(() => {
    try {
      setPlainVoice(localStorage.getItem(PLAIN_VOICE) === "1");
    } catch {
      // No storage: the choice lasts for this ticket.
    }
  }, []);
  const smartIntent: VoiceIntent | null = mode !== "reply" ? null : text.trim() ? "instruction" : "writeUp";
  const voiceIntents: VoiceIntent[] = smartIntent ? [smartIntent, "insert"] : ["insert"];
  const voiceIntent: VoiceIntent = smartIntent && !plainVoice ? smartIntent : "insert";
  const chooseVoiceIntent = (intent: VoiceIntent) => {
    setPlainVoice(intent === "insert");
    try {
      localStorage.setItem(PLAIN_VOICE, intent === "insert" ? "1" : "0");
    } catch {
      // See above.
    }
  };
  const voice = useVoice({
    engine: ai ? engine : null,
    async resolve(said) {
      const before = text;
      if (voiceIntent === "insert") {
        const at = Math.min(caret.current ?? before.length, before.length);
        const head = before.slice(0, at);
        const tail = before.slice(at);
        const inserted = `${head}${head && !/\s$/.test(head) ? " " : ""}${said}`;
        return () => {
          if (before.trim()) setHistory((h) => [...h, before]);
          setText(`${inserted}${tail && !/^\s/.test(tail) ? " " : ""}${tail}`);
          caret.current = inserted.length;
        };
      }
      const result =
        voiceIntent === "writeUp"
          ? await ai!.writeUp({ ticketId, notes: said })
          : await ai!.refine({ ticketId, text: before, instruction: { custom: said } });
      return () => {
        setHistory((h) => [...h, before]);
        setText(result.text);
      };
    },
  });
  const voiceOn = voice.phase !== "idle";
  const canSpeak = Boolean(ai && engine) && !(mode === "reply" && blocked);
  const voiceKeys = useRef<(event: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    voiceKeys.current = (event) => {
      if (event.key === "Escape" && voiceOn) {
        event.preventDefault();
        voice.cancel();
      } else if (event.code === "Space" && event.shiftKey && (event.metaKey || event.ctrlKey) && !event.repeat) {
        event.preventDefault();
        if (voice.phase === "listening") voice.stop();
        else if (busy === null && !send.isPending) voice.start();
      }
    };
  });
  useEffect(() => {
    if (!canSpeak) return;
    const onKey = (event: KeyboardEvent) => voiceKeys.current(event);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [canSpeak]);

  const send = useMutation({
    mutationFn: ({ status, sendAt }: { status: SendStatus | null; sendAt?: Date }) => {
      const attachmentIds = files.map((f) => f.id);
      if (mode === "note") return client.addNote({ ticketId, text, attachmentIds });
      const input = {
        ticketId,
        text,
        attachmentIds,
        status: status ?? macroStatus ?? "waiting",
        ...(ccEdit ? { cc: ccEdit } : {}),
        ...(applied && draft ? { suggestionId: draft.id } : {}),
      };
      return sendAt && client.scheduleReply ? client.scheduleReply({ ...input, sendAt }) : client.reply(input);
    },
    onSuccess: () => {
      setText("");
      setFiles([]);
      setError(null);
      setCcEdit(null);
      setDraftId(null);
      setHistory([]);
      setSlash(null);
      setConfirming(null);
      setMacroStatus(null);
    },
    onError: (e) => setError(e instanceof Error && e.message ? e.message : t("errors.send")),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["support", "ticket", ticketId] });
      queryClient.invalidateQueries({ queryKey: ["support", "tickets"] });
      queryClient.invalidateQueries({ queryKey: ["support", "counts"] });
    },
  });

  const upload = async (list: FileList | null) => {
    if (!list?.length) return;
    setError(null);
    for (const file of Array.from(list)) {
      setUploading((n) => n + 1);
      try {
        const saved = await client.upload({ ticketId, file });
        setFiles((current) => [...current, saved]);
      } catch (e) {
        setError(e instanceof Error && e.message ? e.message : t("errors.upload"));
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (fileInput.current) fileInput.current.value = "";
  };

  /** Sends (or schedules), unless the reply says something was done that nobody approved: then it asks first. */
  const trySend = (status: SendStatus | null, sendAt?: Date) => {
    if (mode === "reply" && undecided.length) return setConfirming({ status: status ?? macroStatus ?? "waiting", sendAt });
    send.mutate({ status, sendAt });
  };
  // Macros: tags, fields, the assignee and a note apply at once; reply text comes back for the box,
  // with the status to send it with. Nothing is sent.
  const canFill = can("reply") && !blocked;
  const macro = useMutation({
    mutationFn: (macroId: string) => client.applyMacro!({ ticketId, macroId, fillReply: canFill }),
    onSuccess: (result) => {
      setError(null);
      if (result.reply) {
        const before = text;
        if (before.trim()) setHistory((h) => [...h, before]);
        setMode("reply");
        // An untouched suggestion gives way to the macro's reply; the agent's own words stay, above it.
        const replace = !before.trim() || (mode === "reply" && isUntouchedDraft(before));
        if (replace) replaceDraft();
        setText(replace ? result.reply : `${before.trimEnd()}\n\n${result.reply}`);
        requestAnimationFrame(() => box.current?.focus());
      }
      if (result.status) setMacroStatus(result.status);
    },
    onError: (e) => setError(e instanceof Error && e.message ? e.message : t("errors.send")),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["support", "ticket", ticketId] });
      queryClient.invalidateQueries({ queryKey: ["support", "tickets"] });
      queryClient.invalidateQueries({ queryKey: ["support", "counts"] });
    },
  });
  const applyMacro = (chosen: Pick<Macro, "id">) => !macro.isPending && macro.mutate(chosen.id);
  const macroRef = useRef(applyMacro);
  useLayoutEffect(() => {
    macroRef.current = applyMacro;
  });
  // The command menu applies a macro here, so its reply text lands in this box.
  useEffect(() => {
    const onMacro = (event: Event) => macroRef.current({ id: String((event as CustomEvent<string>).detail) });
    window.addEventListener(MACRO_EVENT, onMacro);
    return () => window.removeEventListener(MACRO_EVENT, onMacro);
  }, []);

  // R and N, from anywhere on the ticket: the reply box or a note, ready to type in.
  const mod = useModKey();
  const compose = (next: Mode) => {
    if (!modes.includes(next) || voiceOn) return;
    setMode(next);
    requestAnimationFrame(() => {
      const el = box.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  };
  useShortcuts({ r: () => compose("reply"), n: () => compose("note") });
  const composeRef = useRef(compose);
  useLayoutEffect(() => {
    composeRef.current = compose;
  });
  // The command menu asks for the reply box the same way.
  useEffect(() => {
    const onCompose = (event: Event) => composeRef.current((event as CustomEvent<Mode>).detail === "note" ? "note" : "reply");
    window.addEventListener(COMPOSE_EVENT, onCompose);
    return () => window.removeEventListener(COMPOSE_EVENT, onCompose);
  }, []);

  const tooLong = maxLength !== null && text.length > maxLength;
  const canSend = text.trim().length > 0 && !tooLong && uploading === 0 && !send.isPending && busy === null && !voiceOn && (mode === "note" || !blocked);

  return (
    <div
      className={cn(
        "rounded-lg border bg-card shadow-xs transition-[border-color,box-shadow,background-color] duration-200 focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/20",
        mode === "note" && "border-dashed bg-muted/40"
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 pt-3">
        <div className="inline-flex h-7 items-center rounded-md bg-muted p-0.5" role="tablist">
          {modes.map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              aria-keyshortcuts={m === "reply" ? "r" : "n"}
              title={`${t(m === "reply" ? "shortcuts.writeReply" : "shortcuts.writeNote")} (${m === "reply" ? "R" : "N"})`}
              disabled={voiceOn}
              onClick={() => setMode(m)}
              className={cn(
                "inline-flex h-6 items-center gap-1.5 rounded-[calc(var(--radius)-4px)] px-2.5 text-xs font-medium transition-[color,background-color,box-shadow] focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-60",
                mode === m ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
              )}
            >
              {m === "note" && <Lock className="size-3" aria-hidden />}
              {t(m === "reply" ? "composer.reply" : "composer.note")}
            </button>
          ))}
        </div>
        {mode === "reply" && !blocked && (
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
              <span>
                {t("composer.to")} <bdi className="text-foreground">{recipient}</bdi>
              </span>
              {isEmail && (
                <span className="flex flex-wrap items-center gap-1.5">
                  {(cc.length > 0 || ccDraft !== null) && <span>{t("composer.cc")}</span>}
                  {cc.map((a) => (
                    <span key={a.address} className="inline-flex items-center gap-1 rounded-md border bg-background px-1.5 py-0.5 text-foreground">
                      <bdi title={a.address}>{a.name || a.address}</bdi>
                      <button
                        type="button"
                        onClick={() => setCcEdit(cc.filter((c) => c.address !== a.address))}
                        className="text-muted-foreground hover:text-foreground"
                        aria-label={t("composer.removeCc", { name: a.name || a.address })}
                      >
                        <X className="size-3" />
                      </button>
                    </span>
                  ))}
                  {ccDraft !== null ? (
                    <input
                      autoFocus
                      type="email"
                      dir="ltr"
                      value={ccDraft}
                      onChange={(e) => setCcDraft(e.target.value)}
                      onBlur={addCc}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === "," || e.key === " ") {
                          e.preventDefault();
                          addCc();
                        } else if (e.key === "Escape") {
                          setCcDraft(null);
                        }
                      }}
                      placeholder={t("composer.ccPlaceholder")}
                      aria-label={t("composer.addCc")}
                      className="h-6 w-48 rounded-md border bg-background px-1.5 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => setCcDraft("")}
                      className="inline-flex items-center gap-0.5 hover:text-foreground"
                    >
                      <Plus className="size-3" />
                      {cc.length ? <span className="sr-only">{t("composer.addCc")}</span> : t("composer.cc")}
                    </button>
                  )}
                </span>
              )}
            </div>
        )}
      </div>

      {mode === "reply" && blocked ? (
        <p className="px-4 py-5 text-sm text-muted-foreground">{t(`composer.blocked.${blocked}`)}</p>
      ) : (
        <>
          {mode === "reply" && held && <HeldReply ticketId={ticketId} suggestion={held} />}
          {mode === "reply" && asking && <DraftQuestions key={asking.id} ticketId={ticketId} suggestion={asking} onSkip={() => setSkipped(asking.id)} />}
          {mode === "reply" && draft && <DraftBar suggestion={draft} applied={applied} onUse={applyDraft} onDiscard={discardDraft} />}
          {mode === "reply" && draft && leftToAgent && <p className="px-4 pt-1.5 text-xs text-muted-foreground">{leftToAgent}</p>}
          {mode === "reply" && draft?.actions && (
            <ProposedActions
              ticketId={ticketId}
              suggestionId={draft.id}
              actions={draft.actions}
              text={applied ? text : null}
              onText={(next) => {
                setHistory((h) => [...h, text]);
                setText(next);
              }}
            />
          )}
          {mode === "reply" && suggestion?.kind === "cannot_answer" && !asking && !text.trim() && (
            <p dir="auto" className="px-4 pt-3 text-xs text-muted-foreground">
              {t("ai.noDraft", { reason: suggestion.reason ?? "" })}
            </p>
          )}
          <div className="relative">
            {picking && <ReplyPicker options={matches} active={activeAnswer} onActive={setActiveAnswer} onChoose={chooseAnswer} />}
            <Textarea
              ref={box}
              value={text}
              dir="auto"
              readOnly={(busy !== null && busy !== "suggest") || voiceOn}
              onChange={(e) => {
                setText(e.target.value);
                trackSlash(e.target.value, e.target.selectionStart);
              }}
              onSelect={(e) => {
                caret.current = e.currentTarget.selectionStart;
                trackSlash(e.currentTarget.value, e.currentTarget.selectionStart);
              }}
              onBlur={() => setSlash(null)}
              onKeyDown={(e) => {
                if (picking && e.key === "Escape") {
                  e.preventDefault();
                  closedSlash.current = slash.start;
                  setSlash(null);
                } else if (picking && matches.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                  e.preventDefault();
                  setActiveAnswer((i) => (i + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
                } else if (picking && matches.length && (e.key === "Enter" || e.key === "Tab") && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
                  e.preventDefault();
                  chooseAnswer(matches[activeAnswer] ?? matches[0]!);
                } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && canSend) {
                  e.preventDefault();
                  trySend(null);
                } else if (e.key === "Escape" && !voiceOn) {
                  // Hands the keyboard back to the ticket's shortcuts.
                  e.currentTarget.blur();
                }
              }}
              placeholder={t(
                mode !== "reply"
                  ? "composer.notePlaceholder"
                  : hasSaved && hasAnswers
                    ? "composer.replyPlaceholderBoth"
                    : hasSaved
                      ? "composer.replyPlaceholderSaved"
                      : hasAnswers
                        ? "composer.replyPlaceholderAnswers"
                        : "composer.replyPlaceholder"
              )}
              className="min-h-28 resize-y rounded-none border-0 bg-transparent px-4 py-3 leading-relaxed shadow-none focus-visible:ring-0 dark:bg-transparent"
              aria-label={t(mode === "reply" ? "composer.reply" : "composer.note")}
              aria-keyshortcuts={`${mod === "Ctrl" ? "Control" : "Meta"}+Enter`}
              aria-controls={picking ? "support-picker" : undefined}
              aria-activedescendant={picking && matches[activeAnswer] ? pickerOptionId(matches[activeAnswer]!) : undefined}
            />
          </div>
          {files.length > 0 && (
            <ul className="flex flex-wrap gap-2 px-4 pb-2">
              {files.map((file) => (
                <li key={file.id} className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2 py-1 text-xs">
                  <bdi className="max-w-48 truncate">{file.filename}</bdi>
                  <span className="text-muted-foreground tabular-nums">{formatBytes(file.size, locale)}</span>
                  <button
                    type="button"
                    onClick={() => setFiles((current) => current.filter((f) => f.id !== file.id))}
                    className="text-muted-foreground hover:text-foreground"
                    aria-label={t("composer.removeFile", { name: file.filename })}
                  >
                    <X className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {error && <p className="px-4 pb-2 text-sm text-destructive">{error}</p>}
          {mode === "reply" && macroStatus && (
            <p className="flex items-center gap-1.5 px-4 pb-2 text-xs text-muted-foreground">
              {t("library.macros.sendsAs", { status: t(`status.${macroStatus}`) })}
              <button
                type="button"
                onClick={() => setMacroStatus(null)}
                className="rounded-sm hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                aria-label={t("library.macros.keepStatus")}
                title={t("library.macros.keepStatus")}
              >
                <X className="size-3.5" />
              </button>
            </p>
          )}
          {confirming && undecided.length > 0 && (
            <div role="alert" className="mx-3 mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
              <p className="flex min-w-0 flex-1 basis-64 gap-2">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />{t("ai.actions.unapproved", { titles: undecided.map((a) => a.title).join(", ") })}</p>
              <span className="flex shrink-0 items-center gap-1.5">
                <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => setConfirming(null)}>
                  {t("ai.actions.review")}
                </Button>
                <Button type="button" size="sm" variant="outline" className="h-7" disabled={!canSend} onClick={() => send.mutate(confirming)}>
                  {send.isPending && <Loader2 className="size-3.5 animate-spin" />}
                  {t("ai.actions.sendAnyway")}
                </Button>
              </span>
            </div>
          )}
          {canSpeak && <VoicePanel voice={voice} intent={voiceIntent} intents={voiceIntents} onIntent={chooseVoiceIntent} />}
          {ai && mode === "reply" && !voiceOn && (text.trim() || history.length > 0) && (
            <RefineRow
              busy={busy}
              onRun={runAi}
              onUndo={history.length ? undo : null}
              // A suggestion is already in the customer's language until the agent rewrites it.
              translateTo={draft && text === draft.text ? null : translateTo}
              showWriteUp={!applied && history.length === 0}
            />
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 px-2 pt-1 pb-2">
            <div className="flex items-center gap-0.5">
              {attachmentsAllowed && (
                <>
                  <input ref={fileInput} type="file" multiple hidden onChange={(e) => upload(e.target.files)} />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8 text-muted-foreground hover:text-foreground"
                    onClick={() => fileInput.current?.click()}
                    disabled={uploading > 0}
                    aria-label={t("composer.attach")}
                    title={t("composer.attach")}
                  >
                    {uploading ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-4" />}
                  </Button>
                </>
              )}
              {canSpeak && busy === null && <VoiceButton voice={voice} shortcut={shortcut} />}
              {client.applyMacro && !voiceOn && <MacroMenu busy={macro.isPending} disabled={busy !== null} onApply={applyMacro} />}
              {mode === "reply" && ai?.saveApprovedAnswer && text.trim() && !picking && !voiceOn && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8 text-muted-foreground hover:text-foreground"
                  title={t("ai.answers.saveReply")}
                  aria-label={t("ai.answers.saveReply")}
                  disabled={busy !== null}
                  onClick={() => setAnswerFrom(text)}
                >
                  <BookmarkPlus className="size-4" />
                </Button>
              )}
              {mode === "reply" && canSuggest && !text.trim() && !voiceOn && (
                <Button type="button" variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground" onClick={() => runAi("suggest")} disabled={busy !== null}>
                  {busy === "suggest" ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                  {t("ai.suggest")}
                </Button>
              )}
              {maxLength !== null && (
                <span className={cn("ms-2 text-xs tabular-nums", tooLong ? "text-destructive" : "text-muted-foreground")}>
                  {text.length}/{maxLength}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {mode === "reply" ? (
                <>
                  <Button type="button" variant="outline" size="sm" disabled={!canSend} onClick={() => trySend("solved")}>
                    {t("composer.sendAndSolve")}
                  </Button>
                  {canSchedule && <SendLaterMenu disabled={!canSend} nextOpeningAt={detail.nextOpeningAt} onSchedule={(sendAt) => trySend("waiting", sendAt)} />}
                  <Button type="button" size="sm" disabled={!canSend} onClick={() => trySend("waiting")} className="gap-2">
                    {send.isPending && <Loader2 className="size-4 animate-spin" />}
                    {t("composer.send")}
                    <SendKeys mod={mod} />
                  </Button>
                </>
              ) : (
                <Button type="button" size="sm" disabled={!canSend} onClick={() => send.mutate({ status: null })} className="gap-2">
                  {send.isPending && <Loader2 className="size-4 animate-spin" />}
                  {t("composer.addNote")}
                  <SendKeys mod={mod} />
                </Button>
              )}
            </div>
          </div>
        </>
      )}
      <ApprovedAnswerDialog
        open={answerFrom !== null}
        onOpenChange={(open) => !open && setAnswerFrom(null)}
        from={answerFrom !== null ? { ticketId, text: answerFrom } : undefined}
      />
    </div>
  );
}

/** "⌘ ↵" inside the send button, on screens wide enough to have a keyboard. Hidden from screen readers: the button's name stays "Send". */
function SendKeys({ mod }: { mod: string }) {
  return (
    <span aria-hidden dir="ltr" className="-me-1 hidden items-center gap-0.5 sm:inline-flex">
      <Kbd className="h-4 min-w-4 border-primary-foreground/20 bg-primary-foreground/10 px-0.5 text-[10px] text-primary-foreground/80">{mod === "Ctrl" ? "Ctrl" : mod}</Kbd>
      <Kbd className="h-4 min-w-4 border-primary-foreground/20 bg-primary-foreground/10 px-0.5 text-[10px] text-primary-foreground/80">{"\u21b5"}</Kbd>
    </span>
  );
}

type SendStatus = "open" | "waiting" | "solved";

const PLAIN_VOICE = "tendkit:voice:plain";
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

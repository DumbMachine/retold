/**
 * Settings' Agent section, in three parts.
 *
 * A route is a model and the way it is reached: the app calling it (with a key, or another program's sign-in), or a
 * harness, a program on this Mac (Claude Code, Codex, Cursor) run for one prompt with its tools off. Harnesses are for
 * processing only, since the chat needs the app's tools.
 *
 * Processing: the routes that write the issue, books, stories and visuals, in the order they are asked. Each row
 * says how it is doing (answering, resting after a failure, refused) and what it has done since the app started.
 * A switch turns one off, Move up and Move down change who is asked first, and its More can try it, make it the
 * chat's model, move it to the chat only, or remove it. Under the list, Quick add offers a few routes from what is
 * connected, so a fallback is one press.
 *
 * Chat: the model a new chat starts on, and models the chat offers besides the processing ones.
 *
 * Providers: every provider the app can connect to, how each is signed in (another program's sign-in on this Mac,
 * an environment variable, or a key pasted here), a key to paste or forget, and Browse, which lists every model
 * the provider offers, its suggested few first, so one can be added to either list.
 *
 * Changes save at once and reach the running agent at once.
 */
import { Check, ChevronDown, ChevronUp, ExternalLink, FlaskConical, KeyRound, MessageSquare, Plus, RefreshCw, Search, Star, Trash2, Workflow, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

import { Skeleton } from "@/components/ui/skeleton";
import { ProviderIcon } from "@/components/chat/provider-icon";
import { checkModels, loadCatalog, loadModels, saveKey, saveModels, testModel, type Catalog, type CatalogModel, type ModelChange, type ModelFacts, type ModelRow, type ModelsReport, type ProviderRow, type Suggestion } from "@/models";
import { ActionSheet, Agent, agoOf, Chip, IconButton, Menu, MoreButton, type AgentMood, type MenuItem } from "@/ui";
import { cn } from "cn";

type Target = "processing" | "chat";

export function ModelSettingsSection() {
  const [report, setReport] = useState<ModelsReport | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState<{ readonly target: Target; readonly provider?: string } | null>(null);

  const reload = useCallback(() => {
    loadModels()
      .then((next) => {
        setReport(next);
        setError(null);
      })
      .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "Could not read the models."));
  }, []);

  // What the models are doing changes while the page is open, so the rows are read again now and then.
  useEffect(() => {
    reload();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") reload();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [reload]);

  async function change(key: string, run: () => Promise<ModelsReport | { readonly report: ModelsReport; readonly sentence: string }>, done?: string): Promise<ModelsReport | null> {
    setBusy(key);
    setNotice(null);
    setError(null);
    try {
      const answer = await run();
      const next = "report" in answer ? answer.report : answer;
      setReport(next);
      setNotice("sentence" in answer ? answer.sentence : (done ?? null));
      return next;
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "That did not work.");
      return null;
    } finally {
      setBusy(null);
    }
  }

  if (!report) {
    return (
      <section className="flex flex-col gap-3">
        <SectionHead mood="idle" />
        {error ? <p className="text-sm text-destructive">{error}</p> : <Skeleton className="h-32" />}
      </section>
    );
  }

  const processing = report.models.filter((row) => row.role === "processing");
  const chatOnly = report.models.filter((row) => row.role === "chat");
  const on = processing.filter((row) => row.on).sort((left, right) => (left.rank ?? 0) - (right.rank ?? 0));
  const rest = processing.filter((row) => !row.on);
  const listed = [...on, ...rest];
  const order = listed.map((row) => row.value);
  const offNow = rest.map((row) => row.value);
  const chatValues = chatOnly.map((row) => row.value);
  const connected = report.providers.filter((provider) => provider.state === "ok");
  const priced = new Set(report.providers.filter((provider) => provider.source !== "machine").map((provider) => provider.id));
  const labelOf = (value: string | undefined) => report.models.find((row) => row.value === value)?.label ?? value ?? "";

  const save = (key: string, input: ModelChange, done: string) => void change(key, () => saveModels(input), done);

  const move = (row: ModelRow, by: -1 | 1) => {
    const at = on.indexOf(row);
    const next = [...on];
    const other = next[at + by];
    if (!other) return;
    next[at + by] = row;
    next[at] = other;
    save(row.value, { order: [...next, ...rest].map((item) => item.value), off: offNow }, `${row.label} is now asked ${ordinal(at + by + 1)}.`);
  };
  const toggle = (row: ModelRow) => {
    const off = row.on ? [...offNow, row.value] : offNow.filter((value) => value !== row.value);
    save(row.value, { order, off }, row.on ? `${row.label} is off for processing. The chat still offers it.` : `${row.label} is on.`);
  };
  const tryIt = (row: { readonly value: string }) => void change(`test:${row.value}`, () => testModel(row.value));
  const makeChatDefault = (row: ModelRow) => save(row.value, { chatDefault: row.value }, `New chats start on ${row.label}.`);

  const harness = (row: ModelRow) => row.route === "harness";
  const processingMenu = (row: ModelRow): MenuItem[] => [
    { label: "Try it", icon: FlaskConical, hint: "Ask it one short question", onSelect: () => tryIt(row) },
    { label: "Use for new chats", icon: Star, hint: harness(row) ? "It runs without the app's tools" : undefined, disabled: harness(row), checked: report.chatDefaultChosen && report.chatDefault === row.value, onSelect: () => makeChatDefault(row) },
    { label: "Chat only", icon: MessageSquare, hint: harness(row) ? "It runs without the app's tools" : "Stop using it for processing", disabled: processing.length === 1 || harness(row), onSelect: () => save(row.value, { order: order.filter((value) => value !== row.value), chat: [...chatValues, row.value] }, `${row.label} is offered in the chat only.`) },
    "-",
    { label: "Remove", icon: Trash2, destructive: true, disabled: processing.length === 1, onSelect: () => save(row.value, { order: order.filter((value) => value !== row.value), chatDefault: report.chatDefault === row.value && report.chatDefaultChosen ? null : undefined }, `Removed ${row.label}.`) },
  ];
  const chatMenu = (row: ModelRow): MenuItem[] => [
    { label: "Try it", icon: FlaskConical, hint: "Ask it one short question", onSelect: () => tryIt(row) },
    { label: "Use for new chats", icon: Star, checked: report.chatDefaultChosen && report.chatDefault === row.value, onSelect: () => makeChatDefault(row) },
    { label: "Use for processing too", icon: Workflow, onSelect: () => save(row.value, { order: [...order, row.value], chat: chatValues.filter((value) => value !== row.value) }, `${row.label} is asked for processing after the others.`) },
    "-",
    { label: "Remove", icon: Trash2, destructive: true, onSelect: () => save(row.value, { chat: chatValues.filter((value) => value !== row.value), ...(report.chatDefault === row.value && report.chatDefaultChosen ? { chatDefault: null } : {}) }, `Removed ${row.label} from the chat.`) },
  ];

  const chatChoices: MenuItem[] = [
    { label: `Same as processing (${labelOf(on[0]?.value)})`, checked: !report.chatDefaultChosen, onSelect: () => save("chat-default", { chatDefault: null }, "New chats start on the processing model that is answering.") },
    "-",
    ...[...listed, ...chatOnly]
      .filter((row) => row.state !== "signed-out" && row.route !== "harness")
      .map((row): MenuItem => ({ label: row.label, hint: row.providerLabel, checked: report.chatDefaultChosen && report.chatDefault === row.value, onSelect: () => makeChatDefault(row) })),
  ];

  const quickAdd = (pick: Suggestion) =>
    save(`add:${pick.value}`, { order: [...order, pick.value], chat: chatValues.filter((value) => value !== pick.value) }, `${pick.label} through ${pick.providerLabel} is asked after the others.`);

  const add = async (model: CatalogModel, target: Target) => {
    const input: ModelChange = target === "processing" ? { order: [...order, model.value], chat: chatValues.filter((value) => value !== model.value) } : { chat: [...chatValues, model.value] };
    await change(`add:${model.value}`, () => saveModels(input), target === "processing" ? `${model.name} is asked for processing after the others.` : `${model.name} is offered in the chat.`);
  };
  // Taking a model back out from the catalog does what Remove on its row does.
  const drop = async (model: CatalogModel) => {
    const clearsDefault = report.chatDefault === model.value && report.chatDefaultChosen ? { chatDefault: null } : {};
    const input: ModelChange = model.inProcessing ? { order: order.filter((value) => value !== model.value), ...clearsDefault } : { chat: chatValues.filter((value) => value !== model.value), ...clearsDefault };
    await change(`drop:${model.value}`, () => saveModels(input), model.inProcessing ? `Removed ${model.name} from processing.` : `Removed ${model.name} from the chat.`);
  };

  return (
    <section className="flex flex-col gap-6" data-ui="model-settings">
      <SectionHead mood={moodOf(report, on)} summary={summaryOf(report, on)} />

      <Part
        icon={<Workflow className="size-4" strokeWidth={2.5} />}
        title="Processing"
        text="Writes the daily issue, retells books, and draws the visuals. Each line is a model and the way it is reached. The first one that is on is asked; when it is at its limit, refused or silent, the next one is."
      >
        {listed.length > 0 ? (
          <ol className="card-line flex flex-col divide-y-2 divide-(--line) overflow-hidden" aria-label="Processing models, in the order they are asked">
            {listed.map((row) => (
              <ModelLine
                key={row.value}
                row={row}
                priced={priced.has(row.provider)}
                busy={busy === row.value || busy === `test:${row.value}`}
                testing={busy === `test:${row.value}`}
                lastOn={row.on && on.length === 1}
                {...(row.on && on.indexOf(row) > 0 ? { onUp: () => move(row, -1) } : {})}
                {...(row.on && on.indexOf(row) < on.length - 1 ? { onDown: () => move(row, 1) } : {})}
                onToggle={() => toggle(row)}
                menu={processingMenu(row)}
              />
            ))}
          </ol>
        ) : (
          <p className="text-sm text-muted-foreground">No model yet. Connect a provider below, then add one of its models.</p>
        )}
        {report.suggestions.length > 0 ? (
          <div className="flex flex-col gap-1.5" data-ui="model-suggestions">
            <p className="text-sm font-semibold">Quick add</p>
            <div className="flex flex-wrap gap-2">
              {report.suggestions.map((pick) => (
                <button
                  key={pick.value}
                  type="button"
                  disabled={busy !== null}
                  className="btn btn-line lip-sm h-10 max-w-full gap-1.5 px-3 normal-case tracking-normal disabled:opacity-60"
                  title={pick.route === "harness" ? `Runs ${pick.providerLabel} on this Mac for each request, with its tools off.` : `Calls ${pick.providerLabel} directly.`}
                  onClick={() => quickAdd(pick)}
                >
                  <Plus className="size-4 shrink-0" strokeWidth={2.75} />
                  <ProviderIcon provider={pick.provider} />
                  <span className="truncate font-semibold">{busy === `add:${pick.value}` ? "Adding…" : pick.label}</span>
                  <span className="shrink-0 text-muted-foreground">· {pick.providerLabel}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <AddButton label="Add a processing model" disabled={connected.length === 0} onPress={() => setBrowsing({ target: "processing" })} />
      </Part>

      <Part icon={<MessageSquare className="size-4" strokeWidth={2.5} />} title="Chat" text="The Agent chat offers every model above and the ones here. Any chat can change model from the box where you type.">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="text-sm font-semibold">New chats start on</span>
          <Menu items={chatChoices} title="New chats start on" label="Choose the model new chats start on" className="btn btn-line lip-sm h-10 max-w-full normal-case tracking-normal">
            <span className="truncate">{report.chatDefaultChosen ? labelOf(report.chatDefault) : `Same as processing`}</span>
            <ChevronDown className="size-4 shrink-0" strokeWidth={2.5} />
          </Menu>
        </div>
        {chatOnly.length > 0 ? (
          <ul className="card-line flex flex-col divide-y-2 divide-(--line) overflow-hidden" aria-label="Models offered in the chat only">
            {chatOnly.map((row) => (
              <ModelLine key={row.value} row={row} priced={priced.has(row.provider)} busy={busy === row.value || busy === `test:${row.value}`} testing={busy === `test:${row.value}`} menu={chatMenu(row)} />
            ))}
          </ul>
        ) : null}
        <AddButton label="Add a chat model" disabled={connected.every((provider) => provider.kind === "harness")} onPress={() => setBrowsing({ target: "chat" })} />
      </Part>

      <Part icon={<KeyRound className="size-4" strokeWidth={2.5} />} title="Providers" text="Retold uses the sign-ins already on this Mac, from Claude Code, Codex or Pi, any key you paste here, and Claude Code, Codex and Cursor themselves when they are installed. A key is kept in the app's folder, readable by you only, and sent only to its provider.">
        <ProviderList
          providers={report.providers}
          busy={busy}
          onBrowse={(provider) => setBrowsing({ target: "processing", provider })}
          onKey={async (provider, key) => {
            const before = report.providers.find((row) => row.id === provider);
            const next = await change(`key:${provider}`, () => saveKey(provider, key));
            const after = next?.providers.find((row) => row.id === provider);
            // A provider just connected with nothing chosen from it: its models are shown straight away.
            if (key !== undefined && before?.state !== "ok" && after?.state === "ok" && after.chosen === 0) setBrowsing({ target: "processing", provider });
            return next !== null;
          }}
        />
      </Part>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-line lip-sm" disabled={busy !== null} onClick={() => void change("check", checkModels, "Checked the sign-ins on this Mac.")}>
          <RefreshCw className={cn("size-4", busy === "check" && "animate-spin motion-reduce:animate-none")} strokeWidth={2.5} />
          {busy === "check" ? "Checking…" : "Check again"}
        </button>
        <p aria-live="polite" className="text-sm text-muted-foreground">
          {error ? <span className="text-destructive">{error}</span> : busy?.startsWith("test:") ? `Asking ${labelOf(busy.slice(5))}…` : (notice ?? `Sign-ins checked ${agoOf(report.checkedAt) ?? "just now"}.`)}
        </p>
      </div>

      {report.pinned ? <p className="text-sm text-muted-foreground">HELLO_MODEL puts {labelOf(report.pinned)} first, whatever the order here says.</p> : null}

      <details className="text-sm text-muted-foreground">
        <summary className="cursor-pointer font-semibold text-foreground">How a model is chosen</summary>
        <div className="flex flex-col gap-1.5 pt-1.5">
          <p>
            Every processing request goes to the first model that is on. When it is at its rate limit, does not answer within three minutes, or refuses, the same request goes to the next
            one, and the first is left alone for three to five minutes before it is asked again. A model this account cannot use is not asked again until you press Check again.
          </p>
          <p>
            A chat stays on the model it was started on until you change it in the chat. A sign-in from Claude Code, Codex or Pi shares its rate limit with anything else using the same
            account, and is paid for by that plan; a key is billed by its provider at the prices shown. Each story records the model that wrote it.
          </p>
          <p>
            A model can be reached more than one way. Claude Sonnet through Anthropic is the app calling it with your Claude Code sign-in; through Claude Code it is the claude program
            itself, run for each request with no tools, no MCP servers and no settings. A program takes a few seconds to start, so the app's own way comes first, and the program is there
            for when that is refused or at its limit. Cursor has no other way in. Codex runs in its read-only sandbox and Cursor in its read-only ask mode, each in an empty folder of
            its own. None of them is offered in the chat, which needs the app's tools.
          </p>
          <p>The counts start when the app does.</p>
        </div>
      </details>

      {browsing ? (
        <ModelBrowser
          providers={browsing.target === "chat" ? connected.filter((provider) => provider.kind !== "harness") : connected}
          target={browsing.target}
          {...(browsing.provider ? { provider: browsing.provider } : {})}
          priced={priced}
          busy={busy}
          onTarget={(target) => setBrowsing({ ...browsing, target })}
          onAdd={(model, target) => void add(model, target)}
          onRemove={(model) => void drop(model)}
          lastProcessing={processing.length === 1 ? processing[0]?.value : undefined}
          onClose={() => setBrowsing(null)}
        />
      ) : null}
    </section>
  );
}

function SectionHead({ mood, summary }: { readonly mood: AgentMood; readonly summary?: string }) {
  return (
    <div className="flex items-start gap-3">
      <Agent who="editor" mood={mood} size={40} className="mt-0.5 shrink-0" />
      <div className="flex flex-col gap-1">
        <h2 className="t-section">Agent</h2>
        <p className="text-sm text-muted-foreground">Choose the models that write your stories and the ones you talk to, and connect the providers they come from.</p>
        {summary ? (
          <p aria-live="polite" className="text-sm font-semibold">
            {summary}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Part({ icon, title, text, children }: { readonly icon: React.ReactNode; readonly title: string; readonly text: string; readonly children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-0.5">
        <h3 className="t-eyebrow flex items-center gap-1.5">
          {icon}
          {title}
        </h3>
        <p className="text-sm text-muted-foreground">{text}</p>
      </div>
      {children}
    </div>
  );
}

function AddButton({ label, disabled, onPress }: { readonly label: string; readonly disabled: boolean; readonly onPress: () => void }) {
  return (
    <button type="button" className="btn btn-line lip-sm self-start disabled:opacity-50" disabled={disabled} title={disabled ? "Connect a provider first." : label} onClick={onPress}>
      <Plus className="size-4" strokeWidth={2.75} />
      {label}
    </button>
  );
}

function ModelLine({
  row,
  priced,
  busy,
  testing,
  lastOn,
  onUp,
  onDown,
  onToggle,
  menu,
}: {
  readonly row: ModelRow;
  readonly priced: boolean;
  readonly busy: boolean;
  readonly testing: boolean;
  readonly lastOn?: boolean;
  readonly onUp?: () => void;
  readonly onDown?: () => void;
  readonly onToggle?: () => void;
  readonly menu: readonly MenuItem[];
}) {
  const activity = activityLine(row);
  const facts = row.facts ? factsLine(row.facts, priced) : "";
  const processing = row.role === "processing";
  return (
    <li data-ui="model-row" className={cn("flex items-start gap-3 px-3 py-3 md:px-4", processing && !row.on && "opacity-70")}>
      {processing ? (
        <span className="grid w-6 shrink-0 place-items-center pt-0.5 font-heading text-lg font-extrabold text-muted-foreground" aria-hidden>
          {row.rank ?? "–"}
        </span>
      ) : (
        <span className="grid w-6 shrink-0 place-items-center pt-1 text-muted-foreground" aria-hidden>
          <ProviderIcon provider={row.provider} />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="font-bold">{row.label}</span>
          <span className="text-sm text-muted-foreground">
            {row.providerLabel}
            {row.signIn.via ? ` · ${row.signIn.via}` : ""}
          </span>
        </span>
        <span className="flex items-start gap-1.5 text-sm">
          <span className={cn("mt-[0.45em] size-2 shrink-0 rounded-full", testing ? "animate-pulse bg-pen motion-reduce:animate-none" : DOT[row.state])} aria-hidden />
          <span className={cn(row.state === "resting" || row.state === "refused" ? "text-destructive" : row.state === "answering" ? "font-semibold text-pen-ink" : "text-muted-foreground")}>{testing ? "Asking it one short question…" : row.sentence}</span>
        </span>
        {facts ? <span className="text-xs text-muted-foreground">{facts}</span> : null}
        {activity ? <span className="text-xs text-muted-foreground">{activity}</span> : null}
      </div>
      <div className="flex shrink-0 items-center">
        {processing && row.on ? (
          // Stacked on a phone, so the name and its lines keep the width.
          <span className="flex flex-col md:flex-row">
            <IconButton label={`Move ${row.label} up`} onPress={() => onUp?.()} disabled={!onUp || busy} className="size-9 md:size-11">
              <ChevronUp />
            </IconButton>
            <IconButton label={`Move ${row.label} down`} onPress={() => onDown?.()} disabled={!onDown || busy} className="size-9 md:size-11">
              <ChevronDown />
            </IconButton>
          </span>
        ) : null}
        {processing && onToggle ? (
          <Switch label={`Use ${row.label} for processing`} on={row.on} disabled={busy || Boolean(lastOn) || row.state === "signed-out"} onPress={onToggle} {...(lastOn ? { why: "Keep one model on." } : {})} />
        ) : null}
        <MoreButton label={`More for ${row.label}`} title={row.label} items={menu} />
      </div>
    </li>
  );
}

function ProviderList({
  providers,
  busy,
  onBrowse,
  onKey,
}: {
  readonly providers: readonly ProviderRow[];
  readonly busy: string | null;
  readonly onBrowse: (provider: string) => void;
  readonly onKey: (provider: string, key: string | undefined) => Promise<boolean>;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const connected = providers.filter((row) => row.state === "ok");
  const others = providers.filter((row) => row.state !== "ok");
  const common = others.filter((row) => row.common || row.state === "broken");
  const uncommon = others.filter((row) => !common.includes(row));

  const line = (row: ProviderRow) => (
    <ProviderLine key={row.id} row={row} busy={busy === `key:${row.id}`} open={open === row.id} onOpen={() => setOpen(open === row.id ? null : row.id)} onBrowse={() => onBrowse(row.id)} onKey={async (key) => (await onKey(row.id, key)) && setOpen(null)} />
  );

  return (
    <div className="flex flex-col gap-3">
      {connected.length > 0 ? <ul className="card-line flex flex-col divide-y-2 divide-(--line) overflow-hidden" aria-label="Connected providers">{connected.map(line)}</ul> : null}
      {common.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-sm font-semibold">Connect</p>
          <ul className="flex flex-col divide-y divide-(--line) rounded-2xl border-2 border-dashed border-(--line)">{common.map(line)}</ul>
        </div>
      ) : null}
      {uncommon.length > 0 ? (
        more ? (
          <ul className="flex flex-col divide-y divide-(--line) rounded-2xl border-2 border-dashed border-(--line)" aria-label="More providers">
            {uncommon.map(line)}
          </ul>
        ) : (
          <button type="button" className="self-start text-left text-sm font-semibold text-muted-foreground underline-offset-4 hover:underline" onClick={() => setMore(true)}>
            More providers ({uncommon.map((row) => row.label).join(", ")})
          </button>
        )
      ) : null}
    </div>
  );
}

function ProviderLine({
  row,
  busy,
  open,
  onOpen,
  onBrowse,
  onKey,
}: {
  readonly row: ProviderRow;
  readonly busy: boolean;
  readonly open: boolean;
  readonly onOpen: () => void;
  readonly onBrowse: () => void;
  readonly onKey: (key: string | undefined) => Promise<unknown>;
}) {
  const [key, setKey] = useState("");
  const connected = row.state === "ok";
  const sentence = connected
    ? `${row.via ?? "Signed in"} · ${row.chosen > 0 ? `${row.chosen} of ${row.catalog} models in use` : `${row.catalog} models`}`
    : row.state === "broken"
      ? `${row.via ? `${row.via}: ` : ""}the sign-in could not be used.`
      : row.howTo;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!key.trim()) return;
    void onKey(key.trim()).then(() => setKey(""));
  };
  return (
    <li data-ui="provider-row" className="flex flex-col gap-2 px-3 py-3 md:px-4">
      {/* On a phone the buttons go under the name, so the name keeps the width. */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="grid w-6 shrink-0 place-items-center pt-1 text-muted-foreground" aria-hidden>
          <ProviderIcon provider={row.id} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2 font-bold">
            {row.label}
            {connected ? <span className="size-2 rounded-full bg-sage" aria-label="Connected" /> : null}
          </span>
          <span className={cn("text-sm", row.state === "broken" ? "text-destructive" : "text-muted-foreground")}>{sentence}</span>
        </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2 pl-9 sm:justify-end sm:pl-0">
          {connected ? (
            <button type="button" className="btn btn-line lip-sm h-9 px-3" onClick={onBrowse}>
              <Search className="size-4" strokeWidth={2.5} />
              Browse
            </button>
          ) : null}
          {row.takesKey ? (
            <button type="button" className="btn btn-line lip-sm h-9 px-3" aria-expanded={open} onClick={onOpen}>
              <KeyRound className="size-4" strokeWidth={2.5} />
              {row.keySaved ? "Key" : connected ? "Add key" : "Connect"}
            </button>
          ) : null}
        </div>
      </div>
      {open ? (
        <form className="flex flex-col gap-2 pl-9" onSubmit={submit}>
          <div className="flex gap-2">
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              value={key}
              disabled={busy}
              aria-label={`${row.label} API key`}
              placeholder={row.keySaved ? "Paste a new key to replace the saved one" : `Paste your ${row.label} API key`}
              className="h-11 min-w-0 flex-1 rounded-xl border border-rule bg-background px-3 font-mono text-sm outline-none focus-visible:border-foreground"
              onChange={(event) => setKey(event.target.value)}
            />
            <button type="submit" disabled={busy || !key.trim()} className="btn btn-pen lip-sm h-11 disabled:opacity-40">
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {row.keyUrl ? (
              <a href={row.keyUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-foreground underline-offset-4 hover:underline">
                Get a key <ExternalLink className="size-3.5" />
              </a>
            ) : null}
            {row.envVar ? <span>Or start the app with {row.envVar} set.</span> : null}
            {row.keySaved ? (
              <button type="button" disabled={busy} className="font-semibold text-destructive underline-offset-4 hover:underline" onClick={() => void onKey(undefined)}>
                Forget the saved key
              </button>
            ) : null}
          </div>
        </form>
      ) : null}
    </li>
  );
}

/** Every model a connected provider offers, to search and add to processing or the chat. */
function ModelBrowser({
  providers,
  provider: first,
  target,
  priced,
  busy,
  onTarget,
  onAdd,
  onRemove,
  lastProcessing,
  onClose,
}: {
  readonly providers: readonly ProviderRow[];
  readonly provider?: string;
  readonly target: Target;
  readonly priced: ReadonlySet<string>;
  readonly busy: string | null;
  readonly onTarget: (target: Target) => void;
  readonly onAdd: (model: CatalogModel, target: Target) => void;
  readonly onRemove: (model: CatalogModel) => void;
  /** The one processing model left, which stays: something has to write the issue. */
  readonly lastProcessing?: string;
  readonly onClose: () => void;
}) {
  const [provider, setProvider] = useState(first ?? providers[0]?.id ?? "");
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [thinkers, setThinkers] = useState(false);
  const [all, setAll] = useState(false);

  // The catalog is read again after each add, so a model just added says so.
  const settled = busy === null;
  useEffect(() => {
    if (!provider || !settled) return;
    let cancelled = false;
    loadCatalog(provider)
      .then((next) => {
        if (!cancelled) {
          setCatalog(next);
          setError(null);
        }
      })
      .catch((caught: unknown) => !cancelled && setError(caught instanceof Error ? caught.message : "Could not list the models."));
    return () => {
      cancelled = true;
    };
  }, [provider, settled]);

  const shown = useMemo(() => {
    if (!catalog || catalog.provider !== provider) return [];
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    // A provider lists its models by id, oldest first; the newest are wanted first.
    const matching = [...catalog.models].reverse().filter((model) => (!thinkers || model.facts.reasoning) && words.every((word) => `${model.name} ${model.id}`.toLowerCase().includes(word)));
    // With nothing typed, the provider's few suggested ones come first and the rest wait behind one press.
    if (words.length > 0 || thinkers || all) return matching;
    const few = matching.filter((model) => model.suggested || model.inProcessing || model.inChat);
    return few.length > 0 ? few : matching;
  }, [catalog, provider, query, thinkers, all]);
  const hidden = catalog && catalog.provider === provider && !all && !query && !thinkers ? catalog.models.length - shown.length : 0;
  const LIMIT = 120;

  return (
    <ActionSheet open onClose={onClose} title="Add a model" eyebrow="Models">
      <div className="flex min-h-0 flex-col gap-3 px-5 pb-5">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Add it to">
          <span className="text-sm font-semibold">Add to</span>
          <Chip label="Processing" on={target === "processing"} onPress={() => onTarget("processing")} />
          <Chip label="Chat" on={target === "chat"} onPress={() => onTarget("chat")} />
        </div>
        {providers.length > 1 ? (
          <div className="-mx-5 scrollbar-hide flex gap-2 overflow-x-auto px-5 pb-1" role="group" aria-label="Provider">
            {providers.map((row) => (
              <Chip
                key={row.id}
                label={row.label}
                on={row.id === provider}
                count={row.catalog}
                onPress={() => {
                  setProvider(row.id);
                  setAll(false);
                }}
              />
            ))}
          </div>
        ) : null}
        <div className="flex items-center gap-2">
          <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-xl border border-rule bg-background px-3 focus-within:border-foreground">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input value={query} autoFocus placeholder="Search models" aria-label="Search models" className="min-w-0 flex-1 bg-transparent text-base outline-none" onChange={(event) => setQuery(event.target.value)} />
          </label>
          <Chip label="Thinks" on={thinkers} onPress={() => setThinkers(!thinkers)} />
        </div>
        {catalog?.kind === "harness" && catalog.provider === provider ? (
          <p className="text-sm text-muted-foreground">{catalog.label} is run on this Mac for each request, with its tools off. It takes a few seconds to start, and the chat does not offer it.</p>
        ) : null}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        {!catalog && !error ? <Skeleton className="h-40" /> : null}
        {catalog ? (
          <ul className="-mx-2 flex max-h-[50svh] flex-col overflow-y-auto" aria-label={`${catalog.label} models`}>
            {shown.slice(0, LIMIT).map((model) => {
              const added = target === "processing" ? model.inProcessing : model.inChat || model.inProcessing;
              return (
                <li key={model.value} className="flex items-center gap-3 rounded-2xl px-2 py-2 transition-colors [@media(hover:hover)]:hover:bg-muted/70">
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-semibold">{model.name}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      <span className="font-mono">{model.id}</span>
                      {factsLine(model.facts, priced.has(provider)) ? ` · ${factsLine(model.facts, priced.has(provider))}` : ""}
                    </span>
                  </div>
                  {added ? (
                    // Added is a toggle: pressing it takes the model back out, as Remove on its row does.
                    <button
                      type="button"
                      disabled={busy !== null || (model.inProcessing && lastProcessing === model.value)}
                      aria-label={`Remove ${model.name} from ${model.inProcessing ? "processing" : "the chat"}`}
                      title={model.inProcessing && lastProcessing === model.value ? "Keep one model for processing." : `Remove from ${model.inProcessing ? "processing" : "the chat"}`}
                      className="btn chosen lip-sm h-9 shrink-0 gap-1.5 border-2 px-3 disabled:opacity-60 [@media(hover:hover)]:hover:brightness-95"
                      onClick={() => onRemove(model)}
                    >
                      {busy === `drop:${model.value}` ? (
                        "Removing…"
                      ) : (
                        <>
                          <Check className="size-4" strokeWidth={3} aria-hidden="true" />
                          {model.inProcessing ? "In processing" : "In chat"}
                          <X className="size-3.5 opacity-70" strokeWidth={3} aria-hidden="true" />
                        </>
                      )}
                    </button>
                  ) : (
                    <button type="button" disabled={busy !== null} className="btn btn-line lip-sm h-9 shrink-0 px-3 disabled:opacity-60" onClick={() => onAdd(model, target)}>
                      {busy === `add:${model.value}` ? "Adding…" : "Add"}
                    </button>
                  )}
                </li>
              );
            })}
            {shown.length === 0 ? <li className="px-2 py-4 text-sm text-muted-foreground">No model matches.</li> : null}
            {hidden > 0 ? (
              <li className="px-2 py-2">
                <button type="button" className="text-sm font-semibold underline-offset-4 hover:underline" onClick={() => setAll(true)}>
                  Show all {catalog.models.length} models
                </button>
              </li>
            ) : null}
            {shown.length > LIMIT ? <li className="px-2 py-3 text-sm text-muted-foreground">{shown.length - LIMIT} more. Search to find them.</li> : null}
          </ul>
        ) : null}
      </div>
    </ActionSheet>
  );
}

/** A switch in the app's colours: saffron when on. */
export function Switch({ label, on, disabled, onPress, why }: { readonly label: string; readonly on: boolean; readonly disabled: boolean; readonly onPress: () => void; readonly why?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={why ?? label}
      disabled={disabled}
      onClick={onPress}
      className="grid size-11 place-items-center disabled:opacity-50"
    >
      <span className={cn("relative h-6 w-10 rounded-full border-2 transition-colors", on ? "border-(--pen-line) bg-pen" : "border-(--line) bg-muted")}>
        <span className={cn("absolute top-0.5 size-4 rounded-full bg-card shadow-[1px_1px_0_var(--echo)] transition-[left] motion-reduce:transition-none", on ? "left-[1.1rem]" : "left-0.5")} />
      </span>
    </button>
  );
}

const DOT: Record<ModelRow["state"], string> = {
  answering: "bg-pen",
  ready: "bg-sage",
  chat: "bg-sage",
  resting: "bg-salmon",
  refused: "bg-salmon",
  off: "bg-muted-foreground/40",
  "signed-out": "bg-muted-foreground/40",
};

/** What the catalog says, in a few words: how much it reads at once, whether it thinks and sees, and its price when it is billed by the token. */
function factsLine(facts: ModelFacts, priced: boolean): string {
  const parts = [`reads ${tokenCount(facts.contextWindow)} tokens`];
  if (facts.reasoning) parts.push("thinks");
  if (facts.images) parts.push("sees images");
  if (priced && facts.price) parts.push(`${dollars(facts.price.input)} in, ${dollars(facts.price.output)} out per million`);
  return parts.join(" · ");
}

function dollars(amount: number): string {
  return `$${amount < 1 ? amount.toFixed(2).replace(/0$/, "") : Number.isInteger(amount) ? amount : amount.toFixed(2)}`;
}

function activityLine(row: ModelRow): string {
  const { calls, failed, averageSeconds, tokens, lastOkAt } = row.activity;
  if (calls === 0) return row.state === "ready" || row.state === "answering" ? "Not asked since the app started." : "";
  const parts = [`${calls} ${calls === 1 ? "request" : "requests"}`];
  if (failed > 0) parts.push(`${failed} failed`);
  if (averageSeconds !== undefined) parts.push(`about ${averageSeconds < 10 ? averageSeconds.toFixed(1) : Math.round(averageSeconds)} sec each`);
  if (tokens > 0) parts.push(`${tokenCount(tokens)} tokens`);
  const last = agoOf(lastOkAt);
  if (last) parts.push(`last answered ${last}`);
  return parts.join(" · ");
}

function tokenCount(tokens: number): string {
  if (tokens < 1000) return String(tokens);
  if (tokens < 1_000_000) return `${Math.round(tokens / 1000)}k`;
  const millions = tokens / 1_000_000;
  return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
}

function summaryOf(report: ModelsReport, on: readonly ModelRow[]): string {
  const live = on.filter((row) => row.state !== "signed-out");
  if (live.length === 0) return "No model is connected. Stories play in their original words until one is.";
  const using = report.models.find((row) => row.value === report.using);
  const first = live[0];
  if (live.every((row) => row.state === "resting" || row.state === "refused")) return "No model is answering just now. What needs one waits and tries again by itself.";
  if (using && first && using.value !== first.value && using.role === "processing") return `${using.label} is answering while ${first.label} rests.`;
  if (using && using.role === "processing") return `${using.label} is answering.`;
  return first ? `${first.label} is asked first.` : "";
}

function moodOf(report: ModelsReport, on: readonly ModelRow[]): AgentMood {
  const live = on.filter((row) => row.state !== "signed-out");
  if (live.length === 0) return "asleep";
  if (live.every((row) => row.state === "resting" || row.state === "refused")) return "worried";
  const last = report.models.map((row) => Date.parse(row.activity.lastOkAt ?? "")).filter(Number.isFinite);
  return last.length > 0 && Date.now() - Math.max(...last) < 60_000 ? "working" : "idle";
}

function ordinal(place: number): string {
  return place === 1 ? "first" : place === 2 ? "second" : place === 3 ? "third" : `${place}th`;
}

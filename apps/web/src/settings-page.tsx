import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { FeedSettingsSection } from "@/feed-settings";
import { ModelSettingsSection } from "@/model-settings";
import { PhoneSettingsSection } from "@/phone-settings";
import { openWelcome } from "@/welcome";
import {
  idlePreparation,
  loadSpeechSettings,
  pausedQueue,
  saveSpeechSettings,
  subscribePreparation,
  type AheadMode,
  type PreparationProgress,
  type SpeechSettings,
} from "@/player/prepare";
import { loadRetelling, saveRetelling, type Retelling } from "@/library";
import { Chip, TopBar } from "@/ui";

const AHEAD_LABEL: Record<AheadMode, string> = {
  off: "Nothing",
  today: "What is in my queue",
  all: "Every article in my feeds",
};

const AHEAD_NOTE: Record<AheadMode, string> = {
  off: "Only the next item in the queue is recorded, while the current one plays.",
  today: "Everything in the queue is recorded while the app is open.",
  all: "Every current article is recorded. The header shows the article and the queue, and can pause or resume.",
};

// Suggestions only. Any MLX Audio speech model and any voice it ships can be typed.
const LOCAL_MODELS = [
  "mlx-community/Kokoro-82M-bf16",
  "mlx-community/Kokoro-82M-8bit",
  "mlx-community/Kokoro-82M-6bit",
  "mlx-community/Kokoro-82M-4bit",
] as const;

const LOCAL_VOICES = ["af_heart", "af_bella", "af_nicole", "af_sarah", "am_adam", "am_michael", "bf_emma", "bm_george"] as const;

/** Settings as a page: the bar, the title, the edition, then everything about the voice and the feeds. */
export function SettingsShell({ theme, onTheme }: { readonly theme: "light" | "dark"; readonly onTheme: (theme: "light" | "dark") => void }) {
  return (
    <div className="flex flex-col">
      <TopBar title="Settings" />
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-7 px-4 pb-8 md:px-6">
        <div className="flex flex-col gap-1.5">
          <h1 className="t-page">Settings</h1>
          <p className="t-meta text-[0.875rem]">The look, which models the agent uses, the voice, where recordings are kept, and how often feeds are checked. How stories are told is set with the agent.</p>
        </div>
        <section className="flex flex-col gap-2">
          <h2 className="t-section">Edition</h2>
          <p className="t-meta">The morning edition is cream paper. The evening edition is the same paper under a lamp.</p>
          <div className="flex gap-2" role="group" aria-label="Edition">
            {(["light", "dark"] as const).map((option) => (
              <Chip key={option} label={option === "light" ? "Morning" : "Evening"} on={theme === option} onPress={() => onTheme(option)} />
            ))}
          </div>
        </section>
        <ModelSettingsSection />
        <RetellingSection />
        <PhoneSettingsSection />
        <SettingsPage />
        <section className="flex flex-col gap-2" data-ui="help">
          <h2 className="t-section">Help</h2>
          <p className="t-meta">A short tour of how Retold works, and how the browser clipper will save pages for you.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-line lip-sm" onClick={() => openWelcome("tour")}>
              Take the tour
            </button>
            <button type="button" className="btn btn-line lip-sm" onClick={() => openWelcome("clipper")}>
              The browser clipper
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

export function SettingsPage() {
  const [settings, setSettings] = useState<SpeechSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ahead, setAhead] = useState<AheadMode>("off");
  const [localModel, setLocalModel] = useState("");
  const [localVoice, setLocalVoice] = useState("");
  const [limit, setLimit] = useState(true);
  const [days, setDays] = useState("30");
  const [directory, setDirectory] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sweep, setSweep] = useState<PreparationProgress>(idlePreparation);

  useEffect(() => {
    let cancelled = false;
    loadSpeechSettings()
      .then((next) => {
        if (cancelled) return;
        apply(next, setSettings, setAhead, setLocalModel, setLocalVoice, setLimit, setDays, setDirectory);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setLoadError(caught instanceof Error ? caught.message : "Could not read speech settings.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return subscribePreparation((next) => {
      setSweep(next);
      if (!next.running && next.total > 0 && next.done === next.total) {
        loadSpeechSettings()
          .then((loaded) => setSettings(loaded))
          .catch(() => undefined);
      }
    });
  }, []);

  async function onSave(): Promise<void> {
    const retentionDays = chosenDays(limit, days);
    if (typeof retentionDays === "string") {
      setError(retentionDays);
      setNotice(null);
      return;
    }
    const folder = directory.trim();
    if (!folder) {
      setError("Choose an audio folder.");
      setNotice(null);
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await saveSpeechSettings({
        ahead,
        retentionDays,
        directory: folder,
        model: localModel.trim(),
        voice: localVoice.trim(),
      });
      apply(saved, setSettings, setAhead, setLocalModel, setLocalVoice, setLimit, setDays, setDirectory);
      setNotice("Saved.");
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Could not save speech settings.");
    } finally {
      setSaving(false);
    }
  }

  if (loadError) return <p className="text-sm text-destructive">{loadError}</p>;
  if (!settings) {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-10">
    <form
      className="flex flex-col gap-10"
      onSubmit={(event) => {
        event.preventDefault();
        void onSave();
      }}
    >
      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="t-section">Voice</h2>
          <p className="text-sm text-muted-foreground">
            The voice runs on this Mac and nothing you listen to leaves it. The app starts the voice and stops it with itself.
          </p>
        </div>
        <div className="flex flex-col gap-3">
          <TextField
            id="speech-model"
            label="Voice model"
            value={localModel}
            onValue={setLocalModel}
            onEdit={() => setNotice(null)}
            choices={LOCAL_MODELS}
          />
          <TextField
            id="speech-voice"
            label="Voice"
            value={localVoice}
            onValue={setLocalVoice}
            onEdit={() => setNotice(null)}
            choices={LOCAL_VOICES}
          />
          <details className="text-sm text-muted-foreground">
            <summary className="cursor-pointer font-semibold text-foreground">Advanced</summary>
            <p className="pt-1.5">
              Pick a voice model from the list, or type any MLX Audio speech model on Hugging Face. A new one downloads the first time it speaks. The voice needs a Mac with Apple silicon, with uv and ffmpeg installed (the Mac app brings its own uv). It stops after ten minutes without use to free its memory, and the next play starts it again. Each recording stays with the model and voice that made it.
            </p>
          </details>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="t-section">Record ahead</h2>
          <p className="text-sm text-muted-foreground">
            Play starts within a couple of seconds without this. A recording made ahead starts at once, shows its exact
            length, and can be skipped through from the first second. Recording takes time and disk space.
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="speech-ahead">What to record before you press play</Label>
          <Select
            value={ahead}
            onValueChange={(value) => {
              if (value !== "off" && value !== "today" && value !== "all") return;
              setAhead(value);
              setNotice(null);
            }}
          >
            <SelectTrigger id="speech-ahead" className="w-64">
              <span>{AHEAD_LABEL[ahead]}</span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="off">{AHEAD_LABEL.off}</SelectItem>
              <SelectItem value="today">{AHEAD_LABEL.today}</SelectItem>
              <SelectItem value="all">{AHEAD_LABEL.all}</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-sm text-muted-foreground">{AHEAD_NOTE[ahead]}</p>
        </div>
        {sweepStatus(sweep) ? (
          <p aria-live="polite" className="text-sm text-muted-foreground">
            {sweepStatus(sweep)}
          </p>
        ) : null}
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="t-section">Audio folder</h2>
          <p className="text-sm text-muted-foreground">Recordings are stored in this folder.</p>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="speech-directory">Folder</Label>
          <Input
            id="speech-directory"
            className="font-mono text-xs"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            value={directory}
            onChange={(event) => {
              setDirectory(event.target.value);
              setNotice(null);
            }}
          />
          <p className="text-sm text-muted-foreground">{usage(settings)}</p>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="t-section">Old audio</h2>
          <p className="text-sm text-muted-foreground">
            {limit
              ? "A file older than this is deleted. Playing that item shows the loader until a new recording is ready."
              : "Audio stays in the folder until you remove it."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="speech-limit" className="flex items-center gap-3">
            <Checkbox
              id="speech-limit"
              checked={limit}
              onCheckedChange={(checked) => {
                setLimit(checked);
                setNotice(null);
              }}
            />
            <span className="text-sm font-medium">Delete audio older than</span>
          </label>
          <Input
            id="speech-days"
            className="w-20"
            type="number"
            inputMode="numeric"
            min={1}
            max={3650}
            disabled={!limit}
            aria-label="Days to keep audio"
            value={days}
            onChange={(event) => {
              setDays(event.target.value);
              setNotice(null);
            }}
          />
          <Label htmlFor="speech-days">days</Label>
        </div>
      </section>

      <div className="flex items-center gap-3">
        <Button type="submit" disabled={saving}>
          {saving ? "Saving..." : "Save"}
        </Button>
        {notice ? <p className="text-sm text-muted-foreground">{notice}</p> : null}
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
      </div>
    </form>
    <FeedSettingsSection />
    </div>
  );
}

function TextField({
  id,
  label,
  value,
  onValue,
  onEdit,
  secret = false,
  choices,
}: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly onValue: (value: string) => void;
  readonly onEdit: () => void;
  readonly secret?: boolean;
  readonly choices?: readonly string[];
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        className="font-mono text-xs"
        type={secret ? "password" : "text"}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        list={choices ? `${id}-choices` : undefined}
        value={value}
        onChange={(event) => {
          onValue(event.target.value);
          onEdit();
        }}
      />
      {choices ? (
        <datalist id={`${id}-choices`}>
          {choices.map((choice) => (
            <option key={choice} value={choice} />
          ))}
        </datalist>
      ) : null}
    </div>
  );
}

const RETELLING_LABEL: Record<Retelling, string> = { all: "Everything", chosen: "Only what I choose", none: "Nothing" };

const RETELLING_NOTE: Record<Retelling, string> = {
  all: "Everything you add from now on is retold by itself. What is here already in its original words waits for Retell.",
  chosen: "What you add plays in its original words, and the AI is not asked for anything. Press Retell on a book, an article or a video to have it retold. Its page says about what that takes.",
  none: "Everything plays in its original words. What was retold before still plays, with its visuals.",
};

/** What in the library is retold. It saves at once, and stops what it no longer covers. */
function RetellingSection() {
  const [mode, setMode] = useState<Retelling | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    loadRetelling()
      .then((next) => {
        if (!live) return;
        setMode(next);
        // A work's page links here by name, and the section is not there until now.
        if (window.location.hash === "#retelling") window.setTimeout(() => document.getElementById("retelling")?.scrollIntoView({ block: "start" }), 60);
      })
      .catch((caught: unknown) => live && setError(caught instanceof Error ? caught.message : "Could not read this."));
    return () => {
      live = false;
    };
  }, []);

  function choose(next: Retelling): void {
    if (busy || next === mode) return;
    setBusy(true);
    setError(null);
    setSaid(null);
    saveRetelling(next)
      .then((stopped) => {
        setMode(next);
        setSaid(stopped > 0 ? `Saved. Retelling stopped for ${stopped} ${stopped === 1 ? "thing" : "things"} under way; what was retold stays.` : "Saved.");
      })
      .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "Could not save that."))
      .finally(() => setBusy(false));
  }

  return (
    <section className="flex flex-col gap-2" data-ui="retelling" id="retelling">
      <h2 className="t-section">What to retell</h2>
      <p className="t-meta">Retelling tells all of a text as stories for the ear. The AI reads all of it twice, so a long book takes hundreds of calls. This is about your Library; the daily issue is still written from your feeds.</p>
      {mode ? (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label="What to retell">
            {(["all", "chosen", "none"] as const).map((option) => (
              <Chip key={option} label={RETELLING_LABEL[option]} on={mode === option} onPress={() => choose(option)} />
            ))}
          </div>
          <p className="t-meta">{RETELLING_NOTE[mode]}</p>
        </>
      ) : null}
      {said ? (
        <p className="t-meta" role="status">
          {said}
        </p>
      ) : null}
      {error ? <p className="t-meta text-destructive">{error}</p> : null}
    </section>
  );
}

function apply(
  next: SpeechSettings,
  setSettings: (settings: SpeechSettings) => void,
  setAhead: (ahead: AheadMode) => void,
  setLocalModel: (model: string) => void,
  setLocalVoice: (voice: string) => void,
  setLimit: (limit: boolean) => void,
  setDays: (days: string) => void,
  setDirectory: (directory: string) => void,
): void {
  setSettings(next);
  setAhead(next.ahead);
  setLocalModel(next.model);
  setLocalVoice(next.voice);
  setLimit(next.retentionDays > 0);
  setDays(String(next.retentionDays > 0 ? next.retentionDays : 30));
  setDirectory(next.directory);
}

function chosenDays(limit: boolean, days: string): number | string {
  if (!limit) return 0;
  if (!/^\d+$/.test(days.trim())) return "Enter a whole number of days.";
  const value = Number(days);
  if (value < 1 || value > 3650) return "Keep audio for between 1 and 3650 days, or turn deletion off.";
  return value;
}

function usage(settings: SpeechSettings): string {
  if (settings.count === 0) return "No audio yet.";
  const files = settings.count === 1 ? "1 file" : `${settings.count} files`;
  return `${files} · ${formatBytes(settings.bytes)}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function sweepStatus(sweep: PreparationProgress): string {
  if (sweep.paused && sweep.running) return "Stopping.";
  if (sweep.paused) return pausedQueue(sweep.queue.length);
  if (sweep.error && !sweep.running) return sweep.error;
  if (!sweep.running) return "";
  if (!sweep.current) return "Looking through your feeds...";
  const problem = sweep.error ? ` ${sweep.error}` : "";
  return `Preparing speech ${sweep.done + 1} of ${sweep.total}.${problem}`;
}

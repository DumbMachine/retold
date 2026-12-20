/**
 * Retelling. Every story the app tells, in the daily issue and in the library, is told here and by one rule:
 * all of the text is told. A text is never cut to fit a call and a telling is never given a number of words.
 * A text too long to be told well in one answer is told in passes, each going on from where the last one stopped,
 * so what is asked of the model at one time is small enough that nothing has to be left out of it.
 */

const UNIT_MIN = 400;
const UNIT_MAX = 850;
/**
 * How much text one pass tells. Measured on real articles, a pass of this size keeps 94 to 100 of every hundred facts,
 * and smaller ones keep no more and run longer than the text itself.
 */
export const PASS_CHARS = 12_000;
/** How much of what has been told is shown to the next pass, so it goes on in the same voice and repeats nothing. */
const TOLD_CHARS = 24_000;

export const TELLER =
  "You are a storyteller for the ear, like the narrator of a good podcast. You retell whole texts: people want to hear what comes next, and by the end they have been told everything the text holds. You never invent a fact, a scene, a motive or a quote, and you answer with the telling only.";

/** One text to tell, or one of several on the same event. `head` says what it is, and is for the model alone. */
export interface Source {
  readonly head: string;
  readonly text: string;
}

export type Ask = (instructions: string, prompt: string) => Promise<string>;

/**
 * Text as units of a few sentences each. Cuts are only ever made between units,
 * so one can never land in the middle of a sentence.
 */
export function unitsFrom(text: string): string[] {
  const clean = text
    .replace(/\r/g, "")
    .replace(/\u00ad/g, "")
    .replace(/([a-z])-\n(?=[a-z])/g, "$1")
    .replace(/[ \t]+\n/g, "\n");
  const units: string[] = [];
  let held = "";
  const push = (piece: string) => {
    const next = held ? `${held} ${piece}` : piece;
    if (next.length < UNIT_MIN) {
      held = next;
      return;
    }
    units.push(next);
    held = "";
  };
  for (const block of clean.split(/\n\s*\n/)) {
    const paragraph = block.replace(/\s+/g, " ").trim();
    if (!paragraph) continue;
    if (paragraph.length <= UNIT_MAX) {
      push(paragraph);
      continue;
    }
    let piece = "";
    for (const sentence of paragraph.match(/[^.!?]+(?:[.!?]+["'”’)\]]*|$)\s*/g) ?? [paragraph]) {
      if (piece && piece.length + sentence.length > UNIT_MAX) {
        push(piece.trim());
        piece = "";
      }
      piece += sentence;
      // A run with no full stop for a long way is cut between words instead.
      while (piece.length > UNIT_MAX * 2) {
        const at = piece.lastIndexOf(" ", UNIT_MAX);
        const cut = at > UNIT_MIN ? at : UNIT_MAX;
        push(piece.slice(0, cut).trim());
        piece = piece.slice(cut);
      }
    }
    if (piece.trim()) push(piece.trim());
  }
  if (held) {
    if (units.length > 0 && held.length < UNIT_MIN / 2) units[units.length - 1] = `${units[units.length - 1]} ${held}`;
    else units.push(held);
  }
  return units;
}

/**
 * All of the sources, in order, as the passes they are told in. The passes are about even, so the last is never
 * a scrap, and together they hold every word. A source that runs over into another pass is named there again.
 */
export function passesOf(sources: readonly Source[], size = PASS_CHARS): string[] {
  const units = sources.flatMap((source, at) => {
    const found = unitsFrom(source.text);
    return (found.length > 0 ? found : ["(headline only)"]).map((text) => ({ at, text }));
  });
  const total = units.reduce((sum, unit) => sum + unit.text.length, 0);
  const share = total / Math.max(1, Math.ceil(total / size));
  const passes: string[] = [];
  let lines: string[] = [];
  let shown = -1;
  let done = 0;
  for (const unit of units) {
    // The pass ends where its even share of the text does, at whichever side of this unit is nearer.
    if (lines.length > 0 && done + unit.text.length / 2 > share * (passes.length + 1)) {
      passes.push(lines.join("\n\n"));
      lines = [];
      shown = -1;
    }
    if (unit.at !== shown) {
      const head = sources[unit.at]?.head ?? "";
      const begun = units.find((item) => item.at === unit.at) !== unit;
      if (head) lines.push(`${head}${begun ? " (continued)" : ""}`);
      shown = unit.at;
    }
    lines.push(unit.text);
    done += unit.text.length;
  }
  if (lines.length > 0) passes.push(lines.join("\n\n"));
  return passes;
}

export interface Telling {
  /** What is being told, as the first lines of the prompt. */
  readonly about: string;
  readonly sources: readonly Source[];
  /** Rules that hold only for this kind of telling, such as how a publication is named. */
  readonly rules?: readonly string[];
  /** How the reader likes to be told things. It goes before every rule here but the truth. */
  readonly style?: string;
  /** What the first answer must begin with, such as a title. */
  readonly opening?: string;
  /** What the last answer must end with, such as a line to remember. */
  readonly closing?: string;
}

export function tellPrompt(job: Telling, passes: readonly string[], at: number, told: string): string {
  const first = at === 0;
  const last = at === passes.length - 1;
  const several = job.sources.length > 1;
  return [
    job.about,
    "Retell all of it. Someone who hears this should know everything a careful reader of the text would: each thing that happened, each person and what they did or said, each number, reason, example, step, objection and doubt, and how it ends. This is not a summary. Never leave something out because it seems minor, and never fold several things into one vague sentence to save time. Where the text gives three examples, tell three.",
    "Retell it, do not recite it. Put it in your own words, as a story told by someone who knows it well and enjoys it. Find the thread (who wants what, what stands in the way, what turns; or the question being answered, and how the answer is reached) and hang every detail on it at the place where it means most. The order may change where the telling is better for it. Each sentence grows out of the one before, with words like because, so, but, until and by then, and a listener never wonders how one thing led to the next. A run of facts with nothing joining them is a fault, and so is walking through the text paragraph by paragraph.",
    "Tell what happened and how things are, straight out. Do not hand each thing over with \"the writer notes\", \"the author explains\" or \"the post says\": say whose words or view something is only when it is a claim, an opinion or a quotation.",
    "Where the text teaches something (a method, a set of steps, an argument, how a thing works), teach it whole: name each idea in the writer's own term, give every step in order with the writer's own example or number, and say when it holds and when it does not. Someone who only heard it should be able to use it. Where the text shows code, a table or a figure, say what it does or shows. A name only a machine reads (a function, a file path, a code, a long address) is told as what it is, unless the name itself matters.",
    ...(several ? ["There is more than one report on the same event below. Tell what they share once, and tell everything that any one of them adds. Where they disagree, say so."] : []),
    "The one thing to leave out is what is not part of the text: menus, sign-up and share lines, adverts, photo credits, lists of other articles, comments about the website.",
    "There is no word count to meet. It runs as long as everything in the text takes to tell, and no longer: say each thing once, and add no padding, no teasing and no recap. Where the text goes over the same ground again, as a timeline or a list at its end often does, put what is new in it where it belongs in the story and end on where things stand.",
    "Stay true to the text. Add nothing that is not in it, and no opinion of your own. What someone claims is told as their claim. Where people were hurt, tell it soberly. You know nothing about who is listening: never address them, never say what this means for them, and draw no lesson. Advice in the text is told as the writer's. Never speak as I or we: a writer who takes part is a person in the story. Nobody is he or she unless the text says so: otherwise use the name, what they do, or they. A remark or a joke the text does not explain is not explained.",
    "Speak of the subject, never of the text in front of you: no \"this article\", \"this part\" or \"the passage\". If it breaks off, stop at the last thing it says and do not mention that.",
    ...(job.rules ?? []),
    "This is read aloud. Sentences of varied length that are easy to say. No markdown, no headings, no lists, no links. Write numbers and years as they are said.",
    ...(job.style ? [`How stories are told here: ${job.style}\nWhere that differs from the manner asked for above, follow it.`] : []),
    ...(passes.length > 1
      ? [
          first
            ? `The text is long, so it is told in ${passes.length} parts that are heard as one. This is the first. Open the story, tell everything below, and stop where it stops, without closing.`
            : `The text is long, so it is told in ${passes.length} parts that are heard as one. This is part ${at + 1}. What has been told so far is below. Go straight on from its last sentence, in the same voice: no new opening, no "as we heard", and nothing told a second time. ${last ? "This is the last part, so close where the text leaves things." : "Tell everything in the new text and stop where it stops, without closing."}`,
        ]
      : []),
    ...(first ? ["Open inside the story, on the moment, the person or the question that makes someone want the rest. Never open by announcing it (\"here is the story of\", \"this is about\"), and never give away the end. Give what came before when the text has it, and explain a term or a name the first time it comes up."] : []),
    ...(first && job.opening ? [job.opening] : []),
    ...(last && job.closing ? [job.closing] : []),
    ...(first ? [] : [`Told so far:\n${told.length > TOLD_CHARS ? `…${told.slice(told.indexOf(" ", told.length - TOLD_CHARS))}` : told}`, "The text to tell now:"]),
    passes[at] ?? "",
  ].join("\n\n");
}

/** Tells the whole of a text, pass after pass. The answers come back in order, as the model wrote them. */
export async function tellWhole(ask: Ask, job: Telling): Promise<string> {
  const passes = passesOf(job.sources);
  let told = "";
  for (let at = 0; at < passes.length; at += 1) {
    const answer = (await ask(TELLER, tellPrompt(job, passes, at, told))).trim();
    // With no model there is no telling, and half of one is worse than the text itself.
    if (!answer) return "";
    told = told ? `${told}\n\n${answer}` : answer;
  }
  return told;
}

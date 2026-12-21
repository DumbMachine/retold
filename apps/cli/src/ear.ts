/**
 * Writing for the ear. Everything this app writes is heard, not read: often hands-free, by someone walking,
 * driving or cooking, who cannot look back and sees no screen. These are the rules every writer of spoken
 * text is given (the teller, the chat's pieces, an outside agent's stories), so they say it one way.
 *
 * They come from broadcast practice (NPR Training, CBC, AP and university broadcast guides), research on
 * listening and working memory, and the text normalization guides of speech engines (Azure, Polly, Google,
 * Apple's PolyNorm). They never trade a fact for ease: a fact is made easier to hear (split, anchored,
 * said again), not left out. Rounding is allowed only where the exact figure is not the point, and honestly.
 *
 * `forTheVoice` is the part that needs no model: what a speech engine reads badly, put into words just before
 * the engine is asked, so text heard in its own words (a post, a book's passage) is helped too.
 */

/** The rules in full, for a writer of whole spoken texts. */
export const EAR_RULES: readonly string[] = [
  "This is written to be heard, not read. The listener may be walking, driving or cooking: they hear it once, cannot look back, and see no screen. Every fact stays; what changes is how it is said, so that someone listening with half an ear can follow it.",
  "Numbers. Say each number at the precision a listener can hold, and keep its meaning exact. Round when the exact figure is not the point (122,570,128 dollars is \"a little over 122 million dollars\", 1.005713 centimetres is \"just over a centimetre\", 33.4 percent is \"about a third\"), and keep it exact when it is the point: a record, a threshold, a vote, a score, a price, a dose, a limit, a date. Decimals are rarely the point: 61.27 percent is \"just over 61 percent\", 8.04 percent is \"about 8 percent\", and a second decimal place is kept only when the text turns on it. Round honestly and never across a line that matters: 49.6 percent is \"just under half\", never \"half\"; use nearly, just over and about in their true direction, and round two figures that are compared the same way. Say what each number counts and out of what (\"three in ten of the 1,200 people asked\"). Put one number in a sentence, two at most; a dense run of figures becomes several sentences, each with its own subject, and none is dropped. Give a number something to stand against only when the text or its own figures do (\"about twice last year's\"); never invent a comparison.",
  "Write numbers the way they are said. Units, money, ranges, multipliers and dates in words: \"kilometres per hour\", \"four and a half billion dollars\", \"five to seven\", \"thirty thousand times\", \"the third of April\", \"four in the afternoon\", \"the nineteen-nineties\". Never 03/04, km/h, $, a dash between two numbers or an x after one.",
  "Sentences. One idea in a sentence, mostly eight to twenty words, short ones and longer ones mixed. Subject, verb and object close together, the main point first. What a page puts in brackets, between dashes or in a clause that interrupts goes in a sentence of its own. Active voice, contractions where speech has them, everyday words. Who said something comes before what they said (\"The mayor said the bridge will close\"). A quotation is announced, as in \"In her words\", and a long one is told as reported speech that keeps every claim in it.",
  "Names and terms. Say who someone is before their name (\"the Federal Reserve chair, Jerome Powell\"). When a person or a thing comes back after a while, or when he, she, it or they could point to two, say the name again with what they are. Repeat a key name or term rather than swapping in another word for it, and never say the former or the latter. Spell out an abbreviation the first time, and again if it has been gone a long while. Keep the text's own terms and the text's own explanation of them.",
  "The shape of it. Before a list, say how many there are, then count them out: first, second, last. Where the text turns to something new, say so in a few words, and when a thread comes back after a long stretch, name it again. Say a key term or figure again when it returns after a long gap, but add no summary the text does not earn.",
  "Things made for the eye. A table, a chart or a list is told as what it finds, keeping every item and value: what is compared, then the results in order. Code is told as what it does, a formula in words. An address, an email, a file path or a function name is told as what it is, unless the string itself is the fact. A footnote that carries a fact is folded into the sentence; bare markers such as [3] are dropped. Symbols become words (and, percent, about, plus, equals). Never say \"as shown\", \"see below\" or \"the table\".",
  "For the voice. Write out what a speech engine misreads: Doctor, Saint or Street, versus, number, for example, that is; Henry the Eighth, not Henry VIII; version two point three, not v2.3; three to two, not 3-2. No capitals for emphasis, no markdown, no headings, no links, no emoji. End sentences with full stops; brackets, dashes, colons and semicolons carry meaning only on a page.",
];

/** The same rules in one paragraph, for a tool's description and for short pieces. */
export const EAR_BRIEF =
  "It is heard, not read, often hands-free, so write it for the ear: plain sentences with one idea each and the main point first; who said something before what they said; a person's role before their name, and the name again when they return; one or two numbers in a sentence, each said with what it counts, rounded only where the exact figure is not the point and honestly (\"a little over 122 million\", \"just under half\"); units, money, ranges and dates in words (\"kilometres per hour\", \"five to seven\", \"the third of April\"); before a list, how many; tables, code, links and symbols told as what they show or do; no markdown, brackets or abbreviations. Every fact stays.";

const UNITS: Record<string, readonly [string, string]> = {
  km: ["kilometre", "kilometres"],
  cm: ["centimetre", "centimetres"],
  mm: ["millimetre", "millimetres"],
  kg: ["kilogram", "kilograms"],
  mg: ["milligram", "milligrams"],
  "km/h": ["kilometre per hour", "kilometres per hour"],
  kph: ["kilometre per hour", "kilometres per hour"],
  mph: ["mile per hour", "miles per hour"],
  "°c": ["degree Celsius", "degrees Celsius"],
  "°f": ["degree Fahrenheit", "degrees Fahrenheit"],
};

/**
 * Text as the speech engine should be given it. Only what is unambiguous changes: markup a page left behind,
 * a web address (said as its site), a few abbreviations, units after a number, a range of years, a multiplier,
 * a symbol, a footnote marker. Words are never added or taken away beyond that, so the words on screen and the
 * voice stay together.
 */
export function forTheVoice(input: string): string {
  return (
    input
      // Markup: emphasis, inline code and heading marks are for the eye.
      .replace(/\*\*|__|`+/g, "")
      .replace(/(^|\s)#{1,6}\s+/g, "$1")
      // A web address is said as the site it is on.
      .replace(/\bhttps?:\/\/(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)\S*/gi, (address: string, host: string) => {
        const after = /[.,;:!?)\]]+$/.exec(address)?.[0] ?? "";
        return host.replace(/\./g, " dot ") + after;
      })
      // Footnote markers: [3], [12].
      .replace(/\[(\d{1,3})\]/g, "")
      // Abbreviations a voice reads letter by letter.
      .replace(/\be\.g\.,?/gi, "for example")
      .replace(/\bi\.e\.,?/gi, "that is")
      .replace(/\betc\.(?=\s+[A-Z]|\s*$)/g, "et cetera.")
      .replace(/\betc\./gi, "et cetera")
      .replace(/\bvs\.?(?=\s)/gi, "versus")
      // Dr. before a name, after a word that is not itself a name ("by Dr. Ana Ruiz", not "Elm Dr. Then").
      .replace(/(\S+\s+)?\bDr\.(?=\s+\p{Lu})/gu, (match: string, before: string | undefined) => {
        const word = before?.trim() ?? "";
        const named = /^\p{Lu}/u.test(word) && !/[.!?:;,]$/.test(word);
        return named ? match : `${before ?? ""}Doctor`;
      })
      // A unit after a number.
      .replace(/(\d+(?:[.,]\d+)?)\s?(km\/h|kph|mph|°[cf]|km|cm|mm|kg|mg)(?![\p{L}\d/])/giu, (_, amount: string, unit: string) => {
        const names = UNITS[unit.toLowerCase()];
        if (!names) return `${amount} ${unit}`;
        return `${amount} ${amount === "1" ? names[0] : names[1]}`;
      })
      // A range of years, and a range written with a dash between numbers.
      .replace(/\b((?:1[5-9]|20)\d\d)\s?[-–—]\s?((?:1[5-9]|20)\d\d)\b/g, "$1 to $2")
      .replace(/(\d)–(\d)/g, "$1 to $2")
      // A multiplier: 10x, 30,000x, 2.5×.
      .replace(/(\d)\s?[x×](?=[\s.,;:!?)]|$)/g, "$1 times")
      // Symbols.
      .replace(/~\s?(?=\d)/g, "about ")
      .replace(/\s&\s/g, " and ")
      .replace(/\s{2,}/g, " ")
  );
}

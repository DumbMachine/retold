/**
 * The story the page plays. Retold wrote it from three paragraphs of Ernest Shackleton's "South" (1919, public
 * domain, Project Gutenberg 5199), with the app's own retelling prompt, and Retold's voice read it. The summary is
 * the same model asked to summarise the same paragraphs. Neither is edited: if a line changes here, the recording in
 * public/audio has to be made again.
 */
export const STORY = {
  title: "The wave at midnight",
  source: "South, Ernest Shackleton, 1919",
  audio: "/audio/wave.mp3",
  seconds: 109,
  sentences: [
    "Six men are crossing the Southern Ocean in a small open boat, making for South Georgia, and by the eighth day they have begun to believe they will get there.",
    "The wind still blows hard and steering is an unending strain, but every day brings them some distance closer, and no icebergs show on the horizon.",
    "Their bodies, though, are weakening.",
    "Food is short, they are exposed, and they’re cramped day and night.",
    "So Shackleton, who leads them, finds that everyone now needs hot milk in the darkness just to last until dawn.",
    "That costs matches, and matches are so precious that they’ve stopped striking them to read the compass at night.",
    "Still, there is cheer.",
    "Crean sings at the tiller, a tuneless drone that nobody can identify, and somehow it lifts them.",
    "Then, on the eleventh day, a hard gale rises and builds the worst cross-sea Shackleton thinks they’ve met.",
    "At midnight he is steering when he sees a line of clear sky low in the south.",
    "He calls to the others that it’s clearing.",
    "A moment later he realises that the white line is no break in the cloud.",
    "It is the crest of an enormous wave, bigger than anything he has met in twenty-six years at sea.",
    "“For God’s sake, hold on!” he shouts.",
    "“It’s got us!”",
    "The boat is lifted and flung forward like a cork.",
    "Somehow she survives, but she is half full of water, sagging and shuddering.",
    "The men bail for their lives with anything they can grab, and after ten uncertain minutes they feel her come alive beneath them and float again.",
    "The price is that everything is soaked, and the remains of their last hot stew seem to be everywhere.",
    "Not until three in the morning, chilled almost past bearing, do they get the stove lit and swallow something hot.",
    "They have come through, hoping never to meet such a sea again."
  ],
};

/** The same moment, both ways. */
export const MOMENTS = {
  summary: { audio: "/audio/moment-summary.mp3", seconds: 21, text: "On the eleventh day, May 5, after a gale, Shackleton mistook the crest of an enormous wave, the largest he had seen in twenty-six years at sea, for a break in the clouds. The wave half-filled the boat, but after ten minutes of frantic baling it recovered, leaving the men soaked and frozen until they could make hot drinks at 3 a.m." },
  retold: { audio: "/audio/moment-retold.mp3", seconds: 25, text: "At midnight he is steering when he sees a line of clear sky low in the south. He calls to the others that it’s clearing. A moment later he realises that the white line is no break in the cloud. It is the crest of an enormous wave, bigger than anything he has met in twenty-six years at sea. “For God’s sake, hold on!” he shouts. “It’s got us!” The boat is lifted and flung forward like a cork." },
};

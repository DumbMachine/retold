# Voice

Play on a feed row speaks that article. The bar at the bottom pauses, resumes, skips, and seeks. Space does the same when you are not typing. Left and right jump five seconds.

What is spoken is the article. A feed that already includes the full text (`content:encoded`, Atom content, or JSON Feed content) uses that. A short description with a link is filled in by fetching the page. The text is cached for a day under `~/.hello/articles`. If the page cannot be read, the description is used, and an item with no article falls back to its title. A story longer than 20,000 characters, about twenty minutes, is cut on a sentence so one recording can hold it.

## The engine

The app has one voice, and it runs on this Mac. Starting the app starts an MLX Audio speech process on a free local port, and stopping the app stops it. There is no second command to run and no other voice to choose.

It needs a Mac with Apple silicon and uv on the PATH. The first start builds the Python environment and downloads the model, which can take a few minutes. Later starts take a few seconds. The header shows "Starting voice", "Voice ready", or "Voice problem" with the reason. If the app itself is not running, the header says so and reconnects by itself.

Settings holds the model and the voice. The defaults are `mlx-community/Kokoro-82M-bf16` and `af_heart`. Any MLX Audio speech model on Hugging Face can be typed in, and it downloads the first time it speaks. From a checkout the process uses the locked project in `apps/voice`. Elsewhere the same project is written to `~/.hello/voice`. `HELLO_VOICE_PROJECT` points at another uv project.

## How play starts

Play starts after about a second. The app speaks the article in short pieces, plays each piece as it arrives, and saves the whole recording when the last piece is done. Until then the length on the bar is an estimate from the amount of text and how fast this voice has been speaking. The next play of that article starts at once from the file.

Pressing play on another article while one is being spoken waits up to two seconds, because the engine finishes the piece it has started.

## Saved recordings

Settings chooses what is recorded before you press play: nothing, what you keep for Today, or every article in your feeds. Nothing is the default. In every case the item after the one playing is recorded while it plays. What you keep for Today is recorded while the page is open. Every article is recorded by the app itself, with the page open or closed, and the header shows the article being recorded and the rest of the queue, and can pause or resume.

The files live in `~/.hello/speech` unless Settings names another folder. The folder, the file count, and the size are on that page. Old files are deleted after 30 days. Settings can change that number, or keep files by turning deletion off. An item whose file was removed is spoken again the next time you play it. The file name is the SHA-256 of the model, the voice, and the spoken text, so a recording stays with the model and voice that made it.

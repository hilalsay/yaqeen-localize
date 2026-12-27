# Subtitle localization helper

![Demo: open a project, filter to flagged lines, fix one, approve it with Ctrl+Enter, download the SRT](docs/demo.gif)

A small local tool that turns English subtitles or a timestamped transcript into reviewed Turkish subtitles.

The model writes a first draft. A person checks it line by line. The tool's job is to make that check fast, and to point the reviewer at the lines most likely to be wrong.

I built it as a prototype for an application to Yaqeen Institute. It reuses ideas from my language-learning app [Balonca](https://github.com/hilalsay/Balonca).

## What it does

1. **Reads** SRT, WebVTT, or a transcript with `[m:ss]` markers (the format of the transcripts on yaqeeninstitute.org). Plain text works too, but without timing.
2. **Joins broken subtitle lines into whole sentences** before translating. Each sentence keeps an estimated start and end time. A small model translates much better when it sees full sentences instead of half-lines.
3. **Translates with a local model** through [Ollama](https://ollama.com):
   - Sentences go in small numbered batches, and the model must answer with exactly those numbers (JSON schema), so no line is lost or merged. Empty answers are retried one by one.
   - Each batch also gets the previous two sentences as context.
   - Nothing is sent to an outside service.
4. **Uses a glossary.** Names and religious terms are always rendered the same way, for example *Genghis Khan → Cengiz Han*, *hadith → hadis*, *Ibn al-Athir → İbnü'l-Esir*. Only the terms that appear in a batch are added to its prompt. The glossary can be edited in the app. Turkish suffixes after a term are accepted (*Buhara'da*).
5. **Flags risky lines with simple rules, not with another model:**
   - empty translation
   - a glossary term is missing
   - numbers or years differ (number words count: *thirty* = *30* = *otuz*)
   - the source is negative (*not, never, nobody…*) but the Turkish has no negation
   - unusual length
   - English words left in the translation
   - an honorific symbol such as ﷺ or ﷻ is lost
   - a link that was not in the source (the link is removed)
6. **Review screen.** Source and translation sit side by side, with flagged lines highlighted and the reason shown. You can edit, approve or add a note, and filter to flagged or not-yet-approved lines. Translating again never changes approved lines. Keyboard: `Ctrl+Enter` approves the line and goes to the next one; `Alt+↓` jumps to the next flagged line.
7. **Exports:**
   - an **SRT file** that Premiere Pro or DaVinci Resolve can import (at most 2 lines of 42 characters per cue, in time order, no overlaps)
   - plain text
   - a **report** with: lines edited by the reviewer, flags found, glossary consistency, review time, the model used, and a provenance note ("machine translation reviewed by a human")

The review screen, with three flagged lines in the sample project:

![Review screen with source and translation side by side and flagged lines highlighted](docs/review.png)

The glossary:

![Glossary window with English terms, required translations, other spellings and notes](docs/glossary.png)

## Run it

You need Node.js 20 or newer. There are no npm dependencies.

```bash
# 1. a local model
ollama pull qwen3.5:4b

# 2. start
npm start          # http://127.0.0.1:5180
npm test           # unit tests
npm run demo       # try the interface without a model (lines are marked [DRAFT])
```

Settings (environment variables):

| Variable | Default |
|---|---|
| `OLLAMA_URL` | `http://127.0.0.1:11434` |
| `OLLAMA_MODEL` | `qwen3.5:4b` |
| `BATCH_SIZE` | `12` |
| `TARGET_LANGUAGE` | `Turkish` |
| `PORT` | `5180` |

To use Ollama running on another server, forward its port over SSH: `ssh -L 11434:127.0.0.1:11434 user@server`.

The server only listens on 127.0.0.1. Projects and the glossary are saved as JSON files in `data/`.

## Limits

- **A small local model makes mistakes.** The tool does not hide this; it tries to make the mistakes easy to find. With a stronger model the same workflow needs fewer edits.
- **The checks are rules, so they can't judge meaning.** A fluent but wrong sentence passes them. That is why every line still needs a human approval.
- **The number and negation checks only know Turkish.** For another target language they need their own word lists.
- **For religious content**, final wording (Qur'an translations, hadith wording, terms) should be approved by the content team or a scholar. The glossary is the place to store their decisions, so they are applied every time.
- **Sentence times are estimated** from character positions inside the original cues. Good enough for a draft; a final pass in the editing software is still needed.
- **Input comes from transcripts or subtitle files you are allowed to use.** The tool does not download videos.

## Test results

First run on a real video: the first 5 minutes of *The Mongols*, episode 1, with `qwen3.5:4b`. The table shows the first run, before the changes described below.

| | |
|---|---|
| Sentences | 60 |
| Translation time | 151 s |
| Glossary consistency | 100% |
| Flagged lines | 2 (both: ﷺ was lost) |

**What the rules missed.** Reading the output showed serious errors that no rule flagged:
- **Negation:** in prayers of the form "do not let…", the meaning was damaged. In the sample transcript, "prayed that his ummah would *not* be destroyed" even came out as the opposite.
- **Word choice:** "reveres" was translated as "worships", which is a serious mistake in religious content.

So few flags does not mean few mistakes.

**After the run** I added the missing terms to the glossary, improved the number and apostrophe matching, and added a negation check. With the new rules, the same 60 saved translations have 8 flagged lines instead of 2: 5 for glossary terms, 2 for ﷺ and 1 for negation.

**The negation check**, tried on all 72 saved sentences (episode and sample), flags the reversed sample sentence and one of the damaged prayers, with no false alarms. It only sees that a negation is missing completely. A sentence that is negative in the wrong place still passes, and so does "worships".

### Second run, with the new glossary and rules

The same 60 sentences, translated again with the same model:

| | First translation | Second translation |
|---|---|---|
| Translation time | 151 s | 163 s |
| Flagged lines (current rules) | 8 | 2 |
| Glossary flags | 5 | 0 |
| Negation flags | 1 | 0 |
| ﷺ lost | 2 | 2 |

- **Better:** all glossary terms came out right, and the negation missing from one prayer came back, although that sentence is still not good Turkish.
- **Still wrong, and not flagged:** "reveres" became "kutsar" (sanctifies), which is still not acceptable in religious content. One sentence is still negated in a way that changes its meaning.
- **New mistakes:** 32 of the 60 lines changed, and some got worse. For example, an adjective moved to the wrong noun, and a few long sentences lost their structure.

Fewer flags mostly means that the glossary works. It does not mean that the translation is right: a small model makes different mistakes on each run, so every line still needs a human reader.

## Next steps

- Speech-to-text (Whisper) for videos that have no transcript.
- Fix transcription spelling errors in the English source first, since auto-generated transcripts contain misspellings and these carry into every translation.
- A translation memory, so an approved sentence is reused in later episodes.
- More target languages, with number and negation rules for each.

## Tests

`npm test` covers:
- parsing (SRT, VTT, timestamped transcripts)
- sentence joining (abbreviations like "Dr.", very long unpunctuated text)
- glossary matching (whole words in English; Turkish suffixes and İ/ı)
- each check, including number words and Turkish negation forms
- link stripping
- SRT line limits and timing
- batching and retry, and keeping approved lines
- error handling
- the report numbers

The sample transcript in `samples/` was written for testing and is not taken from any real video.

## License

MIT

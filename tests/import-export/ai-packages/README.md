# Packages an outside AI prepares

Invented announcements and what the importer must make of them. Used by `ai-package-contract.test.mjs`, and to try a real AI.

| File | What it is |
| --- | --- |
| `1-concerts-and-tours.md` | Single concerts, a changed time, a tour through three cities, two nights in one, a presale, a canceled and a postponed show |
| `2-festival.md` | Two days, stages, a set after midnight, a back-to-back set, a special set, fireworks |
| `3-gaps-and-doubts.md` | Two artists with one name, an unknown venue without a state, no start time, two sources that disagree, no year, a rumor |
| `4-follow-up.md` | News about shows that were announced before |
| `<name>.json` | A correct package for each, **written by hand**. It shows that the format can say it, not that an AI does |
| `facts.json` | What each text says, for the comparison |
| `venues.json` | Invented venues, in place of the real list |

## Trying an AI

A test of the instructions needs an AI of **another provider** than the one that helped to write them. Until then nothing here shows that the instructions work.

1. `node tests/import-export/ai-packages/kit.mjs <empty folder>` writes the files. Do not use the kit from the application: it holds the real venues.
2. For each of the four texts, a new conversation with web search and memory off. Give it `PROMPT.md`, `show-import.schema.json` and `venues.json`, and paste the text. Save the first answer as it is. Correct nothing and do not ask again.
3. An answer has words around the package: the instructions ask for a short list beside it. An administrator pastes only the JSON block, so copy that block into a file of its own, unchanged and beside the saved
   answer. `node tests/import-export/ai-packages/grade.mjs 2-festival <that file>` compares it. The importer refuses the answer as a whole on purpose; that refusal says nothing about the AI.

All four must pass. Write down the provider, the model, the date and every line of a failure. Do not change the texts, the facts or the rules after a run.

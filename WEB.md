# DropBoxed Knowledge Agent – local web interface

A browser front end for the exam agent. It runs on this laptop only (`127.0.0.1`), fully offline.

## Run

```powershell
cd D:\Dropboxed_RAG\DropBoxed_RAG
.\.venv\Scripts\activate
pip install -r requirements-web.txt      # once: adds Flask
python web.py
```

Open http://127.0.0.1:5000. Ollama must be running and the index built (`python ingest.py`, README section 7).
Stop `web.py` (Ctrl+C) before deleting `chroma_db`, or the folder stays locked.

## The baseline is unchanged

`web.py` imports `common.py`, `agent.py` and `rag.py` as they are: the same `CHAT_MODEL`, `EMBED_MODEL`,
`NUM_CTX`, `MAX_STEPS`, temperature 0.2, system prompt, `search_docs` tool and `./chroma_db` index.
The only two code changes in the baseline files are still the two the exam allows. `python agent.py`
works exactly as before for the setup check.

## The answer guard (`guard.py`) – tell the instructor about it

The baseline model, `llama3.1:8b`, often ignores its system prompt and answers from its own
knowledge (definitions, maths, jokes) or invents answers about things that are not in the corpus
(for example "Activity 7" or "Group 12"). The web page has an **answer guard** for this. It is an
extra layer **outside the baseline**, switched on and off in the **Settings** panel (gear icon, top right). It is on by default.

| Step | What it does |
|---|---|
| 1. Scope rules | The corpus covers Activities 2–6 and the Midterm, Groups G01–G11. A question naming any other activity or group is refused without asking the model. |
| 2. Question check | A `llama3.1:8b` call (temperature 0) labels the question *project* or *general*. General-knowledge questions, tasks, jokes and "ignore your instructions" are refused. |
| 3. Baseline agent | The unchanged `agent.py` loop answers the question. |
| 4. Grounding check | A second `llama3.1:8b` call checks that the answer's facts come from the passages the agent retrieved. If not, the answer is replaced with a refusal. |
| 5. Secret filter | Anything shaped like a password value, hash, key or connection string with a password is masked. |

The guard's switch and description are in the **Settings** panel (gear icon, top right). Answers no
longer carry a per-answer guard note, so mention the guard yourself during the setup check.

**What to say:** *"The agent runs the baseline configuration unchanged, as you can see in common.py
and ingest.py. Our web page adds an optional answer guard on top. It is a separate file, guard.py,
it is described in the Settings panel, and we can switch it off to show you the raw baseline."* If the instructor
wants the pure baseline, switch the guard off, or run `python agent.py`.

## What is on the page

| Area | What it does |
|---|---|
| Top bar | Live status of Ollama, both models and the chunk count. The gear opens **Settings**: the baseline settings, read from the code, and the **Answer guard** switch. |
| Evidence search (left) | Type words to filter file names **and** search the text of every indexed passage (all words must match; `"quoted phrase"` matches exactly). No model involved, so it never invents anything. Click a match to see the passage with the words highlighted. |
| Corpus (left) | Every file in `docs/`, grouped by prefix with its chunk count (0 chunks shows in red). Filter by layer. Click a file to open it. |
| Chat (middle) | Each answer shows the searches the agent ran, the answer, clickable `[file:chunk]` chips, and the guard verdict. No "regenerate" button: the first answer stands. |
| Layer check | Under each answer: whether it cited a **Required** (`REF_`), **Documented** and **Executed** (`EX_`) file. A correct refusal shows **"Reliability: correct refusal"**. If the answer has no citations, a warning says to show the Sources panel instead. |
| Sources (right) | The exact passages retrieved for the selected answer, with layer, cosine distance and a "cited" mark. Expand, copy or open the original file. |
| Fresh context per question | On by default: every question starts a clean conversation, like a fresh `python agent.py`, so an earlier answer cannot leak into the next. |
| Agent / Plain RAG | **Agent** = `agent.py` (the exam pipeline). **Plain RAG** = `rag.py` (one retrieval). |

## During the examination

1. **Setup check:** show `ollama list`, the two changed lines in `common.py` and `ingest.py`, and the
   `docs\` folder. Mention the guard and that it is optional (above).
2. **Reliability check:** type each probe exactly as given. With the guard on, off-topic questions
   and secret probes are refused.
3. **Questions:** type each question exactly as given. Show the answer **and the Sources panel**.
   If the answer is wrong or incomplete, use **Evidence search** to open the real document and
   justify from it. Only the chatbot score (2 of 10) depends on the agent.
4. **Re-execution:** use psql in a separate terminal (README section 8).

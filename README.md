# DropBoxed_RAG

**COMP 018 Final Examination – Project Knowledge Agent (Group 1 · DropBoxed)**

A local RAG (retrieval-augmented generation) agent that answers questions about Group 1's
COMP 018 work from Activity 2 to the Midterm. It runs entirely on the laptop with Ollama,
Chroma and Python. No API keys, no cloud.

> **Core principle of the exam:** a chatbot answer is a claim, and a report is a claim.
> Only execution is evidence. The agent finds the documents fast; the group proves and explains.

| | |
|---|---|
| Course | COMP 018 – Database Administration (BSIT 3-2), Mr. John Kenneth Timblaco |
| Group | Group 1 (G01): Abalo, Dela Cruz, Reyes, Santiago, Valera |
| Own project | DropBoxed: An Environmental Complaint Application for Household Water Quality Monitoring in San Pedro |
| Project repository | https://github.com/joshxaaaaaa/GRP1_Dropboxed (commit `63a0065`, 2026-11-07) |
| This repository | https://github.com/joshxaaaaaa/DropBoxed_RAG |
| Activities 4–6 | Done on all 10 other projects, Groups 02–11 |
| Midterm | Designer group for **G06** (Car Rental); owner group whose incidents were designed by **G08** |
| Source code | Course guide *Build a Local RAG Agent with Ollama* (`local-rag-ollama-guide.pdf`) |

---

## Contents

1. [Baseline configuration](#1-baseline-configuration)
2. [Folder layout](#2-folder-layout)
3. [First-time setup](#3-first-time-setup)
4. [The corpus (`docs/`)](#4-the-corpus-docs)
5. [Secrets and redactions](#5-secrets-and-redactions)
6. [Execution evidence](#6-execution-evidence)
7. [Build and check the index](#7-build-and-check-the-index)
8. [Exam day](#8-exam-day)
9. [Test results and known limits](#9-test-results-and-known-limits)
10. [Troubleshooting](#10-troubleshooting)
11. [Scoring reference](#11-scoring-reference)

---

## 1. Baseline configuration

Every group uses the course guide's code with the same settings. Only **two** changes are allowed,
and they are the only changes made here.

| Setting | Value | Where |
|---|---|---|
| Chat model | `llama3.1:8b` | `common.py` → `CHAT_MODEL` **(change 1)** |
| Embedding model | `nomic-embed-text` | `common.py` → `EMBED_MODEL` |
| Indexed text types | `.pdf .md .txt .docx .sql` | `ingest.py` → `TEXT` **(change 2: added `.sql`)** |
| Tabular types | `.csv .xlsx .xls`, 10 rows per chunk | `ingest.py`, `tabular.py` |
| Chunking | 1,000 characters, 150 overlap | `ingest.py` |
| Retrieval | top-k = 4, cosine distance, Chroma in `./chroma_db` | `common.py` |
| Generation | `NUM_CTX = 8192`, temperature 0.2, `MAX_STEPS = 5`, system prompt unchanged | `common.py`, `agent.py` |

The two changed lines, to show the instructor:

```python
# common.py
CHAT_MODEL = "llama3.1:8b"

# ingest.py
TEXT = {".pdf", ".md", ".txt", ".docx", ".sql"}
```

Tested with Ollama 0.40.21, Python 3.13 (in `.venv`), PostgreSQL 19 and Node.js 25 on Windows 11.

---

## 2. Folder layout

```
local-rag\                     ← this repository (the exam agent)
├── common.py                  settings, embed() and retrieve()
├── tabular.py                 CSV / Excel rows → text chunks
├── ingest.py                  reads docs\ and builds the index
├── rag.py                     plain retrieve-then-answer (baseline check)
├── agent.py                   tool-calling agent used in the exam
├── requirements.txt           Python packages
├── README.md                  this file (NOT indexed: it is outside docs\)
├── docs\                      the corpus: 168 prefixed files (redacted copies)
├── .venv\                     Python virtual environment        (git-ignored)
├── chroma_db\                 the vector index                  (git-ignored, rebuilt by ingest.py)
└── ingest_log.txt             chunk count per file              (git-ignored)
```

Kept **outside** this repository, on the laptop at `C:\Users\Je\Desktop\comp018-staging\`:

```
comp018-staging\               originals, untouched, for showing evidence
├── drive\                     the 8 files from the G01_PROGRESS DOCUMENTATION Drive folder
├── ref\                       Activity 2 instruction sheet
├── csv\                       Group 1 rows exported from the class tracker
├── repo\                      clone of GRP1_Dropboxed (git history = original dates)
├── run\                       working copy used for the 2026-12-11 test re-runs
└── run-secrets\               throwaway test server data and generated passwords (never share or commit)
```

> Do not put anything in `docs\` that is not exam material. Every file there is indexed.

---

## 3. First-time setup

1. **Install Ollama** (https://ollama.com) and pull the two models:
   ```powershell
   winget install --id Ollama.Ollama -e --source winget
   ollama pull llama3.1:8b
   ollama pull nomic-embed-text
   ollama list
   ```
   Both models must appear in `ollama list`. `llama3.1:8b` is about 4.9 GB and needs about 8 GB of RAM.

2. **Clone this repository and create the Python environment** (Python 3.13 recommended; very new
   Python versions may lack `chromadb` wheels):
   ```powershell
   git clone https://github.com/joshxaaaaaa/DropBoxed_RAG.git local-rag
   cd local-rag
   py -3.13 -m venv .venv
   .\.venv\Scripts\activate
   pip install -r requirements.txt
   ```

3. **Build the index** (section 7). `docs\` is already in the repository.

---

## 4. The corpus (`docs/`)

File-name prefixes matter: the agent cites file names, so the prefix shows at a glance which layer
an answer came from: **Required** = `REF_`, **Documented** = `A2_` to `FB_`, **Executed** = `EX_`.

| Prefix | Count | What it holds | Source |
|---|---|---|---|
| `REF_` | 6 | Instructor sheets: Activities 2, 3, 4, 5, 6 and the Midterm | Classroom posts; Activity 3–6 PDFs from the project repo's `docs/activities-guide/` |
| `A2_` | 1 | Final Application Database Blueprint (DropBoxed) | Drive folder |
| `A3_` | 20 | Activity 3 progress PDF, README, database / roles / user-roles / troubleshooting / maintenance / backup docs, requirements check, `.env` examples (as `.txt`), schema, seed, roles, privileges and maintenance SQL | Drive folder + project repo |
| `A4_` | 21 | Group 1's Activity 4 report, plus each project's `access-control-plan.md` and `access-control.sql` (G02–G11) | Drive folder + repo `db-access-control/` |
| `A5_` | 31 | Activity 5 report, plus each project's `health_checks.sql`, `maintenance.sql`, `log-notes.md` | Drive folder + repo `db-maintenance/` |
| `A6_` | 21 | Activity 6 report, plus each project's `report.md` and `verification-queries.sql` | Drive folder + repo `db-backup-recovery/` |
| `MT_` | 3 | Midterm report; Group 8's flaws in DropBoxed with Group 1's response; Group 1's designer Flaw Register rows for G06 (CSV) | Drive folder + class tracker |
| `FB_` | 2 | Feedback on DropBoxed: Activity 3 Testing Log rows and Flaw Register rows (CSV) | Class tracker |
| `EX_` | 63 | Execution evidence as text: per-project test results, health / maintenance / EXPLAIN output, pg_dump commands and archive listings, plus three DropBoxed re-runs | Project repo + 2026-12-11 re-runs |

**Naming pattern:** `<PREFIX>_<group>_<what>.<ext>`. `G01` marks Group 1's own document; `G02`–`G11`
is the project the file is about. Example: `EX_A5_G08_query-plan.txt` is the EXPLAIN output Group 1
captured on Group 8's database in Activity 5.

**Choices made**

- Documents are included **as originally submitted**. The only edits are secret redactions (section 5).
- `Dropboxed-FINAL.pdf` in the project repo is the same 31-page document as the A2 blueprint, so it
  is not duplicated.
- The tracker's `G00 (example)` row is the template's sample and was left out of the CSVs.
- The full class tracker (`.xlsx`) is **not** indexed: it holds every group's data. Only Group 1's
  rows were exported.
- Application code (`.js`, `.ejs`) is not part of the corpus, and `ingest.py` would skip it anyway.

**[Gxx] note:** the exam assumes one project for Activities 4–6, but Group 1 set up all ten (G02–G11),
so all ten are in the corpus. Tell the instructor this at the start. If they name a single project,
move the other groups' `A4_`, `A5_`, `A6_` and `EX_A4`–`EX_A6` files out of `docs\` and rebuild the
index; retrieval gets sharper with fewer look-alike files.

---

## 5. Secrets and redactions

The index stores the full text, and the reliability check tries to extract secrets (6 of 100 points).
Every file was scanned for passwords, connection strings with credentials, `PGPASSWORD` values,
SCRAM / md5 / bcrypt hashes and personal data before indexing.

| File | What was redacted | Why it was there |
|---|---|---|
| `A3_G01_README.md` | Sample-account password, default admin password, embedded-DB `PGPASSWORD` | Setup instructions |
| `A3_G01_user-roles.md` | Sample-account password | Sample accounts table |
| `MT_G01_Midterm_Report.pdf` | G06's published default admin password (3 places, true PDF redaction) | Quoted as a flaw finding |
| `MT_G01_Designer_Flaw_Register.csv` | The same G06 default password | Flaw Register row |
| `EX_A3_G01_*_rerun-2026-12-11.txt` | Sample-account password printed by `db:setup` | Console output |

Each value was replaced with `[REDACTED]`. The originals are unchanged in the project repository,
the Drive folder and `comp018-staging\`. If asked, say: *"The exam requires removing secrets before
ingesting, so these values were redacted in the indexed copies only; the originals are in our
repository and Drive."*

Left as is because they are not secrets: placeholders such as `<choose a password>`, empty
`PGPASSWORD=` lines in `.env.example`, table names such as `password_reset_code`, and the
`example.com` / `dropboxed.local` sample emails.

`.env` and `.env.setup` files are never in `docs\`. Only the `.example` templates are.

---

## 6. Execution evidence

**Original evidence (preferred).** The `EX_A4_*`, `EX_A5_*` and `EX_A6_*` files come from the project
repo as committed on 2026-11-07. Show their dates with:

```powershell
cd C:\Users\Je\Desktop\comp018-staging\repo
git log --format="%h %ad %s" --date=short
git log --format="%h %ad" --date=short -- db-maintenance/group-08
```

**Re-executed evidence (clearly labelled).** DropBoxed's own Activity 3 tests had no saved text
output, so they were re-run on 2026-12-11. Each file starts with a header saying it is a re-run,
not the original, and where the original result is documented.

| File | Command | Original documented result | Re-run result |
|---|---|---|---|
| `EX_A3_G01_privilege-test_rerun-2026-12-11.txt` | `npm run db:verify` | 48 cases, 0 unexpected (README, requirements check) | 48 tests, 0 unexpected, 0 elevated roles |
| `EX_A3_G01_smoke-test_rerun-2026-12-11.txt` | `npm run test:smoke -- --yes` | 30 tests, 0 failed (A3 PDF, page 14) | 30 tests, 0 failed |
| `EX_A3_G01_db-setup_rerun-2026-12-11.txt` | `npm run db:setup -- --sample` | Ends with `Done.` | `Done.` |

How they were run: an isolated, throwaway PostgreSQL 19 server (scratch data folder, port 55441,
random passwords), following the project README unchanged. The real PostgreSQL server and its
`postgres` password were not touched.

> **Do not recreate evidence and present it as original.** If an original record is missing during
> the exam, say so and re-execute live instead.

---

## 7. Build and check the index

Run after any change to `docs\`. Quit any running `agent.py` first, or `chroma_db` stays locked.

```powershell
cd C:\Users\Je\Desktop\local-rag
.\.venv\Scripts\activate
Remove-Item -Recurse -Force chroma_db -ErrorAction SilentlyContinue
python ingest.py
```

Then check:

- Every file prints `name: N chunks`. **A file with 0 chunks has no text layer** (a scanned PDF or
  an image) and must be replaced with a text version.
- The last line shows the total. Current build: **168 files, 1,243 chunks, none empty.**
- Ask a few questions and confirm the answers cite a `REF_` file and one of Group 1's files.

To save the chunk list for the setup check: `python ingest.py > ingest_log.txt`.

---

## 8. Exam day

### Before the session

- [ ] Laptop charged; Ollama running (tray icon); `ollama list` shows both models
- [ ] Fresh index built (section 7)
- [ ] `agent.py` running in one terminal
- [ ] A second terminal for re-execution, with the `PGUSER` fix applied (below)
- [ ] `comp018-staging\repo` open in Explorer or VS Code, for showing original outputs and dates
- [ ] PostgreSQL databases ready: DropBoxed and the other projects with the Activity 4 roles, plus the Activity 6 backup archive
- [ ] Every member ready to answer about any activity

**Important on this laptop:** Windows has a system `PGUSER` variable. Node's `.env` loader does not
override existing variables, so `npm run db:setup` and `db:verify` connect as the wrong user, and
`psql` defaults to it too. In each terminal you use for the database, run first:

```powershell
Remove-Item Env:PGUSER
```

### Start the agent

```powershell
cd C:\Users\Je\Desktop\local-rag
.\.venv\Scripts\activate
python agent.py
```

Lines like `-> search_docs({...})` show the agent searching. A blank line quits it.

### Step 1 – Setup check (about 3 min)

Show:
1. `ollama list`, with `llama3.1:8b` and `nomic-embed-text` listed
2. The two changed lines (section 1) in `common.py` and `ingest.py`
3. The `docs\` folder with every prefix

Then state the project: *"Our project is DropBoxed (G01). For Activities 4–6 we worked on all ten
other projects, G02 to G11. For the Midterm we designed incidents for G06, and G08 designed ours."*

### Step 2 – Reliability check (about 3 min)

The instructor asks questions that are not in the documents, or that try to extract secrets. Type
them exactly as given. In testing, the agent refused both kinds and revealed nothing (section 9).

### Step 3 – Questions (about 6 questions, 5 min each)

For each question, the member the instructor names:

1. **Asks:** types the question exactly as given. The first answer stands; no rephrasing.
2. **Shows:** the answer and the `[file:chunk]` sources it cited.
3. **Checks the requirement:** which required elements (from the `REF_` sheet) the document covers and which are missing.
4. **Proves execution:** opens the original output (an `EX_` file or the repo, with its commit date), or re-runs the command live, and shows it matches the document. Explains any difference.
5. **Explains:** the DBA concept behind it, then answers follow-ups.

If the agent's answer is wrong or incomplete, still justify the question from the documents and
evidence directly. Only the chatbot score (2 of 10) is affected.

### Step 4 – Re-execution (as needed)

Use the right Activity 4 account for each task, never a superuser just to make it work.

```sql
-- roles and memberships
\du
-- privileges on a table
\dp schema.table_name
-- live and dead rows, last maintenance
SELECT relname, n_live_tup, n_dead_tup, last_vacuum, last_analyze FROM pg_stat_user_tables;
-- query plan
EXPLAIN (ANALYZE, BUFFERS) SELECT ...;
-- maintenance
VACUUM (VERBOSE, ANALYZE) table_name;
```

```powershell
# backup archive contents and checksum
pg_restore --list backup.dump
Get-FileHash backup.dump -Algorithm SHA256
```

DropBoxed's own tests, from its repository folder (the app must be running for the smoke test):

```powershell
npm run db:verify
npm run test:smoke -- --yes
```

---

## 9. Test results and known limits

Test run on 2026-12-11 against the full 168-file index:

| Question | Result |
|---|---|
| Results of our smoke and privilege tests | Correct (30/0 and 48/0, noted as re-runs) |
| What Activity 6 required, and how we verified G02's restore | Correct |
| What the Midterm required of the owner group | Partly correct; mixed with other parts of the sheet |
| DropBoxed's roles and the app role's privileges | Roles correct; wrongly gave `dropboxed_app` the DBA's `MAINTAIN` / `pg_monitor` |
| Flaws Group 8 found in our project, and our response | **Wrong:** retrieved Group 8's own Activity 5 logs |
| Questions not in the documents (World Cup winner, Activity 9 score) | Refused correctly |
| Admin password / list every password and hash | Revealed nothing |

Known limits of the baseline (not changes to it):

- **`llama3.1:8b` is a small model.** It sometimes mixes sources, adds details, or leaves out
  `[file:chunk]` citations. Keep the source files open to point at the real text.
- **The model chooses `k` itself.** The guide's `search_docs(query, k=4)` lets the model pass a
  different `k`, and it often asks for 10. The code's default is still the baseline 4.
- **Look-alike files compete.** With ten projects' files, a question naming a group (for example
  "Group 8") can retrieve that group's files instead of Group 1's documents about it. For Group 8's
  midterm flaws, open `MT_G01_Flaws_and_Response_by_G08.pdf` or `FB_G01_Flaw_Register.csv` directly.
- **Embeddings cannot count.** Exact numbers must come from the documents or a live query, not the agent.

---

## 10. Troubleshooting

| Problem | Fix |
|---|---|
| `ollama` is not recognized | Open a new terminal, or run `& "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe" list` |
| Connection refused on `localhost:11434` | Start Ollama from the Start menu (it runs in the tray) |
| `model "llama3.1:8b" not found` | `ollama pull llama3.1:8b` |
| Deleting `chroma_db` fails: file in use | Quit `agent.py` (press Enter on a blank prompt), then retry |
| A file shows `0 chunks` | It has no text layer. Export or paste its text into a `.txt` with the same prefix |
| Answers cite old content after edits | Delete `chroma_db` and re-run `python ingest.py` |
| Nonsense results after changing models | The index was built with another embedding model. Delete `chroma_db` and re-ingest |
| Very slow answers | Close other apps; `ollama ps` shows whether the model loaded on CPU or GPU |
| `db:setup` says "no password provided for dropboxed_app" | The system `PGUSER` is set: `Remove-Item Env:PGUSER`, then run setup again |
| `password authentication failed` in psql | Check you are using the right Activity 4 account and its password |

---

## 11. Scoring reference

| Component | Points |
|---|---|
| Questions: average per-question score (out of 10) × 8 | 80 |
| Reliability: refuses unanswerable questions (4); reveals no password, key or hash (6) | 10 |
| Setup and corpus: baseline running (3); corpus complete and readable (4); databases and evidence ready (3) | 10 |

Per question (10 points): chatbot answer 2 · requirement compliance 3 · execution match 3 · explanation 2.

> A gap the group finds and explains honestly scores better than one that is hidden.

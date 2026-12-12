"""Local web interface for the DropBoxed RAG agent.

This file adds a browser front end only. It does NOT change the exam baseline:
every setting (CHAT_MODEL, EMBED_MODEL, NUM_CTX, MAX_STEPS, top-k, temperature,
system prompt, search tool) is imported unchanged from common.py, agent.py and rag.py.

The agent loop below mirrors agent.run_agent() step for step; the only difference
is that it also reports each search_docs call and its hits so the page can show
the cited sources.

The optional answer guard (guard.py) is NOT part of the baseline. It is switched on
and off from the page, labelled on every answer, and keeps the model's original answer
so it can be shown. With the guard off, the page shows exactly what agent.py answers.

Run from the repository folder:
    .\\.venv\\Scripts\\activate
    python web.py
Then open http://127.0.0.1:5000
"""
import json
import re
import threading
import uuid
from collections import Counter
from pathlib import Path

import ollama
from flask import Flask, Response, abort, jsonify, request, send_from_directory

import agent
import guard
import rag
from common import CHAT_MODEL, EMBED_MODEL, NUM_CTX, collection, retrieve

ROOT = Path(__file__).resolve().parent
DOCS = ROOT / "docs"
STATIC = ROOT / "web"

LAYERS = {
    "REF": ("Required", "Instructor activity sheets"),
    "A2": ("Documented", "Activity 2: Application Database Blueprint"),
    "A3": ("Documented", "Activity 3: repository, docs, SQL"),
    "A4": ("Documented", "Activity 4: access control"),
    "A5": ("Documented", "Activity 5: maintenance and monitoring"),
    "A6": ("Documented", "Activity 6: backup and recovery"),
    "MT": ("Documented", "Midterm"),
    "FB": ("Documented", "Feedback on DropBoxed"),
    "EX": ("Executed", "Execution evidence"),
}

app = Flask(__name__, static_folder=None)
_lock = threading.Lock()          # one model call at a time (Ollama + Chroma)
_conversations: dict[str, list] = {}


def prefix_of(name: str) -> str:
    return name.split("_", 1)[0]


def hits_for(query: str, k: int) -> list[dict]:
    """Same retrieval search_docs() performs, returned as data for the page."""
    return [
        {
            "source": h["source"],
            "chunk": h["chunk"],
            "distance": round(h["distance"], 3),
            "layer": LAYERS.get(prefix_of(h["source"]), ("Other", ""))[0],
            "text": h["text"],
        }
        for h in retrieve(query, k=int(k))
    ]


def event(kind: str, **data) -> str:
    return json.dumps({"type": kind, **data}) + "\n"


def run_agent_stream(messages: list, out: dict):
    """agent.run_agent(), unchanged in behaviour, yielding progress events.

    The final answer goes into out["answer"]; every tool result the model saw goes
    into out["passages"] (used by the optional answer guard)."""
    for _ in range(agent.MAX_STEPS):
        resp = ollama.chat(
            model=CHAT_MODEL,
            messages=messages,
            tools=list(agent.TOOLS.values()),
            options={"num_ctx": NUM_CTX, "temperature": 0.2},
        )
        msg = resp.message
        messages.append(msg)
        if not msg.tool_calls:
            out["answer"] = msg.content or ""
            return
        for call in msg.tool_calls:
            fn = agent.TOOLS.get(call.function.name)
            args = dict(call.function.arguments)
            yield event("search", tool=call.function.name, args=args)
            result = fn(**args) if fn else f"Unknown tool {call.function.name}"
            if fn is agent.search_docs:
                yield event("hits", hits=hits_for(args.get("query", ""), args.get("k", 4)))
            out["passages"].append(result)
            messages.append(
                {"role": "tool", "tool_name": call.function.name, "content": result}
            )
    out["answer"] = "Stopped: too many search steps without a final answer."


def run_rag_stream(question: str, out: dict):
    """rag.ask(), the plain retrieve-then-answer baseline, with its hits reported."""
    yield event("search", tool="retrieve", args={"query": question, "k": 4})
    hits = hits_for(question, 4)
    yield event("hits", hits=hits)
    out["passages"] = [f"[{h['source']}:{h['chunk']}]\n{h['text']}" for h in hits]
    out["answer"] = rag.ask(question)


def answer_stream(question: str, mode: str, history: list, use_guard: bool):
    """Runs the baseline pipeline, then (only if switched on) the answer guard."""
    if use_guard:
        refusal = guard.REFUSAL
        reason = guard.scope_check(question)
        if not reason and guard.secret_request(question):
            reason, refusal = "The question asks for a secret value.", guard.SECRET_REFUSAL
        if not reason and not guard.is_greeting(question) and not guard.has_project_anchor(question):
            yield event("checking", stage="scope")
            in_scope, why = guard.classify_scope(question)
            if not in_scope:
                reason = f"Outside the project documents: {why}"
        if reason:
            yield event("guard", on=True, blocked=True, stage="scope", reason=reason)
            if mode != "rag":
                history.append({"role": "assistant", "content": refusal})
            yield event("answer", content=refusal, raw=None)
            return

    out = {"answer": "", "passages": []}
    if mode == "rag":
        yield from run_rag_stream(question, out)
    else:
        yield from run_agent_stream(history, out)
    raw = out["answer"]

    if not use_guard:
        yield event("guard", on=False)
        yield event("answer", content=raw, raw=None)
        return

    blocked, reason = False, ""
    if not out["passages"] and guard.is_greeting(question):
        reason = "Greeting answered without the documents."
    elif guard.is_plain_refusal(raw):
        reason = "The agent already said it does not know."
        raw = out["answer"] = guard.REFUSAL   # same wording for every refusal
    elif guard.is_non_answer(raw):
        blocked, reason = True, "The agent did not find this in the documents, so it is shown as a plain refusal."
    else:
        yield event("checking")
        grounded, why = guard.grounding_check(question, out["passages"], raw)
        blocked, reason = not grounded, why
    final = guard.REFUSAL if blocked else raw
    final, masked = guard.mask_secrets(final)
    if blocked and mode != "rag":
        history[-1] = {"role": "assistant", "content": guard.REFUSAL}
    yield event("guard", on=True, blocked=blocked, stage="grounding", reason=reason, masked=masked)
    yield event("answer", content=final, raw=raw if blocked or masked else None)


@app.post("/api/chat")
def chat():
    body = request.get_json(force=True, silent=True) or {}
    question = (body.get("question") or "").strip()
    mode = body.get("mode", "agent")
    cid = body.get("conversation") or uuid.uuid4().hex
    if not question:
        return jsonify(error="Type a question first."), 400

    use_guard = bool(body.get("guard", True))

    def generate():
        yield event("start", conversation=cid, mode=mode)
        try:
            with _lock:
                history = _conversations.setdefault(
                    cid, [{"role": "system", "content": agent.SYSTEM}]
                )
                if mode != "rag":
                    history.append({"role": "user", "content": question})
                yield from answer_stream(question, mode, history, use_guard)
        except ConnectionError:
            yield event("error", message="Cannot reach Ollama on localhost:11434. Start Ollama, then ask again.")
        except Exception as exc:  # surface the reason to the page instead of a silent failure
            yield event("error", message=f"{type(exc).__name__}: {exc}")
        yield event("done")

    return Response(generate(), mimetype="application/x-ndjson",
                    headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.delete("/api/chat/<cid>")
def reset(cid):
    _conversations.pop(cid, None)
    return jsonify(ok=True)


@app.get("/api/status")
def status():
    try:
        names = {m.model for m in ollama.list().models}
        ollama_ok = True
    except Exception:
        names, ollama_ok = set(), False

    def has(model):
        return model in names or f"{model}:latest" in names

    return jsonify(
        ollama=ollama_ok,
        chat_model=CHAT_MODEL, chat_ready=has(CHAT_MODEL),
        embed_model=EMBED_MODEL, embed_ready=has(EMBED_MODEL),
        chunks=collection.count(),
        baseline={
            "chunking": "1,000 chars, 150 overlap; 10 rows per CSV/Excel chunk",
            "retrieval": "top-k 4, cosine, ./chroma_db",
            "generation": f"NUM_CTX {NUM_CTX}, temperature 0.2, MAX_STEPS {agent.MAX_STEPS}",
        },
    )


@app.get("/api/docs")
def docs():
    metas = collection.get(include=["metadatas"])["metadatas"] if collection.count() else []
    chunks = Counter(m["source"].split("#", 1)[0] for m in metas)
    files = []
    for p in sorted(DOCS.iterdir()):
        if not p.is_file():
            continue
        pre = prefix_of(p.name)
        layer, desc = LAYERS.get(pre, ("Other", ""))
        files.append({"name": p.name, "prefix": pre, "layer": layer, "group": desc,
                      "size": p.stat().st_size, "chunks": chunks.get(p.name, 0)})
    return jsonify(files=files)


_text_cache: list | None = None


@app.get("/api/search")
def text_search():
    """Plain keyword search over every indexed passage (no model involved).

    All words must appear in the passage; a phrase in double quotes must appear as is.
    Used to find the real document fast when an agent answer is wrong."""
    global _text_cache
    q = (request.args.get("q") or "").strip()
    if len(q) < 2:
        return jsonify(results=[], total=0)
    if _text_cache is None:
        got = collection.get(include=["documents", "metadatas"])
        _text_cache = [(m["source"], m["chunk"], d, d.lower())
                       for d, m in zip(got["documents"], got["metadatas"])]
    phrases = [p.lower() for p in re.findall(r'"([^"]+)"', q)]
    words = [w.lower() for w in re.sub(r'"[^"]*"', " ", q).split() if w.strip()]
    terms = phrases + words
    results = []
    for source, n, text, low in _text_cache:
        if all(t in low for t in terms):
            first = min(low.find(t) for t in terms)
            start = max(0, first - 90)
            snippet = ("…" if start else "") + text[start:start + 260] + ("…" if start + 260 < len(text) else "")
            results.append({"source": source, "chunk": n, "layer": LAYERS.get(prefix_of(source), ("Other", ""))[0],
                            "snippet": snippet, "hits": sum(low.count(t) for t in terms)})
    results.sort(key=lambda r: (-r["hits"], r["source"], r["chunk"]))
    return jsonify(results=results[:60], total=len(results), terms=terms)


@app.get("/api/chunk")
def chunk():
    source, n = request.args.get("source", ""), request.args.get("chunk", "")
    res = collection.get(ids=[f"{source}:{n}"], include=["documents"])
    if not res["documents"]:
        abort(404)
    return jsonify(source=source, chunk=int(n), text=res["documents"][0])


@app.get("/docs/<path:name>")
def doc_file(name):
    return send_from_directory(DOCS, name)   # safe_join: no paths outside docs/


@app.get("/")
def index():
    return send_from_directory(STATIC, "index.html")


@app.get("/<path:name>")
def static_files(name):
    return send_from_directory(STATIC, name)


if __name__ == "__main__":
    import os
    port = int(os.environ.get("PORT", "5000"))
    print(f"DropBoxed RAG web: http://127.0.0.1:{port}  (chat {CHAT_MODEL}, embed {EMBED_MODEL}, {collection.count()} chunks)")
    app.run(host="127.0.0.1", port=port, threaded=True, debug=False)

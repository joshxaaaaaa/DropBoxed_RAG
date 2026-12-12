/* DropBoxed Knowledge Agent - front end (no build step, no external libraries) */
(() => {
  "use strict";

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const LAYER = {
    REF: { key: "ref", name: "Required" },
    EX: { key: "ex", name: "Executed" },
  };
  const layerOf = (name) => LAYER[String(name).split("_")[0]] || { key: "doc", name: "Documented" };
  const fileOf = (source) => String(source).split("#")[0];

  const ICON = {
    search: '<svg viewBox="0 0 24 24" class="icon"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    check: '<svg viewBox="0 0 24 24" class="icon"><path d="M5 12.5 10 17 19 7"/></svg>',
    x: '<svg viewBox="0 0 24 24" class="icon"><path d="M7 7l10 10M17 7 7 17"/></svg>',
    copy: '<svg viewBox="0 0 24 24" class="icon"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>',
    chev: '<svg viewBox="0 0 24 24" class="icon icon-sm chev"><path d="m9 6 6 6-6 6"/></svg>',
    drop: '<svg viewBox="0 0 32 32" width="14" height="14"><path d="M16 4.5c-4.3 5.4-7.6 9.7-7.6 13.5a7.6 7.6 0 0 0 15.2 0c0-3.8-3.3-8.1-7.6-13.5z" fill="currentColor"/></svg>',
  };

  const state = {
    conversation: null,
    mode: "agent",
    busy: false,
    answers: [],     // { el, question, searches: [{args, hits}], content, cited }
    selected: -1,
    files: [],
    layerFilter: "",
    guard: localStorage.getItem("guard") !== "off",
    fresh: localStorage.getItem("fresh") !== "off",
  };

  /* --------------------------------------------------------------- toast */
  let toastTimer;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
  }

  /* --------------------------------------------------------------- status */
  let statusData = null;
  async function loadStatus() {
    try {
      const s = await (await fetch("/api/status")).json();
      statusData = s;
      const set = (id, ok, label) => {
        const el = $(id);
        el.classList.toggle("ok", ok);
        el.classList.toggle("bad", !ok);
        if (label) el.querySelector("span").textContent = label;
        el.title = ok ? "Ready" : "Not available";
      };
      set("#st-ollama", s.ollama);
      set("#st-chat", s.chat_ready, s.chat_model);
      set("#st-embed", s.embed_ready, s.embed_model);
      $("#st-chunks").textContent = `${s.chunks.toLocaleString()} chunks`;
      $("#st-chunks").title = "Chunks in ./chroma_db";
    } catch {
      $("#st-ollama").classList.add("bad");
    }
  }

  /* --------------------------------------------------------------- corpus */
  const GROUP_DESC = {
    REF: "Activity sheets (Required)", A2: "Database Blueprint", A3: "Repository, docs, SQL",
    A4: "Access control", A5: "Maintenance & monitoring", A6: "Backup & recovery",
    MT: "Midterm", FB: "Feedback on DropBoxed", EX: "Execution evidence",
  };
  const ORDER = ["REF", "A2", "A3", "A4", "A5", "A6", "MT", "FB", "EX"];

  async function loadDocs() {
    try {
      const { files } = await (await fetch("/api/docs")).json();
      state.files = files;
      $("#corpus-count").textContent = `· ${files.length} files`;
      renderCorpus();
    } catch {
      $("#corpus-list").innerHTML = '<p class="err">Could not load the docs/ folder.</p>';
    }
  }

  function renderCorpus() {
    const q = $("#corpus-filter").value.trim().toLowerCase();
    const list = $("#corpus-list");
    const files = state.files.filter((f) =>
      (!state.layerFilter || f.layer === state.layerFilter) && (!q || f.name.toLowerCase().includes(q)));
    if (!files.length) {
      list.innerHTML = '<p class="no-match muted small">No file names match. Text matches, if any, are listed below.</p>';
      return;
    }
    const groups = {};
    files.forEach((f) => (groups[f.prefix] ||= []).push(f));
    const keys = Object.keys(groups).sort((a, b) => (ORDER.indexOf(a) + 99) % 99 - (ORDER.indexOf(b) + 99) % 99);
    const open = !!q || !!state.layerFilter;
    list.innerHTML = keys.map((k) => {
      const lk = layerOf(k + "_").key;
      return `<details class="group"${open || k === "REF" ? " open" : ""}>
        <summary>${ICON.chev}<span class="tag tag-${lk}">${esc(k)}_</span>
          <span class="gdesc">${esc(GROUP_DESC[k] || "")}</span><span class="gcount">${groups[k].length}</span></summary>
        ${groups[k].map((f) => `<button class="file" type="button" data-file="${esc(f.name)}" title="${esc(f.name)}">
          <span class="fname">${esc(f.name)}</span>
          <span class="fchunks${f.chunks ? "" : " zero"}">${f.chunks ? f.chunks + " ch" : "0 chunks"}</span></button>`).join("")}
      </details>`;
    }).join("");
  }

  /* --------------------------------------------------------------- markdown */
  const CITE_PART = /^\s*([^\s\[\]:,;][^\[\]:,;]*?\.(?:pdf|md|txt|docx|sql|csv|xlsx|xls)(?:#[^\]:,;]+)?)\s*:\s*(\d+)\s*$/i;

  function citeHtml(src, n) {
    return `<button type="button" class="cite ${layerOf(src).key}" data-src="${esc(src)}" data-chunk="${n}" title="Show passage ${esc(src)}:${n}">${esc(src)}:${n}</button>`;
  }

  // Turns [file:chunk] and [a:1, b:2] into chips; collects the cited sources.
  function linkCitations(html, cited) {
    return html.replace(/\[([^\[\]]{3,400})\]/g, (whole, inner) => {
      const parts = inner.split(/[,;]|\s+and\s+/);
      const parsed = parts.map((p) => p.match(CITE_PART));
      if (!parsed.every(Boolean)) return whole;
      return parsed.map((m) => { cited.push({ source: m[1].trim(), chunk: +m[2] }); return citeHtml(m[1].trim(), m[2]); }).join("");
    });
  }

  function inline(s) {
    return s
      .replace(/`([^`]+)`/g, (_, c) => `<code>${c}</code>`)
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
  }

  function renderMarkdown(text, cited) {
    const blocks = [];
    let src = esc(text || "").replace(/```[\w-]*\n?([\s\S]*?)```/g, (_, code) => {
      blocks.push(`<pre><code>${code.replace(/\n$/, "")}</code></pre>`);
      return `\u0000${blocks.length - 1}\u0000`;
    });
    const out = [];
    let list = null;
    const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
    let para = [];
    const flush = () => { if (para.length) { out.push(`<p>${inline(para.join("<br>"))}</p>`); para = []; } };
    for (const raw of src.split("\n")) {
      const line = raw.trimEnd();
      let m;
      if (/^\u0000\d+\u0000$/.test(line.trim())) { flush(); closeList(); out.push(line.trim()); continue; }
      if (!line.trim()) { flush(); closeList(); continue; }
      if ((m = line.match(/^#{1,4}\s+(.*)/))) { flush(); closeList(); out.push(`<h4>${inline(m[1])}</h4>`); continue; }
      if ((m = line.match(/^\s*[-*•+]\s+(.*)/))) {
        flush(); if (list !== "ul") { closeList(); out.push("<ul>"); list = "ul"; }
        out.push(`<li>${inline(m[1])}</li>`); continue;
      }
      if ((m = line.match(/^\s*\d+[.)]\s+(.*)/))) {
        flush(); if (list !== "ol") { closeList(); out.push("<ol>"); list = "ol"; }
        out.push(`<li>${inline(m[1])}</li>`); continue;
      }
      if (list && /^\s{2,}\S/.test(raw)) { out[out.length - 1] = out[out.length - 1].replace(/<\/li>$/, ` ${inline(line.trim())}</li>`); continue; }
      closeList(); para.push(line);
    }
    flush(); closeList();
    const html = out.join("\n").replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[+i]);
    return linkCitations(html, cited);
  }

  /* --------------------------------------------------------------- chat */
  function addQuestion(q) {
    $("#empty")?.remove();
    const el = document.createElement("div");
    el.className = "msg msg-q";
    el.innerHTML = `<div class="bubble-q">${esc(q)}</div>`;
    $("#thread").appendChild(el);
  }

  function addAnswerCard(question) {
    const idx = state.answers.length;
    const el = document.createElement("article");
    el.className = "msg";
    el.innerHTML = `<div class="card-a" data-idx="${idx}" tabindex="0" aria-label="Answer ${idx + 1}">
      <div class="a-head"><span class="who">${ICON.drop} ${state.mode === "rag" ? "Plain RAG" : "Agent"}</span>
        <span class="meta" data-meta>Thinking…</span>
        <span class="a-tools"></span></div>
      <div class="steps" data-steps></div>
      <div class="a-body" data-body><div class="typing" aria-label="Waiting for answer"><span></span><span></span><span></span></div></div>
    </div>`;
    $("#thread").appendChild(el);
    const ans = { el, question, searches: [], content: "", cited: [], started: performance.now() };
    state.answers.push(ans);
    selectAnswer(idx);
    return ans;
  }

  function addStep(ans, args) {
    const step = document.createElement("div");
    step.className = "step";
    const k = args.k != null ? ` · k=${esc(args.k)}` : "";
    step.innerHTML = `<span class="dot">${ICON.search}</span><span>Searched <code>${esc(args.query || "")}</code>${k}</span>`;
    $("[data-steps]", ans.el).appendChild(step);
  }

  const SHIELD = '<svg viewBox="0 0 24 24" class="icon"><path d="M12 3 5 6v5c0 4.5 3 8.3 7 9.5 4-1.2 7-5 7-9.5V6l-7-3z"/></svg>';
  const WARN = '<svg viewBox="0 0 24 24" class="icon"><path d="M12 4 2.5 20h19L12 4z"/><path d="M12 10v4M12 17h.01"/></svg>';

  function finishAnswer(ans) {
    const secs = ((performance.now() - ans.started) / 1000).toFixed(1);
    const n = ans.searches.length;
    $("[data-meta]", ans.el).textContent = `${n} search${n === 1 ? "" : "es"} · ${secs}s`;
    const body = $("[data-body]", ans.el);
    ans.cited = [];
    body.innerHTML = renderMarkdown(ans.content, ans.cited);
    $(".a-tools", ans.el).innerHTML = `<button class="icon-btn" type="button" data-copy title="Copy answer" aria-label="Copy answer">${ICON.copy}</button>`;
    const card = $(".card-a", ans.el);
    const g = ans.guard || {};
    const refused = /^\s*(I don'?t know|I can'?t share)\b/i.test(ans.content) && ans.content.length < 260;

    if (g.masked) {
      const note = document.createElement("div");
      note.className = "guard-note warn";
      note.innerHTML = `${WARN}<div>${g.masked} value(s) that looked like a password, key or hash were masked.</div>`;
      card.appendChild(note);
    }

    const box = document.createElement("div");
    box.className = "checks";
    if (refused) {
      box.innerHTML = `<span class="check refused">${ICON.check}Refused: not in the documents</span>
        <span class="verdict good">Reliability: correct refusal</span>`;
    } else {
      // Layer check: the exam's 2-point chatbot criterion needs a REF_ file AND the group's document.
      const usedCited = ans.cited.length > 0;
      const pool = usedCited ? ans.cited.map((c) => c.source) : ans.searches.flatMap((s) => s.hits.map((h) => h.source));
      const has = (key) => pool.some((s) => layerOf(s).key === key);
      const c = { ref: has("ref"), doc: has("doc"), ex: has("ex") };
      const mk = (key, label) => `<span class="check ${key}${c[key] ? " on" : ""}">${c[key] ? ICON.check : ICON.x}${label}</span>`;
      let verdict;
      if (!n && !usedCited) verdict = `<span class="verdict part">No documents searched</span>`;
      else if (c.ref && (c.doc || c.ex)) verdict = `<span class="verdict good">REF + own document ${usedCited ? "cited" : "retrieved"}</span>`;
      else verdict = `<span class="verdict part">${usedCited ? "Cites" : "Retrieved"} only one side</span>`;
      const guardOk = "";
      box.innerHTML = `<span class="muted">${usedCited ? "Cited" : "Retrieved"}:</span>
        ${mk("ref", "Required")}${mk("doc", "Documented")}${mk("ex", "Executed")}${guardOk}${verdict}`;
      if (!usedCited && n) {
        const note = document.createElement("div");
        note.className = "guard-note warn";
        note.innerHTML = `${WARN}<div>No <code>[file:chunk]</code> citations in the answer text. Show the professor the <b>Sources</b> panel: it lists every passage the agent read.</div>`;
        card.appendChild(note);
      }
    }
    card.appendChild(box);
    if (state.answers[state.selected] === ans) renderSources();
  }

  async function ask(question) {
    if (state.busy || !question.trim()) return;
    if (state.fresh && state.conversation) {
      fetch(`/api/chat/${state.conversation}`, { method: "DELETE" }).catch(() => {});
      state.conversation = null;
    }
    state.busy = true;
    $("#send").disabled = true;
    addQuestion(question);
    const ans = addAnswerCard(question);
    scrollDown();
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, mode: state.mode, guard: state.guard,
          conversation: state.fresh ? null : state.conversation }),
      });
      if (!res.ok) throw new Error((await res.json()).error || res.statusText);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) handleEvent(ans, JSON.parse(line));
        }
      }
    } catch (e) {
      $("[data-body]", ans.el).innerHTML = `<div class="err">${esc(e.message || "The request failed.")} Check that <code>python web.py</code> is still running.</div>`;
      $("[data-meta]", ans.el).textContent = "Failed";
    } finally {
      state.busy = false;
      $("#send").disabled = false;
      $("#question").focus();
      scrollDown();
    }
  }

  function handleEvent(ans, ev) {
    switch (ev.type) {
      case "start":
        if (state.mode === "agent") state.conversation = ev.conversation;
        break;
      case "search":
        ans.searches.push({ args: ev.args, hits: [] });
        addStep(ans, ev.args);
        $("[data-meta]", ans.el).textContent = "Searching the documents…";
        if (state.answers[state.selected] === ans) renderSources();
        scrollDown();
        break;
      case "hits":
        ans.searches[ans.searches.length - 1].hits = ev.hits;
        $("[data-meta]", ans.el).textContent = "Writing the answer…";
        if (state.answers[state.selected] === ans) renderSources();
        break;
      case "checking":
        $("[data-meta]", ans.el).textContent = ev.stage === "scope" ? "Checking the question is about the project…" : "Checking the answer against the documents…";
        break;
      case "guard":
        ans.guard = ev;
        break;
      case "answer":
        ans.content = ev.content || "";
        ans.raw = ev.raw || null;
        finishAnswer(ans);
        break;
      case "error":
        $("[data-body]", ans.el).innerHTML = `<div class="err">${esc(ev.message)}</div>`;
        $("[data-meta]", ans.el).textContent = "Error";
        break;
    }
  }

  function scrollDown() {
    const t = $("#thread");
    t.scrollTop = t.scrollHeight;
  }

  function newChat() {
    if (state.busy) return toast("Wait for the current answer to finish.");
    if (state.conversation) fetch(`/api/chat/${state.conversation}`, { method: "DELETE" }).catch(() => {});
    state.conversation = null;
    state.answers = [];
    state.selected = -1;
    location.hash = "";
    $("#thread").innerHTML = emptyHtml;
    bindSuggestions();
    renderSources();
    $("#question").focus();
  }

  /* --------------------------------------------------------------- sources */
  function selectAnswer(idx) {
    state.selected = idx;
    $$(".card-a").forEach((c) => c.classList.toggle("selected", +c.dataset.idx === idx));
    renderSources();
  }

  function renderSources() {
    const box = $("#sources-list");
    const ans = state.answers[state.selected];
    if (!ans) {
      $("#sources-sub").textContent = "Retrieved passages for the selected answer.";
      box.innerHTML = '<div class="sources-empty muted small">Ask a question to see which <code>[file:chunk]</code> passages the agent retrieved.</div>';
      return;
    }
    $("#sources-sub").textContent = `For: “${ans.question.length > 70 ? ans.question.slice(0, 70) + "…" : ans.question}”`;
    if (!ans.searches.length) {
      box.innerHTML = `<div class="sources-empty muted small">${ans.content ? "The agent answered without searching the documents." : "Waiting for the agent…"}</div>`;
      return;
    }
    const citedKeys = new Set(ans.cited.map((c) => `${c.source}:${c.chunk}`));
    box.innerHTML = ans.searches.map((s, i) => `
      <div class="src-query">${i + 1}.<span>Query <b>${esc(s.args.query || "")}</b></span></div>
      ${s.hits.length ? s.hits.map((h) => srcCard(h, citedKeys.has(`${h.source}:${h.chunk}`))).join("") : '<div class="muted small" style="padding:4px 8px">Retrieving…</div>'}
    `).join("");
  }

  function srcCard(h, cited) {
    const lk = layerOf(h.source).key;
    const rel = Math.max(0, Math.min(1, 1 - h.distance));  // cosine distance → similarity
    return `<div class="src" data-key="${esc(h.source)}:${h.chunk}">
      <div class="src-head" data-toggle>
        <span class="tag tag-${lk}">${esc(layerOf(h.source).name)}</span>
        <span class="src-name" title="${esc(h.source)}:${h.chunk}">${esc(h.source)}:${h.chunk}</span>
        ${cited ? '<span class="tag tag-doc" title="Cited in the answer">cited</span>' : ""}
        <span class="bar" title="Cosine distance ${h.distance}"><i style="width:${(rel * 100).toFixed(0)}%"></i></span>
        <span class="dist">${h.distance.toFixed(2)}</span>
      </div>
      <div class="src-text">${esc(h.text)}</div>
      <div class="src-foot">
        <button type="button" data-toggle>Expand</button>
        <button type="button" data-open="${esc(fileOf(h.source))}">Open file</button>
        <button type="button" data-copytext>Copy passage</button>
      </div>
    </div>`;
  }

  function flashSource(src, chunk) {
    const el = $(`.src[data-key="${CSS.escape(`${src}:${chunk}`)}"]`);
    if (el) {
      el.classList.add("open", "flash");
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      setTimeout(() => el.classList.remove("flash"), 1400);
      return true;
    }
    return false;
  }

  /* --------------------------------------------------------------- viewer */
  const viewer = $("#viewer");
  async function openFile(name, highlight) {
    const lk = layerOf(name);
    $("#viewer-tag").className = `tag tag-${lk.key}`;
    $("#viewer-tag").textContent = lk.name;
    $("#viewer-title").textContent = name;
    $("#viewer-open").href = `/docs/${encodeURIComponent(name)}`;
    const body = $("#viewer-body");
    const ext = name.split(".").pop().toLowerCase();
    if (ext === "pdf") {
      body.innerHTML = `<iframe src="/docs/${encodeURIComponent(name)}" title="${esc(name)}"></iframe>`;
    } else if (["md", "txt", "sql", "csv"].includes(ext)) {
      body.innerHTML = '<pre class="muted">Loading…</pre>';
      const text = await (await fetch(`/docs/${encodeURIComponent(name)}`)).text();
      body.innerHTML = `<pre>${esc(text)}</pre>`;
    } else {
      body.innerHTML = `<pre class="muted">${esc(name)} cannot be previewed here. Use “Open file” to open it in its own app.</pre>`;
    }
    if (highlight) showChunk(highlight.source, highlight.chunk, true);
    if (!viewer.open) viewer.showModal();
  }

  async function showChunk(source, chunk, inViewer, terms) {
    const r = await fetch(`/api/chunk?source=${encodeURIComponent(source)}&chunk=${chunk}`);
    if (!r.ok) return toast(`Passage ${source}:${chunk} is not in the index.`);
    const { text } = await r.json();
    const lk = layerOf(source);
    $("#viewer-tag").className = `tag tag-${lk.key}`;
    $("#viewer-tag").textContent = `${lk.name} · chunk ${chunk}`;
    $("#viewer-title").textContent = `${source}:${chunk}`;
    $("#viewer-open").href = `/docs/${encodeURIComponent(fileOf(source))}`;
    $("#viewer-body").innerHTML = `<pre>${terms ? highlight(text, terms) : esc(text)}</pre>
      <p class="cfg-note">This is the exact text the agent received for <code>${esc(source)}:${chunk}</code>. Whitespace is collapsed by <code>ingest.py</code>. Use “Open file” for the original document.</p>`;
    if (!inViewer && !viewer.open) viewer.showModal();
  }

  function openBaseline() {
    const s = statusData;
    const row = (k, v) => `<tr><th>${k}</th><td>${v}</td></tr>`;
    $("#baseline-body").innerHTML = s ? `<table class="cfg">
      ${row("Chat model", `<code>${esc(s.chat_model)}</code> ${s.chat_ready ? "✓ pulled" : "✗ not pulled"}`)}
      ${row("Embedding model", `<code>${esc(s.embed_model)}</code> ${s.embed_ready ? "✓ pulled" : "✗ not pulled"}`)}
      ${row("Indexed text types", "<code>.pdf .md .txt .docx .sql</code>")}
      ${row("Chunking", esc(s.baseline.chunking))}
      ${row("Retrieval", esc(s.baseline.retrieval))}
      ${row("Generation", esc(s.baseline.generation))}
      ${row("Index", `${s.chunks.toLocaleString()} chunks`)}
    </table>
    <p class="cfg-note">Read live from <code>common.py</code> and <code>agent.py</code>, which the web page imports unchanged.
      The only two code changes are <code>CHAT_MODEL = "llama3.1:8b"</code> and <code>.sql</code> in <code>ingest.py</code>.</p>
    <div class="cfg-guard">
      <div>
        <b>Answer guard</b>
        <p>An extra layer in <code>guard.py</code>, outside the baseline. It refuses questions about activities or groups that are
          not in the corpus, general-knowledge questions and requests for secrets; checks each answer against the retrieved passages
          with a second <code>llama3.1:8b</code> call; and masks anything that looks like a secret. Switch it off to show the raw baseline.</p>
      </div>
      <button class="guard-switch" id="guard-switch" type="button" role="switch" aria-checked="${state.guard}" aria-label="Answer guard">
        <span class="gs-track"><span class="gs-thumb"></span></span><span class="gs-label"><b>${state.guard ? "On" : "Off"}</b></span>
      </button>
    </div>`
      : '<p class="cfg-note">Status not loaded yet.</p>';
    $("#baseline").showModal();
  }

  /* --------------------------------------------------------------- events */
  const emptyHtml = $("#thread").innerHTML;
  function bindSuggestions() {
    $$("#suggestions button").forEach((b) => b.addEventListener("click", () => {
      $("#question").value = b.textContent;
      autosize();
      $("#question").focus();
    }));
  }

  function autosize() {
    const ta = $("#question");
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 200) + "px";
  }

  $("#composer").addEventListener("submit", (e) => {
    e.preventDefault();
    const ta = $("#question");
    const q = ta.value.trim();
    if (!q) return ta.focus();
    ta.value = "";
    autosize();
    ask(q);
  });
  $("#question").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      $("#composer").requestSubmit();
    }
  });
  $("#question").addEventListener("input", autosize);
  $("#btn-new").addEventListener("click", newChat);
  $("#btn-baseline").addEventListener("click", openBaseline);

  $$(".seg button").forEach((b) => b.addEventListener("click", () => {
    if (state.busy) return;
    state.mode = b.dataset.mode;
    $$(".seg button").forEach((x) => x.setAttribute("aria-checked", x === b));
    toast(state.mode === "rag" ? "Plain RAG (rag.py): one retrieval, no memory between questions." : "Agent (agent.py): the exam pipeline.");
  }));

  $$(".layer-tabs button").forEach((b) => b.addEventListener("click", () => {
    state.layerFilter = b.dataset.layer;
    $$(".layer-tabs button").forEach((x) => x.setAttribute("aria-selected", x === b));
    renderCorpus();
    textSearch();
  }));
  $("#corpus-filter").addEventListener("input", renderCorpus);
  $("#corpus-list").addEventListener("click", (e) => {
    const f = e.target.closest("[data-file]");
    if (f) openFile(f.dataset.file);
  });

  $("#thread").addEventListener("click", async (e) => {
    const cite = e.target.closest(".cite");
    if (cite) {
      e.stopPropagation();
      const card = cite.closest(".card-a");
      if (card) selectAnswer(+card.dataset.idx);
      if (!flashSource(cite.dataset.src, cite.dataset.chunk)) showChunk(cite.dataset.src, cite.dataset.chunk);
      return;
    }
    if (e.target.closest("[data-raw]")) {
      const btn = e.target.closest("[data-raw]");
      const raw = btn.closest(".card-a").querySelector(".raw-answer");
      raw.hidden = !raw.hidden;
      btn.textContent = raw.hidden ? "Show the model's original answer" : "Hide the original answer";
      return;
    }
    if (e.target.closest("[data-copy]")) {
      const ans = state.answers[+e.target.closest(".card-a").dataset.idx];
      await navigator.clipboard.writeText(ans.content);
      return toast("Answer copied");
    }
    const card = e.target.closest(".card-a");
    if (card) selectAnswer(+card.dataset.idx);
  });
  $("#thread").addEventListener("keydown", (e) => {
    const card = e.target.closest(".card-a");
    if (card && (e.key === "Enter" || e.key === " ") && e.target === card) { e.preventDefault(); selectAnswer(+card.dataset.idx); }
  });

  $("#sources-list").addEventListener("click", async (e) => {
    const src = e.target.closest(".src");
    if (!src) return;
    if (e.target.closest("[data-open]")) return openFile(e.target.closest("[data-open]").dataset.open);
    if (e.target.closest("[data-copytext]")) {
      await navigator.clipboard.writeText(src.querySelector(".src-text").textContent);
      return toast("Passage copied");
    }
    if (e.target.closest("[data-toggle]")) {
      src.classList.toggle("open");
      const btn = src.querySelector(".src-foot [data-toggle]");
      btn.textContent = src.classList.contains("open") ? "Collapse" : "Expand";
    }
  });

  $$("dialog [data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));
  $$("dialog").forEach((d) => d.addEventListener("click", (e) => { if (e.target === d) d.close(); }));
  viewer.addEventListener("close", () => { $("#viewer-body").innerHTML = ""; });

  /* --------------------------------------------------------------- guard + fresh */
  function renderGuard() {
    const b = $("#guard-switch");
    if (!b) return;
    b.setAttribute("aria-checked", state.guard);
    b.querySelector("b").textContent = state.guard ? "On" : "Off";
  }
  $("#baseline").addEventListener("click", (e) => {
    if (!e.target.closest("#guard-switch")) return;
    state.guard = !state.guard;
    localStorage.setItem("guard", state.guard ? "on" : "off");
    renderGuard();
    toast(state.guard ? "Answer guard on: off-topic and unsupported answers are refused." : "Answer guard off: raw baseline answers.");
  });
  $("#fresh").checked = state.fresh;
  $("#fresh").addEventListener("change", (e) => {
    state.fresh = e.target.checked;
    localStorage.setItem("fresh", state.fresh ? "on" : "off");
  });

  /* --------------------------------------------------------------- evidence search */
  let searchTimer, searchSeq = 0;
  function highlight(text, terms) {
    let html = esc(text);
    terms.filter((t) => t.length > 1).sort((a, b) => b.length - a.length).forEach((t) => {
      const re = new RegExp(esc(t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
      html = html.replace(re, (m) => `<mark>${m}</mark>`);
    });
    return html;
  }
  async function textSearch() {
    const q = $("#corpus-filter").value.trim();
    const seq = ++searchSeq;
    const old = $("#text-hits");
    if (q.length < 2) { old?.remove(); return; }
    const data = await (await fetch(`/api/search?q=${encodeURIComponent(q)}`)).json();
    if (seq !== searchSeq) return;
    $("#text-hits")?.remove();
    const box = document.createElement("div");
    box.id = "text-hits";
    const shown = data.results.filter((r) => !state.layerFilter || r.layer === state.layerFilter);
    box.innerHTML = `<div class="hits-head"><span>Text matches</span><span>${data.total > 60 ? "top 60 of " : ""}${data.total}</span></div>` +
      (shown.length ? shown.map((r) => `<button type="button" class="hit" data-src="${esc(r.source)}" data-chunk="${r.chunk}">
        <div class="hit-top"><span class="tag tag-${layerOf(r.source).key}">${esc(layerOf(r.source).name)}</span>
        <span class="hit-name">${esc(r.source)}:${r.chunk}</span></div>
        <div class="hit-snip">${highlight(r.snippet, data.terms)}</div></button>`).join("")
        : '<p class="no-match muted small">No passage contains every word. Try fewer or different words.</p>');
    $("#corpus-list").appendChild(box);
    state.searchTerms = data.terms;
  }
  $("#corpus-filter").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(textSearch, 250); });
  $("#corpus-list").addEventListener("click", (e) => {
    const h = e.target.closest(".hit");
    if (h) showChunk(h.dataset.src, h.dataset.chunk, false, state.searchTerms);
  });

  /* --------------------------------------------------------------- boot */
  renderGuard();
  bindSuggestions();
  loadStatus();
  loadDocs();
  setInterval(loadStatus, 15000);
  $("#question").focus();
})();

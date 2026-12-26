import { ItachiStore } from "./store.js";
import { parseWhen, formatDue, routeIntent } from "./intents.js";
import { PROVIDERS, askAi, testAiConnection } from "./ai.js";
import { playCue } from "./sound.js";
import { voiceSupported, createListener, speak, stopSpeaking } from "./voice.js";
import { open as openBox } from "./box.js";

const $ = (id) => document.getElementById(id);
const store = new ItachiStore();

let activeTab = "today";
let activeMemTab = "tasks";
let guardianResolver = null;
let listener = null;
let cloudBox = null;
let syncing = false;
let stateTimer = null;

// Support QR/hash pairing link (#k=<43-char-key>) just like cloud/app/app.js
const hashKey = location.hash.match(/^#k=([A-Za-z0-9_-]{43})$/);
if (hashKey) {
  store.saveSettings({ cloudKey: hashKey[1], cloudUrl: store.settings.cloudUrl || location.origin });
  history.replaceState(null, "", location.pathname);
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function ago(ts) {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  if (m < 1440) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)}d ago`;
}

function setState(state, label, autoResetMs = 0) {
  clearTimeout(stateTimer);
  document.body.dataset.state = state;
  $("status-line").textContent = label || (
    state === "stopped" ? "Stopped"
      : state === "listening" ? "Listening…"
      : state === "thinking" ? "Thinking…"
      : state === "speaking" ? "Speaking…"
      : state === "done" ? "Done"
      : "Ready"
  );
  $("stop-btn").textContent = state === "stopped" ? "Resume" : "Stop";
  if (autoResetMs > 0) {
    stateTimer = setTimeout(() => {
      if (!store.settings.halted) setState("idle", "Ready");
    }, autoResetMs);
  }
}

function applyAppearance() {
  document.body.dataset.eye = store.settings.eyeStyle || "aperture";
  document.body.classList.toggle("less-motion", Boolean(store.settings.reducedMotion));
  const label = PROVIDERS[store.settings.provider]?.label || "Offline only";
  $("ai-mode-label").textContent = store.settings.provider === "none" ? "Offline fast-path" : label;
  $("mic-btn").hidden = !voiceSupported.input;
}

function switchTab(tab) {
  activeTab = tab;
  document.querySelectorAll(".view").forEach(v => {
    const match = v.id === `view-${tab}`;
    v.classList.toggle("is-active", match);
    v.hidden = !match;
  });
  document.querySelectorAll(".tab").forEach(b => {
    const match = b.dataset.tab === tab;
    b.classList.toggle("is-active", match);
    if (match) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  $("composer").hidden = tab === "memory" || tab === "settings";
  render();
  if (tab === "ask") {
    requestAnimationFrame(() => $("main").scrollIntoView({ block: "end", behavior: "instant" }));
  }
}

function askGuardian(title, reason) {
  playCue("warn", store.settings.sounds);
  $("guardian-title").textContent = title;
  $("guardian-why").textContent = reason;
  $("guardian").hidden = false;
  return new Promise((resolve) => {
    guardianResolver = (ok) => {
      $("guardian").hidden = true;
      guardianResolver = null;
      resolve(ok);
    };
  });
}

function createTaskRow(task, { showDelete = false } = {}) {
  const isLate = !task.done && task.dueAt && task.dueAt < Date.now();
  const li = el("li", null, `${task.done ? "is-done " : ""}${isLate ? "is-late" : ""}`.trim());
  const title = el("span", task.title, "item-title");
  const metaText = task.done
    ? "Done"
    : task.dueAt
      ? formatDue(task.dueAt, task.hasTime)
      : task.source === "pc" ? "PC" : "";
  const meta = el("span", metaText, "item-meta");
  const actions = el("div", null, "item-actions");

  if (!task.done) {
    const doneBtn = el("button", "Mark done", "text-btn signal");
    doneBtn.type = "button";
    doneBtn.onclick = () => {
      if (store.settings.halted) { setState("stopped", "Stopped"); return; }
      store.completeTask(task.id);
      if (task.source === "pc" && cloudBox) {
        store.enqueueSync({ kind: "done", task: task.pcId || task.id, title: task.title });
        syncWithPc();
      }
      playCue("done", store.settings.sounds);
      setState("done", "Marked done", 1600);
      render();
    };
    actions.append(doneBtn);
  } else {
    const reopenBtn = el("button", "Reopen", "text-btn");
    reopenBtn.type = "button";
    reopenBtn.onclick = () => {
      store.reopenTask(task.id);
      playCue("tick", store.settings.sounds);
      render();
    };
    actions.append(reopenBtn);
  }

  if (showDelete) {
    const delBtn = el("button", "Delete", "text-btn warn");
    delBtn.type = "button";
    delBtn.onclick = async () => {
      const ok = await askGuardian(`Delete “${task.title}”?`, "This can be undone once, or ask Guardian to cancel.");
      if (!ok) return;
      store.deleteTask(task.id);
      playCue("dismiss", store.settings.sounds);
      render();
    };
    actions.append(delBtn);
  }

  li.append(title, meta, actions);
  return li;
}

function renderToday() {
  const now = new Date();
  const brief = store.getBriefing(now.getTime());
  const dateStr = now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
  const timeStr = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  $("today-meta").textContent = `${dateStr} · ${timeStr}${store.settings.halted ? " · Emergency stop" : ""}`;

  if (brief.lead) {
    const isLate = brief.lead.dueAt && brief.lead.dueAt < now.getTime();
    $("lead-title").textContent = brief.lead.title;
    $("lead-why").textContent = brief.lead.dueAt
      ? `${isLate ? "Overdue — " : "Due "}${formatDue(brief.lead.dueAt, brief.lead.hasTime)}.`
      : brief.openCount === 1
        ? "Your single open priority."
        : `First of ${brief.openCount} open tasks.`;
    const doneBtn = el("button", "Mark done", "text-btn signal");
    doneBtn.type = "button";
    doneBtn.onclick = () => {
      if (store.settings.halted) return;
      store.completeTask(brief.lead.id);
      playCue("done", store.settings.sounds);
      setState("done", "Marked done", 1600);
      render();
    };
    $("lead-actions").replaceChildren(doneBtn);
  } else {
    $("lead-title").textContent = brief.doneCount > 0 ? "All clear for now." : "Nothing pressing.";
    $("lead-why").textContent = brief.doneCount > 0
      ? `${brief.doneCount} task${brief.doneCount === 1 ? "" : "s"} completed.`
      : "Add a task below or talk to ITACHI.";
    $("lead-actions").replaceChildren();
  }

  // PC Cloud Sync banner (only visible when configured)
  const hasCloud = Boolean(store.settings.cloudUrl && store.settings.cloudKey);
  $("pc-banner").hidden = !hasCloud;
  if (hasCloud) {
    const snap = store.pcSnap;
    $("pc-status").textContent = snap ? `PC synced ${ago(snap.at)}` : "PC paired — waiting for first sync";
  }

  // Issues (overdue items or PC issues)
  const issues = [];
  if (brief.overdue.length > 0) {
    issues.push(`${brief.overdue.length} overdue task${brief.overdue.length === 1 ? "" : "s"} need attention.`);
  }
  if (store.pcSnap?.issues?.length) {
    for (const i of store.pcSnap.issues) {
      issues.push(`${i.what}${i.do ? ` — ${i.do}` : ""}`);
    }
  }
  $("issues-block").hidden = issues.length === 0;
  $("issues-list").replaceChildren(...issues.map(text => {
    const li = el("li");
    li.append(el("span", text, "item-title warn"), el("span", ""));
    return li;
  }));

  // Next list
  $("open-count").textContent = brief.openCount ? `${brief.openCount} open` : "";
  $("next-list").replaceChildren(...brief.next.slice(0, 12).map(t => createTaskRow(t)));
  $("next-empty").hidden = brief.next.length > 0 || Boolean(brief.lead);

  // Waiting for PC sync queue
  $("waiting-block").hidden = store.syncQueue.length === 0;
  $("waiting-list").replaceChildren(...store.syncQueue.map(q => {
    const li = el("li");
    li.append(el("span", q.kind === "done" ? `Done: ${q.title}` : q.text, "item-title"), el("span", "queued", "item-meta"));
    return li;
  }));
}

function renderAsk() {
  const log = $("chat-log");
  if (!store.messages.length) {
    const intro = el("div", null, "msg is-assistant");
    intro.append(
      el("span", "ITACHI", "msg-role"),
      el("p", "Speak or type in English, Hindi, or Hinglish. Everyday commands run offline right away; add an AI key in Settings for open-ended reasoning.", "msg-text")
    );
    log.replaceChildren(intro);
    return;
  }
  log.replaceChildren(...store.messages.map(m => {
    const box = el("div", null, `msg is-${m.role}`);
    box.append(
      el("span", m.role === "user" ? "You" : m.role === "system" ? "Guardian" : "ITACHI", "msg-role"),
      el("p", m.text, "msg-text")
    );
    if (m.meta) box.append(el("span", m.meta, "msg-meta"));
    return box;
  }));
}

function renderMemory() {
  const q = $("mem-search").value.trim().toLowerCase();
  $("mem-tasks-pane").hidden = activeMemTab !== "tasks";
  $("mem-notes-pane").hidden = activeMemTab !== "notes";
  $("mem-history-pane").hidden = activeMemTab !== "history";

  if (activeMemTab === "tasks") {
    const list = store.tasks.filter(t => !q || t.title.toLowerCase().includes(q));
    $("all-tasks-list").replaceChildren(...list.map(t => createTaskRow(t, { showDelete: true })));
    $("all-tasks-empty").hidden = list.length > 0;
  } else if (activeMemTab === "notes") {
    const list = store.memories.filter(m => !q || m.text.toLowerCase().includes(q));
    $("all-notes-list").replaceChildren(...list.map(m => {
      const li = el("li");
      const actions = el("div", null, "item-actions");
      const del = el("button", "Delete", "text-btn warn");
      del.type = "button";
      del.onclick = async () => {
        const ok = await askGuardian("Delete this saved note?", m.text.slice(0, 80));
        if (!ok) return;
        store.deleteMemory(m.id);
        playCue("dismiss", store.settings.sounds);
        render();
      };
      actions.append(del);
      li.append(el("span", m.text, "item-title"), el("span", ago(m.createdAt), "item-meta"), actions);
      return li;
    }));
    $("all-notes-empty").hidden = list.length > 0;
  } else {
    const list = [...store.ledger].reverse().filter(e =>
      !q || e.summary.toLowerCase().includes(q) || e.capability.toLowerCase().includes(q)
    );
    $("ledger-list").replaceChildren(...list.slice(0, 60).map(e => {
      const li = el("li");
      li.append(
        el("span", `#${e.seq} ${e.summary}`, "item-title"),
        el("span", ago(e.at), "item-meta"),
        el("span", `${e.capability} · ${e.origin} · ${e.hash.slice(0, 10)}`, "msg-meta")
      );
      return li;
    }));
    $("ledger-empty").hidden = list.length > 0;
  }
}

function renderSettings() {
  const s = store.settings;
  $("set-provider").value = s.provider;
  $("ai-fields").hidden = s.provider === "none";
  $("base-url-field").hidden = s.provider !== "custom";
  $("set-api-key").value = s.apiKey || "";
  $("set-model").value = s.model || "";
  $("set-model").placeholder = PROVIDERS[s.provider]?.defaultModel || "Model ID";
  $("set-base-url").value = s.baseUrl || "";
  $("set-language").value = s.language;
  $("set-eye").value = s.eyeStyle;
  $("set-address").value = s.addressAs || "";
  $("set-voice-out").checked = Boolean(s.voiceOutput);
  $("set-sounds").checked = Boolean(s.sounds);
  $("set-motion").checked = Boolean(s.reducedMotion);
  $("set-cloud-url").value = s.cloudUrl || "";
  $("set-cloud-key").value = s.cloudKey || "";
}

function render() {
  applyAppearance();
  if (activeTab === "today") renderToday();
  else if (activeTab === "ask") renderAsk();
  else if (activeTab === "memory") renderMemory();
  else if (activeTab === "settings") renderSettings();
}

function reply(text, { meta = null, state = "idle", cue = null } = {}) {
  store.addMessage("assistant", text, meta);
  if (cue) playCue(cue, store.settings.sounds);
  if (state === "done") setState("done", "Done", 1600);
  else if (!store.settings.halted) setState(state, "Ready");
  render();
  if (store.settings.voiceOutput) {
    setState("speaking", "Speaking…");
    speak(text, {
      enabled: true,
      language: store.settings.language,
      onEnd: () => { if (!store.settings.halted) setState("idle", "Ready"); }
    });
  }
}

async function executeTool(name, args) {
  if (store.settings.halted) return { ok: false, message: "Emergency stop is active." };
  switch (name) {
    case "add_task": {
      const parsed = parseWhen(args.due || args.title || "");
      const task = store.addTask({
        title: args.title || parsed.text,
        dueAt: parsed.at,
        hasTime: parsed.hasTime,
        origin: "model"
      });
      return task ? { ok: true, message: `Added task: ${task.title}` } : null;
    }
    case "complete_task": {
      const task = store.completeTask(args.query, "model");
      return task
        ? { ok: true, message: `Completed: ${task.title}` }
        : { ok: false, message: `No matching open task for "${args.query}".` };
    }
    case "delete_task": {
      const task = store.findTask(args.query);
      if (!task) return { ok: false, message: `No task matched "${args.query}".` };
      const ok = await askGuardian(`AI wants to delete “${task.title}”`, "Guardian requires your OK before deleting a task.");
      if (!ok) return { ok: false, message: "Deletion cancelled." };
      store.deleteTask(task.id, "model");
      return { ok: true, message: `Deleted: ${task.title}` };
    }
    case "remember_note": {
      const mem = store.addMemory(args.text, { origin: "model" });
      return mem ? { ok: true, message: "Saved to memory." } : null;
    }
    case "recall_memories": {
      const hits = store.searchMemories(args.query);
      return {
        ok: true,
        message: hits.length ? hits.slice(0, 5).map(h => `• ${h.text}`).join("\n") : "No matching notes found."
      };
    }
    default:
      return null;
  }
}

async function handleInput(rawText, mode = "auto") {
  const text = String(rawText || "").trim();
  if (!text) return;

  // Explicit Task / Remember mode from composer
  if (mode === "task") {
    if (store.settings.halted) { setState("stopped", "Stopped"); return; }
    const parsed = parseWhen(text);
    const task = store.addTask({ title: parsed.text || text, dueAt: parsed.at, hasTime: parsed.hasTime });
    if (cloudBox && task) {
      store.enqueueSync({ kind: "task", text: task.title });
      syncWithPc();
    }
    playCue("done", store.settings.sounds);
    setState("done", "Task added", 1600);
    if (activeTab === "ask") {
      store.addMessage("user", text);
      reply(`Added task: ${task.title}${task.dueAt ? ` (${formatDue(task.dueAt, task.hasTime)})` : ""}.`, { meta: "Fast-path", state: "done" });
    } else {
      render();
    }
    return;
  }

  if (mode === "note") {
    if (store.settings.halted) { setState("stopped", "Stopped"); return; }
    const mem = store.addMemory(text);
    if (cloudBox && mem) {
      store.enqueueSync({ kind: "note", text: mem.text });
      syncWithPc();
    }
    playCue("done", store.settings.sounds);
    setState("done", "Remembered", 1600);
    if (activeTab === "ask") {
      store.addMessage("user", text);
      reply("Saved to memory.", { meta: "Fast-path", state: "done" });
    } else {
      render();
    }
    return;
  }

  // Auto mode: show conversation cleanly on Ask tab
  switchTab("ask");
  store.addMessage("user", text);
  render();

  const intent = routeIntent(text);
  if (intent) {
    if (intent.name === "stop") {
      emergencyStop("voice/text");
      return;
    }
    if (intent.name === "resume") {
      resumeAll();
      return;
    }
    if (store.settings.halted && !["time", "help", "agenda", "issues", "remaining", "task.list"].includes(intent.name)) {
      reply("Emergency stop is active. Tap Resume or type \"resume\".", { meta: "Guardian", cue: "warn", state: "stopped" });
      return;
    }

    switch (intent.name) {
      case "settings.open":
        switchTab("settings");
        reply("Opened Settings.", { meta: "Fast-path", cue: "tick" });
        return;
      case "time": {
        const now = new Date();
        reply(`${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} · ${now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" })}.`, { meta: "Fast-path", cue: "tick" });
        return;
      }
      case "greeting": {
        const name = store.settings.addressAs ? ` ${store.settings.addressAs}` : "";
        const b = store.getBriefing();
        reply(b.lead ? `Ready${name}. First up: ${b.lead.title}.` : `Ready${name}. Nothing urgent on your list.`, { meta: "Fast-path", cue: "wake" });
        return;
      }
      case "agenda": {
        const b = store.getBriefing();
        if (!b.lead) {
          reply("Your schedule is clear right now.", { meta: "Fast-path", cue: "tick" });
        } else {
          const lines = [`Start with: ${b.lead.title}${b.lead.dueAt ? ` (${formatDue(b.lead.dueAt, b.lead.hasTime)})` : ""}.`];
          if (b.next.length) {
            lines.push("Next:");
            for (const t of b.next.slice(0, 4)) lines.push(`• ${t.title}${t.dueAt ? ` (${formatDue(t.dueAt, t.hasTime)})` : ""}`);
          }
          reply(lines.join("\n"), { meta: `Fast-path · ${b.openCount} open`, cue: "tick" });
        }
        return;
      }
      case "issues": {
        const b = store.getBriefing();
        reply(b.overdue.length
          ? `${b.overdue.length} overdue:\n${b.overdue.map(t => `• ${t.title}`).join("\n")}`
          : "No overdue tasks or issues right now.", { meta: "Fast-path", cue: "tick" });
        return;
      }
      case "remaining": {
        const b = store.getBriefing();
        reply(b.openCount ? `${b.openCount} open task${b.openCount === 1 ? "" : "s"} remaining (${b.overdue.length} overdue).` : "Nothing left open.", { meta: "Fast-path", cue: "tick" });
        return;
      }
      case "task.list": {
        const b = store.getBriefing();
        const items = [b.lead, ...b.next].filter(Boolean);
        reply(items.length
          ? items.slice(0, 10).map(t => `• ${t.title}${t.dueAt ? ` (${formatDue(t.dueAt, t.hasTime)})` : ""}`).join("\n")
          : "No open tasks.", { meta: "Fast-path", cue: "tick" });
        return;
      }
      case "task.add": {
        const parsed = parseWhen(intent.slots.raw);
        const task = store.addTask({ title: parsed.text || intent.slots.raw, dueAt: parsed.at, hasTime: parsed.hasTime });
        if (cloudBox && task) {
          store.enqueueSync({ kind: "task", text: task.title });
          syncWithPc();
        }
        reply(`Added: ${task.title}${task.dueAt ? ` (${formatDue(task.dueAt, task.hasTime)})` : ""}.`, { meta: "Fast-path · logged", state: "done", cue: "done" });
        return;
      }
      case "task.done": {
        const task = store.completeTask(intent.slots.task);
        reply(task ? `Done: ${task.title}.` : `No open task matched "${intent.slots.task}".`, { meta: "Fast-path", state: task ? "done" : "idle", cue: task ? "done" : "warn" });
        return;
      }
      case "memory.add": {
        const mem = store.addMemory(intent.slots.text);
        if (cloudBox && mem) {
          store.enqueueSync({ kind: "note", text: mem.text });
          syncWithPc();
        }
        reply(`Remembered: ${mem.text}`, { meta: "Fast-path · logged", state: "done", cue: "done" });
        return;
      }
      case "memory.recall": {
        const hits = store.searchMemories(intent.slots.query);
        reply(hits.length
          ? hits.slice(0, 6).map(h => `• ${h.text}`).join("\n")
          : "Nothing saved matching that.", { meta: "Fast-path", cue: "tick" });
        return;
      }
      case "undo": {
        const undone = store.undoLast();
        reply(undone ? `Undid: ${undone}.` : "Nothing to undo.", { meta: "Fast-path", cue: undone ? "done" : "tick", state: undone ? "done" : "idle" });
        return;
      }
      case "clear.chat": {
        const ok = await askGuardian("Clear conversation?", "Tasks, memories, and history remain intact.");
        if (!ok) { reply("Cancelled.", { cue: "dismiss" }); return; }
        store.clearMessages();
        render();
        return;
      }
      case "help":
        reply([
          "Try these offline anytime:",
          "• \"add task: edit video tomorrow 5 pm\"",
          "• \"kal 6 baje call Rahul yaad dila dena\"",
          "• \"aaj ka plan\" / \"what's my plan today\"",
          "• \"remember that I film on Sundays\"",
          "• \"edit video ho gaya\" / \"done with edit video\"",
          "• \"undo\" · \"stop\" · \"resume\" · \"settings\""
        ].join("\n"), { meta: "Fast-path", cue: "tick" });
        return;
    }
  }

  // Deep path: optional Bring-Your-Own-AI
  if (store.settings.halted) {
    reply("Emergency stop is active. Tap Resume first.", { meta: "Guardian", cue: "warn", state: "stopped" });
    return;
  }
  setState("thinking", "Thinking…");
  try {
    const out = await askAi(store, text, executeTool);
    const meta = out.offline
      ? "Offline"
      : `${PROVIDERS[store.settings.provider]?.label || "AI"}${out.actions?.length ? ` · ${out.actions.length} action${out.actions.length > 1 ? "s" : ""}` : ""}`;
    reply(out.text, { meta, state: out.actions?.some(a => a.ok) ? "done" : "idle", cue: out.actions?.some(a => a.ok) ? "done" : "heard" });
  } catch (err) {
    setState("idle", "Ready");
    const reason = String(err?.message || "Network error").replace(/\.+$/, "");
    reply(`Couldn't reach AI: ${reason}. Local data is unchanged.`, { meta: "Error", cue: "warn" });
  }
}

function emergencyStop(how = "button") {
  store.saveSettings({ halted: true });
  stopSpeaking();
  listener?.stop();
  if (guardianResolver) guardianResolver(false);
  store.recordAction("emergency.stop", `Emergency stop triggered (${how})`, "owner");
  store.addMessage("system", "Emergency stop active. Actions are paused until you resume.");
  playCue("warn", store.settings.sounds);
  setState("stopped", "Stopped");
  render();
}

function resumeAll() {
  store.saveSettings({ halted: false });
  store.recordAction("guardian.resume", "Resumed from emergency stop", "owner");
  store.addMessage("system", "Resumed. Ready for commands.");
  playCue("wake", store.settings.sounds);
  setState("idle", "Ready");
  render();
}

async function initCloudBox() {
  if (store.settings.cloudKey && /^[A-Za-z0-9_-]{43}$/.test(store.settings.cloudKey)) {
    try {
      cloudBox = await openBox(store.settings.cloudKey);
      return true;
    } catch {
      cloudBox = null;
      return false;
    }
  }
  cloudBox = null;
  return false;
}

async function syncWithPc() {
  if (syncing) return { ok: false, message: "Sync already running." };
  const url = (store.settings.cloudUrl || "").replace(/\/+$/, "");
  if (!url || !await initCloudBox()) {
    return { ok: false, message: "Enter node URL and 43-char key first." };
  }
  syncing = true;
  try {
    const call = (path, opts = {}) => fetch(url + path, {
      ...opts,
      headers: {
        authorization: "Bearer " + cloudBox.token,
        "content-type": "application/json"
      }
    });
    // Flush queued items
    for (const q of [...store.syncQueue]) {
      const r = await call("/v1/inbox", {
        method: "POST",
        body: JSON.stringify({ id: q.id, box: await cloudBox.seal("inbox:" + q.id, q) })
      });
      if (!r.ok) throw new Error(`Upload failed (${r.status})`);
      store.syncQueue = store.syncQueue.filter(x => x.id !== q.id);
      store.saveSyncQueue();
      store.savePcSent([...store.pcSent, q]);
    }
    // Pull latest PC snapshot
    const r = await call("/v1/snapshot");
    if (r.status === 401) throw new Error("Pairing key rejected. Pair again.");
    if (r.ok) {
      const d = await r.json();
      if (d.seq > (store.pcSnap?.seq ?? 0)) {
        const snap = await cloudBox.unseal("snapshot:" + d.seq, d.box);
        store.savePcSnap({ ...snap, seq: d.seq });
        // Merge PC lead/next tasks without duplicating
        const existingPc = new Set(store.tasks.filter(t => t.pcId).map(t => t.pcId));
        const incoming = [];
        if (snap.leadId && snap.lead) incoming.push({ pcId: snap.leadId, title: snap.lead });
        for (const item of snap.next || []) {
          if (item.id && item.title) incoming.push({ pcId: item.id, title: item.title });
        }
        for (const it of incoming) {
          if (!existingPc.has(it.pcId)) {
            store.tasks.push({
              id: "pc_" + it.pcId,
              pcId: it.pcId,
              title: it.title,
              dueAt: null,
              hasTime: false,
              priority: "normal",
              done: false,
              doneAt: null,
              createdAt: snap.at || Date.now(),
              source: "pc"
            });
          }
        }
        store.saveTasks();
      }
    }
    render();
    return { ok: true, message: "Synced." };
  } catch (err) {
    return { ok: false, message: err?.message || "Offline." };
  } finally {
    syncing = false;
  }
}

function toggleMic() {
  if (store.settings.halted) { setState("stopped", "Stopped"); return; }
  if (!voiceSupported.input) {
    reply("Voice recognition isn't supported in this browser.", { cue: "warn" });
    return;
  }
  if (listener?.listening) {
    listener.stop();
    setState("idle", "Ready");
    return;
  }
  stopSpeaking();
  listener = createListener({
    language: store.settings.language,
    onStart: () => {
      playCue("wake", store.settings.sounds);
      setState("listening", "Listening…");
    },
    onInterim: (text) => { $("input").value = text; },
    onResult: (text) => {
      $("input").value = "";
      playCue("heard", store.settings.sounds);
      const mode = document.querySelector("[name=mode]:checked")?.value || "auto";
      handleInput(text, mode);
    },
    onError: (err) => {
      setState("idle", err === "not-allowed" ? "Mic blocked" : "Ready", 2000);
    },
    onEnd: () => {
      if (document.body.dataset.state === "listening") setState("idle", "Ready");
    }
  });
  listener?.start();
}

// Wire DOM events
document.querySelectorAll(".tab").forEach(btn => {
  btn.onclick = () => switchTab(btn.dataset.tab);
});

document.querySelectorAll(".seg").forEach(btn => {
  btn.onclick = () => {
    activeMemTab = btn.dataset.memTab;
    document.querySelectorAll(".seg").forEach(b => {
      const m = b.dataset.memTab === activeMemTab;
      b.classList.toggle("is-active", m);
      b.setAttribute("aria-selected", String(m));
    });
    renderMemory();
  };
});

$("mem-search").oninput = () => renderMemory();

$("aperture-btn").onclick = () => {
  if (voiceSupported.input && activeTab !== "settings") toggleMic();
  else switchTab("ask");
};

$("stop-btn").onclick = () => {
  if (store.settings.halted) resumeAll();
  else emergencyStop("top-button");
};

$("mic-btn").onclick = toggleMic;

$("composer").onsubmit = (e) => {
  e.preventDefault();
  const val = $("input").value;
  if (!val.trim()) return;
  $("input").value = "";
  const mode = document.querySelector("[name=mode]:checked")?.value || "auto";
  handleInput(val, mode);
};

$("quick-prompts").onclick = (e) => {
  const chip = e.target.closest("[data-prompt]");
  if (!chip) return;
  handleInput(chip.dataset.prompt, "auto");
};

$("guardian-yes").onclick = () => guardianResolver?.(true);
$("guardian-no").onclick = () => guardianResolver?.(false);

$("verify-ledger-btn").onclick = async () => {
  const res = await store.verifyLedger();
  const elStatus = $("ledger-status");
  if (res.ok) {
    elStatus.textContent = `Chain intact (${res.count} entries).`;
    elStatus.className = "small green";
    playCue("done", store.settings.sounds);
  } else {
    elStatus.textContent = `Integrity mismatch at #${res.brokenAt}!`;
    elStatus.className = "small warn";
    playCue("warn", store.settings.sounds);
  }
};

// Settings bindings
$("set-provider").onchange = () => {
  const p = $("set-provider").value;
  store.saveSettings({ provider: p, model: "" });
  renderSettings();
  applyAppearance();
};
$("set-api-key").onchange = () => store.saveSettings({ apiKey: $("set-api-key").value.trim() });
$("set-model").onchange = () => store.saveSettings({ model: $("set-model").value.trim() });
$("set-base-url").onchange = () => store.saveSettings({ baseUrl: $("set-base-url").value.trim() });
$("set-language").onchange = () => store.saveSettings({ language: $("set-language").value });
$("set-eye").onchange = () => { store.saveSettings({ eyeStyle: $("set-eye").value }); applyAppearance(); };
$("set-address").onchange = () => store.saveSettings({ addressAs: $("set-address").value.trim() });
$("set-voice-out").onchange = () => store.saveSettings({ voiceOutput: $("set-voice-out").checked });
$("set-sounds").onchange = () => store.saveSettings({ sounds: $("set-sounds").checked });
$("set-motion").onchange = () => { store.saveSettings({ reducedMotion: $("set-motion").checked }); applyAppearance(); };
$("set-cloud-url").onchange = () => store.saveSettings({ cloudUrl: $("set-cloud-url").value.trim() });
$("set-cloud-key").onchange = () => store.saveSettings({ cloudKey: $("set-cloud-key").value.trim() });

$("test-ai-btn").onclick = async () => {
  $("test-ai-result").textContent = "Testing…";
  const res = await testAiConnection(store.settings, (resolved) => {
    store.saveSettings({ model: resolved });
    $("set-model").value = resolved;
  });
  $("test-ai-result").textContent = res.message;
  $("test-ai-result").className = `small ${res.ok ? "green" : "warn"}`;
};

const runSyncUi = async () => {
  $("sync-result").textContent = "Syncing…";
  const res = await syncWithPc();
  $("sync-result").textContent = res.message;
  $("sync-result").className = `small ${res.ok ? "green" : "warn"}`;
};
$("sync-now-btn").onclick = runSyncUi;
$("pc-sync-btn").onclick = runSyncUi;

$("export-btn").onclick = () => {
  const blob = new Blob([store.exportJson()], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `itachi-mobile-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  playCue("done", store.settings.sounds);
};

$("import-input").onchange = async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const info = store.importJson(await file.text());
    playCue("done", store.settings.sounds);
    setState("done", `Imported ${info.tasks} tasks, ${info.memories} notes`, 2200);
    render();
  } catch (err) {
    playCue("warn", store.settings.sounds);
    alert(`Import failed: ${err.message}`);
  }
  e.target.value = "";
};

$("clear-chat-btn").onclick = async () => {
  const ok = await askGuardian("Clear conversation?", "Tasks, notes, and ledger are kept.");
  if (!ok) return;
  store.clearMessages();
  playCue("dismiss", store.settings.sounds);
  render();
};

$("wipe-btn").onclick = async () => {
  const ok = await askGuardian("Erase ALL local data?", "Deletes tasks, memories, API key, chat, and ledger from this device.");
  if (!ok) return;
  store.wipeAll();
  playCue("dismiss", store.settings.sounds);
  setState("idle", "Reset");
  render();
};

// Initial boot
if (store.settings.halted) setState("stopped", "Stopped");
applyAppearance();
initCloudBox().then(ok => { if (ok) syncWithPc(); });
const startHash = location.hash.replace("#", "");
if (["today", "ask", "memory", "settings"].includes(startHash)) switchTab(startHash);
else render();

window.addEventListener("online", () => { if (cloudBox) syncWithPc(); });
navigator.serviceWorker?.register("sw.js").catch(() => {});

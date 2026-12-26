// Local storage + append-only SHA-256 hash-chained Guardian action ledger.
// All personal data stays strictly on the device unless the user enables an AI provider or PC sync.
const PREFIX = "itachi_mobile_v1_";

export const DEFAULT_SETTINGS = {
  provider: "none",       // none | gemini | openai | openrouter | groq | anthropic | custom
  apiKey: "",
  model: "",
  baseUrl: "",
  language: "en-IN",      // en-IN | en-US | hi-IN
  voiceInput: true,
  voiceOutput: false,
  sounds: true,
  reducedMotion: false,
  eyeStyle: "aperture",   // aperture | focus (MIT-licensed gold deep focus pattern)
  addressAs: "",          // optional e.g. "Sir"
  halted: false,          // emergency stop state
  cloudUrl: "",           // optional Cloudflare worker URL for PC sync
  cloudKey: ""            // optional 43-char base64url pairing key
};

const read = (key, fallback) => {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
};

const write = (key, value) => {
  localStorage.setItem(PREFIX + key, JSON.stringify(value));
};

export function uid(prefix = "id") {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const buf = await crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
  }
  // Fallback non-cryptographic checksum for insecure HTTP testing contexts only
  let h = 2166136261;
  for (const b of bytes) { h ^= b; h = Math.imul(h, 16777619); }
  return "fnv_" + (h >>> 0).toString(16).padStart(8, "0");
}

function canonicalEntry(e) {
  return JSON.stringify({
    seq: e.seq,
    at: e.at,
    capability: e.capability,
    origin: e.origin,
    summary: e.summary,
    prevHash: e.prevHash
  });
}

export class ItachiStore {
  constructor() {
    this.settings = { ...DEFAULT_SETTINGS, ...read("settings", {}) };
    this.tasks = read("tasks", []);
    this.memories = read("memories", []);
    this.messages = read("messages", []);
    this.ledger = read("ledger", []);
    this.syncQueue = read("sync_queue", []);
    this.pcSnap = read("pc_snap", null);
    this.pcSent = read("pc_sent", []);
    this.lastUndo = null;
  }

  saveSettings(patch) {
    this.settings = { ...this.settings, ...patch };
    write("settings", this.settings);
    return this.settings;
  }

  saveTasks() { write("tasks", this.tasks); }
  saveMemories() { write("memories", this.memories); }
  saveMessages() { write("messages", this.messages.slice(-120)); }
  saveLedger() { write("ledger", this.ledger.slice(-300)); }
  saveSyncQueue() { write("sync_queue", this.syncQueue); }
  savePcSnap(snap) { this.pcSnap = snap; write("pc_snap", snap); }
  savePcSent(sent) { this.pcSent = sent.slice(-50); write("pc_sent", this.pcSent); }

  async recordAction(capability, summary, origin = "owner") {
    const prev = this.ledger[this.ledger.length - 1];
    const entry = {
      seq: prev ? prev.seq + 1 : 1,
      at: Date.now(),
      capability,
      origin,
      summary: String(summary).slice(0, 200),
      prevHash: prev ? prev.hash : "0".repeat(64)
    };
    entry.hash = await sha256Hex(canonicalEntry(entry));
    this.ledger.push(entry);
    this.saveLedger();
    return entry;
  }

  async verifyLedger() {
    let expectedPrev = this.ledger.length && this.ledger[0].seq > 1
      ? this.ledger[0].prevHash
      : "0".repeat(64);
    for (let i = 0; i < this.ledger.length; i++) {
      const e = this.ledger[i];
      if (i > 0 && e.prevHash !== expectedPrev) {
        return { ok: false, brokenAt: e.seq, count: this.ledger.length };
      }
      const recomputed = await sha256Hex(canonicalEntry(e));
      if (recomputed !== e.hash) {
        return { ok: false, brokenAt: e.seq, count: this.ledger.length };
      }
      expectedPrev = e.hash;
    }
    return { ok: true, count: this.ledger.length };
  }

  addTask({ title, dueAt = null, hasTime = false, priority = "normal", source = "local", origin = "owner" }) {
    const clean = String(title || "").trim();
    if (!clean) return null;
    const task = {
      id: uid("t"),
      title: clean,
      dueAt: dueAt ? Number(new Date(dueAt).getTime()) : null,
      hasTime: Boolean(hasTime),
      priority,
      done: false,
      doneAt: null,
      createdAt: Date.now(),
      source
    };
    this.tasks.unshift(task);
    this.saveTasks();
    this.lastUndo = { type: "task.add", id: task.id, label: `added "${task.title}"` };
    this.recordAction("task.write", `Added task: ${task.title}`, origin);
    return task;
  }

  findTask(query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return null;
    const open = this.tasks.filter(t => !t.done);
    return (
      open.find(t => t.id === query) ||
      open.find(t => t.title.toLowerCase() === q) ||
      open.find(t => t.title.toLowerCase().includes(q)) ||
      this.tasks.find(t => t.id === query || t.title.toLowerCase().includes(q)) ||
      null
    );
  }

  completeTask(idOrQuery, origin = "owner") {
    const task = this.findTask(idOrQuery);
    if (!task) return null;
    const prevDone = task.done;
    task.done = true;
    task.doneAt = Date.now();
    this.saveTasks();
    this.lastUndo = { type: "task.done", id: task.id, prevDone, label: `completed "${task.title}"` };
    this.recordAction("task.done", `Completed task: ${task.title}`, origin);
    return task;
  }

  reopenTask(id) {
    const task = this.tasks.find(t => t.id === id);
    if (!task) return null;
    task.done = false;
    task.doneAt = null;
    this.saveTasks();
    this.recordAction("task.write", `Reopened task: ${task.title}`, "owner");
    return task;
  }

  deleteTask(id, origin = "owner") {
    const idx = this.tasks.findIndex(t => t.id === id);
    if (idx < 0) return null;
    const [removed] = this.tasks.splice(idx, 1);
    this.saveTasks();
    this.lastUndo = { type: "task.delete", task: removed, label: `deleted "${removed.title}"` };
    this.recordAction("task.delete", `Deleted task: ${removed.title}`, origin);
    return removed;
  }

  addMemory(text, { source = "local", origin = "owner" } = {}) {
    const clean = String(text || "").trim();
    if (!clean) return null;
    const mem = { id: uid("m"), text: clean, createdAt: Date.now(), source };
    this.memories.unshift(mem);
    this.saveMemories();
    this.lastUndo = { type: "memory.add", id: mem.id, label: `saved note "${mem.text.slice(0, 40)}"` };
    this.recordAction("memory.write", `Remembered: ${clean.slice(0, 80)}`, origin);
    return mem;
  }

  deleteMemory(id, origin = "owner") {
    const idx = this.memories.findIndex(m => m.id === id);
    if (idx < 0) return null;
    const [removed] = this.memories.splice(idx, 1);
    this.saveMemories();
    this.recordAction("memory.delete", `Deleted note: ${removed.text.slice(0, 80)}`, origin);
    return removed;
  }

  searchMemories(query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return this.memories.slice(0, 20);
    const terms = q.split(/\s+/).filter(Boolean);
    return this.memories.filter(m => {
      const hay = m.text.toLowerCase();
      return terms.some(t => hay.includes(t));
    });
  }

  addMessage(role, text, meta = null) {
    const msg = { id: uid("msg"), role, text: String(text), meta, at: Date.now() };
    this.messages.push(msg);
    this.saveMessages();
    return msg;
  }

  clearMessages() {
    this.messages = [];
    this.saveMessages();
    this.recordAction("chat.clear", "Cleared conversation", "owner");
  }

  undoLast() {
    const u = this.lastUndo;
    if (!u) return null;
    this.lastUndo = null;
    if (u.type === "task.add") {
      this.tasks = this.tasks.filter(t => t.id !== u.id);
      this.saveTasks();
    } else if (u.type === "task.done") {
      const t = this.tasks.find(x => x.id === u.id);
      if (t) { t.done = u.prevDone; t.doneAt = null; this.saveTasks(); }
    } else if (u.type === "task.delete" && u.task) {
      this.tasks.unshift(u.task);
      this.saveTasks();
    } else if (u.type === "memory.add") {
      this.memories = this.memories.filter(m => m.id !== u.id);
      this.saveMemories();
    }
    this.recordAction("undo", `Undid: ${u.label}`, "owner");
    return u.label;
  }

  getBriefing(now = Date.now()) {
    const open = this.tasks.filter(t => !t.done);
    const overdue = open.filter(t => t.dueAt && t.dueAt < now);
    const endOfDay = new Date(now);
    endOfDay.setHours(23, 59, 59, 999);
    const todayDue = open.filter(t => t.dueAt && t.dueAt >= now && t.dueAt <= endOfDay.getTime());
    const upcoming = open
      .filter(t => t.dueAt && t.dueAt > endOfDay.getTime())
      .sort((a, b) => a.dueAt - b.dueAt);
    const unscheduled = open.filter(t => !t.dueAt);

    const ordered = [
      ...overdue.sort((a, b) => a.dueAt - b.dueAt),
      ...todayDue.sort((a, b) => a.dueAt - b.dueAt),
      ...upcoming,
      ...unscheduled
    ];

    const lead = ordered[0] || null;
    const next = ordered.slice(1);
    return {
      lead,
      next,
      overdue,
      todayCount: overdue.length + todayDue.length,
      openCount: open.length,
      doneCount: this.tasks.filter(t => t.done).length
    };
  }

  enqueueSync(item) {
    const entry = { ...item, id: crypto.randomUUID ? crypto.randomUUID() : uid("sync"), at: Date.now() };
    this.syncQueue.push(entry);
    this.saveSyncQueue();
    return entry;
  }

  exportJson() {
    return JSON.stringify({
      app: "ITACHI Mobile",
      version: 1,
      exportedAt: new Date().toISOString(),
      tasks: this.tasks,
      memories: this.memories,
      ledger: this.ledger
    }, null, 2);
  }

  importJson(raw) {
    const data = JSON.parse(raw);
    if (!Array.isArray(data.tasks) && !Array.isArray(data.memories)) {
      throw new Error("Invalid backup format.");
    }
    const taskIds = new Set(this.tasks.map(t => t.id));
    for (const t of data.tasks || []) {
      if (t && t.title && !taskIds.has(t.id)) {
        this.tasks.push({
          id: t.id || uid("t"),
          title: String(t.title),
          dueAt: t.dueAt || null,
          hasTime: Boolean(t.hasTime),
          priority: t.priority || "normal",
          done: Boolean(t.done),
          doneAt: t.doneAt || null,
          createdAt: t.createdAt || Date.now(),
          source: t.source || "local"
        });
      }
    }
    const memIds = new Set(this.memories.map(m => m.id));
    for (const m of data.memories || []) {
      if (m && m.text && !memIds.has(m.id)) {
        this.memories.push({
          id: m.id || uid("m"),
          text: String(m.text),
          createdAt: m.createdAt || Date.now(),
          source: m.source || "local"
        });
      }
    }
    this.saveTasks();
    this.saveMemories();
    this.recordAction("backup.import", "Imported backup data", "owner");
    return { tasks: (data.tasks || []).length, memories: (data.memories || []).length };
  }

  wipeAll() {
    this.tasks = [];
    this.memories = [];
    this.messages = [];
    this.ledger = [];
    this.syncQueue = [];
    this.pcSnap = null;
    this.pcSent = [];
    this.lastUndo = null;
    ["tasks", "memories", "messages", "ledger", "sync_queue", "pc_snap", "pc_sent"].forEach(k => localStorage.removeItem(PREFIX + k));
    this.saveSettings({ apiKey: "", cloudKey: "", cloudUrl: "", halted: false });
  }
}

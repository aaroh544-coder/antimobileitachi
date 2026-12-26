// Optional Bring-Your-Own-AI client running directly from the phone browser.
// Supports Gemini, OpenAI, OpenRouter, Groq, Anthropic, and custom OpenAI-compatible servers.
// API keys are sent only to the chosen provider endpoint and stored only in localStorage.

export const PROVIDERS = {
  none: { label: "Offline only (no key)", defaultModel: "", baseUrl: "" },
  gemini: {
    label: "Google Gemini",
    defaultModel: "gemini-flash-latest",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai"
  },
  openai: {
    label: "OpenAI (ChatGPT)",
    defaultModel: "gpt-4o-mini",
    baseUrl: "https://api.openai.com/v1"
  },
  openrouter: {
    label: "OpenRouter",
    defaultModel: "meta-llama/llama-3.3-70b-instruct:free",
    baseUrl: "https://openrouter.ai/api/v1"
  },
  groq: {
    label: "Groq",
    defaultModel: "llama-3.3-70b-versatile",
    baseUrl: "https://api.groq.com/openai/v1"
  },
  anthropic: {
    label: "Anthropic (Claude)",
    defaultModel: "claude-3-5-haiku-latest",
    baseUrl: "https://api.anthropic.com/v1"
  },
  custom: {
    label: "Custom OpenAI URL (Ollama / LM Studio)",
    defaultModel: "llama3.2",
    baseUrl: "http://localhost:11434/v1"
  }
};

const NON_CHAT_RE = /embed|whisper|tts|audio|image|imagen|veo|lyria|dall-e|moderation|realtime|transcri|-live|guard|sora|babbage|davinci|-search|computer-use|robotics|aqa/i;

const TOOLS = [
  {
    type: "function",
    function: {
      name: "add_task",
      description: "Add a task or reminder for the user.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short clear task title." },
          due: { type: "string", description: "Optional ISO date/time or natural date like 'tomorrow 5pm'." }
        },
        required: ["title"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "complete_task",
      description: "Mark an existing open task as done.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Task ID or title substring." }
        },
        required: ["query"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "delete_task",
      description: "Request deletion of a task (Guardian will ask the user first).",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Task ID or title substring." }
        },
        required: ["query"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "remember_note",
      description: "Save a durable memory or note for the user.",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "The note to remember." }
        },
        required: ["text"]
      }
    }
  },
  {
    type: "function",
    function: {
      name: "recall_memories",
      description: "Search saved memories and notes.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Keywords to search." }
        },
        required: ["query"]
      }
    }
  }
];

function buildSystemPrompt(store) {
  const brief = store.getBriefing();
  const openList = [brief.lead, ...brief.next]
    .filter(Boolean)
    .slice(0, 12)
    .map(t => `- [${t.id}] ${t.title}${t.dueAt ? ` (due ${new Date(t.dueAt).toLocaleString()})` : ""}`)
    .join("\n");
  const memList = store.memories
    .slice(0, 10)
    .map(m => `- ${m.text}`)
    .join("\n");
  const nameNote = store.settings.addressAs ? `You may address the user as "${store.settings.addressAs}" at most once.` : "";
  return [
    "You are ITACHI, a calm, concise personal AI assistant running on the user's phone.",
    "Match the user's language (English, Hindi, or Hinglish). Keep replies short, plain, and practical: answer first, then the reason.",
    nameNote,
    `Current local time: ${new Date().toLocaleString()}.`,
    openList ? `Open tasks:\n${openList}` : "Open tasks: none.",
    memList ? `Recent memories:\n${memList}` : "Recent memories: none.",
    "When the user wants to add/complete/delete a task or remember/search something, use the provided tools."
  ].filter(Boolean).join("\n\n");
}

function normalizeModel(provider, raw) {
  const clean = String(raw || "").trim();
  if (provider === "gemini" && clean.startsWith("models/")) {
    return clean.slice(7);
  }
  return clean;
}

function endpointFor(settings, modelOverride = "") {
  const meta = PROVIDERS[settings.provider] || PROVIDERS.none;
  const base = (settings.baseUrl || meta.baseUrl || "").replace(/\/+$/, "");
  const model = normalizeModel(settings.provider, modelOverride || settings.model || meta.defaultModel);
  return { base, model };
}

/**
 * Extracts a clean, key-redacted error message from OpenAI, Anthropic, or Gemini array error payloads.
 */
export function extractErrorMessage(providerId, status, rawText) {
  const label = PROVIDERS[providerId]?.label || "AI provider";
  let detail = "";
  try {
    let parsed = JSON.parse(rawText);
    if (Array.isArray(parsed) && parsed.length > 0) parsed = parsed[0];
    if (typeof parsed?.error === "string") detail = parsed.error;
    else if (typeof parsed?.error?.message === "string") detail = parsed.error.message;
    else if (typeof parsed?.message === "string") detail = parsed.message;
  } catch {
    // Non-JSON response body
  }
  detail = detail
    .replace(/\s+/g, " ")
    .replace(/\b(sk|gsk|AIza)[\w\-*.]{4,}/g, "…")
    .trim();
  if (detail.length > 160) detail = detail.slice(0, 160) + "…";

  if (status === 401 || status === 403) {
    return `${label} refused the API key. Check that you copied it completely.`;
  }
  if (status === 404) {
    return `${label} didn't recognize that model${detail ? ` (${detail})` : ""}. Try Settings → Test connection to pick an available model.`;
  }
  if (status === 429) {
    return `${label} rate limit reached${detail ? ` (${detail})` : ""}.`;
  }
  return detail ? `${label} error (${status}): ${detail}` : `HTTP ${status} from ${label}`;
}

/**
 * Picks the best chat-capable model from a /models response.
 */
export function pickBestModel(providerId, rawJson) {
  const data = typeof rawJson === "string" ? JSON.parse(rawJson) : rawJson;
  const list = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
  const ids = [...new Set(
    list
      .map(m => normalizeModel(providerId, m?.id || m?.name || ""))
      .filter(id => id && (providerId === "custom" || !NON_CHAT_RE.test(id)))
  )];

  const first = (re) => ids.find(id => re.test(id));
  let best = null;
  if (providerId === "gemini") {
    best =
      first(/^gemini-flash-latest$/i) ||
      first(/^gemini-3\.\d+-flash-lite$/i) ||
      first(/^gemini-3\.\d+-flash$/i) ||
      first(/flash-lite/i) ||
      first(/flash/i);
  } else if (providerId === "openai") {
    best = first(/^gpt-[\d.]+-mini$/i) || first(/^gpt-\d/i);
  } else if (providerId === "anthropic") {
    best = first(/haiku|sonnet/i) || first(/claude/i);
  } else if (providerId === "openrouter") {
    best = first(/:free$/i);
  } else if (providerId === "groq") {
    best = first(/llama.*70b/i) || first(/llama/i);
  }
  return { models: ids, best: best || ids[0] || null };
}

export async function listModels(settings) {
  const { base } = endpointFor(settings);
  if (!base) throw new Error("No API base URL configured.");
  const headers = {};
  if (settings.provider === "anthropic") {
    headers["x-api-key"] = settings.apiKey;
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
  } else if (settings.apiKey) {
    headers.authorization = `Bearer ${settings.apiKey}`;
  }
  const path = settings.provider === "anthropic" ? "/models?limit=100" : "/models";
  const res = await fetch(`${base}${path}`, { headers });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(extractErrorMessage(settings.provider, res.status, text));
    err.status = res.status;
    throw err;
  }
  return pickBestModel(settings.provider, text);
}

async function callAnthropic(settings, system, messages, modelOverride = "") {
  const { base, model } = endpointFor(settings, modelOverride);
  const res = await fetch(`${base}/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": settings.apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true"
    },
    body: JSON.stringify({
      model,
      max_tokens: 600,
      system,
      messages: messages.map(m => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content }))
    })
  });
  const raw = await res.text();
  if (!res.ok) {
    const err = new Error(extractErrorMessage("anthropic", res.status, raw));
    err.status = res.status;
    throw err;
  }
  const data = JSON.parse(raw);
  const text = (data.content || []).filter(b => b.type === "text").map(b => b.text).join("\n");
  return { text: text || "Done.", toolCalls: [], model };
}

async function callOpenAiCompatible(settings, system, messages, withTools = true, modelOverride = "") {
  const { base, model } = endpointFor(settings, modelOverride);
  if (!base) throw new Error("No API base URL configured.");
  const headers = { "content-type": "application/json" };
  if (settings.apiKey) headers.authorization = `Bearer ${settings.apiKey}`;
  if (settings.provider === "openrouter") {
    headers["X-Title"] = "ITACHI Mobile";
  }

  const body = {
    model,
    messages: [{ role: "system", content: system }, ...messages],
    temperature: 0.4,
    max_tokens: 600
  };
  if (withTools) {
    body.tools = TOOLS;
    body.tool_choice = "auto";
  }

  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify(body)
  });
  const raw = await res.text();
  if (!res.ok) {
    const err = new Error(extractErrorMessage(settings.provider, res.status, raw));
    err.status = res.status;
    throw err;
  }
  const data = JSON.parse(raw);
  const msg = data?.choices?.[0]?.message || {};
  return {
    text: typeof msg.content === "string" ? msg.content.trim() : "",
    toolCalls: Array.isArray(msg.tool_calls) ? msg.tool_calls : [],
    model
  };
}

async function sendWithFallback(settings, system, messages, withTools, onModelResolved) {
  const doCall = (override) => settings.provider === "anthropic"
    ? callAnthropic(settings, system, messages, override)
    : callOpenAiCompatible(settings, system, messages, withTools, override);

  try {
    return await doCall("");
  } catch (err) {
    // If a provider returns 404 (e.g. deprecated Gemini model ID), discover available models and retry once.
    if (err?.status === 404) {
      const tried = endpointFor(settings).model;
      try {
        const { models, best } = await listModels(settings);
        const alt = (best && best !== tried ? best : models.find(m => m !== tried)) || null;
        if (alt) {
          const retry = await doCall(alt);
          onModelResolved?.(alt);
          return retry;
        }
      } catch {
        // Keep the original 404 error message
      }
    }
    throw err;
  }
}

export async function askAi(store, userText, executeTool) {
  const settings = store.settings;
  if (settings.provider === "none") {
    return {
      text: "Offline fast-path couldn't match that command. Try \"add task: ...\", \"remember ...\", \"aaj ka plan\", or add an AI key in Settings.",
      offline: true,
      actions: []
    };
  }
  if (settings.provider !== "custom" && !settings.apiKey) {
    return {
      text: `Add your ${PROVIDERS[settings.provider]?.label || "AI"} key in Settings to use natural AI chat.`,
      offline: true,
      actions: []
    };
  }

  const system = buildSystemPrompt(store);
  const recent = store.messages
    .filter(m => m.role === "user" || m.role === "assistant")
    .slice(-8)
    .map(m => ({ role: m.role, content: m.text }));
  const convo = [...recent, { role: "user", content: userText }];

  const result = await sendWithFallback(
    settings,
    system,
    convo,
    true,
    (resolvedModel) => store.saveSettings({ model: resolvedModel })
  );

  const actions = [];
  for (const call of result.toolCalls) {
    const fn = call?.function?.name;
    let args = {};
    try { args = JSON.parse(call?.function?.arguments || "{}"); } catch {}
    if (fn && executeTool) {
      const outcome = await executeTool(fn, args);
      if (outcome) actions.push(outcome);
    }
  }

  const summary = result.text || actions.map(a => a.message).join(" ") || "Done.";
  return { text: summary, offline: false, actions, model: result.model };
}

export async function testAiConnection(settings, onModelResolved) {
  if (settings.provider === "none") return { ok: true, message: "Offline fast-path mode active." };
  if (settings.provider !== "custom" && !settings.apiKey) {
    return { ok: false, message: "Paste an API key first." };
  }
  try {
    let picked = "";
    try {
      const { models, best } = await listModels(settings);
      const current = normalizeModel(settings.provider, settings.model);
      if (current && models.includes(current)) {
        picked = current;
      } else if (best) {
        picked = best;
      }
    } catch {
      // Fall back to direct ping with configured/default model
    }
    const testSettings = picked ? { ...settings, model: picked } : settings;
    const reply = await sendWithFallback(
      testSettings,
      "Reply with the single word OK.",
      [{ role: "user", content: "ping" }],
      false,
      (alt) => { picked = alt; }
    );
    const activeModel = reply.model || picked || endpointFor(settings).model;
    if (activeModel && activeModel !== settings.model) {
      onModelResolved?.(activeModel);
    }
    return { ok: true, message: `Connected using ${activeModel}.`, model: activeModel };
  } catch (err) {
    return { ok: false, message: err?.message || "Connection failed." };
  }
}

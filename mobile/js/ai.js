// Optional Bring-Your-Own-AI client running directly from the phone browser.
// Supports Gemini, OpenAI, OpenRouter, Groq, Anthropic, and custom OpenAI-compatible servers.
// API keys are sent only to the chosen provider endpoint and stored only in localStorage.

export const PROVIDERS = {
  none: { label: "Offline only (no key)", defaultModel: "", baseUrl: "" },
  gemini: {
    label: "Google Gemini",
    defaultModel: "gemini-2.5-flash",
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

function endpointFor(settings) {
  const meta = PROVIDERS[settings.provider] || PROVIDERS.none;
  const base = (settings.baseUrl || meta.baseUrl || "").replace(/\/+$/, "");
  const model = settings.model || meta.defaultModel;
  return { base, model };
}

async function callAnthropic(settings, system, messages) {
  const { base, model } = endpointFor(settings);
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
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `HTTP ${res.status} from Anthropic.`);
  }
  const text = (data.content || []).filter(b => b.type === "text").map(b => b.text).join("\n");
  return { text: text || "Done.", toolCalls: [] };
}

async function callOpenAiCompatible(settings, system, messages, withTools = true) {
  const { base, model } = endpointFor(settings);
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
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `HTTP ${res.status} from ${PROVIDERS[settings.provider]?.label || "AI provider"}.`);
  }
  const msg = data?.choices?.[0]?.message || {};
  return {
    text: typeof msg.content === "string" ? msg.content.trim() : "",
    toolCalls: Array.isArray(msg.tool_calls) ? msg.tool_calls : []
  };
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

  const result = settings.provider === "anthropic"
    ? await callAnthropic(settings, system, convo)
    : await callOpenAiCompatible(settings, system, convo, true);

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
  return { text: summary, offline: false, actions };
}

export async function testAiConnection(settings) {
  if (settings.provider === "none") return { ok: true, message: "Offline fast-path mode active." };
  if (settings.provider !== "custom" && !settings.apiKey) {
    return { ok: false, message: "Paste an API key first." };
  }
  try {
    const reply = settings.provider === "anthropic"
      ? await callAnthropic(settings, "Reply with the single word OK.", [{ role: "user", content: "ping" }])
      : await callOpenAiCompatible(settings, "Reply with the single word OK.", [{ role: "user", content: "ping" }], false);
    return { ok: true, message: `Connected (${reply.text.slice(0, 24) || "OK"}).` };
  } catch (err) {
    return { ok: false, message: err?.message || "Connection failed." };
  }
}

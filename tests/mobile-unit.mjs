import assert from "node:assert/strict";
import { parseWhen, routeIntent, formatDue } from "../mobile/js/intents.js";
import { open } from "../mobile/js/box.js";
import { PROVIDERS, extractErrorMessage, pickBestModel } from "../mobile/js/ai.js";

// English, Hindi & Hinglish fast-path intent routing
assert.equal(routeIntent("add task: edit video tomorrow 5 pm")?.name, "task.add");
assert.equal(routeIntent("kal 6 baje call Rahul yaad dila dena")?.name, "task.add");
assert.equal(routeIntent("aaj ka plan")?.name, "agenda");
assert.equal(routeIntent("what's my plan today")?.name, "agenda");
assert.equal(routeIntent("remember that I film on Sundays")?.name, "memory.add");
assert.equal(routeIntent("what did I tell you about Sundays?")?.name, "memory.recall");
assert.equal(routeIntent("edit video ho gaya")?.name, "task.done");
assert.equal(routeIntent("done with edit video")?.name, "task.done");
assert.equal(routeIntent("what time is it")?.name, "time");
assert.equal(routeIntent("time kya hai")?.name, "time");
assert.equal(routeIntent("any issues")?.name, "issues");
assert.equal(routeIntent("kitna kaam bacha")?.name, "remaining");
assert.equal(routeIntent("undo")?.name, "undo");
assert.equal(routeIntent("stop")?.name, "stop");
assert.equal(routeIntent("resume")?.name, "resume");
assert.equal(routeIntent("settings")?.name, "settings.open");
assert.equal(routeIntent("help")?.name, "help");

// Natural-language date/time parsing
const base = new Date(2026, 11, 26, 10, 0, 0).getTime();

const p1 = parseWhen("edit video tomorrow 5 pm", base);
assert.equal(p1.text, "edit video");
assert.equal(p1.hasTime, true);
assert.equal(new Date(p1.at).getDate(), 27);
assert.equal(new Date(p1.at).getHours(), 17);

const p2 = parseWhen("call Rahul kal 6 baje", base);
assert.equal(p2.text, "call Rahul");
assert.equal(p2.hasTime, true);
assert.equal(new Date(p2.at).getDate(), 27);
assert.equal(new Date(p2.at).getHours(), 18);

const p3 = parseWhen("drink water in 20 mins", base);
assert.equal(p3.text, "drink water");
assert.equal(p3.at, base + 20 * 60000);

const p4 = parseWhen("ship build 2027-01-15", base);
assert.equal(p4.text, "ship build");
assert.equal(new Date(p4.at).getFullYear(), 2027);
assert.equal(new Date(p4.at).getMonth(), 0);
assert.equal(new Date(p4.at).getDate(), 15);

assert.ok(formatDue(base + 3600000, true, base).startsWith("Today"));
assert.ok(formatDue(base - 3600000, true, base).startsWith("Late"));

// End-to-end encryption compatibility with cloud/app/box.js
const rawKey = crypto.getRandomValues(new Uint8Array(32));
const keyB64 = btoa(String.fromCharCode(...rawKey)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const box = await open(keyB64);
assert.equal(box.token.length, 43);
const sealed = await box.seal("inbox:test-1", { kind: "task", text: "Sync test" });
const opened = await box.unseal("inbox:test-1", sealed);
assert.deepEqual(opened, { kind: "task", text: "Sync test" });

// Tampered AAD must fail decryption
await assert.rejects(() => box.unseal("inbox:wrong", sealed));

// Gemini provider defaults & error/model handling
assert.equal(PROVIDERS.gemini.defaultModel, "gemini-flash-latest");

const geminiArrErr = extractErrorMessage(
  "gemini",
  404,
  JSON.stringify([{ error: { message: "models/gemini-2.5-flash is not found for API key AIzaSySecretKey123456" } }])
);
assert.ok(geminiArrErr.includes("Google Gemini didn't recognize that model"));
assert.ok(geminiArrErr.includes("not found"));
assert.ok(!geminiArrErr.includes("AIzaSySecretKey123456"), "API key must be redacted");

const picked = pickBestModel("gemini", {
  data: [
    { id: "models/text-embedding-004" },
    { id: "models/gemini-3.5-flash-lite" },
    { id: "models/gemini-flash-latest" },
    { id: "models/imagen-3.0" }
  ]
});
assert.equal(picked.best, "gemini-flash-latest");
assert.ok(!picked.models.includes("text-embedding-004"));
assert.ok(!picked.models.includes("imagen-3.0"));

const pickedLite = pickBestModel("gemini", {
  data: [
    { id: "models/gemini-2.5-flash-tts" },
    { id: "models/gemini-3.5-flash-lite" }
  ]
});
assert.equal(pickedLite.best, "gemini-3.5-flash-lite");

console.log("All mobile unit tests passed.");

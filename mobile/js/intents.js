// Fast-path local natural-language date/time parser & intent router.
// Ported from src/Itachi.Core/Mind/Intents.cs for English, Hindi, and Hinglish.
// Runs in under 1 ms completely offline with zero network calls.

const WEEKDAYS = [
  { words: ["sunday", "ravivar", "raviwar", "itvaar", "रविवार"], day: 0 },
  { words: ["monday", "somvar", "somwar", "सोमवार"], day: 1 },
  { words: ["tuesday", "mangalvar", "mangalwar", "मंगलवार"], day: 2 },
  { words: ["wednesday", "budhvar", "budhwar", "बुधवार"], day: 3 },
  { words: ["thursday", "guruvar", "guruwar", "गुरुवार"], day: 4 },
  { words: ["friday", "shukravar", "shukrawar", "शुक्रवार"], day: 5 },
  { words: ["saturday", "shanivar", "shaniwar", "शनिवार"], day: 6 }
];

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const SMALL_NUMS = {
  a: 1, an: 1, one: 1, ek: 1, "एक": 1,
  two: 2, do: 2, "दो": 2,
  three: 3, teen: 3, "तीन": 3,
  four: 4, char: 4, "चार": 4,
  five: 5, paanch: 5, panch: 5, "पांच": 5, "पाँच": 5,
  six: 6, chhe: 6,
  seven: 7, saat: 7, "सात": 7,
  ten: 10, das: 10, "दस": 10,
  fifteen: 15, pandrah: 15,
  twenty: 20, bees: 20,
  thirty: 30, tees: 30
};

function toNumber(s) {
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  return SMALL_NUMS[s.toLowerCase()] ?? null;
}

/**
 * Parses spoken English, Hindi & Hinglish dates/times.
 * Returns { at: number|null, text: string, hasTime: boolean }.
 */
export function parseWhen(input, nowMs = Date.now()) {
  const now = new Date(nowMs);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let rest = String(input || "").trim();
  let day = null;
  let hours = null;
  let minutes = 0;
  let exact = null;

  const cut = (match) => {
    rest = rest.slice(0, match.index) + " " + rest.slice(match.index + match[0].length);
  };

  // Clock time: 5 pm, 5:30am, 6 baje, 7 बजे
  const clockRe = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|baje|बजे|o'?clock)/i;
  const cm = rest.match(clockRe);
  if (cm) {
    let h = parseInt(cm[1], 10);
    const min = cm[2] ? parseInt(cm[2], 10) : 0;
    const half = cm[3].toLowerCase();
    if (half.startsWith("p") && h < 12) h += 12;
    else if (half.startsWith("a") && h === 12) h = 0;
    else if ((half === "baje" || half === "बजे") && h < 9) h += 12;
    if (h < 24 && min < 60) {
      hours = h;
      minutes = min;
      cut(cm);
    }
  }

  // ISO date: 2026-12-31
  const isoRe = /\b(20\d\d)-(\d\d)-(\d\d)\b/;
  const im = rest.match(isoRe);
  if (im) {
    day = new Date(parseInt(im[1], 10), parseInt(im[2], 10) - 1, parseInt(im[3], 10));
    cut(im);
  } else {
    // 15 jan / jan 15
    const dateRe = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?\b/i;
    const dm = rest.match(dateRe);
    if (dm) {
      const dd = parseInt(dm[1] || dm[4], 10);
      const mm = MONTHS.indexOf((dm[2] || dm[3]).toLowerCase().slice(0, 3));
      if (mm >= 0 && dd >= 1 && dd <= 31) {
        const candidate = new Date(now.getFullYear(), mm, dd);
        if (candidate.getTime() < today.getTime() - 30 * 86400000) {
          candidate.setFullYear(candidate.getFullYear() + 1);
        }
        day = candidate;
        cut(dm);
      }
    } else {
      // Relative: in 20 mins, 2 hours, 3 din mein
      const relRe = /\b(?:in |after )?(\d+|a|an|one|two|three|four|five|six|seven|ten|fifteen|twenty|thirty|ek|do|teen|char|paanch|panch|das|एक|दो|तीन|चार|पांच|पाँच|सात|दस)\s+(minutes?|mins?|hours?|days?|weeks?|din|hafte|ghante|minat|दिन|हफ्ते|घंटे|मिनट)(?:\s+(?:mein|me|baad|में|बाद))?/i;
      const rm = rest.match(relRe);
      if (rm) {
        const n = toNumber(rm[1]);
        if (n !== null) {
          const u = rm[2].toLowerCase();
          if (u.startsWith("mi") || u.startsWith("मि")) exact = nowMs + n * 60000;
          else if (u.startsWith("ho") || u.startsWith("gh") || u.startsWith("घ")) exact = nowMs + n * 3600000;
          else if (u.startsWith("w") || u.startsWith("haf") || u.startsWith("ह")) {
            day = new Date(today.getTime() + n * 7 * 86400000);
          } else {
            day = new Date(today.getTime() + n * 86400000);
          }
          cut(rm);
        }
      } else if (/(?:^|\s)(day after tomorrow|parso|परसों)(?=$|\s|,|\.)/i.test(rest)) {
        const m = rest.match(/(?:^|\s)(day after tomorrow|parso|परसों)(?=$|\s|,|\.)/i);
        day = new Date(today.getTime() + 2 * 86400000);
        cut(m);
      } else if (/(?:^|\s)(tomorrow|tmrw|kal|कल)(?=$|\s|,|\.)/i.test(rest)) {
        const m = rest.match(/(?:^|\s)(tomorrow|tmrw|kal|कल)(?=$|\s|,|\.)/i);
        day = new Date(today.getTime() + 86400000);
        cut(m);
      } else if (/(?:^|\s)(today|tonight|aaj|आज)(?=$|\s|,|\.)/i.test(rest)) {
        const m = rest.match(/(?:^|\s)(today|tonight|aaj|आज)(?=$|\s|,|\.)/i);
        day = new Date(today.getTime());
        cut(m);
      } else {
        for (const w of WEEKDAYS) {
          const re = new RegExp(`(?:^|\\s)(?:next\\s+)?(${w.words.join("|")})(?=$|\\s|,|\\.)`, "i");
          const wm = rest.match(re);
          if (wm) {
            const add = (w.day - now.getDay() + 7) % 7 || 7;
            day = new Date(today.getTime() + add * 86400000);
            cut(wm);
            break;
          }
        }
      }
    }
  }

  if (exact === null && day === null && hours === null) {
    return { at: null, text: input.trim(), hasTime: false };
  }

  // Strip dangling glue words left behind by removing the date
  rest = rest.replace(/\s{2,}/g, " ").replace(/^[\s,.]+|[\s,.]+$/g, "");
  for (let prev = ""; prev !== rest;) {
    prev = rest;
    rest = rest.replace(/(^|\s)(by|on|at|before|for|due|till|until|tak|ko|ke liye|तक|को)$|^(तक|को|tak)\s/i, " ")
      .replace(/\s{2,}/g, " ")
      .replace(/^[\s,.]+|[\s,.]+$/g, "");
  }

  if (exact !== null) {
    return { at: exact, text: rest || input.trim(), hasTime: true };
  }
  const base = day || today;
  const target = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hours ?? 21, minutes, 0, 0);
  if (!day && target.getTime() < nowMs) {
    target.setDate(target.getDate() + 1);
  }
  return { at: target.getTime(), text: rest || input.trim(), hasTime: hours !== null };
}

/**
 * Formats a timestamp relative to now for concise mobile labels.
 */
export function formatDue(ts, hasTime = false, nowMs = Date.now()) {
  if (!ts) return "";
  const d = new Date(ts);
  const now = new Date(nowMs);
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startTarget - startToday) / 86400000);
  const timeStr = hasTime
    ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : "";

  if (ts < nowMs) {
    if (dayDiff === 0) return hasTime ? `Late · ${timeStr}` : "Overdue today";
    if (dayDiff === -1) return hasTime ? `Yesterday · ${timeStr}` : "Yesterday";
    return `${Math.abs(dayDiff)}d late`;
  }
  if (dayDiff === 0) return timeStr ? `Today · ${timeStr}` : "Today";
  if (dayDiff === 1) return timeStr ? `Tomorrow · ${timeStr}` : "Tomorrow";
  if (dayDiff < 7) {
    const wd = d.toLocaleDateString([], { weekday: "short" });
    return timeStr ? `${wd} · ${timeStr}` : wd;
  }
  const shortDate = d.toLocaleDateString([], { day: "numeric", month: "short" });
  return timeStr ? `${shortDate} · ${timeStr}` : shortDate;
}

/**
 * Fast-path intent router. Returns { name, slots } or null when uncertain.
 */
export function routeIntent(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;

  const rules = [
    ["stop", /^(stop[.,]? stop.*|stop talking|stop|abort|freeze|ruko|ruk jao|bas karo|रुको|रुक जाओ|बस करो)[.!]*$/i],
    ["resume", /^(resume|continue|start working again|phir se shuru karo)[.!]*$/i],
    ["undo", /^(undo|undo that|put it back|wapas karo|वापस करो)[.!]*$/i],
    ["settings.open", /^(open |show |go to )?(your |itachi'?s? |the )?(settings|preferences|options)( kholo| khol do)?[.!]*$|^(सेटिंग्स?|सेटिंग) (खोलो|खोल दो)[.!]*$/i],
    ["time", /^(what('?s| is) (the )?)?(time|date|day)( is it| now| today)?( right now)?\??$|^what time is it.*|^(kitne baje|kya time|time kya|kitna baja|aaj ki date|aaj kya din)\b.*|^(कितने बजे|टाइम क्या|क्या समय|क्या टाइम|समय क्या)/i],
    ["agenda", /\b(what should i (do|work on)|my (plan|agenda|priorities|schedule)|today'?s (plan|agenda|priorities|work)|brief me|briefing|what'?s on my plate|aaj (mujhe )?kya (karna|kaam)|aaj ka (plan|kaam|schedule))\b|आज (मुझे )?क्या (करना|काम)|आज का (प्लान|काम)/i],
    ["issues", /\b(any|what) (problems?|issues?|risks?|overdue)\b|\bwhat needs (my )?attention\b|\bkoi (problem|dikkat|issue)\b|कोई (प्रॉब्लम|दिक्कत|समस्या)/i],
    ["remaining", /\bhow much (work|time) (is )?(left|remains?|remaining)\b|\bkitna (kaam|time) (bacha|baaki|baki)\b|कितना काम (बचा|बाकी)/i],
    ["help", /^(help|what can you do|commands|kya kar sakte ho|मदद)\??$/i],
    ["greeting", /^(hi|hello|hey|namaste|yo|good (morning|afternoon|evening)|नमस्ते)[.! ]*(itachi)?[.!]*$/i],
    ["task.list", /^(show|list|view)?\s*(my )?(tasks|todos|to-dos|reminders)( list)?\??$/i],
    ["clear.chat", /^(clear|reset) (the )?(chat|conversation|history)[.!]*$/i]
  ];

  for (const [name, rx] of rules) {
    if (rx.test(s)) return { name, slots: {} };
  }

  // Remember / note
  let m = s.match(/^(?:remember(?: that)?|note(?: down)?|save(?: note| memory)?|yaad rakhna|note karo|याद रखना)[ :,\-]+(.+)$/i);
  if (m) return { name: "memory.add", slots: { text: m[1].trim() } };

  // Recall memory
  m = s.match(/^(?:what did i (?:say|tell you|note)(?: about)?|do you remember|recall|search memory(?: for)?|find note(?: about)?|maine kya bataya(?: tha)?)[ :,\-]*([^?]*)\??$/i);
  if (m) return { name: "memory.recall", slots: { query: m[1].trim() } };

  // Add task / reminder (EN + Hinglish + HI)
  m = s.match(/^(?:add(?: a)? task|new task|todo|to-?do|remind me(?: to)?|i (?:need|have) to|mujhe yaad (?:dilana|dila dena)|yaad dilana)[ :,\-]+(.+)$/i)
    || s.match(/^(.+?)\s+(?:yaad dila(?:na| dena| do)|याद दिला(?:ना| देना| दो))[.!]*$/i);
  if (m) return { name: "task.add", slots: { raw: m[1].trim() } };

  // Complete task
  m = s.match(/^(?:i(?:'ve| have)?\s+)?(?:finished|completed|done with|just finished|mark done|complete)\s+(?:with\s+)?(.+?)[.!]*$/i)
    || s.match(/^(.+?)\s+(?:is )?(?:done|finished|complete|ho gaya|ho gayi|khatam|हो गया|हो गई|खत्म|ख़त्म)[.!]*$/i);
  if (m && m[1].trim().length >= 2) return { name: "task.done", slots: { task: m[1].trim() } };

  return null;
}

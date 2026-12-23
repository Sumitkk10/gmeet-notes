const STORAGE_PREFIX = "meet-notes:transcript:";
const STATE_KEY = "meet-notes:state";

let active = false;
let observer;
const recentlySeen = new Map();

function meetingKey() {
  return new URL(location.href).pathname.split("/").filter(Boolean)[0] || "current-meeting";
}

function clean(value) {
  return value.replace(/\s+/g, " ").trim();
}

function collectCaptionLines() {
  // Meet's caption markup changes periodically. Prefer live regions and known
  // caption containers, then retain only short, visible text fragments.
  const candidates = document.querySelectorAll(
    '[aria-live="polite"], [aria-live="assertive"], [data-caption], .a4cQT, .ygicle'
  );
  const lines = [];
  for (const root of candidates) {
    if (!(root instanceof HTMLElement) || !root.innerText) continue;
    const text = clean(root.innerText);
    if (!text || text.length > 500) continue;
    if (root.getClientRects().length === 0) continue;
    lines.push(text);
  }
  return [...new Set(lines)];
}

async function appendLine(text) {
  const now = Date.now();
  // Mutations in neighboring Meet controls can expose the same caption again.
  const prior = recentlySeen.get(text);
  if (prior && now - prior < 30000) return;
  recentlySeen.set(text, now);
  if (recentlySeen.size > 200) {
    for (const [line, at] of recentlySeen) {
      if (now - at > 30000 || recentlySeen.size > 160) recentlySeen.delete(line);
      if (recentlySeen.size <= 160) break;
    }
  }
  const key = `${STORAGE_PREFIX}${meetingKey()}`;
  const data = await chrome.storage.local.get(key);
  const transcript = data[key] || { meetingId: meetingKey(), startedAt: now, lines: [] };
  transcript.lines.push({ text, at: now });
  await chrome.storage.local.set({ [key]: transcript });
}

function scan() {
  if (!active) return;
  for (const line of collectCaptionLines()) void appendLine(line);
}

function startObserver() {
  if (observer) observer.disconnect();
  observer = new MutationObserver(scan);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  scan();
}

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message?.type === "MEET_NOTES_SET_ACTIVE") {
    active = Boolean(message.active);
    chrome.storage.local.set({ [STATE_KEY]: { active, meetingId: meetingKey() } });
    if (active) startObserver();
    else observer?.disconnect();
    reply({ active });
  }
  if (message?.type === "MEET_NOTES_GET_STATE") {
    reply({ active, meetingId: meetingKey() });
  }
  return true;
});

chrome.storage.local.get(STATE_KEY).then(({ [STATE_KEY]: state }) => {
  if (state?.active && state.meetingId === meetingKey()) {
    active = true;
    startObserver();
  }
});

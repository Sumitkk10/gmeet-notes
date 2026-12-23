const statusEl = document.querySelector("#status");
const toggleButton = document.querySelector("#toggle");
const downloadButton = document.querySelector("#download");
const PREFIX = "meet-notes:transcript:";

let tabId;
let meetingId;
let active = false;

function transcriptKey() { return `${PREFIX}${meetingId}`; }

async function refreshTranscript() {
  if (!meetingId) return;
  const data = await chrome.storage.local.get(transcriptKey());
  downloadButton.disabled = !(data[transcriptKey()]?.lines?.length);
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url?.startsWith("https://meet.google.com/")) {
    statusEl.textContent = "Open a Google Meet tab to capture captions.";
    return;
  }
  tabId = tab.id;
  meetingId = new URL(tab.url).pathname.split("/").filter(Boolean)[0] || "current-meeting";
  try {
    const state = await chrome.tabs.sendMessage(tabId, { type: "MEET_NOTES_GET_STATE" });
    active = Boolean(state.active);
  } catch {
    statusEl.textContent = "Reload Meet, then open Meet Notes again.";
    return;
  }
  statusEl.textContent = active ? "Capturing captions for this meeting." : "Ready to capture this meeting.";
  toggleButton.textContent = active ? "Stop capture" : "Start capture";
  toggleButton.disabled = false;
  await refreshTranscript();
}

toggleButton.addEventListener("click", async () => {
  active = !active;
  await chrome.tabs.sendMessage(tabId, { type: "MEET_NOTES_SET_ACTIVE", active });
  statusEl.textContent = active ? "Capturing captions for this meeting." : "Capture stopped.";
  toggleButton.textContent = active ? "Stop capture" : "Start capture";
  await refreshTranscript();
});

downloadButton.addEventListener("click", async () => {
  const data = await chrome.storage.local.get(transcriptKey());
  const transcript = data[transcriptKey()];
  const contents = (transcript?.lines || []).map(({ at, text }) => `[${new Date(at).toLocaleTimeString()}] ${text}`).join("\n");
  const blob = new Blob([contents], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `meet-${meetingId}-transcript.txt`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

void init();

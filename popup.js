const statusEl = document.querySelector("#status");
const toggleButton = document.querySelector("#toggle");
const downloadButton = document.querySelector("#download");
const driveStatus = document.querySelector("#drive-status");
const driveDocument = document.querySelector("#drive-document");
const PREFIX = "meet-notes:transcript:";
const LATEST_TRANSCRIPT_KEY = "meet-notes:latest-transcript";
const DRIVE_STATUS_KEY = "meet-notes:drive-status";

let tabId;
let state;
let downloadMeetingId;
let busy = false;
let manuallyStopped = false;
let messageError;

function renderDriveStatus(status) {
  driveStatus.hidden = !status;
  driveDocument.hidden = status?.state !== "saved";
  if (status?.state === "saved") {
    driveStatus.textContent = `Saved to Drive: ${status.title}`;
    driveDocument.href = `https://docs.google.com/document/d/${status.documentId}/edit`;
  } else if (status?.state === "pending") {
    driveStatus.textContent = "Waiting to save to Google Drive…";
  } else if (status?.state === "error") {
    driveStatus.textContent = status.willRetry
      ? "Google Drive upload will retry. The transcript is saved locally."
      : status.message;
  }
}

document.querySelector("#drive-settings").addEventListener("click", () => chrome.runtime.openOptionsPage());

function renderStatus() {
  toggleButton.disabled = busy || !(state?.active || state?.inCall);
  toggleButton.textContent = state?.active ? "Stop capture" : "Start capture";

  if (messageError) statusEl.textContent = messageError;
  else if (state?.active && state.saveFailed) statusEl.textContent = "Could not save the transcript.";
  else if (state?.active && state.captionsOn) statusEl.textContent = "Capturing captions for this meeting.";
  else if (state?.active && state.waitingForCaptions) statusEl.textContent = "Turning on Meet captions…";
  else if (state?.active && state.captionClickFailed) statusEl.textContent = "Meet didn’t turn captions on. Press C in the Meet tab.";
  else if (state?.active) statusEl.textContent = "Captions are off. Press C in the Meet tab to turn them on.";
  else if (state?.inCall) statusEl.textContent = manuallyStopped ? "Capture stopped." : "Ready to capture this meeting.";
  else if (state?.endedMeetingId) statusEl.textContent = "Meeting ended. Capture stopped.";
  else statusEl.textContent = "Join a Google Meet call to start capture.";
}

async function refreshTranscript() {
  const meetingId = state?.inCall ? state.meetingId : (state?.endedMeetingId || state?.meetingId);
  const keys = meetingId ? [`${PREFIX}${meetingId}`, LATEST_TRANSCRIPT_KEY] : [LATEST_TRANSCRIPT_KEY];
  const data = await chrome.storage.local.get(keys);
  const transcript = data[`${PREFIX}${meetingId}`];

  if (transcript?.text || transcript?.lines?.length) {
    downloadMeetingId = meetingId;
  } else {
    downloadMeetingId = state?.inCall ? undefined : data[LATEST_TRANSCRIPT_KEY];
  }
  downloadButton.disabled = busy || !downloadMeetingId;
  downloadButton.textContent = downloadMeetingId && downloadMeetingId !== meetingId
    ? "Download latest transcript" : "Download transcript";
  downloadButton.title = downloadMeetingId ? `Meeting ${downloadMeetingId}` : "";
}

async function refreshState() {
  if (busy) return;
  try {
    const next = tabId === undefined
      ? undefined
      : await chrome.tabs.sendMessage(tabId, { type: "MEET_NOTES_GET_STATE" });
    if (busy) return;
    state = next;
    messageError = undefined;
  } catch {
    if (busy) return;
    state = undefined;
    messageError = "Reload the Meet tab to use capture.";
  }
  renderStatus();
  await refreshTranscript();
}

toggleButton.addEventListener("click", async () => {
  if (busy || !state) return;
  busy = true;
  const active = !state.active;
  renderStatus();
  downloadButton.disabled = true;

  try {
    state = await chrome.tabs.sendMessage(tabId, { type: "MEET_NOTES_SET_ACTIVE", active });
    manuallyStopped = !active;
    messageError = undefined;
  } catch {
    messageError = "Could not reach Meet. Reopen Meet Notes to check capture.";
  } finally {
    busy = false;
    renderStatus();
    await refreshTranscript();
  }
});

downloadButton.addEventListener("click", async () => {
  const meetingId = downloadMeetingId;
  if (!meetingId) return;
  const key = `${PREFIX}${meetingId}`;
  const { [key]: transcript } = await chrome.storage.local.get(key);
  const contents = transcript?.text || (transcript?.lines || [])
    .map(({ at, text }) => `[${new Date(at).toLocaleTimeString()}] ${text}`).join("\n");
  if (!contents) return;

  const blob = new Blob([contents], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `meet-${meetingId}-transcript.txt`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.url?.startsWith("https://meet.google.com/")) tabId = tab.id;
  await refreshState();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (DRIVE_STATUS_KEY in changes) renderDriveStatus(changes[DRIVE_STATUS_KEY].newValue);
    if (LATEST_TRANSCRIPT_KEY in changes || Object.keys(changes).some((key) => key.startsWith(PREFIX))) {
      void refreshTranscript();
    }
  });
  const drive = await chrome.storage.local.get(DRIVE_STATUS_KEY);
  renderDriveStatus(drive[DRIVE_STATUS_KEY]);
  if (tabId !== undefined) setInterval(refreshState, 750);
}

void init();

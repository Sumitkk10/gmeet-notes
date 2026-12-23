importScripts("transcript-store.js", "transcript-downloads.js");

const JOB_PREFIX = "meet-notes:drive-job:";
const STATUS_KEY = "meet-notes:drive-status";
const DRIVE_ALARM = "meet-notes:drive";
const ENDPOINT = /^https:\/\/script\.google\.com\/(?:macros|a\/macros\/[A-Za-z0-9.-]+)\/s\/[A-Za-z0-9_-]+\/exec$/;
const CONNECTION_CODE = /^[0-9a-f]{64}$/;
const CAPTURE_ID = /^[0-9a-f-]{36}$/;
const DOCUMENT_ID = /^[A-Za-z0-9_-]+$/;

let database;
let draining;
let statusWrites = Promise.resolve();

function connectionStorage(mode, action) {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("meet-notes-drive", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("settings");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database.then((db) => new Promise((resolve, reject) => {
    const transaction = db.transaction("settings", mode);
    const request = action(transaction.objectStore("settings"));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  }));
}

function getConnection() {
  return connectionStorage("readonly", (settings) => settings.get("connection"));
}

class UploadError extends Error {
  constructor(message, retryable = false) {
    super(message);
    this.retryable = retryable;
  }
}

async function requestDrive(connection, payload) {
  let response;
  try {
    response = await fetch(connection.url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({ ...payload, code: connection.code }),
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new UploadError("Could not reach the Drive script. Check the connection and try again.", true);
  }

  if (!response.ok) {
    throw new UploadError("Google could not open the Drive script. Check the deployment URL and access.",
      response.status === 429 || response.status >= 500);
  }

  const result = await response.json().catch(() => null);
  if (result?.ok === true) return result;
  if (result?.error === "unauthorized") throw new UploadError("The connection code did not match.");
  if (result?.error === "busy") throw new UploadError("Drive is busy. Meet Notes will try again.", true);
  if (result?.error === "drive") throw new UploadError("The script could not write to Drive. Check its Drive service and permissions.");
  if (result?.error === "invalid") throw new UploadError("The script could not accept this transcript.");
  throw new UploadError("Check that the script is deployed as a web app and accessible from the extension.");
}

async function jobsFor(url) {
  return (await storedEntries(JOB_PREFIX))
    .filter(([, job]) => job.url === url)
    .sort(([, first], [, second]) => first.queuedAt - second.queuedAt);
}

function updateStatus(job, state, details = {}) {
  const write = statusWrites.then(async () => {
    const data = await chrome.storage.local.get(STATUS_KEY);
    const current = data[STATUS_KEY];
    if (current && current.queuedAt > job.queuedAt) return;
    await chrome.storage.local.set({
      [STATUS_KEY]: { captureId: job.captureId, queuedAt: job.queuedAt, title: job.title, state, ...details },
    });
  });
  statusWrites = write.catch(() => {});
  return write;
}

async function queueCapture(connection, { captureId, title, text, transcriptKey }) {
  if (typeof captureId !== "string" || !CAPTURE_ID.test(captureId) ||
      typeof title !== "string" || !title.trim() ||
      typeof text !== "string" || !text.trim()) return;

  const job = { captureId, url: connection.url, title, transcriptKey, queuedAt: Date.now() };
  if (text.length > 1000000) {
    await updateStatus(job, "error", { message: "This transcript is too long for one Google Doc. Download the local copy." });
    return;
  }

  await chrome.storage.local.set({ [`${JOB_PREFIX}${captureId}`]: { ...job, attempts: 0, retryAt: 0 } });
  await updateStatus(job, "pending");
  if (!(await chrome.alarms.get(DRIVE_ALARM))) {
    await chrome.alarms.create(DRIVE_ALARM, { periodInMinutes: 1 });
  }
  void (draining || Promise.resolve()).then(() => runQueue()).catch(reportQueueError);
}

async function uploadJob(connection, key, job) {
  try {
    // Jobs from older versions carry their own text. New jobs point to the
    // finished recording so the pending upload doesn't create a second copy.
    const transcriptKey = `${TRANSCRIPT_PREFIX}${job.captureId}`;
    let text = job.text;
    if (job.transcriptKey === transcriptKey) {
      const data = await chrome.storage.local.get(transcriptKey);
      text = data[transcriptKey]?.text;
      if (!text) {
        await chrome.storage.local.remove(key);
        return;
      }
    }
    const result = await requestDrive(connection, {
      action: "save",
      captureId: job.captureId,
      title: job.title,
      text,
    });
    if (typeof result.documentId !== "string" || !DOCUMENT_ID.test(result.documentId)) {
      throw new UploadError("The script did not return a Google Doc link.");
    }
    await changeTranscripts(async () => {
      await updateStatus(job, "saved", { documentId: result.documentId });
      if (job.transcriptKey === transcriptKey) await removeTranscripts([transcriptKey]);
      await chrome.storage.local.remove(key);
    });
  } catch (error) {
    const attempts = job.attempts + 1;
    const retryAt = error.retryable ? Date.now() + Math.min(2 ** (attempts - 1), 60) * 60000 : null;
    await changeTranscripts(async () => {
      const data = await chrome.storage.local.get(key);
      if (!data[key]) return;
      await chrome.storage.local.set({ [key]: { ...job, attempts, retryAt } });
      await updateStatus(job, "error", { message: error.message, willRetry: retryAt !== null });
    });
  }
}

async function processQueue(force) {
  const connection = await getConnection();
  if (!connection) {
    await chrome.alarms.clear(DRIVE_ALARM);
    return;
  }

  for (const [key, job] of await jobsFor(connection.url)) {
    if (!force && (job.retryAt === null || job.retryAt > Date.now())) continue;
    // A user can disconnect or change destinations while another upload runs.
    const current = await getConnection();
    if (current?.url !== connection.url || current.code !== connection.code) break;
    await uploadJob(connection, key, job);
  }

  const current = await getConnection();
  const jobs = current ? await jobsFor(current.url) : [];
  if (jobs.some(([, job]) => job.retryAt !== null)) {
    if (!(await chrome.alarms.get(DRIVE_ALARM))) {
      await chrome.alarms.create(DRIVE_ALARM, { periodInMinutes: 1 });
    }
  } else {
    await chrome.alarms.clear(DRIVE_ALARM);
  }
}

function runQueue(force = false) {
  if (force && draining) return draining.then(() => runQueue(true));
  draining ??= processQueue(force).finally(() => { draining = undefined; });
  return draining;
}

function reportQueueError(error) {
  console.error("Meet Notes could not update the Drive export queue", error.message);
}

async function manageConnection(message) {
  if (message.type === "MEET_NOTES_DRIVE_SETTINGS") {
    const connection = await getConnection();
    return {
      url: connection?.url,
      pendingCount: connection ? (await jobsFor(connection.url)).length : 0,
    };
  }
  if (message.type === "MEET_NOTES_DRIVE_DISCONNECT") {
    await connectionStorage("readwrite", (settings) => settings.delete("connection"));
    await chrome.alarms.clear(DRIVE_ALARM);
    return {};
  }
  if (message.type === "MEET_NOTES_DRIVE_CONNECT") {
    const { url, code } = message;
    if (!ENDPOINT.test(url || "") || !CONNECTION_CODE.test(code || "")) {
      throw new Error("Enter your Google Apps Script deployment URL and 64-character setup code.");
    }
    const connection = { url, code };
    await requestDrive(connection, { action: "check" });
    await connectionStorage("readwrite", (settings) => settings.put(connection, "connection"));
    void runQueue(true).catch(reportQueueError);
    return {};
  }
  if (message.type === "MEET_NOTES_DRIVE_RETRY") {
    await runQueue(true);
    return {};
  }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type?.startsWith("MEET_NOTES_TRANSCRIPT_") && sender.frameId === 0 &&
      sender.url?.startsWith("https://meet.google.com/")) {
    handleTranscript(message, sender).then(() => reply({ ok: true }), (error) => reply({ ok: false, message: error.message }));
    return true;
  }
  if (message?.type === "MEET_NOTES_DOWNLOAD" && sender.url === chrome.runtime.getURL("popup.html")) {
    downloadTranscript(message.key).then(() => reply({ ok: true }), (error) => reply({ ok: false, message: error.message }));
    return true;
  }
  if (!message?.type?.startsWith("MEET_NOTES_DRIVE_") || sender.url !== chrome.runtime.getURL("drive-settings.html")) return;
  manageConnection(message).then((result) => reply({ ok: true, ...result }), (error) => {
    reply({ ok: false, message: error.message });
  });
  return true;
});

chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === DRIVE_ALARM) void runQueue().catch(reportQueueError);
});
chrome.runtime.onStartup.addListener(() => {
  void runQueue().catch(reportQueueError);
  void checkTranscriptDownloads().catch(reportQueueError);
});
chrome.runtime.onInstalled.addListener(() => { void runQueue().catch(reportQueueError); });

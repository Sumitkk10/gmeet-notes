const TRANSCRIPT_PREFIX = "meet-notes:transcript:";
const LATEST_TRANSCRIPT_KEY = "meet-notes:latest-transcript";
let transcriptWrites = Promise.resolve();

function changeTranscripts(action) {
  const operation = transcriptWrites.then(action);
  transcriptWrites = operation.catch(() => {});
  return operation;
}

async function storedEntries(prefix) {
  const local = chrome.storage.local;
  const keys = local.getKeys ? await local.getKeys() : Object.keys(await local.get(null));
  return Object.entries(await local.get(keys.filter((key) => key.startsWith(prefix))));
}

function hasTranscript(record) {
  return Boolean(record?.text || record?.lines?.length);
}

async function removeTranscripts(keys) {
  if (!keys.length) return;
  const local = chrome.storage.local;
  await local.remove(keys);
  const { [LATEST_TRANSCRIPT_KEY]: latest } = await local.get(LATEST_TRANSCRIPT_KEY);
  if (!keys.includes(`${TRANSCRIPT_PREFIX}${latest}`)) return;

  const transcripts = await storedEntries(TRANSCRIPT_PREFIX);
  const newest = transcripts.filter(([, record]) => hasTranscript(record))
    .sort(([, a], [, b]) => (b.updatedAt || b.startedAt) - (a.updatedAt || a.startedAt))[0];
  if (newest) {
    await local.set({ [LATEST_TRANSCRIPT_KEY]: newest[0].slice(TRANSCRIPT_PREFIX.length) });
  } else {
    await local.remove(LATEST_TRANSCRIPT_KEY);
  }
}

async function finishTranscript(key, record, final = {}) {
  const local = chrome.storage.local;
  const text = final.text || record.text;
  if (!text) {
    await removeTranscripts([key]);
    return;
  }

  const connection = await getConnection();
  const title = (final.title || record.title || new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium", timeStyle: "short",
  }).format(record.startedAt)).slice(0, 250);
  await local.set({
    [key]: { ...record, title, text, finished: true, drive: Boolean(connection), updatedAt: Date.now() },
    [LATEST_TRANSCRIPT_KEY]: record.captureId,
  });

  if (connection) await queueCapture(connection, { ...record, title, text, transcriptKey: key });

  // Only discard older local copies when a new transcript has been finished.
  // Active captures and transcripts waiting for Drive still have work to do.
  const older = (await storedEntries(TRANSCRIPT_PREFIX)).filter(([otherKey, other]) => {
    if (otherKey === key) return false;
    if (!other.captureId) return !connection && (other.updatedAt || other.startedAt || 0) < record.startedAt;
    return other.finished && !other.drive;
  });
  await removeTranscripts(older.map(([otherKey]) => otherKey));
}

function handleTranscript(message, sender) {
  return changeTranscripts(async () => {
    const { captureId, meetingId } = message;
    if (typeof captureId !== "string" || !CAPTURE_ID.test(captureId)) return;
    const tabId = sender.tab?.id;
    if (!Number.isInteger(tabId)) return;

    const key = `${TRANSCRIPT_PREFIX}${captureId}`;
    const local = chrome.storage.local;
    const { [key]: record } = await local.get(key);
    if (message.type === "MEET_NOTES_TRANSCRIPT_BEGIN" && !record) {
      if (typeof meetingId !== "string" || !meetingId || !Number.isFinite(message.startedAt)) return;
      await local.set({ [key]: {
        captureId, meetingId, startedAt: message.startedAt, tabId,
        title: typeof message.title === "string" ? message.title.slice(0, 250) : "",
      } });
      return;
    }
    if (!record || record.finished || record.tabId !== tabId) return;
    const text = typeof message.text === "string" ? message.text : "";
    const title = typeof message.title === "string" ? message.title.slice(0, 250) : "";
    if (message.type === "MEET_NOTES_TRANSCRIPT_FINISH") {
      await finishTranscript(key, record, { text, title });
    } else if (message.type === "MEET_NOTES_TRANSCRIPT_UPDATE" && text) {
      await local.set({
        [key]: { ...record, title: title || record.title, text, updatedAt: Date.now() },
        [LATEST_TRANSCRIPT_KEY]: captureId,
      });
    }
  });
}

chrome.tabs.onRemoved.addListener((tabId) => {
  void changeTranscripts(async () => {
    for (const [key, record] of await storedEntries(TRANSCRIPT_PREFIX)) {
      if (record.captureId && !record.finished && record.tabId === tabId) await finishTranscript(key, record);
    }
  }).catch(reportQueueError);
});

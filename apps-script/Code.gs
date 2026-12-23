const FOLDER_NAME = "gmeet-notes";
const FOLDER_TYPE = "application/vnd.google-apps.folder";
const DOC_TYPE = "application/vnd.google-apps.document";
const CAPTURE_ID = /^[0-9a-f-]{36}$/;
const CONNECTION_CODE = /^[0-9a-f]{64}$/;

function reply_(body) {
  return ContentService.createTextOutput(JSON.stringify(body))
    .setMimeType(ContentService.MimeType.JSON);
}

function authorized_(provided) {
  const expected = PropertiesService.getScriptProperties().getProperty("MEET_NOTES_CODE");
  if (!CONNECTION_CODE.test(expected || "") ||
      typeof provided !== "string" || !CONNECTION_CODE.test(provided)) return false;
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) mismatch |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
  return mismatch === 0;
}

function findFolder_() {
  const { files } = Drive.Files.list({
    q: `name = '${FOLDER_NAME}' and mimeType = '${FOLDER_TYPE}' and 'root' in parents and trashed = false`,
    spaces: "drive",
    fields: "files(id)",
    pageSize: 1,
  });
  return files?.[0];
}

function savedCaptureReply_(document, appProperties) {
  if (appProperties?.meetNotesSummary === "pending" && typeof scheduleSummary_ === "function" && summarySettings_()) {
    try {
      scheduleSummary_(summaryDueAt_({ appProperties }));
    } catch {
      // Retry scheduling through the usual upload queue. The capture ID lets
      // that retry reuse the Doc that was already saved.
      return reply_({ ok: false, error: "busy" });
    }
  }
  return reply_({ ok: true, documentId: document.id });
}

function saveCapture_(data) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return reply_({ ok: false, error: "busy" });
  try {
    // A lost response can lead to a retry. The capture ID belongs to the
    // document itself so the retry can recover the original document.
    const { files } = Drive.Files.list({
      q: `trashed = false and mimeType = '${DOC_TYPE}' and appProperties has { key='meetNotesCapture' and value='${data.captureId}' }`,
      spaces: "drive",
      fields: "files(id,appProperties)",
      pageSize: 1,
    });
    if (files?.length) return savedCaptureReply_(files[0], files[0].appProperties);

    const folder = findFolder_() || Drive.Files.create({
      name: FOLDER_NAME,
      mimeType: FOLDER_TYPE,
    }, null, { fields: "id" });
    const appProperties = { meetNotesCapture: data.captureId };
    if (typeof summarySettings_ === "function" && summarySettings_()) appProperties.meetNotesSummary = "pending";
    const document = Drive.Files.create({
      name: data.title.trim(),
      mimeType: DOC_TYPE,
      parents: [folder.id],
      appProperties,
    }, Utilities.newBlob(data.text, "text/plain", "transcript.txt"), { fields: "id" });

    return savedCaptureReply_(document, appProperties);
  } finally {
    lock.releaseLock();
  }
}

function doPost(e) {
  let data;
  try {
    data = JSON.parse(e.postData.contents);
  } catch {
    return reply_({ ok: false, error: "invalid" });
  }
  if (!authorized_(data?.code)) return reply_({ ok: false, error: "unauthorized" });

  try {
    if (data.action === "check") {
      findFolder_();
      return reply_({ ok: true });
    }
    if (data.action !== "save" || typeof data.captureId !== "string" || !CAPTURE_ID.test(data.captureId) ||
        typeof data.title !== "string" || !data.title.trim() || data.title.length > 250 ||
        typeof data.text !== "string" || !data.text.trim() || data.text.length > 1000000) {
      return reply_({ ok: false, error: "invalid" });
    }
    return saveCapture_(data);
  } catch {
    return reply_({ ok: false, error: "drive" });
  }
}

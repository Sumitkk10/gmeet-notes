const DOWNLOAD_PREFIX = "meet-notes:download:";
const DOWNLOAD_PAGE = "download-blobs.html";
let openingDownloadPage;

function ensureDownloadPage() {
  openingDownloadPage ??= (async () => {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [chrome.runtime.getURL(DOWNLOAD_PAGE)],
    });
    if (!contexts.length) {
      await chrome.offscreen.createDocument({
        url: DOWNLOAD_PAGE,
        reasons: ["BLOBS"],
        justification: "Keep transcript files available to the browser until their downloads finish.",
      });
    }
  })().finally(() => { openingDownloadPage = undefined; });
  return openingDownloadPage;
}

async function revokeTranscriptUrl(url) {
  await chrome.runtime.sendMessage({ target: "download-blobs", action: "revoke", url }).catch(() => {});
}

async function downloadTranscript(key) {
  if (typeof key !== "string" || !key.startsWith(TRANSCRIPT_PREFIX)) {
    throw new Error("This transcript is unavailable.");
  }

  const { [key]: record } = await chrome.storage.local.get(key);
  if (!hasTranscript(record)) throw new Error("This transcript is no longer stored locally.");
  const text = record.text || record.lines
    .map(({ at, text }) => `[${new Date(at).toLocaleTimeString()}] ${text}`).join("\n");

  await ensureDownloadPage();
  const url = await chrome.runtime.sendMessage({ target: "download-blobs", action: "create", text });
  if (!url) throw new Error("Could not prepare the transcript download.");

  let downloadId;
  try {
    const meeting = (record.meetingId || key.slice(TRANSCRIPT_PREFIX.length)).replace(/[^A-Za-z0-9_-]/g, "_");
    downloadId = await chrome.downloads.download({ url, filename: `meet-${meeting}-transcript.txt` });
    await chrome.storage.local.set({ [`${DOWNLOAD_PREFIX}${downloadId}`]: {
      key, url, captureId: record.captureId, updatedAt: record.updatedAt,
      // Downloads made during recording are only snapshots.
      finished: record.finished || !record.captureId,
    } });
  } catch (error) {
    await revokeTranscriptUrl(url);
    throw error;
  }

  // Very small files may finish before the browser returns their download ID.
  const [item] = await chrome.downloads.search({ id: downloadId });
  await settleTranscriptDownload(downloadId, item?.state);
}

function settleTranscriptDownload(id, state) {
  if (state !== "complete" && state !== "interrupted" && state !== "erased") return;
  return changeTranscripts(async () => {
    const local = chrome.storage.local;
    const trackingKey = `${DOWNLOAD_PREFIX}${id}`;
    const { [trackingKey]: download } = await local.get(trackingKey);
    if (!download) return;

    if (state === "complete" && download.finished && !(await getConnection())) {
      const { [download.key]: record } = await local.get(download.key);
      if (record && record.captureId === download.captureId && record.updatedAt === download.updatedAt) {
        if (record.captureId) {
          await local.remove(`${JOB_PREFIX}${record.captureId}`);
          const { [STATUS_KEY]: status } = await local.get(STATUS_KEY);
          if (status?.captureId === record.captureId && status.state !== "saved") await local.remove(STATUS_KEY);
        }
        await removeTranscripts([download.key]);
      }
    }
    await local.remove(trackingKey);
    await revokeTranscriptUrl(download.url);
  });
}

async function checkTranscriptDownloads() {
  for (const [key] of await storedEntries(DOWNLOAD_PREFIX)) {
    const id = Number(key.slice(DOWNLOAD_PREFIX.length));
    const [item] = await chrome.downloads.search({ id });
    await settleTranscriptDownload(id, item?.state || "erased");
  }
}

chrome.downloads.onChanged.addListener(({ id, state }) => {
  const cleanup = settleTranscriptDownload(id, state?.current);
  if (cleanup) void cleanup.catch(reportQueueError);
});
chrome.downloads.onErased.addListener((id) => {
  void settleTranscriptDownload(id, "erased").catch(reportQueueError);
});

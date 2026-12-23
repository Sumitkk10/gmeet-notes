const form = document.querySelector("#connection");
const endpoint = document.querySelector("#endpoint");
const code = document.querySelector("#code");
const copy = document.querySelector("#copy-code");
const connect = document.querySelector("#connect");
const disconnect = document.querySelector("#disconnect");
const retry = document.querySelector("#retry");
const status = document.querySelector("#connection-status");

const driveOrigins = ["https://script.google.com/*", "https://script.googleusercontent.com/*"];

function setupCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function send(action, payload = {}) {
  const result = await chrome.runtime.sendMessage({ type: `MEET_NOTES_DRIVE_${action}`, ...payload });
  if (!result?.ok) throw new Error(result?.message || "Could not reach Meet Notes.");
  return result;
}

async function refresh() {
  const { url, pendingCount } = await send("SETTINGS");
  if (url) endpoint.value = url;
  endpoint.disabled = code.disabled = copy.disabled = connect.disabled = Boolean(url);
  disconnect.hidden = !url;
  retry.hidden = !url || !pendingCount;
  status.textContent = !url ? "Google Drive is disconnected."
    : pendingCount ? `Google Drive is connected. Pending uploads: ${pendingCount}.`
      : "Google Drive is connected.";
}

copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(code.value);
    status.textContent = "Setup code copied.";
  } catch {
    code.type = "text";
    code.select();
    status.textContent = "Copy the selected setup code.";
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const url = endpoint.value.trim();
  const connectionCode = code.value.trim();
  if (!/^https:\/\/script\.google\.com\/(?:macros|a\/macros\/[A-Za-z0-9.-]+)\/s\/[A-Za-z0-9_-]+\/exec$/.test(url) ||
      !/^[0-9a-f]{64}$/.test(connectionCode)) {
    status.textContent = "Enter a deployment URL ending in /exec and a 64-character setup code.";
    return;
  }

  connect.disabled = true;
  status.textContent = "Checking the Drive connection…";
  try {
    const permitted = await chrome.permissions.request({ origins: driveOrigins });
    if (!permitted) throw new Error("Allow access to your Apps Script deployment to connect Drive.");
    await send("CONNECT", { url, code: connectionCode });
    code.value = "";
    code.type = "password";
    await refresh();
  } catch (error) {
    status.textContent = error.message;
    connect.disabled = false;
  }
});

disconnect.addEventListener("click", async () => {
  disconnect.disabled = true;
  try {
    await send("DISCONNECT");
    await chrome.permissions.remove({ origins: driveOrigins });
    code.value = setupCode();
    await refresh();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    disconnect.disabled = false;
  }
});

retry.addEventListener("click", async () => {
  retry.disabled = true;
  status.textContent = "Retrying pending uploads…";
  try {
    await send("RETRY");
    await refresh();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    retry.disabled = false;
  }
});

code.value = setupCode();
void refresh().catch((error) => { status.textContent = error.message; });

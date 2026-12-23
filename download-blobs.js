chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || message?.target !== "download-blobs") return;
  if (message.action === "create") {
    const blob = new Blob([message.text], { type: "text/plain;charset=utf-8" });
    reply(URL.createObjectURL(blob));
  } else if (message.action === "revoke") {
    URL.revokeObjectURL(message.url);
    reply();
  }
});

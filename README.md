# Meet Notes

Meet Notes is a Chromium extension that saves Google Meet live captions as a local transcript.

## Load the extension

1. Open `chrome://extensions` in Chrome or another Chromium browser.
2. Turn on **Developer mode**.
3. Select **Load unpacked** and choose this folder.
4. Join a Google Meet, then open the Meet Notes toolbar button and select **Start capture**. Wait until Meet Notes says it is capturing captions. If captions stay off, press **C** in the Meet tab. Meet Notes captures speech from the point when live captions turn on.
5. Capture stops when you leave or end the call. You can also select **Stop capture** any time during the call.
6. Reopen Meet Notes and select **Download transcript** to save a plain text file. On another tab, **Download latest transcript** gives you the most recently saved transcript.

Each new transcript line includes the speaker name shown in Meet's captions, for example `You: Let's get started.`. When a caption has no visible name, the transcript labels it `Unknown speaker`.

Transcript data is stored in the extension's local browser storage, under a key for that meeting. It remains there if you do not download it, until you remove the extension or clear its stored data. Captions are only captured while recording is active. Google Meet's page markup can change, so caption detection and the automatic captions button may need updates if Meet changes its interface.

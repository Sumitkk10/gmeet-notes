# Meet Notes

Meet Notes is a Chromium extension that saves Google Meet live captions as a local transcript.

## Load the extension

1. Open `chrome://extensions` in Chrome or another Chromium browser.
2. Turn on **Developer mode**.
3. Select **Load unpacked** and choose this folder.
4. Join a Google Meet, enable captions, then open the Meet Notes toolbar button and select **Start capture**.
5. Select **Stop capture** when finished. Use **Download transcript** to save a plain text file.

Transcript data is stored in the extension's local browser storage. Captions are only captured while recording is active. Google Meet's page markup can change, so caption detection may need updates if Meet changes its interface.

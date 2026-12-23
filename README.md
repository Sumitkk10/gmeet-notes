# Meet Notes

Meet Notes is a Chromium extension that saves Google Meet live captions locally and can export completed captures to Google Drive.

## Load the extension

1. Open `chrome://extensions` in Chrome or another Chromium browser.
2. Turn on **Developer mode**.
3. Select **Load unpacked** and choose this folder.
4. Join a Google Meet, then open the Meet Notes toolbar button and select **Start capture**. Wait until Meet Notes says it is capturing captions. If captions stay off, press **C** in the Meet tab. Meet Notes captures speech from the point when live captions turn on.
5. Capture stops when you leave or end the call. You can also select **Stop capture** any time during the call.
6. Reopen Meet Notes and select **Download transcript** to save a plain text file. On another tab, **Download latest transcript** gives you the most recently saved transcript.

Each new transcript line includes the speaker name shown in Meet's captions, for example `You: Let's get started.`. When a caption has no visible name, the transcript labels it `Unknown speaker`.

Transcript data is stored in the extension's local browser storage, under a key for that meeting. It remains there if you do not download it, until you remove the extension or clear its stored data. Captions are only captured while recording is active. Google Meet's page markup can change, so caption detection and the automatic captions button may need updates if Meet changes its interface.

## Save finished captures to Google Drive

Once connected, Meet Notes creates one Google Doc in `gmeet-notes` when you leave the call or select **Stop capture**. It uses the meeting title from the Meet tab, or the date and time you started capturing if the tab only shows a meeting code. Empty captures and transcripts saved before you connected are skipped.

### Connect your Drive

1. Open **Google Drive settings** in the Meet Notes popup and choose **Copy setup code**.
2. In the Google account that should own the Docs, open a new project at [Google Apps Script](https://script.google.com/). Replace the default script with [Code.gs](apps-script/Code.gs).
3. In **Project Settings**, enable **Show "appsscript.json" manifest file in editor**. Replace the manifest with [appsscript.json](apps-script/appsscript.json). It enables Drive API v3 with the per-file `drive.file` scope.
4. In **Project Settings → Script Properties**, add `MEET_NOTES_CODE` and paste your setup code as its value.
5. Choose **Deploy → New deployment → Web app**. Set **Execute as** to **Me** and **Who has access** to **Anyone**. Authorize the deployment with your Google account. The extension calls the deployment directly using your setup code, and the script checks it before doing anything in Drive. Keep the code private. Some Google Workspace administrators restrict web app deployments.
6. Paste the deployment URL ending in `/exec` into Meet Notes and select **Connect Google Drive**.

The first export creates a `gmeet-notes` folder in My Drive if the script cannot find one it has access to. The popup links to the latest successful export. Temporary network failures are retried, and **Google Drive settings** lets you retry a pending upload after fixing a connection problem. The local transcript is still available from **Download transcript**.

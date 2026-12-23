# Meet Notes

Meet Notes is a Chromium extension that saves Google Meet live captions (on gdocs if connected, and you have the option to download a text file locally as well) and summarizes it.

## Load the extension

1. Open `chrome://extensions` in Chrome or another Chromium browser.
2. Turn on **Developer mode**.
3. Select **Load unpacked** and choose this folder.
4. Join a Google Meet, then open the Meet Notes toolbar button and select **Start capture**. Wait until Meet Notes says it is capturing captions. If captions stay off, press **C** in the Meet tab. Meet Notes captures speech from the point when live captions turn on.
5. Capture stops when you leave or end the call. You can also select **Stop capture** any time during the call.
6. Reopen Meet Notes and select **Download transcript** to save a plain text file. On another tab, **Download latest transcript** gives you the most recently saved transcript.

Each new transcript line includes the speaker name shown in Meet's captions, for example `You: Let's get started.`. When a caption has no visible name, the transcript labels it `Unknown speaker`.

Meet Notes stores transcripts locally during capture. Once Drive confirms a save, the extension removes the local text and keeps the Google Doc link. Without Drive, a finished transcript is kept until the browser confirms its download or you finish another capture with captions. A download made before capture stops is a snapshot. Failed Drive uploads stay available locally for download or retry.

## Save finished captures to Google Drive

Once connected, Meet Notes creates one Google Doc in `gmeet-notes` when you leave the call or select **Stop capture**. It uses the meeting title from the Meet tab, or the date and time you started capturing if the tab only shows a meeting code. Empty captures and transcripts saved before you connected are skipped.

### Connect your Drive

1. Open **Google Drive settings** in the Meet Notes popup and choose **Copy setup code**.
2. In the Google account that should own the Docs, open a new project at [Google Apps Script](https://script.google.com/). Replace the default script with [Code.gs](apps-script/Code.gs) and add a script file for [Summary.gs](apps-script/Summary.gs).
3. In **Project Settings**, enable **Show "appsscript.json" manifest file in editor**. Replace the manifest with [appsscript.json](apps-script/appsscript.json). It enables the Drive and Docs APIs with the per-file `drive.file` scope, plus the permissions for the optional Gemini summary trigger.
4. In **Project Settings → Script Properties**, add `MEET_NOTES_CODE` and paste your setup code as its value.
5. Choose **Deploy → New deployment → Web app**. Set **Execute as** to **Me** and **Who has access** to **Anyone**. Authorize the deployment with your Google account. The extension calls the deployment directly using your setup code, and the script checks it before doing anything in Drive. Keep the code private. Some Google Workspace administrators restrict web app deployments.
6. Paste the deployment URL ending in `/exec` into Meet Notes and select **Connect Google Drive**.

The first export creates a `gmeet-notes` folder in My Drive if the script cannot find one it has access to. The popup links to the Google Doc after a successful export. Temporary network failures are retried, and **Google Drive settings** lets you retry a pending upload after fixing a connection problem.

### Add automatic meeting notes with Gemini

When enabled, each new Google Doc gets meeting notes at the front, followed by the original transcript starting on a new page. The notes cover the overview, key points, decisions, action items, and open questions. Owners and due dates are included when stated in the call.

1. In your existing Apps Script project, update [Code.gs](apps-script/Code.gs) and [appsscript.json](apps-script/appsscript.json), and add [Summary.gs](apps-script/Summary.gs).
2. Get a key from [Google AI Studio](https://aistudio.google.com/api-keys). In **Project Settings → Script Properties**, add `GEMINI_API_KEY` and leave `MEET_NOTES_CODE` in place. The key is stored in the script project. Enabling summaries sends transcript text from the saved Google Doc to the Gemini API.
3. In the Apps Script editor, select `enableMeetNotesSummaries` from the function list and click **Run**. Approve the requested permissions. This checks the key.
4. Choose **Deploy → Manage deployments**, edit your existing web app, select **New version**, and deploy it. Keep using the same web app URL in Meet Notes.

Saving a new transcript schedules a single background summary run at least one minute later, even after you close Brave. If the notes are still missing after an attempt fails, the script schedules up to three more attempts with minimum delays of one, two, and four minutes. When the queue is empty, no scheduled run remains. Existing documents are skipped.

If a summary fails, the transcript stays in the Doc. Check **Executions** in Apps Script for details. After fixing the cause, run `retryFailedMeetNotesSummaries` to requeue summaries that reached the retry limit. The default model is Gemini 3.5 Flash-Lite. You can change it with the optional `GEMINI_MODEL` script property.

### Gemini free tier privacy

If you enable summaries using the Gemini API free tier, Google may use the transcript text sent to Gemini and the generated summaries to improve its products and services. See the [Gemini API terms](https://aistudio.google.com/docs/terms#data-use-unpaid) for details and regional exceptions.

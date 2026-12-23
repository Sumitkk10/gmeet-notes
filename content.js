const STORAGE_PREFIX = "meet-notes:transcript:";
const LATEST_TRANSCRIPT_KEY = "meet-notes:latest-transcript";
const CAPTION_REGION = '[role="region"][aria-label="Captions" i]';
const CAPTION_TEXT = ".ygicle, .VbkSUe";
const CAPTION_SPEAKER = ".NWpY1d";
const CAPTION_AVATAR = 'img[data-iml], img[src*="googleusercontent.com"]';
const INTERFACE_TEXT = [
  "button", "[role=button]", "[role=menu]", "[role=dialog]",
  "[role=status]", "[role=alert]", "[role=tooltip]", "[role=toolbar]", "[aria-hidden=true]",
].join(", ");
const BUTTONS = 'button, [role="button"]';
const CAPTION_ACTIONS = `${BUTTONS}, [role="menuitem"], [role="menuitemcheckbox"], [role="switch"]`;
const CALL_ENDED = /^(?:rejoin(?: (?:the )?(?:call|meeting))?|return to home screen)$/i;
const CAPTIONS_OFF = /^(?:(?:turn on|enable|show) (?:(?:live|closed) )?captions|turn (?:live )?captions on|(?:live )?captions (?:are )?off)(?:\s*\([^)]+\))?$/i;
const CAPTIONS_ON = /^(?:(?:turn off|disable|hide) (?:(?:live|closed) )?captions|turn (?:live )?captions off|(?:live )?captions (?:are )?on)(?:\s*\([^)]+\))?$/i;
const CAPTION_LABEL = /^(?:(?:live|closed) )?captions(?:\s*\([^)]+\))?$/i;
const CAPTION_MENU_LABEL = /^captions (?:and|&) (?:speech )?translation(?:\s*\([^)]+\))?$/i;
const TRANSLATION_ACTION = /^(?:translate speech|speech translation settings)\b/i;
const LEAVE_CALL = /^(?:leave (?:the )?(?:call|meeting)|end (?:the )?call)\b/i;
const CAPTION_START_WINDOW = 15000;
const CAPTION_RETRY_DELAY = 4800;
const CAPTION_MAX_CLICKS = 2;
const CAPTION_SHORTCUT_DELAY = 1800;
const CAPTION_MENU_DELAY = 800;

let capture;
let lastEndedMeeting;
let pendingSave = Promise.resolve();

function meetingKey() {
  return location.pathname.split("/").filter(Boolean)[0] || null;
}

function meetingTitle(meetingId) {
  const title = clean(document.title.match(/^(?:Google )?Meet\s*[-–—:]\s*(.+)$/i)?.[1]);
  if (/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/i.test(title) || title.toLowerCase() === meetingId.toLowerCase()) return "";
  return title;
}

function clean(value) {
  return (value || "").replace(/\s+/g, " ").trim();
}

function isVisible(element) {
  return element.checkVisibility({ visibilityProperty: true });
}

function buttonLabels(button) {
  const references = ["aria-labelledby", "aria-describedby"]
    .flatMap((name) => clean(button.getAttribute(name)).split(" ").filter(Boolean))
    .map((id) => document.getElementById(id)?.textContent);

  return [
    button.getAttribute("aria-label"),
    button.getAttribute("data-tooltip"), button.getAttribute("data-tooltip-text"),
    button.getAttribute("title"), ...references, button.innerText,
  ].map(clean).filter(Boolean);
}

function captionLabelState(label) {
  const name = label.replace(/^closed_caption(?:_off|_disabled)?\s*/i, "");
  if (CAPTIONS_ON.test(name)) return true;
  if (CAPTIONS_OFF.test(name)) return false;
}

function captionControl(button, labels, icons, inPopup) {
  const nameState = captionLabelState(clean(button.getAttribute("aria-label")));
  const tooltipState = labels.map(captionLabelState).find((state) => state !== undefined);
  if (inPopup && tooltipState === undefined) return;
  if (labels.some((label) => TRANSLATION_ACTION.test(label))) return;
  const onIcon = icons.includes("closed_caption");
  const offIcon = icons.includes("closed_caption_off") || icons.includes("closed_caption_disabled");
  if (tooltipState === undefined && !onIcon && !offIcon &&
      !labels.some((label) => CAPTION_LABEL.test(label))) return;

  const pressed = button.getAttribute("aria-pressed") ?? button.getAttribute("aria-checked");
  const pressedState = pressed === "true" ? true : pressed === "false" ? false : undefined;
  const iconState = offIcon && !onIcon ? false : undefined;
  const on = nameState ?? pressedState ?? tooltipState ?? iconState;
  const enabled = !button.matches(':disabled, [aria-disabled="true"]');
  // Prefer a named toggle over a button that only shares the CC icon.
  const certainty = nameState !== undefined ? 3 : pressedState !== undefined || tooltipState !== undefined ? 2 : 1;
  const priority = 2 * certainty + Number(enabled);
  return { button, on, enabled, priority };
}

function callControls() {
  let leave;
  let captions;
  let captionMenu;
  let ended = false;

  for (const button of document.querySelectorAll(CAPTION_ACTIONS)) {
    const inPopup = Boolean(button.closest('[role="dialog"], [role="menu"]'));
    const labels = buttonLabels(button);
    const icons = [clean(button.innerText), ...[...button.querySelectorAll('i, [aria-hidden="true"], [data-icon]')]
      .filter(isVisible).map((element) => clean(element.getAttribute("data-icon") || element.textContent))];
    const leaveButton = icons.includes("call_end") || labels.some((label) => LEAVE_CALL.test(label));
    const endButton = labels.some((label) => CALL_ENDED.test(label));

    if (!inPopup && leaveButton && button.getClientRects().length) leave ??= button;
    if (!isVisible(button)) continue;
    ended ||= !inPopup && endButton;
    if (button.closest(CAPTION_REGION)) continue;
    if (labels.some((label) => CAPTION_MENU_LABEL.test(label))) {
      if (!inPopup && !button.matches(':disabled, [aria-disabled="true"]')) captionMenu ??= button;
      // The combined button opens a panel. Its pressed state does not tell
      // us whether the separate captions action in that panel is on.
      continue;
    }
    const candidate = captionControl(button, labels, icons, inPopup);
    if (candidate && (!captions || candidate.priority > captions.priority ||
        (candidate.priority === captions.priority && candidate.on === true))) captions = candidate;
  }

  return { leave, captions, captionMenu, ended: ended && !leave };
}

function captionRegion() {
  return [...document.querySelectorAll(CAPTION_REGION)].find(isVisible);
}

function captionElements(region) {
  const selector = region ? `${CAPTION_TEXT}, [data-caption]` : CAPTION_TEXT;
  const explicit = [...(region || document).querySelectorAll(selector)].filter(
    (node) => !node.closest(INTERFACE_TEXT) && !node.querySelector(INTERFACE_TEXT) && isVisible(node),
  );
  if (explicit.length || !region) {
    // The same caption can have both an outer wrapper and an inner text node.
    return explicit.filter((node) => !explicit.some((other) => other !== node && other.contains(node)));
  }

  // Meet's caption rows contain a speaker avatar followed by the speech block.
  // The shape provides a fallback when Meet renames the caption text classes.
  const speech = new Set();
  for (const avatar of region.querySelectorAll(CAPTION_AVATAR)) {
    for (let row = avatar.parentElement; row && row !== region; row = row.parentElement) {
      const last = row.lastElementChild;
      if (!last || last.contains(avatar)) continue;
      if (last.matches("div") && !last.querySelector("img") && !last.closest(INTERFACE_TEXT) &&
          !last.querySelector(INTERFACE_TEXT) && isVisible(last)) {
        // Some layouts wrap the speaker name and caption in the same block.
        const tail = last.lastElementChild;
        const header = last.firstElementChild;
        const hasHeader = header?.matches(`span, ${CAPTION_SPEAKER}`) || header?.querySelector(CAPTION_SPEAKER);
        speech.add(hasHeader && tail !== header && tail?.matches("div") ? tail : last);
      }
      break;
    }
  }
  return [...speech];
}

function captionSpeaker(node, region, elements) {
  // Stop at the next caption so a missing name never borrows another row's.
  for (let row = node.parentElement, depth = 0;
       row && row !== region && row !== document.body && depth < 5;
       row = row.parentElement, depth++) {
    if (elements.some((other) => other !== node && row.contains(other))) break;

    const namesBeforeCaption = (selector) => [...row.querySelectorAll(selector)].filter(
      (name) => !node.contains(name) && !name.contains(node) &&
        (name.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) &&
        !name.closest(INTERFACE_TEXT) && isVisible(name),
    );
    const labels = namesBeforeCaption(CAPTION_SPEAKER);
    if (labels.length === 1) return clean(labels[0].innerText) || undefined;
    if (labels.length > 1) break;

    // The caption row can still be recognized by its avatar and a single
    // name span when Meet changes the class used for names.
    if (region && row.querySelector(CAPTION_AVATAR)) {
      const spans = namesBeforeCaption("span").filter((span) => !span.children.length && clean(span.innerText));
      if (spans.length === 1) return clean(spans[0].innerText);
      break;
    }
  }
}

function existingTranscriptText(transcript) {
  if (transcript?.text) return transcript.text;
  // Keep older downloads readable after a meeting gets its first new caption.
  return (transcript?.lines || [])
    .map(({ at, text }) => `[${new Date(at).toLocaleTimeString()}] ${text}`).join("\n");
}

function transcriptText(session) {
  return session.lines.map(({ speaker, text }) => `${speaker || "Unknown speaker"}: ${text}`).join("\n");
}

function saveTranscript(session) {
  const key = `${STORAGE_PREFIX}${session.meetingId}`;
  const text = transcriptText(session);
  const updatedAt = Date.now();

  pendingSave = pendingSave.then(async () => {
    if (!session.previousTranscript) {
      const { [key]: previous } = await chrome.storage.local.get(key);
      session.previousTranscript = previous || {};
    }

    const previous = session.previousTranscript;
    const combined = [existingTranscriptText(previous), text].filter(Boolean).join("\n");
    await chrome.storage.local.set({
      [key]: { meetingId: session.meetingId, startedAt: previous.startedAt || session.startedAt, updatedAt, text: combined },
      [LATEST_TRANSCRIPT_KEY]: session.meetingId,
    });
    session.saveFailed = false;
  }).catch((error) => {
    session.saveFailed = true;
    console.error("Meet Notes could not save the transcript", error);
  });
}

function recordCaptions(session, region, elements) {
  const current = new Map();
  const replaced = new Map(session.visibleLines);
  for (const node of elements) replaced.delete(node);
  let changed = false;

  for (const node of elements) {
    const text = clean(node.innerText);
    if (!text) continue;
    const speaker = captionSpeaker(node, region, elements);

    let line = session.visibleLines.get(node);
    // Meet can also reuse the same caption element when another person speaks.
    if (line?.speaker && speaker && line.speaker !== speaker) line = undefined;
    if (!line) {
      // Meet can rebuild a row while its caption is still visible.
      for (const [oldNode, oldLine] of replaced) {
        if (oldLine.speaker !== speaker) continue;
        if (oldLine.text !== text && !(oldLine.text.length >= 8 && text.startsWith(oldLine.text))) continue;
        line = oldLine;
        replaced.delete(oldNode);
        break;
      }
    }
    if (!line) {
      line = { text: "" };
      session.lines.push(line);
    }
    if (line.text !== text) {
      line.text = text;
      changed = true;
    }
    if (speaker && line.speaker !== speaker) {
      line.speaker = speaker;
      changed = true;
    }
    current.set(node, line);
  }

  session.visibleLines = current;
  if (changed) saveTranscript(session);
}

function stopCapture(ended) {
  if (!capture) return;
  const session = capture;
  capture = undefined;
  session.observer.disconnect();
  clearInterval(session.timer);
  if (ended) lastEndedMeeting = session.meetingId;
  if (session.lines.length) {
    void chrome.runtime.sendMessage({
      type: "MEET_NOTES_DRIVE_FINISHED",
      captureId: session.id,
      title: session.title || new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium", timeStyle: "short",
      }).format(session.startedAt),
      text: transcriptText(session),
    }).then((result) => {
      if (!result?.ok) console.error("Meet Notes could not queue Drive export");
    }).catch((error) => console.error("Meet Notes could not queue Drive export", error));
  }
}

function hoverCaptionMenu(button) {
  const init = { bubbles: true, composed: true };
  button.dispatchEvent(new PointerEvent("pointerover", { ...init, pointerType: "mouse" }));
  button.dispatchEvent(new MouseEvent("mouseover", init));
  // Meet can attach the hover handler to the wrapper around the toolbar icon.
  for (const target of [button.parentElement, button]) {
    target?.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
    target?.dispatchEvent(new MouseEvent("mouseenter"));
  }
}

function activateCaptions(session, { captions, captionMenu }) {
  const now = Date.now();
  if (session.activationFinished || now - session.startedAt >= CAPTION_START_WINDOW ||
      now < session.nextActivationAt) return;

  const canClick = captions?.enabled && captions.on === false;
  if (canClick && session.captionClicks < CAPTION_MAX_CLICKS) {
    // Meet can ignore a click while the toolbar is still initializing. Give
    // it time to update, then retry only if the control still says CC is off.
    session.captionClicks++;
    session.nextActivationAt = now + CAPTION_RETRY_DELAY;
    session.captionMenuStep = undefined;
    captions.button.click();
    return;
  }

  if (captionMenu && !canClick && session.captionClicks < CAPTION_MAX_CLICKS) {
    if (!session.captionMenuStep) {
      session.captionMenuStep = "hovered";
      session.captionMenuWaitUntil = now + CAPTION_MENU_DELAY;
      hoverCaptionMenu(captionMenu);
      return;
    }
    if (now < session.captionMenuWaitUntil) return;
    if (session.captionMenuStep === "hovered") {
      session.captionMenuStep = "clicked";
      if (captionMenu.getAttribute("aria-expanded") !== "true") {
        session.captionMenuWaitUntil = now + CAPTION_SHORTCUT_DELAY;
        captionMenu.click();
        return;
      }
    }
  }

  if (!session.shortcutTried && (canClick || captions?.on === undefined) &&
      now - session.startedAt >= CAPTION_SHORTCUT_DELAY &&
      !document.activeElement?.closest('input, textarea, select, [contenteditable], [role="textbox"]')) {
    // Try Meet's C shortcut once if the toolbar is missing or its click failed.
    // Keep waiting for Meet to confirm that the shortcut took effect.
    session.shortcutTried = true;
    session.nextActivationAt = now + CAPTION_RETRY_DELAY;
    const key = { key: "c", code: "KeyC", keyCode: 67, which: 67, bubbles: true, cancelable: true };
    document.body.dispatchEvent(new KeyboardEvent("keydown", key));
    document.body.dispatchEvent(new KeyboardEvent("keyup", key));
  }
}

function scan(controls = callControls(), allowActivation = true) {
  const session = capture;
  if (!session) return;
  if (controls.ended || meetingKey() !== session.meetingId) {
    stopCapture(true);
    return;
  }
  session.title ||= meetingTitle(session.meetingId);

  const region = captionRegion();
  const elements = captionElements(region);
  if (controls.leave || (!session.sawLeaveControl && (controls.captions || controls.captionMenu || region || elements.length))) {
    session.sawLeaveControl ||= Boolean(controls.leave);
    session.controlsMissingAt = null;
  } else {
    // Allow Meet to rebuild the toolbar without ending capture.
    session.controlsMissingAt ??= Date.now();
    if (Date.now() - session.controlsMissingAt >= 1500) stopCapture(true);
    return;
  }

  const captions = controls.captions;
  session.captionsOn = captions?.on === true || Boolean(elements.length) || (captions?.on !== false && Boolean(region));
  if (session.captionsOn) {
    session.activationFinished = true;
    recordCaptions(session, region, elements);
  } else if (allowActivation) {
    activateCaptions(session, controls);
  }
}

function startCapture(controls) {
  const meetingId = meetingKey();
  if (capture || !meetingId || controls.ended ||
      !(controls.leave || controls.captions || controls.captionMenu || captionRegion())) return;

  lastEndedMeeting = undefined;
  capture = {
    id: crypto.randomUUID(),
    meetingId,
    title: meetingTitle(meetingId),
    startedAt: Date.now(),
    captionClicks: 0,
    nextActivationAt: 0,
    lines: [],
    visibleLines: new Map(),
    sawLeaveControl: Boolean(controls.leave),
    observer: new MutationObserver(() => scan()),
  };
  capture.observer.observe(document.documentElement, {
    subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: [
      "aria-label", "aria-pressed", "aria-checked", "aria-expanded", "aria-disabled", "aria-describedby", "aria-labelledby",
      "disabled", "hidden", "style", "class",
    ],
  });
  capture.timer = setInterval(scan, 500);
  scan(controls);
}

function getState() {
  const controls = callControls();
  if (capture) scan(controls);
  const meetingId = meetingKey();
  return {
    active: Boolean(capture),
    inCall: Boolean(meetingId && !controls.ended &&
      (controls.leave || controls.captions || controls.captionMenu || captionRegion())),
    meetingId,
    endedMeetingId: lastEndedMeeting,
    captionsOn: Boolean(capture?.captionsOn),
    waitingForCaptions: Boolean(capture && !capture.activationFinished &&
      Date.now() - capture.startedAt < CAPTION_START_WINDOW),
    captionClickFailed: Boolean(capture?.captionClicks && !capture.activationFinished),
    saveFailed: Boolean(capture?.saveFailed),
  };
}

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message?.type === "MEET_NOTES_GET_STATE") {
    reply(getState());
  } else if (message?.type === "MEET_NOTES_SET_ACTIVE") {
    if (message.active) {
      startCapture(callControls());
      reply(getState());
    } else {
      if (capture) scan(callControls(), false);
      stopCapture(false);
      pendingSave.then(() => reply(getState()));
      return true;
    }
  }
});

window.addEventListener("pagehide", () => stopCapture(true));

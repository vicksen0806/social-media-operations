const museUserRow = '[data-message-item][data-message-role="user"][data-message-id]';
const normalizeMuseText = text => text.replace(/\r\n?/g, "\n").trim();

function museMatchingRows(chat, request) {
    const before = new Set(request.before);
    const rows = [...chat.querySelectorAll(museUserRow)];
    // Muse can replace a provisional row with the committed row and a new ID.
    const pinned = request.matchID && rows.find(row => row.dataset.messageId === request.matchID);
    return (pinned ? [pinned] : rows).filter(row =>
        !before.has(row.dataset.messageId) && [...row.querySelectorAll("*")].some(element =>
            normalizeMuseText(element.innerText || "") === request.message
        )
    );
}

function museReceipt(chat, request) {
    const matches = museMatchingRows(chat, request);
    if (!matches.length || (!request.allowMultiple && matches.length !== 1)) return "waiting";

    const receipts = matches.map(row => ({
        state: museReceiptForRow(chat, row),
        messageID: row.dataset.messageId,
        hasReply: museHasReply(row),
    }));
    const best = receipts.find(receipt => receipt.state === "received" && receipt.hasReply) ??
        receipts.findLast(receipt => receipt.state !== "deliveryUnconfirmed") ?? receipts.at(-1);
    return JSON.stringify({...best, messageIDs: receipts.map(receipt => receipt.messageID)});
}

function museReceiptForRow(chat, row) {
    const status = [...row.querySelectorAll('[role="alert"], [role="status"], [aria-busy="true"]')];
    const notices = status.map(element => normalizeMuseText(element.innerText || ""));
    if (notices.some(text => /^(delivery not confirmed|failed to send|not delivered|message not sent)[.!]?$/i.test(text))) {
        return "deliveryUnconfirmed";
    }
    if (status.some(element => element.getAttribute("aria-busy") === "true") ||
        notices.some(text => /^(?:still )?sending(?:…|\.\.\.)?$/i.test(text))) return "pending";

    const turn = row.dataset.messageTurnId;
    const hasSameTurnReply = turn && [...chat.querySelectorAll('[data-message-role="assistant"][data-message-turn-id]')]
        .some(reply => reply.dataset.messageTurnId === turn);
    if (hasSameTurnReply || notices.some(text => /^delivered[.!]?$/i.test(text))) return "received";

    return museHasReply(row) ? "received" : "registered";
}

function museHasReply(row) {
    // Muse can assign a different turn ID to the reply. Only accept an
    // assistant chat message belonging to this turn, before the next user message.
    if (!row.hasAttribute("data-pel-impression")) return false;
    for (let next = row.nextElementSibling; next; next = next.nextElementSibling) {
        if (next.matches(museUserRow)) return false;
        if (next.dataset.messageRole !== "assistant" || !next.dataset.messageId?.startsWith("assistant-msg-")) continue;
        const body = next.querySelector('[data-hatch-assistant-message-body]');
        if (normalizeMuseText(body?.innerText || "")) return true;
    }
    return false;
}

function museFollowup(chat, ids) {
    const requested = new Set(ids);
    const matches = [...chat.querySelectorAll(museUserRow)].filter(row => requested.has(row.dataset.messageId));
    return JSON.stringify(Object.fromEntries(matches.map(row => {
        const state = museReceiptForRow(chat, row);
        return [row.dataset.messageId, state === "received" && museHasReply(row) ? "replied" : state];
    })));
}

const museTraceKey = "__studioMuseDeliveryTrace";

function startMuseTrace(id) {
    const previous = window[museTraceKey];
    if (previous) {
        previous.observer?.disconnect();
        clearTimeout(previous.expiration);
    }
    const started = performance.now();
    const trace = {
        id,
        onlineAtStart: navigator.onLine,
        visibilityAtStart: document.visibilityState,
        observedRequests: [],
        additionalRequestCount: 0,
        resourceTimingAvailable: false,
    };

    trace.record = entries => {
        for (const entry of entries) {
            if (entry.startTime < started || !["fetch", "xmlhttprequest"].includes(entry.initiatorType)) continue;
            const host = new URL(entry.name).hostname;
            if (host !== "muse.ai" && !host.endsWith(".muse.ai")) continue;
            if (trace.observedRequests.length === 16) {
                trace.additionalRequestCount++;
                continue;
            }
            trace.observedRequests.push({
                kind: entry.initiatorType,
                offsetMilliseconds: Math.round(entry.startTime - started),
                durationMilliseconds: Math.round(entry.duration),
                status: entry.responseStatus >= 100 && entry.responseStatus <= 599 ? entry.responseStatus : null,
            });
        }
    };
    try {
        trace.observer = new PerformanceObserver(list => trace.record(list.getEntries()));
        trace.observer.observe({type: "resource"});
        trace.resourceTimingAvailable = true;
    } catch {
        trace.observer?.disconnect();
        trace.observer = null;
    }
    trace.expiration = setTimeout(() => {
        trace.observer?.disconnect();
        if (window[museTraceKey] === trace) delete window[museTraceKey];
    }, 240000);
    window[museTraceKey] = trace;
}

function finishMuseTrace(id) {
    const trace = window[museTraceKey];
    if (trace?.id !== id) return "diagnosticsUnavailable";
    if (trace.observer) {
        trace.record(trace.observer.takeRecords());
        trace.observer.disconnect();
    }
    clearTimeout(trace.expiration);
    delete window[museTraceKey];
    return JSON.stringify({
        onlineAtStart: trace.onlineAtStart,
        onlineAtEnd: navigator.onLine,
        visibilityAtStart: trace.visibilityAtStart,
        visibilityAtEnd: document.visibilityState,
        observedRequests: trace.observedRequests,
        additionalRequestCount: trace.additionalRequestCount,
        resourceTimingAvailable: trace.resourceTimingAvailable,
    });
}

function museIsInDailyWindow(window, timeZone, now = new Date()) {
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit",
    }).formatToParts(now);
    const time = Number(parts.find(part => part.type === "hour").value) * 60 +
        Number(parts.find(part => part.type === "minute").value);
    const {start, end} = window;
    return start < end ? time >= start && time < end : time >= start || time < end;
}

function museCompose(request) {
    if (["refreshState", "refreshRetry"].includes(request.mode) && location.protocol === "chrome-error:") {
        return "navigationError";
    }
    if (location.origin !== "https://muse.ai" || location.pathname !== request.path) {
        return "wrongThread";
    }

    if (request.mode === "diagnostics") return finishMuseTrace(request.id);
    const visible = document.visibilityState === "visible";
    const foreground = visible && document.hasFocus();
    if (request.mode === "isForeground") {
        if (!visible) return "pageHidden";
        return foreground ? "foreground" : "pageUnfocused";
    }
    if (["refresh", "refreshRetry", "submit"].includes(request.mode) && !foreground) return "background";
    const chat = document.querySelector('[aria-label="Chat messages"]');
    if (!chat) return "chatMissing";
    if (request.mode === "receipt") return museReceipt(chat, request);
    if (request.mode === "followup") return museFollowup(chat, request.before);

    const editableSelector = 'textarea, [contenteditable="true"], [contenteditable="plaintext-only"]';
    const editors = [...document.querySelectorAll(editableSelector)].filter(element =>
        element.getClientRects().length && /^(message|message in x)$/i.test(
            element.getAttribute("aria-label") || element.getAttribute("placeholder") ||
            element.getAttribute("data-placeholder") || ""
        )
    );
    const editor = editors.length === 1 ? editors[0] : null;
    if (!editor) return "editorMissing";

    const readEditor = () => normalizeMuseText(editor instanceof HTMLTextAreaElement ? editor.value : editor.innerText);

    const controls = root => [...root.querySelectorAll('button, [role="button"]')].filter(button =>
        button.getClientRects().length &&
        /^(send|send message)$/i.test(button.getAttribute("aria-label") ||
            button.getAttribute("title") || button.textContent.trim())
    );
    const scope = editor.closest("form") || editor.parentElement;
    const activeTask = [...scope.querySelectorAll('button, [role="button"]')].some(button =>
        /^(stop|stop generating|stop task|stop response)$/i.test(button.getAttribute("aria-label") || "")
    );

    if (["check", "refresh", "refreshState", "refreshRetry"].includes(request.mode)) {
        if (readEditor()) return "draft";
        if (activeTask) return "working";
        if (request.mode === "check") return "ready";
        if (request.retryInForeground &&
            museMatchingRows(chat, request).some(row => museReceiptForRow(chat, row) === "received" && museHasReply(row))) {
            return "alreadyReplied";
        }
        return "ready:" + performance.timeOrigin;
    }

    function setEditor(text) {
        if (editor instanceof HTMLTextAreaElement) {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(editor, text);
            editor.dispatchEvent(new InputEvent("input", {bubbles: true, data: text, inputType: "insertText"}));
        } else {
            // A targeted paste event lets the editor update its own state without
            // a system clipboard, tab activation, or macOS keyboard focus.
            const transfer = new DataTransfer();
            transfer.setData("text/plain", text);
            editor.dispatchEvent(new ClipboardEvent("paste", {bubbles: true, cancelable: true, clipboardData: transfer}));
            if (readEditor() !== normalizeMuseText(text)) {
                editor.innerText = text;
                editor.dispatchEvent(new InputEvent("input", {bubbles: true, data: text, inputType: "insertText"}));
            }
        }
    }

    if (request.retryInForeground && ["prepare", "submit"].includes(request.mode)) {
        if (document.visibilityState !== "visible") return "background";
        if (museMatchingRows(chat, request).some(row => museReceiptForRow(chat, row) === "received" && museHasReply(row))) {
            return "alreadyReplied";
        }
    }

    const pendingKey = "__studioMusePrepared";
    if (request.mode === "prepare") {
        if (readEditor()) return "draft";
        if (activeTask) return "working";
        window[pendingKey] = { id: request.id, message: request.message, editor };
        setEditor(request.message);
        return "prepared:" + JSON.stringify([...chat.querySelectorAll(museUserRow)].map(row => row.dataset.messageId));
    }

    const pending = window[pendingKey];
    if (pending?.id !== request.id || pending.editor !== editor) return "draftChanged";
    if (request.mode === "clear") {
        delete window[pendingKey];
        if (readEditor() === pending.message) setEditor("");
        return "cleared";
    }

    if (request.mode !== "submit" || readEditor() !== pending.message) return "writeFailed";
    if (activeTask) return "working";
    let composer = scope;
    while (composer && composer !== document.body && !composer.contains(chat) && !controls(composer).length) {
        composer = composer.parentElement;
    }
    const buttons = composer && composer !== document.body && !composer.contains(chat) ? controls(composer) : [];
    const button = buttons.length === 1 ? buttons[0] : null;
    if (!button || button.disabled || button.getAttribute("aria-disabled") === "true") return "sendMissing";
    const before = [...chat.querySelectorAll(museUserRow)].map(row => row.dataset.messageId);
    if (request.dailyWindow && !museIsInDailyWindow(request.dailyWindow, request.timeZone)) return "outsideWindow";
    delete window[pendingKey];
    startMuseTrace(request.id);
    button.click();
    return "submitted:" + JSON.stringify(before);
}

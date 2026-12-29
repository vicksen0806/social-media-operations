const captionTopics = (() => {
    const hashtag = /(?<![\p{L}\p{M}\p{N}_#\/])#[\p{L}\p{M}\p{N}_\u200b\u2060\ufeff]+/gu;
    const compare = text => (text || "").replace(/[\u200b\u2060\ufeff]/g, "")
        .replace(/\s+/g, " ").trim().replace(hashtag, tag => "#" + topicMatching.folded(tag));
    const nativeSelector = 'span[data-lexical-text="true"][spellcheck="false"], a[href*="/hashtag/"]';
    function nativeNames(editor, platform) {
        const selector = platform === "tiktok" ? '[data-testid="mentionText"]' : nativeSelector;
        return [...editor.querySelectorAll(selector)].map(node => topicMatching.folded(node.textContent));
    }

    function plan(body, requested, facebook, singleLineTags = false) {
        const tail = /(?:^|\s)((?:#[\p{L}\p{M}\p{N}_]+\s*)+)$/u.exec(body);
        const matches = [...body.matchAll(hashtag)].filter(match => facebook ||
            (tail && match.index >= tail.index && requested.includes(topicMatching.name(match[0]))));
        if (!matches.length) return null;
        const lead = body.slice(0, matches[0].index).trimEnd();
        let offset = lead.length;
        const steps = matches.map(match => {
            const end = match.index + match[0].length;
            const separator = body.slice(offset, match.index);
            const step = {name: topicMatching.name(match[0]), prefix: singleLineTags && separator ? " " : separator,
                tag: match[0], query: "#" + topicMatching.searchName(match[0])};
            offset = end;
            return step;
        });
        return {lead, initial: lead + steps[0].prefix + steps[0].query, steps, tail: body.slice(offset), body};
    }

    // A history chip belongs to this caption only. Never treat the history
    // carousel as a ranked recommendation list or accept a partial spelling.
    function tiktokHistory(editor, name, visible, enabled) {
        const box = editor.closest(".caption-markup-caption");
        if (!box || box.querySelectorAll('.public-DraftEditor-content').length !== 1) return null;
        const matches = [...box.querySelectorAll('.caption-history .hashtag-list [role="listitem"]')]
            .filter(item => {
                if (!item.isConnected || !visible(item) || !enabled(item) ||
                    item.closest('a,[hidden],[aria-hidden="true"],[inert]') || item.querySelector('a,button,input')) return false;
                const label = item.querySelector('.suggest-item')?.textContent?.trim();
                return /^[#＃]\s*[\p{L}\p{M}\p{N}_]+$/u.test(label || "") &&
                    topicMatching.folded(label.replace(/^([#＃])\s*/u, "")) === topicMatching.folded(name);
            });
        return matches.length === 1 ? matches[0] : null;
    }

    function options(editor, platform, visible, enabled) {
        const doc = editor.ownerDocument;
        const dialog = editor.closest('[role="dialog"], ytcp-uploads-dialog');
        const rows = topicMatching.linkedOptions(editor);
        const selectors = {
            x: '[data-testid="typeaheadResult"], [data-testid="typeaheadDropdown"] [role="option"]',
            tiktok: '[role="option"], .hashtag-suggestion-item, .mention-list-popover [class*="suggestion-item" i]',
            instagram: '[role="listbox"] [role="option"]',
            youtube: 'ytcp-hashtag-suggestion, ytcp-social-suggestions :is([role="option"], tp-yt-paper-item, button), ytcp-hashtag-suggestions :is([role="option"], tp-yt-paper-item, button), ytcp-social-suggestion, ytcp-mention-suggestions :is([role="option"], tp-yt-paper-item, button), [aria-label="Suggestions" i] :is([role="option"], tp-yt-paper-item, button), [role="listbox"] [role="option"]',
            facebook: '[role="listbox"] [role="option"]'
        };
        rows.push(...doc.querySelectorAll(selectors[platform]));
        if (platform === "tiktok") {
            // Some renders expose the topic and its count without an option role.
            for (const label of doc.querySelectorAll(".mention-list-popover .hash-tag-topic")) {
                const row = label.parentElement;
                if (row?.querySelector?.(".hash-tag-view-count") &&
                    row.querySelectorAll(".hash-tag-topic").length === 1) rows.push(row);
            }
        }
        const youtubeLabels = platform === "youtube" && !rows.some(row => row.localName === "ytcp-hashtag-suggestion" && visible(row))
            ? youtubeRenderedOptions(doc, visible) : null;
        if (youtubeLabels) rows.push(...youtubeLabels.keys());
        if (platform === "instagram" || platform === "youtube") {
            // Both sites can render the suggestion list outside the caption's dialog.
            const metric = platform === "instagram" ? /posts?|篇帖子|則貼文/i : /videos?|channels?|视频|頻道/i;
            const hasCount = value => /\d[\d,.]*\s*[KMB万萬亿億]?\s*\S+/i.test(value) && metric.test(value);
            const scope = dialog || doc;
            const standalone = 'button,[role="button"],[role="option"],tp-yt-paper-item,ytcp-social-suggestion';
            rows.push(...[...scope.querySelectorAll(standalone), ...doc.querySelectorAll(
                '[aria-label="Suggestions" i] ' + standalone.split(",").join(',[aria-label="Suggestions" i] ')
            )].filter(row => {
                const text = (row.innerText || row.textContent || "").trim();
                return /^(?:[#＃])[\p{L}\p{M}\p{N}_]/u.test(text) && hasCount(text);
            }));
        }
        const control = row => {
            if (platform !== "facebook") return row;
            const controls = [...row.querySelectorAll('div[role="none"][tabindex="-1"], button, [role="button"]')];
            if (!controls.length && row.matches('[role="option"]')) return row;
            const found = controls.filter(node => visible(node) && enabled(node));
            return found.length === 1 ? found[0] : null;
        };
        const label = row => {
            if (platform === "tiktok") {
                const tag = row.querySelector?.(".hash-tag-topic")?.textContent || row.innerText;
                const match = tag?.trim().match(/^[#＃]\s*([\p{L}\p{M}\p{N}_\p{Cf}]+)(?=\s|$)/u);
                if (match) return "#" + match[1];
            }
            const displayed = row.localName === "ytcp-hashtag-suggestion" && row.querySelector("#display-name")?.textContent;
            if (displayed) return displayed;
            // Highlighted prefixes can occupy a separate span on any platform.
            const full = row.innerText?.trim().match(/^[#＃][\p{L}\p{M}\p{N}_\p{Cf}]+(?=\s|$)/u);
            if (full) return full[0];
            if (youtubeLabels?.has(row)) return youtubeLabels.get(row);
            const labels = [...row.querySelectorAll('[data-testid="typeaheadResult"], [data-hashtag], span, div, #text, #name')]
                .map(node => node.textContent.trim()).filter(text => /^[#＃][\p{L}\p{M}\p{N}_\p{Cf}]+$/u.test(text));
            const names = [...new Set(labels)];
            if (names.length === 1) return names[0];
            const accessible = row.getAttribute?.("aria-label")?.trim();
            if (/^#[\p{L}\p{M}\p{N}_]/u.test(accessible || "")) return accessible;
            if (platform === "youtube") {
                const text = (row.innerText || row.textContent || "").trim();
                return text.match(/^(#[\p{L}\p{M}\p{N}_]+?)(?=\d[\d,.]*\s*[KMB]?\s+(?:videos?|channels?)\b)/iu)?.[1];
            }
            return null;
        };
        return topicMatching.candidates([...new Set(rows)], {visible, enabled, control, label});
    }

    function youtubeRenderedOptions(doc, visible) {
        const roots = [doc];
        const found = new Map();
        const tag = /^#[\p{L}\p{M}\p{N}_]+$/u;
        const count = /\d[\d,.]*\s*[KMB]?\s*(?:videos?|channels?|视频|頻道)/iu;
        const selector = '[role="option"], [aria-selected], [tabindex], ytcp-social-suggestion, tp-yt-paper-item';
        for (const root of roots) {
            for (const element of root.querySelectorAll('*')) {
                if (element.shadowRoot) roots.push(element.shadowRoot);
            }
            const text = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            while (text.nextNode()) {
                const value = text.currentNode.nodeValue.trim();
                if (!tag.test(value)) continue;
                for (let row = text.currentNode.parentElement, depth = 0; row && depth < 5; row = row.parentElement, depth++) {
                    const label = (row.innerText || row.textContent || "").trim();
                    if (!label.startsWith(value) || label.length > 160 || label.indexOf("#", 1) !== -1) break;
                    if (!count.test(label) || !visible(row)) continue;
                    const control = row.closest(selector);
                    found.set(control && visible(control) ? control : row, value);
                    break;
                }
            }
        }
        return found;
    }

    function draftEditor(editor) {
        if (editor.ownerDocument.location?.hostname !== "www.tiktok.com" ||
            !editor.matches?.(".public-DraftEditor-content")) return null;
        const key = Object.keys(editor).find(name => name.startsWith("__reactFiber$"));
        for (let fiber = key && editor[key]; fiber; fiber = fiber.return) {
            const component = fiber.stateNode;
            const state = component?._latestEditorState;
            if (component?.editor === editor && typeof component.update === "function" &&
                typeof state?.getCurrentContent === "function") return {component, state};
        }
        return null;
    }

    function writeDraftEditor(editor, value, replaceTail) {
        const adapter = draftEditor(editor);
        if (!adapter) return false;
        const {component, state} = adapter;
        const content = state.getCurrentContent();
        const entered = content.constructor.createFromText(value);
        let next = entered;
        if (replaceTail !== undefined) {
            const last = content.getLastBlock();
            const current = last.getText();
            const end = replaceTail ? current.trimEnd().length : current.length;
            if (!current.slice(0, end).endsWith(replaceTail) || entered.getBlockMap().size !== 1) return false;
            const start = end - replaceTail.length;
            if (!replaceTail && /\s$/.test(current) && value.startsWith(" ")) value = value.slice(1);
            const characters = content.constructor.createFromText(value).getFirstBlock().getCharacterList();
            const changed = last.merge({text: current.slice(0, start) + value,
                characterList: last.getCharacterList().slice(0, start).concat(characters)});
            next = content.merge({blockMap: content.getBlockMap().set(last.getKey(), changed)});
        }
        const last = next.getLastBlock();
        const offset = last.getLength();
        const cursor = state.getSelection().merge({anchorKey: last.getKey(), focusKey: last.getKey(),
            anchorOffset: offset, focusOffset: offset, isBackward: false, hasFocus: true});
        next = next.merge({selectionBefore: state.getSelection(), selectionAfter: cursor});
        component.update(state.constructor.forceSelection(state.constructor.push(state, next, "insert-characters"), cursor));
        return true;
    }

    function edit(editor, value, replaceTail = "") {
        const doc = editor.ownerDocument;
        editor.focus();
        if (doc.activeElement !== editor) return false;
        if (draftEditor(editor)) return writeDraftEditor(editor, value, replaceTail);
        if ("value" in editor) {
            const end = replaceTail ? editor.value.trimEnd().length : editor.value.length;
            if (replaceTail && !editor.value.slice(0, end).endsWith(replaceTail)) return false;
            if (!replaceTail && value.startsWith(" ") && /[^\S\r\n]$/.test(editor.value)) value = value.slice(1);
            editor.setSelectionRange(end - replaceTail.length, editor.value.length);
            if (doc.execCommand(value ? "insertText" : "delete", false, value)) return true;
            editor.setRangeText(value, editor.selectionStart, editor.selectionEnd, "end");
            editor.dispatchEvent(new doc.defaultView.Event("input", {bubbles: true}));
            return true;
        }
        const walker = doc.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
        const nodes = [];
        while (walker.nextNode()) if (walker.currentNode.length) nodes.push(walker.currentNode);
        const last = nodes.at(-1);
        if (!replaceTail && value.startsWith(" ") && /[^\S\r\n]$/.test(last?.textContent || "")) value = value.slice(1);
        const range = doc.createRange();
        const native = last?.parentElement.closest(nativeSelector);
        const lastTopic = native && /^#[\p{L}\p{M}\p{N}_\p{Cf}]+$/u.test(native.textContent) ? native : null;
        if (replaceTail) {
            // Controlled editors can leave a trailing space or invisible caret marker after a search.
            const data = nodes.map(node => node.textContent).join("").replace(/[\s\u200b\u2060\ufeff]+$/u, "");
            if (!data.endsWith(replaceTail) || !last) return false;
            let start = data.length - replaceTail.length;
            const first = nodes.find(node => {
                if (start < node.length) return true;
                start -= node.length;
                return false;
            });
            if (!first) return false;
            const token = first.parentElement.closest(nativeSelector);
            if (token && token === lastTopic && token.textContent === replaceTail) range.setStartBefore(token);
            else range.setStart(first, start);
            range.setEnd(last, last.length);
        } else {
            if (lastTopic) range.setStartAfter(lastTopic);
            else if (last) range.setStart(last, last.length);
            else range.selectNodeContents(editor);
            range.collapse(false);
        }
        const selection = doc.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        return doc.execCommand(value ? "insertText" : "delete", false, value);
    }

    function pickerTarget(editor, flow, text) {
        const doc = editor.ownerDocument;
        const picker = flow.keyboardQuery?.picker;
        if (!picker?.isConnected || !doc.hasFocus() || compare(text) !== compare(flow.keyboardQuery.beforePicker) ||
            ![editor, picker, doc.body].includes(doc.activeElement)) return false;
        picker.focus();
        return doc.activeElement === picker;
    }

    function keyboardTarget(editor, flow, text) {
        const doc = editor.ownerDocument;
        const query = flow.keyboardQuery;
        if (!query || compare(text) !== compare(query.prefix)) return false;
        if (query.picker) {
            if (![editor, query.picker, doc.body].includes(doc.activeElement)) return false;
            editor.focus();
            const walker = doc.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
            let last;
            while (walker.nextNode()) if (walker.currentNode.textContent.trim()) last = walker.currentNode;
            if (!last?.textContent.trimEnd().endsWith("#") || doc.activeElement !== editor) return false;
            const caret = doc.createRange();
            caret.setStart(last, last.length);
            caret.collapse(true);
            const selection = doc.getSelection();
            selection.removeAllRanges();
            selection.addRange(caret);
            if (!selection.isCollapsed || !selection.anchorNode || !editor.contains(selection.anchorNode)) return false;
            const after = doc.createRange();
            after.selectNodeContents(editor);
            after.setStart(selection.anchorNode, selection.anchorOffset);
            return compare(after.toString()) === "";
        }
        if (!doc.hasFocus() || doc.activeElement !== editor) return false;
        if ("value" in editor) return editor.selectionStart === editor.value.length && editor.selectionEnd === editor.value.length;
        const selection = doc.getSelection();
        if (!selection?.isCollapsed || !selection.anchorNode || !editor.contains(selection.anchorNode)) return false;
        const after = doc.createRange();
        after.selectNodeContents(editor);
        after.setStart(selection.anchorNode, selection.anchorOffset);
        return compare(after.toString()) === "";
    }

    function tiktokHashtagButton(editor, visible, enabled) {
        for (let box = editor.parentElement, depth = 0; box && depth < 5; box = box.parentElement, depth++) {
            const buttons = [...box.querySelectorAll('button,[role="button"]')].filter(button =>
                visible(button) && enabled(button) &&
                [button.getAttribute("aria-label"), button.title, button.innerText].some(label =>
                    /^(?:#\s*)?(?:hashtags?|话题)$/i.test((label || "").trim())));
            if (buttons.length) return buttons.length === 1 ? buttons[0] : null;
        }
        return null;
    }

    function prepareKeyboardQuery(editor, flow, text, input, {platform, visible, enabled}) {
        const doc = editor.ownerDocument;
        editor.focus();
        if (!doc.hasFocus() || doc.activeElement !== editor) return "wait";
        if ("value" in editor) editor.setSelectionRange(editor.value.length, editor.value.length);
        else {
            const range = doc.createRange();
            range.selectNodeContents(editor);
            range.collapse(false);
            const selection = doc.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
        }
        const raw = "value" in editor ? editor.value : editor.textContent || "";
        if (platform === "tiktok") {
            const button = tiktokHashtagButton(editor, visible, enabled);
            if (!button) return "caption-topics-picker-unavailable";
            if (text && !/\s$/.test(raw)) {
                edit(editor, " ");
                return "wait";
            }
            flow.keyboardQuery = {prefix: text ? text.trimEnd() + " #" : "#", picker: button, beforePicker: text};
            button.click();
            return "caption-type " + JSON.stringify({text: input.slice(input.indexOf("#") + 1), afterHashtag: true});
        }
        flow.keyboardQuery = {prefix: text};
        if (/\s$/.test(raw) && input.startsWith(" ")) input = input.slice(1);
        return "caption-type " + JSON.stringify({text: input, afterHashtag: false});
    }

    function step(editor, plan, flow, text, {platform, visible, enabled, nativeTyping = false}) {
        const actual = compare(text);
        const facebook = platform === "facebook";
        const needsNativeTag = facebook || (platform === "tiktok" && editor.matches?.(".public-DraftEditor-content"));
        const native = needsNativeTag ? nativeNames(editor, platform) : [];
        if (platform === "instagram") editor.setAttribute?.("spellcheck", "false");
        flow.expected ??= plan.lead;
        flow.index ??= 0;
        flow.missing ??= [];
        flow.used ??= [];
        flow.notes ??= [];
        if (flow.complete) {
            if (actual !== compare(flow.expected)) return "caption-topics-copy-changed";
            if (editor.ownerDocument.activeElement === editor) editor.blur();
            const missing = [...flow.missing,
                ...flow.used.filter(tag => needsNativeTag && !native.includes(topicMatching.folded(tag)))
                    .map(tag => "#" + tag + "（平台未保留已选话题）")];
            return missing.length ? "caption-topics-review " + JSON.stringify(missing) : "caption-topics-ready";
        }
        // A hidden composer may stop refreshing its popup. Never advance a lookup
        // or count the time away against a click while the page is inactive.
        const doc = editor.ownerDocument;
        if (doc.visibilityState === "hidden" || doc.hasFocus?.() === false) {
            flow.pausedAt ??= Date.now();
            return "wait";
        }
        if (flow.pausedAt != null) {
            const pending = flow.pending;
            if (pending) {
                pending.at = Date.now();
                if (pending.selected) pending.clickedAt = pending.at;
                delete pending.signature;
            }
            delete flow.pausedAt;
        }
        const next = plan.steps[flow.index];
        if (!next) {
            const complete = flow.expected + plan.tail;
            if (actual !== compare(complete)) {
                if (actual !== compare(flow.expected)) return "caption-topics-copy-changed";
                if (!edit(editor, plan.tail)) return "wait";
            }
            flow.expected = complete;
            flow.complete = true;
            return "wait";
        }
        function historyMatch() {
            if (platform !== "tiktok" || !needsNativeTag || flow.historyAt === flow.index ||
                native.includes(topicMatching.folded(next.name)) ||
                flow.used.some(name => !native.includes(topicMatching.folded(name)))) return null;
            return tiktokHistory(editor, next.name, visible, enabled);
        }
        function useHistory(prefix, original) {
            const chip = historyMatch();
            if (!chip) return false;
            // TikTok appends a history chip at the caret without adding a
            // separator. Confirm a trailing space before the first click too.
            const raw = "value" in editor ? editor.value : editor.textContent || "";
            if (next.prefix && !/\s$/u.test(raw)) {
                if (flow.spacingAt === flow.index) return false;
                flow.spacingAt = flow.index;
                return edit(editor, " ");
            }
            flow.historyAt = flow.index;
            flow.pending = {prefix, original, query: next.query, at: Date.now(), history: true};
            chip.click();
            return true;
        }
        if (!flow.pending) {
            const prefix = flow.expected + next.prefix;
            const original = prefix + next.tag;
            const firstAlreadyTyped = flow.index === 0 && actual === compare(plan.initial);
            if (!firstAlreadyTyped) {
                if (actual !== compare(flow.expected)) return "caption-topics-copy-changed";
                if (useHistory(prefix, original)) return "wait";
                if (!edit(editor, next.prefix + next.query)) {
                    if (!nativeTyping && platform !== "instagram") return "wait";
                    const command = prepareKeyboardQuery(editor, flow, text, next.prefix + next.query, {platform, visible, enabled});
                    if (command.startsWith("caption-type ")) flow.pending = {prefix, original, query: next.query, at: Date.now()};
                    return command;
                }
            }
            flow.pending = {prefix, original, query: next.query, at: Date.now()};
            return "wait";
        }
        const pending = flow.pending;
        const finish = (expected, selected) => {
            flow.expected = expected;
            flow.index++;
            if (selected) {
                flow.used.push(selected.name);
                const note = topicMatching.receipt(next.name, selected, "#", pending.query);
                if (note) flow.notes.push(note);
                flow.notes.push(topicMatching.metricNote(next.name, selected));
            }
            delete flow.pending;
        };
        const skip = () => {
            if (!edit(editor, "", pending.query)) return "wait";
            flow.missing.push(pending.selected
                ? "#" + next.name + "（看到候选，平台未确认选择）"
                : !pending.sawOptions && pending.restarted
                    ? "#" + next.name + "（重试并逐字搜索后仍未读到候选）"
                    : topicMatching.skipped(next.name, pending.create || pending.createSeen ? [{create:true}] : []));
            finish(pending.prefix, null);
            return "wait";
        };
        const typed = pending.prefix + pending.query;
        const now = Date.now(), elapsed = now - pending.at;
        if (pending.history) {
            if (actual === compare(typed) && native.includes(topicMatching.folded(next.name)) &&
                flow.used.every(name => native.includes(topicMatching.folded(name)))) {
                const applied = [...text.matchAll(hashtag)].at(-1)?.[0];
                finish(typed, {name:topicMatching.name(applied || next.name)});
                return "wait";
            }
            if (actual !== compare(flow.expected) && actual !== compare(typed)) return "caption-topics-copy-changed";
            if (elapsed < 1500) return "wait";
            if (actual === compare(flow.expected)) {
                // The click did nothing. Start a normal search only once.
                delete flow.pending;
                return "wait";
            }
            // Plain text is a query, never a confirmed hashtag.
            delete pending.history;
            pending.at = now;
            return "wait";
        }
        if (pending.splitQuery) {
            if (actual !== compare(pending.prefix + pending.splitQuery.partial)) {
                if (actual !== compare(typed)) return "caption-topics-copy-changed";
                if (elapsed < 1300) return "wait";
                // A controlled editor may restore the entire query after a
                // deletion. Retry the hash in one edit, only on the same text.
                if (pending.splitQuery.partial === "" && edit(editor, "#", pending.query)) {
                    pending.splitQuery.partial = "#";
                } else {
                    // A second rollback leaves a valid full search, not a
                    // confirmed selection. Resume reading its real candidates.
                    delete pending.splitQuery;
                }
                pending.at = now;
                delete pending.signature;
                return "wait";
            }
            if (pending.splitQuery.partial === "") {
                if (useHistory(pending.prefix, pending.original)) return "wait";
                // Let the editor close the old picker before starting a new one.
                if (!edit(editor, next.prefix === " " ? " #" : "#")) return "wait";
                pending.splitQuery.partial = "#";
                pending.at = now;
                return "wait";
            }
            if (platform === "tiktok" && pending.splitQuery.partial === "#" &&
                /^[a-z0-9_]{2,}$/i.test(pending.splitQuery.last)) {
                // Trigger the typeahead with a real prefix before completing the
                // word. The next poll checks the entire caption and this prefix.
                const first = pending.splitQuery.last[0];
                if (!edit(editor, first)) return "wait";
                pending.splitQuery.partial += first;
                pending.splitQuery.last = pending.splitQuery.last.slice(1);
                pending.at = now;
                return "wait";
            }
            if (!edit(editor, pending.splitQuery.last)) return "wait";
            delete pending.splitQuery;
            pending.at = now;
            return "wait";
        }
        if (pending.selected) {
            const expected = pending.prefix + "#" + pending.selected.name;
            const confirmed = actual === compare(expected) &&
                (needsNativeTag ? native.includes(topicMatching.folded(pending.selected.name)) :
                    actual !== compare(typed) || !options(editor, platform, visible, enabled).length);
            if (confirmed) {
                const applied = [...text.matchAll(hashtag)].at(-1)?.[0];
                const name = applied ? topicMatching.name(applied) : pending.selected.name;
                finish(expected, {...pending.selected, name});
            }
            else if (now - pending.clickedAt > 2600) {
                if (actual !== compare(typed)) return "caption-topics-copy-changed";
                return skip();
            }
            return "wait";
        }
        if (actual !== compare(typed)) {
            return elapsed < 1300 && [flow.expected, pending.original, pending.previous].some(value => value != null && actual === compare(value))
                ? "wait" : "caption-topics-copy-changed";
        }
        const rows = options(editor, platform, visible, enabled);
        pending.sawOptions ||= rows.length > 0;
        pending.create ||= topicMatching.offersCreation(next.name, rows);
        const reserved = flow.used.concat(plan.steps.filter(step => step.name !== next.name).map(step => step.name));
        const candidate = topicMatching.choose(next.name, rows, {reserved, query: pending.query});
        const stable = topicMatching.ready(pending, rows, elapsed, facebook ? 850 : 600);
        if (candidate && stable && (candidate.tier <= 1 || elapsed >= 1400)) {
            pending.selected = candidate;
            pending.clickedAt = now;
            if (platform === "tiktok") {
                const mouse = {bubbles: true, cancelable: true, button: 0};
                const Event = editor.ownerDocument.defaultView.MouseEvent;
                candidate.node.dispatchEvent(new Event("mousedown", mouse));
                if (candidate.node.isConnected) candidate.node.dispatchEvent(new Event("mouseup", mouse));
            }
            if (candidate.node.isConnected !== false) candidate.node.click();
            return "wait";
        }
        const retryLastCharacter = ["instagram", "tiktok", "youtube"].includes(platform);
        const shortened = topicMatching.folded(next.name) !== topicMatching.folded(pending.query);
        const wait = pending.finalLookup ? 3400 : shortened ? 2200 : platform === "x" ? 1750 :
            !pending.sawOptions && pending.restarted ? 2600 :
            !pending.sawOptions && pending.splitRetried ? 1800 :
            retryLastCharacter ? 5700 : 3600;
        const wakeAfter = platform === "tiktok" ? 2800 : 1700;
        if (retryLastCharacter && !shortened && !pending.splitRetried && !rows.length && elapsed >= wakeAfter) {
            // An empty list is not an input failure. Wake the picker inside the editor without OS keystrokes.
            const last = pending.query.slice(1 + (topicMatching.nextQuery(pending.query.slice(1), pending.query) || "").length);
            if (!edit(editor, "", last)) return "wait";
            pending.splitQuery = {partial: pending.query.slice(0, -last.length), last};
            pending.splitRetried = true;
            pending.at = now;
            return "wait";
        }
        const lookupEnded = (!candidate && topicMatching.emptyPrefixExpired(next.name, pending.query, elapsed)) ||
            (pending.create && stable && elapsed >= 1750) || elapsed >= wait;
        if (!lookupEnded || (candidate && elapsed < wait + 800)) return "wait";
        // A last-character edit cannot always wake a stalled picker. Restart
        // only the current tail once, before accepting a shorter search.
        if (!shortened && !pending.restarted && (!pending.sawOptions || historyMatch())) {
            if (!edit(editor, "", pending.query)) return "caption-topics-copy-changed";
            pending.restarted = true;
            pending.splitQuery = {partial: "", last: pending.query.slice(1)};
            pending.at = now;
            return "wait";
        }
        if (pending.finalLookup) return skip();
        const key = topicMatching.nextQuery(next.name, pending.query);
        if (key) {
            const query = "#" + key;
            // A real trailing deletion also wakes editors which ignore pasted queries.
            const trim = pending.query.startsWith(query);
            if (!edit(editor, trim ? "" : query, trim ? pending.query.slice(query.length) : pending.query)) {
                return "caption-topics-copy-changed";
            }
            flow.pending = {prefix: pending.prefix, original: pending.original, previous: typed,
                query, at: now, sawOptions: pending.sawOptions, restarted: pending.restarted,
                splitRetried: pending.splitRetried, createSeen: pending.createSeen || pending.create};
            return "wait";
        }
        // An unrelated menu is no more useful than an empty one. Retry
        // the original once without starting a second shortening cycle.
        if (shortened && !pending.create && !pending.createSeen) {
            if (!edit(editor, next.query, pending.query)) return "caption-topics-copy-changed";
            flow.pending = {prefix: pending.prefix, original: pending.original, previous: typed,
                query: next.query, at: now, sawOptions: pending.sawOptions,
                restarted: true, splitRetried: true, finalLookup: true};
            return "wait";
        }
        return skip();
    }

    function restore(editor, plan, flow, text) {
        if (flow.complete) {
            if (compare(text) !== compare(flow.expected)) return "wait";
            if (editor.ownerDocument.activeElement === editor) editor.blur();
            return "caption-topics-restored";
        }
        const pending = flow.pending;
        const index = flow.index || 0;
        const prefix = flow.expected ?? plan.lead;
        const actual = compare(text);
        const remaining = plan.steps.slice(index);
        const expected = prefix + remaining.map(step => step.prefix).join("") + plan.tail;
        if (pending && actual === compare(pending.prefix + "#")) {
            const tail = remaining.slice(1).map(step => step.prefix).join("") + plan.tail;
            if (!edit(editor, tail, "#")) return "wait";
        } else if (pending && pending.splitQuery?.partial !== "" &&
            actual === compare(pending.prefix + (pending.splitQuery?.partial ?? pending.query))) {
            const tail = remaining.slice(1).map(step => step.prefix).join("") + plan.tail;
            if (!edit(editor, tail, pending.splitQuery?.partial ?? pending.query)) return "wait";
        } else if (!pending && index === 0 && actual === compare(plan.initial)) {
            const tail = remaining.slice(1).map(step => step.prefix).join("") + plan.tail;
            if (!edit(editor, tail, remaining[0].query)) return "wait";
        } else if (actual === compare(prefix)) {
            const tail = remaining.map(step => step.prefix).join("") + plan.tail;
            if (tail.trim() && !edit(editor, tail)) return "wait";
        } else {
            return "caption-topics-copy-changed";
        }
        flow.expected = expected;
        flow.missing = (flow.missing || []).concat(remaining.map((step, i) => "#" + step.name +
            (i === 0 ? "（话题输入中断，未完成核对）" : "（上一步中断，尚未搜索）")));
        flow.complete = true;
        return "wait";
    }

    function repeatsLead(text, plan) {
        const lead = compare(plan.lead);
        if (!lead || !text.startsWith(lead)) return false;
        const second = text.indexOf(lead, lead.length);
        const onlyTags = value => value.replace(hashtag, "").trim() === "";
        return second >= 0 && onlyTags(text.slice(lead.length, second)) && onlyTags(text.slice(second + lead.length));
    }

    return {plan, step, compare, restore, nativeNames, repeatsLead, writeDraftEditor, keyboardTarget, pickerTarget};
})();

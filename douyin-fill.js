// Executed in the verified Douyin editor. Keep asynchronous edit state on this document.
(() => {
    const visible = element => element.getClientRects().length > 0;
    const one = selector => {
        const fields = [...document.querySelectorAll(selector)].filter(visible);
        return fields.length === 1 ? fields[0] : null;
    };
    const title = one('input[placeholder*="作品标题"]');
    const editor = one('[data-slate-editor="true"][contenteditable="true"]');
    if (!title || !editor || Number(document.body.innerText.match(/已添加\s*(\d+)\s*张图片/)?.[1]) !== draft.count) return "WAIT";
    const normalize = text => text.replace(/[\u200b\ufeff]/g, "").trim().replace(/\s+/g, " ");
    const body = () => normalize([...editor.querySelectorAll(".ace-line")].map(line => line.textContent).join("\n"));
    const match = draft.body.match(/(?:^|\s)((?:#[^#\s]+\s*)+)$/u);
    const tags = match ? match[1].trim().split(/\s+/) : [];
    const prefix = match ? draft.body.slice(0,match.index).trimEnd() : draft.body;
    const expected = n => normalize([prefix, ...tags.slice(0, n).map((tag, i) => state?.choices?.[i] ?? tag)].join(" "));
    const native = tag => [...editor.querySelectorAll('[data-mention="#"]')].some(item => normalize(item.textContent)===tag);
    const paste = text => {
        const clipboard = new DataTransfer();
        clipboard.setData("text/plain",text);
        editor.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:clipboard}));
    };
    function focusEnd() {
        editor.focus();
        const line = [...editor.querySelectorAll(".ace-line")].pop();
        const leaf = line?.querySelector('[data-enter]') || line?.lastElementChild || editor;
        const range = document.createRange();
        range.selectNodeContents(leaf);
        range.collapse(leaf.hasAttribute("data-enter"));
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
    }
    function clearProbe(query) {
        const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
        let tail;
        while (walker.nextNode()) if (normalize(walker.currentNode.data)) tail = walker.currentNode;
        if (!tail?.data.endsWith(query) || tail.parentElement.closest('[data-mention="#"]')) return false;
        const range = document.createRange();
        range.setStart(tail, tail.length - query.length);
        range.setEnd(tail, tail.length);
        editor.focus();
        const selection = document.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        return document.execCommand("delete");
    }
    let state = window.__cwDyTopicState;
    if (state && state.token!==token) throw Error("草稿已切换，请在网页核对。");
    if (state) {
        state.choices ||= [];
        state.notes ||= [];
        state.warnings ||= [];
        state.query ??= tags[state.index];
    }
    if (!state) {
        const previous = window.__cwDyTopicReceipt;
        if (title.value===draft.title && (body()===expected(tags.length) ||
                (previous?.token === token && body() === previous.body))) return "READY";
        if (!canFill || (title.value && title.value!==draft.title) || body()) {
            throw Error("当前抖音草稿已有其他编辑，请在页面核对。");
        }
        if (!title.value) {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(title,draft.title);
            title.dispatchEvent(new Event("input",{bubbles:true}));
            title.dispatchEvent(new Event("change",{bubbles:true}));
        }
        state = window.__cwDyTopicState = {token,index:0,phase:"body",at:Date.now(),choices:[],notes:[],warnings:[]};
        if (prefix) {
            focusEnd();
            paste(prefix+(tags.length ? (draft.exactTopics ? "\n" : "\n\n") : ""));
        }
        return "CHECK";
    }
    if (title.value!==draft.title) throw Error("草稿标题已变更，请核对。");
    const advance = phase => { state.phase=phase; state.at=Date.now(); };
    const waited = ms => Date.now()-state.at > ms;
    const tag=tags[state.index];
    const limit = tags.length && topicMatching.limitNotice(document, visible);
    if (limit) throw Error("抖音话题数量受限 · " + limit);
    if (state.phase==="body") {
        if (body()!==expected(state.index)) return "WAIT";
        if (!tag) {
            window.__cwDyTopicReceipt = {token, body: body(), notes: state.notes, warnings: state.warnings};
            delete window.__cwDyTopicState;
            return "READY";
        }
        focusEnd();
        if (draft.exactTopics && state.index === 0 && prefix) {
            const tail = () => [...editor.querySelectorAll(".ace-line")].pop();
            if (normalize(tail()?.textContent || "")) {
                if (state.lineRequested) {
                    if (waited(1800)) throw Error("话题未能另起一行，请手动核对。");
                    return "WAIT";
                }
                state.lineRequested = true;
                document.execCommand("insertParagraph", false);
                advance("body");
                return "CHECK";
            }
        }
        state.query = draft.exactTopics ? tag : "#" + topicMatching.searchName(tag);
        state.createSeen = false;
        advance("toolbar");
        return "CHECK";
    }
    if (state.phase==="toolbar") {
        if (body()!==expected(state.index)) throw Error("草稿描述已变更，请核对。");
        const button = [...document.querySelectorAll('[class*="toolbar-button"]')].find(e=>visible(e)&&e.textContent.trim()==="#添加话题");
        if (!button) throw Error("找不到抖音的添加话题按钮，请在网页检查。");
        button.click();
        advance("hash");
    } else if (state.phase==="hash") {
        if (body()!==normalize(expected(state.index)+" #")) return "WAIT";
        focusEnd();
        paste(state.query.slice(1));
        delete state.signature;
        advance("search");
    } else if (state.phase==="search") {
        if (body()!==normalize(expected(state.index) + " " + state.query)) return "WAIT";
        const candidates = [...document.querySelectorAll('[class*="tag-hash-view-name"]')].filter(visible).map(label => {
            const node = label.parentElement?.parentElement || label;
            return {node, name: topicMatching.name(label.textContent), metrics: node.innerText, create: topicMatching.isCreate(node.innerText)};
        });
        const reserved = state.choices.filter(Boolean).concat(tags.filter(name => name !== tag));
        const selected = draft.exactTopics
            ? candidates.filter(row => !row.create && "#" + row.name === tag).map(row => ({...row, tier:0}))[0]
            : topicMatching.choose(tag, candidates, {query: state.query, reserved});
        state.createSeen ||= topicMatching.offersCreation(tag, candidates);
        if (selected && topicMatching.ready(state, candidates, Date.now() - state.at) &&
            (selected.tier === 0 || waited(1400))) {
            state.selected = selected;
            state.choices[state.index] = "#" + selected.name;
            selected.node.click();
            advance("selected");
        } else if (waited(selected ? 3800 : 3000) || (!selected &&
            (topicMatching.emptyPrefixExpired(tag, state.query, Date.now()-state.at) || (waited(1500) && state.createSeen)))) {
            if (draft.exactTopics) {
                focusEnd();
                paste(" ");
                state.notes.push(tag + " 未确认同名话题，已保留原文，请手动核对。");
                state.index++;
                advance("body");
                return "CHECK";
            }
            if (!clearProbe(state.query)) throw Error("请在 Safari 清除未关联的话题 " + state.query + "。");
            const nextQuery = !selected && topicMatching.nextQuery(tag, state.query);
            if (nextQuery) {
                state.query = "#" + nextQuery;
                advance("toolbar");
            } else {
                state.choices[state.index] = "";
                state.warnings.push(topicMatching.skipped(tag, state.createSeen ? [{create:true}] : candidates));
                state.index++;
                advance("body");
            }
        }
    } else if (state.phase==="selected") {
        if (native(state.choices[state.index]) && body()===expected(state.index+1)) {
            const note = !draft.exactTopics && topicMatching.receipt(topicMatching.name(tag), state.selected, "#", state.query);
            if (note) state.notes.push(note);
            state.index++;
            advance("body");
        } else if (waited(5000)) {
            throw Error("未确认话题 " + tag + "，请在 Safari 核对。");
        }
    }
    return "CHECK";
})()

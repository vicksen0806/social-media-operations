// This script only edits Studio's dedicated video composer.
(() => {
    const target = new URL(base);
    const path = location.pathname.replace(/\/$/, "");
    const douyinPost = draft.platform === "douyin" && path === "/creator-micro/content/post/video";
    const composer = draft.platform === "bilibili" ? "/platform/upload/video/frame" : target.pathname;
    if (location.origin !== target.origin || (path !== composer && !douyinPost)) return "wait";

    const key = stateKey + "." + token;
    const saved = sessionStorage.getItem(key);
    const owned = Boolean(saved) || (draft.platform === "bilibili"
        ? new URLSearchParams(location.search).get("studio_video_draft") === token
        : location.hash === marker);
    if (mode === "probe") return owned ? "owned" : "other";
    if (!owned) return "wait";
    if (mode === "submission") return ["submitted", "ready"].includes(saved) ? "submitted" : "not-submitted";
    if (!saved && draft.platform === "xiaohongshu" && location.search !== target.search) return "wait";


    const visible = node => node.getClientRects().length > 0;
    const enabled = node => !node.matches(':disabled, [aria-disabled="true"], .disabled, .semi-button-disabled');
    const progressPending = node => visible(node) &&
        Number(node.getAttribute("aria-valuenow") || node.value || 0) < Number(node.getAttribute("aria-valuemax") || node.max || 100);
    const specs = {
        x: {
            body: '[data-testid="tweetTextarea_0"][contenteditable="true"]',
            upload: 'input[data-testid="fileInput"][type="file"]',
            media: '[data-testid="attachments"]'
        },
        xiaohongshu: {
            title: '.title-container input, .d-input input[placeholder*="标题"]',
            body: '.edit-container [contenteditable="true"], .tiptap[contenteditable="true"], .ql-editor[contenteditable="true"]',
            upload: 'input.upload-input[type="file"]',
            media: 'video, [class*="video-preview"], [class*="upload-video"]'
        },
        douyin: {
            title: 'input[placeholder*="作品标题"]',
            body: '[data-slate-editor="true"][contenteditable="true"]',
            media: 'video, [class*="video-preview"], [class*="video-player"]'
        },
        bilibili: {
            upload: 'input[name="buploader"]',
            title: 'input[placeholder*="标题"], .title-input input',
            body: 'textarea[placeholder*="简介"], [contenteditable="true"][data-placeholder*="简介"], .desc [contenteditable="true"], .ql-editor[contenteditable="true"]',
            media: 'video, [class*="file-item"], [class*="upload-item"], [class*="video-preview"]'
        }
    };
    const spec = specs[draft.platform];
    const docs = [document];
    if (draft.platform === "bilibili") {
        for (const frame of document.querySelectorAll("iframe")) {
            try {
                if (frame.contentDocument?.location.origin === target.origin) docs.push(frame.contentDocument);
            } catch (_) {}
        }
    }
    let roots = docs;
    if (draft.platform === "x") {
        const modal = [...document.querySelectorAll('[role="dialog"]')].find(node => visible(node) && node.querySelector(spec.body));
        if (modal) roots = [modal];
    }
    const find = selector => roots.flatMap(root => [...root.querySelectorAll(selector)]);
    const one = selector => {
        const matches = find(selector).filter(node => visible(node) &&
            !node.disabled && !node.readOnly && node.getAttribute("aria-disabled") !== "true");
        return matches.length === 1 ? matches[0] : null;
    };
    const fileInput = () => {
        const inputs = find('input[type="file"]:not(:disabled)').filter(input => !input.webkitdirectory);
        const explicit = inputs.filter(input => input.matches(spec.upload || 'input[type="file"]') &&
            /video|\.(?:mp4|mov|m4v|webm|avi|mkv|flv)/i.test(input.accept));
        if (draft.platform === "x") {
            const matches = inputs.filter(input => input.matches(spec.upload));
            return matches.length === 1 ? matches[0] : null;
        }
        if (explicit.length) return explicit.length === 1 ? explicit[0] : null;
        const fallback = inputs.filter(input => !input.accept.trim() && (!spec.upload || input.matches(spec.upload)));
        return fallback.length === 1 ? fallback[0] : null;
    };

    const state = window[stateKey];
    const normalize = text => (text || "").replace(/[\u200b\ufeff]/g, "").replace(/\s+/g, " ").trim();
    const getText = field => {
        if (!field) return "";
        if ("value" in field) return normalize(field.value);
        const lines = field.querySelectorAll('[data-block="true"], .ace-line');
        return normalize(lines.length ? [...lines].map(node => node.textContent).join("\n") : field.innerText);
    };
    const store = phase => sessionStorage.setItem(key, phase);
    const submitted = saved === "submitted" || saved === "ready";
    const decode = value => {
        if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(value);
        const binary = atob(value);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return bytes;
    };

    if (mode === "bilibili-category" || mode === "category-available") {
        if (draft.platform !== "bilibili" || !submitted) return "wait";
        const controller = one(".video-human-type .select-controller");
        if (mode === "category-available") return controller ? "available" : "unavailable";
        if (!controller) return "category-pending";
        const selected = one(".video-human-type p.select-item-cont");
        const fields = window[stateKey] ||= {token};
        const category = fields.bilibiliCategory ||= {};
        const now = Date.now();
        if (normalize(selected?.textContent) === "知识") {
            category.selectedSince ??= now;
            return now - category.selectedSince >= 600 ? "category-ready" : "category-pending";
        }
        delete category.selectedSince;

        const optionList = one(".video-human-type .drop-list-v2-container.human-type-list");
        if (optionList) {
            const options = [...optionList.querySelectorAll(".drop-list-v2-item > .drop-list-v2-item-cont > .item-cont-main")]
                .filter(node => visible(node) && normalize(node.textContent) === "知识" &&
                    !node.closest('[aria-disabled="true"], .disabled'));
            if (options.length === 1 && now >= (category.retryAt || 0)) {
                options[0].click();
                category.retryAt = now + 1000;
            }
        } else if (now >= (category.retryAt || 0)) {
            controller.click();
            category.retryAt = now + 350;
        }
        return "category-pending";
    }

    const videoTopics = draft.topics || [];
    const isDouyin = draft.platform === "douyin";
    const topicNodes = editor => [...editor.querySelectorAll(isDouyin ? '[data-mention="#"]' : "a[data-topic]")];
    const topicName = node => {
        if (isDouyin) return normalize(node.textContent).replace(/^#\s*/, "");
        try { return JSON.parse(node.dataset.topic).name; }
        catch (_) { return null; }
    };
    const editorTextWithoutTopics = (editor, query) => {
        if (!videoTopics.length || (!query && !topicNodes(editor).length)) return getText(editor);
        const clone = editor.cloneNode(true);
        topicNodes(clone).forEach(node => node.remove());
        const lines = [...clone.querySelectorAll(".ace-line")];
        const blocks = lines.length ? lines : [...clone.children];
        let text = normalize(blocks.length ? blocks.map(node => node.textContent).join(" ") : clone.textContent);
        if (query && text.endsWith(query)) text = text.slice(0, -query.length).trimEnd();
        return text;
    };

    function eraseTopicText(editor, query) {
        const doc = editor.ownerDocument;
        const walker = doc.createTreeWalker(editor, 4);
        let tail;
        const hits = [];
        while (walker.nextNode()) {
            const node = walker.currentNode;
            if (normalize(node.data)) tail = node;
            if (!node.parentElement.closest('a[data-topic], [data-mention="#"]')) {
                for (let index = node.data.indexOf(query); index >= 0; index = node.data.indexOf(query, index + query.length)) {
                    hits.push({node, index});
                }
            }
        }
        const match = hits.find(hit => hit.node === tail && hit.index + query.length === tail.length);
        if (!match) return false;
        const range = doc.createRange();
        range.setStart(match.node, match.index);
        range.setEnd(match.node, match.index + query.length);
        editor.focus();
        const selection = doc.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        return doc.execCommand("delete");
    }

    const douyinTopicButton = () => {
        const buttons = find('[class*="toolbar-button"]').filter(node =>
            visible(node) && !node.disabled && node.getAttribute("aria-disabled") !== "true" &&
            normalize(node.textContent) === "#添加话题");
        return buttons.length === 1 ? buttons[0] : null;
    };
    if (mode === "topics-available" || mode === "topics") {
        const editor = one(spec.body);
        if (!submitted || !videoTopics.length || !editor) return "wait";
        if (mode === "topics-available") return !isDouyin || douyinTopicButton() ? "available" : "unavailable";
        const fields = window[stateKey] ||= {token};
        const flow = fields.topicFlow ||= {index: 0, missing: []};
        const attached = () => topicNodes(editor).map(topicName);
        if (attached().some(name => !videoTopics.includes(name))) {
            throw Error("草稿含有本次清单之外的话题，请在 Safari 核对。");
        }
        const bodyMatches = editorTextWithoutTopics(editor, flow.query) === normalize(draft.body) ||
            (flow.phase === "search" && editorTextWithoutTopics(editor, "#") === normalize(draft.body));
        if (!bodyMatches) {
            throw Error("正文已有变化，请在 Safari 核对后再加话题。");
        }
        const focus = (attempt = 0) => {
            editor.focus();
            const doc = editor.ownerDocument;
            const selection = doc.getSelection();
            const block = editor.lastElementChild;
            const line = [...editor.querySelectorAll(".ace-line")].at(-1);
            const range = doc.createRange();
            if (isDouyin && line && attempt === 0) {
                // Prefer the Slate text leaf. The trailing data-enter sentinel can
                // map to offset zero of the last paragraph when there are no chips.
                const walker = doc.createTreeWalker(line, 4);
                let lastEditable;
                let lastText;
                while (walker.nextNode()) {
                    const node = walker.currentNode;
                    if (node.parentElement.closest('[contenteditable="false"]')) continue;
                    lastEditable = node;
                    if (normalize(node.data)) lastText = node;
                }
                const tail = attached().length ? lastEditable : (lastText || lastEditable);
                if (tail) {
                    const offset = tail.data.replace(/[\u200b\ufeff]+$/, "").length;
                    range.setStart(tail, offset);
                    range.collapse(true);
                } else {
                    range.selectNodeContents(line);
                    range.collapse(false);
                }
            } else {
                range.selectNodeContents(isDouyin ? (line || editor) : (block || editor));
                range.collapse(false);
            }
            selection.removeAllRanges();
            selection.addRange(range);
            if (isDouyin && attempt >= 2 && typeof selection.modify === "function") {
                selection.modify("move", "forward", "documentboundary");
                if (selection.rangeCount && editor.contains(selection.anchorNode)) {
                    return;
                }
                selection.removeAllRanges();
                selection.addRange(range);
            }
            const after = doc.createRange();
            after.selectNodeContents(editor);
            after.setStart(range.startContainer, range.startOffset);
            if (normalize(after.toString())) throw Error("无法把光标定位到正文末尾，已停止添加话题。");
        };
        const insert = value => editor.ownerDocument.execCommand("insertText", false, value);
        const advance = () => {
            flow.index++;
            flow.query = null;
            flow.phase = null;
            flow.xhsRetried = false;
            flow.xhsCreateOnly = false;
            delete flow.optionAt;
        };

        const name = videoTopics[flow.index];
        if (!name) {
            if (flow.missing.length) {
                const missing = flow.missing.filter(name => !attached().includes(name));
                delete fields.topicFlow;
                if (missing.length) {
                    return "topics-missing " + JSON.stringify({
                        missing,
                        createOnly: (flow.createOnly || []).filter(name => missing.includes(name))
                    });
                }
            }
            editor.blur();
            delete fields.topicFlow;
            return "topics-ready";
        }
        if (attached().includes(name)) {
            advance();
            return "topics-working";
        }
        const query = "#" + name;
        const expectedBody = normalize(draft.body);
        if (isDouyin && ["hash", "search", "selected"].includes(flow.phase) &&
            editorTextWithoutTopics(editor, null) === expectedBody && Date.now() - flow.at > 5000) {
            // A previous search was cleared without linking the topic.
            flow.phase = null;
            flow.query = null;
        }
        if (isDouyin && (!flow.phase || flow.phase === "position" || flow.phase === "position-confirmed" || flow.phase === "browser-selection")) {
            const reposition = () => {
                const attempt = flow.caretAttempt || 0;
                if (attempt >= 3) {
                    flow.phase = null;
                    flow.caretAttempt = 0;
                    throw Error("抖音正文光标无法稳定到达末尾，请在 Safari 核对。（" + (flow.caretCheck || "焦点") + "）");
                }
                flow.caretAttempt = attempt + 1;
                flow.phase = "browser-selection";
                flow.at = Date.now();
                try {
                    focus(attempt);
                    if (attempt > 0) editor.ownerDocument.dispatchEvent(new Event("selectionchange"));
                } catch (error) {
                    if (attempt === 2) throw error;
                }
            };
            if (flow.phase === "browser-selection" && Date.now() - flow.at < 350 && flow.caretAttempt === 1) {
                return "topics-working";
            }
            const doc = editor.ownerDocument;
            const selection = doc.getSelection();
            const after = doc.createRange();
            const atEditor = selection.isCollapsed && editor.contains(selection.anchorNode) &&
                (doc.activeElement === editor || editor.contains(doc.activeElement)) &&
                !selection.anchorNode.parentElement?.closest('[contenteditable="false"]');
            if (!atEditor) {
                flow.caretCheck = "焦点";
            } else {
                after.selectNodeContents(editor);
                after.setStart(selection.anchorNode, selection.anchorOffset);
                const suffix = normalize(after.toString());
                flow.caretCheck = suffix ? "末尾还有 " + suffix.length + " 字" : null;
            }
            if (flow.caretCheck) {
                reposition();
                return "topics-working";
            }
            flow.caretAttempt = 0;
            const button = douyinTopicButton();
            if (!button) throw Error("找不到抖音「添加话题」按钮。");
            button.click();
            flow.query = "#";
            flow.phase = "hash";
            flow.at = Date.now();
            return "topics-working";
        }
        if (!flow.phase) {
            focus();
            if (!attached().length && editor.ownerDocument.execCommand("insertParagraph")) {
                focus();
            } else if (editor.textContent && !/\s$/.test(editor.textContent)) {
                insert(" ");
            }
            if (!insert("#")) throw Error("平台未打开话题搜索。");
            flow.query = "#";
            flow.phase = "hash";
            flow.at = Date.now();
            return "topics-working";
        }
        if (flow.phase === "xhs-retry") {
            if (Date.now() - flow.at < 450) return "topics-working";
            focus();
            if (!insert(query)) throw Error("小红书未接收话题搜索词 " + query);
            flow.query = query;
            flow.phase = "search";
            flow.at = Date.now();
            return "topics-working";
        }
        if (flow.phase === "hash") {
            if (expectedBody === editorTextWithoutTopics(editor, null)) {
                if (Date.now() - flow.at > 4000) throw Error("网站未生成话题搜索框，请在 Safari 核对。");
                return "topics-working";
            }
            flow.query = query;
            if (isDouyin) {
                const withHash = editorTextWithoutTopics(editor, null);
                if (normalize(withHash.slice(0, -1)) !== expectedBody || !withHash.endsWith("#")) {
                    throw Error("抖音未在正文末尾生成单个话题标记，请在 Safari 核对。");
                }
                const prefix = Array.from(name).slice(0, 2).join("");
                if (!insert(prefix)) throw Error("抖音未接收话题搜索词 " + query);
                flow.query = "#" + prefix;
            } else {
                const chars = Array.from(name);
                const prefix = chars.length > 2 ? chars.slice(0, 2).join("") : name;
                focus();
                if (!insert(prefix)) throw Error("小红书未接收话题搜索词 " + query);
                flow.query = "#" + prefix;
            }
            flow.phase = "search";
            flow.at = Date.now();
            return "topics-working";
        }
        if (flow.phase === "selected") {
            if (Date.now() - flow.at > 5000) throw Error("网站尚未确认 " + query + "，请在 Safari 核对。");
            return "topics-working";
        }
        if (!editorTextWithoutTopics(editor, null).endsWith(flow.query)) {
            if (Date.now() - flow.at > 4000) throw Error("网站未完整写入话题搜索词 " + flow.query);
            return "topics-working";
        }
        const xhsOptions = isDouyin ? [] : find("#creator-editor-topic-container .item").filter(node => {
            if (!visible(node)) return false;
            const label = node.querySelector(".name") || node.firstElementChild;
            // Do not collapse differently named topics that contain invisible characters.
            const raw = label?.textContent.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "").replace(/^#[ \t]*/, "");
            return raw === name;
        });
        const canCreate = node => /新建话题|创建话题/.test(node.innerText);
        const options = isDouyin
            ? find('[class*="tag-hash-view-name"]').filter(node => visible(node) && normalize(node.textContent).replace(/^#\s*/, "") === name)
            : xhsOptions.filter(node => !canCreate(node));
        if (!isDouyin && flow.query === query && xhsOptions.some(canCreate)) flow.xhsCreateOnly = true;
        if (options.length === 1) {
            flow.optionAt ??= Date.now();
            if (Date.now() - flow.optionAt >= 200) {
                (isDouyin ? options[0].parentElement?.parentElement || options[0] : options[0]).click();
                flow.phase = "selected";
                flow.at = Date.now();
            }
            return "topics-working";
        }
        delete flow.optionAt;
        if (flow.query !== query && Date.now() - flow.at >= 1400) {
            if (!isDouyin) focus();
            if (!insert(query.slice(flow.query.length))) {
                throw Error("网站未接收完整话题搜索词 " + query);
            }
            flow.query = query;
            flow.at = Date.now();
        } else if (Date.now() - flow.at > (isDouyin ? 8000 : 5500)) {
            if (!eraseTopicText(editor, query)) throw Error("请在 Safari 核对尚未关联的话题 " + query);
            if (!isDouyin && !flow.xhsRetried) {
                flow.xhsRetried = true;
                flow.query = null;
                flow.phase = "xhs-retry";
                flow.at = Date.now();
            } else {
                flow.missing.push(name);
                if (flow.xhsCreateOnly) (flow.createOnly ||= []).push(name);
                advance();
            }
        }
        return "topics-working";
    }

    // Cover uploads are restricted to a single verified image chooser in the owned draft.
    if (mode.startsWith("cover-")) {
        if (!submitted || !draft.covers.length) return "wait";
        const coverKey = key + ".covers";
        const receipt = sessionStorage.getItem(coverKey);
        if (draft.platform !== "bilibili" && receipt === "confirmed") return "confirmed";
        const fields = window[stateKey] ||= {token};
        const only = nodes => nodes.length === 1 ? nodes[0] : null;
        const exact = (nodes, text) => only(nodes.filter(node => visible(node) && normalize(node.textContent) === text));
        const imageInput = 'input[type="file"][accept*="image"]:not(:disabled)';
        const douyin = draft.platform === "douyin";
        const bilibili = draft.platform === "bilibili";
        const douyinSlots = () => find('[class*="coverControl"]').filter(node =>
            visible(node) && node.querySelector('[class*="cover-tip"]'));
        const douyinSlot = item => only(douyinSlots().filter(node =>
            normalize(node.querySelector('[class*="cover-tip"]')?.textContent).includes(item.ratio)));
        const wrapper = item => {
            const editor = only(find('#editor_' + item.ratio.replace(":", "_")));
            return editor?.closest(".cover-editor-panel-canvas > div");
        };
        const xhsEditor = () => {
            const done = exact(find("button"), "完成");
            if (!done) return null;
            for (let root = done.parentElement; root && root !== done.ownerDocument.body; root = root.parentElement) {
                const text = root.innerText || "";
                if (!["裁剪", "贴纸", "滤镜"].every(tab => text.includes(tab))) continue;
                const chooser = only([...root.querySelectorAll('input[type="file"]:not(:disabled)')].filter(input =>
                    /image|\.(?:jpe?g|png|webp)/i.test(input.accept) ||
                    [input.getAttribute("aria-label"), input.title, ...Array.from(input.labels || [], label => label.textContent)]
                        .some(label => /上传封面/.test(label || ""))));
                return {root, chooser, done};
            }
            return null;
        };
        const xhs = draft.platform === "xiaohongshu" ? xhsEditor() : null;
        const panel = () => {
            if (douyin) return only(find(".dy-creator-content-modal-content").filter(visible));
            if (bilibili) return only(find(".cover-editor-panel-canvas").filter(visible));
            return xhs?.root;
        };
        const visual = node => {
            if (!node) return "";
            const items = [node, ...node.querySelectorAll("img, canvas, [style*='background']")].filter(visible);
            return items.map(item => {
                if (item.tagName === "CANVAS" && item.width && item.height) {
                    try {
                        const sample = item.ownerDocument.createElement("canvas");
                        sample.width = sample.height = 24;
                        sample.getContext("2d").drawImage(item, 0, 0, 24, 24);
                        return sample.toDataURL();
                    } catch (_) { return ""; }
                }
                if (item.tagName === "IMG") return item.complete && item.naturalWidth ? item.currentSrc || item.src : "";
                const image = item.ownerDocument.defaultView.getComputedStyle(item).backgroundImage;
                return image === "none" ? "" : image;
            }).filter(Boolean).join("|");
        };
        const biliThumbnail = () => only(find(".cover-main .cover-img, .cover-slot .cover-img").filter(visible));
        const pagePreview = item => {
            if (douyin) return visual(douyinSlot(item));
            if (bilibili) return visual(biliThumbnail());
            return visual(xhsThumbnail());
        };
        const xhsThumbnail = () => only(find(".cover-plugin-preview .cover > .default.column:not(.artistic-bg)").filter(visible)) ||
            only(find(".cover-plugin-preview .cover > img, .cover-plugin-preview .cover > canvas").filter(visible));
        const dialog = panel();
        const douyinEntry = item => {
            const slot = douyinSlot(item);
            return slot && only([...slot.querySelectorAll(':scope > [class*="cover-"]:not([class*="cover-tip"])')]
                .filter(node => visible(node) && !node.disabled && node.getAttribute("aria-disabled") !== "true"));
        };
        const biliEntry = () => biliThumbnail() || only(find(".cover-main .add-text, .cover-slot .add-text").filter(visible));
        if (mode === "cover-available") {
            if (receipt) return "unavailable"; // Recheck any previously confirmed covers after upload.
            const remaining = draft.covers[fields.coverFlow?.index || 0];
            const entry = douyin ? remaining && douyinEntry(remaining) : bilibili ? biliEntry() : xhsThumbnail();
            return dialog || entry ? "available" : "unavailable";
        }
        const previewReceipt = () => {
            if (bilibili) return "thumbnail:" + pagePreview();
            return "previews:" + JSON.stringify(draft.covers.map(pagePreview));
        };
        if (receipt) {
            if (receipt === previewReceipt()) return "confirmed";
            if (mode !== "cover-begin") return "wait";
            sessionStorage.removeItem(coverKey);
            delete fields.coverFlow;
        }
        const previous = fields.coverFlow;
        if (mode === "cover-begin" && !dialog && (previous?.biliDialogSeen || previous?.uploadedAt || previous?.saving)) {
            // Upload completion can replace the editor. Reopen an unconfirmed dialog in the current draft.
            delete fields.coverFlow;
        }
        const flow = fields.coverFlow ||= {index: 0, accepted: []};
        const openedAt = flow.openedAt ||= new Map();
        if (bilibili && dialog) flow.biliDialogSeen = true;
        const cover = draft.covers[flow.index];
        const readySlot = item => {
            if (bilibili) return wrapper(item)?.classList.contains("active");
            if (!douyin) return Boolean(dialog);
            const orientation = item.ratio === "3:4" ? "竖" : "横";
            const text = normalize(dialog?.innerText).replace(/\s/g, "");
            const active = dialog?.querySelector('[class*="step-active"]');
            return (active ? normalize(active.textContent).includes("设置" + orientation + "封面") : true) &&
                new RegExp(orientation + "封面预览[（(]" + item.ratio + "[）)]").test(text);
        };
        const preview = item => {
            if (bilibili) return wrapper(item);
            if (!douyin) return only([...(dialog?.querySelectorAll("canvas") || [])].filter(node =>
                visible(node) && node.width && node.height));
            const orientation = item.ratio === "3:4" ? "竖" : "横";
            const label = text => normalize(text).replace(/\s+/g, "").replace(/（/g, "(").replace(/）/g, ")") ===
                orientation + "封面预览(" + item.ratio + ")";
            const heading = only([...(dialog?.querySelectorAll("div, span, p") || [])].filter(node =>
                visible(node) && label(node.textContent) && ![...node.children].some(child => label(child.textContent))));
            for (let area = heading?.parentElement; area && area !== dialog; area = area.parentElement) {
                if ([...area.querySelectorAll("img, canvas, [style*='background']")].some(visible)) return area;
            }
            return null;
        };
        const doneButton = () => bilibili ? exact(find(".button.submit"), "完成") :
            douyin ? dialog && exact([...dialog.querySelectorAll('button, [role="button"]')], "完成") : xhs?.done;
        const nextCover = () => douyin && dialog && exact([...dialog.querySelectorAll('button, [role="button"]')], "设置横封面");
        const coverBusy = () => dialog.matches('[aria-busy="true"]') ||
            [...dialog.querySelectorAll('[role="progressbar"], progress')].some(progressPending) ||
            [...dialog.querySelectorAll('[aria-busy="true"], .semi-upload-uploading, .semi-button-loading')].some(visible);
        const change = node => {
            node.scrollIntoView({block: "center", inline: "nearest"});
            node.click();
        };

        if (mode === "cover-begin") {
            if (!cover) return "finish";
            if (flow.uploadedAt) return "check " + flow.index;
            flow.original ||= draft.covers.map(pagePreview);
            if (!dialog) {
                const fileIndex = flow.index;
                if (douyin && flow.awaitingNext) {
                    if (!flow.accepted.every(item => pagePreview(item) && pagePreview(item) !== flow.original[draft.covers.indexOf(item)])) return "wait";
                    flow.awaitingNext = false;
                }
                if (!bilibili && Date.now() - (openedAt.get(fileIndex) || 0) < 1500) return "wait";
                let entry;
                if (douyin) {
                    entry = douyinEntry(cover);
                } else if (bilibili) {
                    const anchor = biliEntry();
                    if (!anchor) return "bili-entry-missing";
                    if (Date.now() - (flow.biliOpenAt || 0) >= 1500) {
                        flow.biliOpenAt = Date.now();
                        anchor.scrollIntoView({block: "center", inline: "nearest"});
                        const rect = anchor.getBoundingClientRect();
                        const clientX = Math.round(rect.left + rect.width / 2);
                        const clientY = Math.round(rect.top + rect.height / 2);
                        const doc = anchor.ownerDocument;
                        const hit = doc.elementFromPoint(clientX, clientY);
                        const area = anchor.closest(".cover-slot, .cover-main") || anchor;
                        if (hit && area.contains(hit)) {
                            const win = doc.defaultView;
                            const event = {bubbles: true, clientX, clientY, button: 0};
                            hit.dispatchEvent(new win.MouseEvent("mouseover", event));
                            for (const node of new Set([area, anchor, hit])) {
                                node.dispatchEvent(new win.MouseEvent("mouseenter", {...event, bubbles: false}));
                            }
                            const edit = only([...area.querySelectorAll(".edit-text")]);
                            (edit || hit).click();
                        }
                    }
                    return "bili-entry-opening";
                } else {
                    const thumbnail = xhsThumbnail();
                    const coverBox = thumbnail?.closest(".cover");
                    if (!coverBox) return "wait";
                    entry = only([...coverBox.querySelectorAll(".cover-edit-entry")]);
                    if (!entry) {
                        thumbnail.scrollIntoView({block: "center"});
                        const bounds = thumbnail.getBoundingClientRect();
                        const x = Math.round(bounds.left + bounds.width / 2);
                        const y = Math.round(bounds.top + bounds.height / 2);
                        const doc = thumbnail.ownerDocument;
                        const hit = doc.elementFromPoint(x, y);
                        if (!hit || !coverBox.contains(hit)) return "wait";
                        const win = doc.defaultView;
                        if (!flow.hovered) {
                            flow.hovered = true;
                            hit.dispatchEvent(new win.MouseEvent("mouseover", {bubbles: true, clientX: x, clientY: y}));
                            for (const node of new Set([coverBox, thumbnail, hit])) {
                                node.dispatchEvent(new win.MouseEvent("mouseenter", {clientX: x, clientY: y}));
                            }
                            return "wait";
                        }
                        // Safari can require a real hover to mount the edit entry.
                        // These coordinates are for mouse movement only. The click stays DOM-scoped.
                        return "hover " + JSON.stringify({
                            x: win.screenX + Math.max(0, win.outerWidth - win.innerWidth) + x,
                            y: win.screenY + Math.max(0, win.outerHeight - win.innerHeight) + y
                        });
                    }
                }
                if (entry) {
                    openedAt.set(fileIndex, Date.now());
                    change(entry);
                }
                return "wait";
            }
            if (!readySlot(cover)) {
                if (bilibili) {
                    const slot = wrapper(cover);
                    const canvas = slot?.querySelector("canvas");
                    if (slot && canvas && visible(canvas) && Date.now() - (flow.biliSwitchAt || 0) >= 900 &&
                        (flow.biliSwitchAttempts || 0) < 3) {
                        canvas.scrollIntoView({block: "nearest", inline: "nearest"});
                        const box = canvas.getBoundingClientRect();
                        const clientX = Math.round(box.left + box.width / 2);
                        const clientY = Math.round(box.top + box.height / 2);
                        const hit = canvas.ownerDocument.elementFromPoint(clientX, clientY);
                        if (hit && slot.contains(hit)) {
                            flow.biliSwitchAt = Date.now();
                            flow.biliSwitchAttempts = (flow.biliSwitchAttempts || 0) + 1;
                            const win = canvas.ownerDocument.defaultView;
                            const event = {bubbles: true, cancelable: true, clientX, clientY, button: 0};
                            hit.dispatchEvent(new win.PointerEvent("pointerdown", {...event, pointerId: 1, pointerType: "mouse", isPrimary: true, buttons: 1}));
                            hit.dispatchEvent(new win.MouseEvent("mousedown", {...event, buttons: 1}));
                            hit.dispatchEvent(new win.PointerEvent("pointerup", {...event, pointerId: 1, pointerType: "mouse", isPrimary: true}));
                            hit.dispatchEvent(new win.MouseEvent("mouseup", event));
                            hit.dispatchEvent(new win.MouseEvent("click", event));
                        }
                    }
                    return "cover-select " + cover.ratio;
                }
                if (!flow.switching && douyin && cover.ratio === "4:3") {
                    const target = exact([...dialog.querySelectorAll('button, [role="button"]')], "设置横封面");
                    if (target) {
                        flow.switching = true;
                        change(target);
                    }
                }
                return "wait";
            }
            if (bilibili) {
                const sync = find(".cover-editor-panel-canvas").flatMap(node => [...(node.parentElement?.querySelectorAll('[role="switch"], input[type="checkbox"]') || [])]);
                if (sync.some(node => node.checked || node.getAttribute("aria-checked") === "true")) {
                    throw Error("请在 B 站封面编辑器关闭双比例同步，再核对两张封面。");
                }
            }
            if (bilibili) {
                flow.biliSwitchAttempts = 0;
                // Capture the first image before the second upload so a coupled update cannot pass.
                if (flow.index > 0) {
                    flow.biliPrevious ||= visual(wrapper(draft.covers[0]));
                }
            }
            const chooser = douyin
                ? only([...dialog.querySelectorAll('[class*="selectArea"] input.semi-upload-hidden-input:not(:disabled)')])
                : bilibili ? only(find(imageInput)) : xhs?.chooser;
            if (!chooser) return draft.platform === "xiaohongshu" ? "cover-input-missing" : "wait";
            flow.switching = false;
            flow.input = chooser;
            const scoped = preview(cover);
            flow.scopedPreview = Boolean(scoped);
            flow.before = visual(scoped || dialog);
            if (!flow.before && !scoped) return draft.platform === "xiaohongshu" ? "cover-preview-missing" : "wait";
            flow.chunks = [];
            flow.size = 0;
            return "transfer " + flow.index;
        }

        if (mode === "cover-chunk") {
            if (!cover || !flow.input?.isConnected || !readySlot(cover)) throw Error("封面编辑槽已变化。");
            const bytes = decode(chunk);
            flow.size += bytes.length;
            if (flow.size > cover.size) throw Error("封面传输大小不符。");
            flow.chunks.push(bytes);
            return "received";
        }

        if (mode === "cover-upload") {
            if (!cover || !flow.input?.isConnected || !readySlot(cover) || flow.size !== cover.size) {
                throw Error("封面编辑槽或文件发生变化。");
            }
            const input = flow.input;
            const win = input.ownerDocument.defaultView;
            const transfer = new win.DataTransfer();
            transfer.items.add(new win.File(flow.chunks, cover.fileName, {type: cover.mimeType}));
            input.files = transfer.files;
            input.dispatchEvent(new win.Event("change", {bubbles: true}));
            flow.chunks = [];
            flow.uploadedAt = Date.now();
            return "submitted";
        }

        if (mode === "cover-check") {
            if (!cover || !dialog || coverBusy()) {
                flow.candidate = null;
                return "wait";
            }
            const current = visual(flow.scopedPreview ? preview(cover) : dialog);
            const next = flow.index + 1 < draft.covers.length;
            const needsCommit = !next || douyin;
            const commit = needsCommit ? (next && nextCover()) || doneButton() : null;
            if (!current || current === flow.before || (needsCommit && (!commit || !enabled(commit)))) {
                flow.candidate = null;
                return "wait";
            }
            if (!readySlot(cover)) throw Error("无法确认封面进入了正确的比例槽。");
            if (bilibili && flow.index > 0 && flow.biliPrevious && visual(wrapper(draft.covers[0])) !== flow.biliPrevious) {
                throw Error("上传 16:9 封面时 4:3 画布也发生变化，请检查双比例同步。");
            }
            if (current !== flow.candidate) {
                flow.candidate = current;
                flow.changedAt = Date.now();
                return "wait";
            }
            // A ratio-specific preview can be accepted as soon as it stabilizes. If
            // the site exposes only the overall dialog, wait longer for other images to settle.
            if (Date.now() - flow.changedAt < (flow.scopedPreview ? 450 : 1800)) return "wait";
            flow.accepted.push(cover);
            flow.index++;
            flow.uploadedAt = null;
            flow.candidate = null;
            if (douyin && next && !nextCover()) {
                flow.awaitingNext = true;
                change(commit);
            }
            return "accepted";
        }

        if (mode === "cover-finish") {
            if (flow.accepted.length !== draft.covers.length) throw Error("封面数量尚未校验。");
            if (dialog && !flow.saving) {
                const done = doneButton();
                if (!done || !enabled(done) || coverBusy()) return "wait";
                flow.saving = true;
                change(done);
                return "wait";
            }
            const checked = (bilibili ? draft.covers.slice(0, 1) : draft.covers)
                .every((item, i) => pagePreview(item) && pagePreview(item) !== flow.original[i]);
            if (dialog || !flow.saving || !checked) return "wait";
            sessionStorage.setItem(coverKey, previewReceipt());
            return "confirmed";
        }
        return "wait";
    }

    if (mode === "begin") {
        if (saved === "ready") return "submitted";
        if (saved === "submitted") {
            // Beta 4 marked the outer control as submitted even when no file reached the uploader.
            const emptyLegacyDraft = draft.platform === "bilibili" && !state?.submittedAt &&
                find(".upload-area").some(visible) && fileInput()?.files.length === 0;
            if (!emptyLegacyDraft) return "submitted";
            sessionStorage.removeItem(key);
        }
        const input = fileInput();
        const editor = one(spec.body);
        if (draft.platform === "x" && !editor) return "wait";
        if (!input || douyinPost) return "wait";
        if (input.files.length || getText(editor) || getText(spec.title && one(spec.title)) ||
            (draft.platform === "x" && find(spec.media).some(node => node.childElementCount))) {
            throw Error("当前投稿页已有内容，请在 Safari 核对，Studio 已保留原内容。");
        }
        store("transferring");
        const transfer = {token, input, chunks: [], size: 0};
        transfer.receive = value => {
            if (window[stateKey] !== transfer || sessionStorage.getItem(key) !== "transferring" || !input.isConnected) {
                throw Error("投稿页已刷新，请重试。");
            }
            const bytes = decode(value);
            transfer.size += bytes.length;
            if (transfer.size > draft.size) throw Error("视频读取大小与原文件不符。");
            // WebKit concatenates consecutive typed arrays into one growing buffer.
            // Blob parts let the final File reference the individual segments instead.
            transfer.chunks.push(new Blob([bytes]));
            return "received";
        };
        window[stateKey] = transfer;
        return "transfer";
    }
    if (mode === "discard") {
        if (state?.token === token) delete window[stateKey];
        if (saved === "transferring") sessionStorage.removeItem(key);
        return "discarded";
    }
    if (mode === "chunk" || mode === "upload") {
        if (state?.token !== token || saved !== "transferring") throw Error("投稿页已刷新，请重试。");
        if (mode === "chunk") return state.receive(chunk);
        if (state.size !== draft.size || !state.input.isConnected || state.input.files.length ||
            getText(one(spec.body)) || getText(spec.title && one(spec.title))) {
            throw Error("上传控件或草稿已有变化，请在 Safari 核对。");
        }
        const data = new DataTransfer();
        data.items.add(new File(state.chunks, draft.fileName, {type: draft.mimeType}));
        if (draft.platform === "bilibili") {
            // Bilibili handles the file through the visible drop zone.
            const dropArea = one(".upload-area");
            if (!dropArea) throw Error("找不到 B 站上传区。");
            store("submitted");
            window[stateKey] = {token, submittedAt: Date.now()};
            dropArea.dispatchEvent(new DragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: data}));
            return "submitted";
        }
        state.input.files = data.files;
        store("submitted");
        const input = state.input;
        window[stateKey] = {token, submittedAt: Date.now()};
        input.dispatchEvent(new input.ownerDocument.defaultView.Event("change", {bubbles: true}));
        return "submitted";
    }

    const verifyPassively = mode === "verify-passive";
    if ((!verifyPassively && mode !== "verify") || !submitted) return "wait";
    const title = spec.title && one(spec.title);
    const editor = one(spec.body);
    const fields = window[stateKey] ||= {token};
    if (!editor || (spec.title && !title)) {
        if (draft.platform === "bilibili" && saved === "submitted" && find(".upload-area").some(visible)) {
            fields.submittedAt ||= Date.now();
            if (Date.now() - fields.submittedAt >= 20000) {
                sessionStorage.removeItem(key);
                delete window[stateKey];
                return "not-accepted";
            }
        }
        return "wait";
    }
    const expectedTitle = normalize(draft.title);
    const expectedBody = normalize(draft.body);
    const fileStem = normalize(draft.fileName.replace(/\.[^.]+$/, ""));
    const presentTitle = getText(title);
    const readBody = () => editorTextWithoutTopics(editor, fields.topicFlow?.query);
    const presentBody = readBody();
    const titleDifferent = Boolean(title && presentTitle !== expectedTitle);
    const bodyDifferent = presentBody !== expectedBody;
    const titleConflict = titleDifferent && Boolean(presentTitle) &&
        presentTitle !== fileStem && presentTitle !== normalize(draft.fileName);
    const bodyConflict = bodyDifferent && Boolean(presentBody);

    const uploadInProgress = () => find('[role="progressbar"], progress').some(progressPending);
    const uploadIndicator = () => find('[class*="upload-progress"], [class*="uploading"]').some(visible);
    if (douyinPost && (titleConflict || bodyConflict || (saved === "ready" && (titleDifferent || bodyDifferent)))) {
        // Give the editor time to finish updating before asking for a manual check.
        const review = titleDifferent && bodyDifferent ? "review-both" : titleDifferent ? "review-title" : "review-body";
        if (fields.review !== review) {
            fields.review = review;
            fields.reviewAt = Date.now();
        }
        const playable = find("video").some(video => visible(video) && video.readyState >= 2);
        if (!playable || uploadInProgress() || uploadIndicator() || Date.now() - fields.reviewAt < 1800) {
            return bodyDifferent ? "wait" : "editable";
        }
        // Douyin topics are attached to the verified description, independently of the title.
        if (!bodyDifferent) store("ready");
        return review;
    }
    delete fields.review;
    if (titleConflict || bodyConflict) {
        throw Error("投稿页的标题或正文与 Markdown 不一致，请在 Safari 核对。");
    }
    if (saved === "ready" && (titleDifferent || bodyDifferent)) {
        throw Error("已填草稿有改动，请在 Safari 核对。");
    }

    const writeField = (field, value) => {
        const win = field.ownerDocument.defaultView;
        if ("value" in field) {
            const prototype = field.tagName === "TEXTAREA" ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
            Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, value);
            field.dispatchEvent(new win.Event("input", {bubbles: true}));
            field.dispatchEvent(new win.Event("change", {bubbles: true}));
            return;
        }
        field.focus();
        const doc = field.ownerDocument;
        const selection = doc.getSelection();
        const range = doc.createRange();
        range.selectNodeContents(field);
        range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
        // Bilibili's paste handler can read the system pasteboard rather than this synthetic payload.
        if (draft.platform === "bilibili") {
            doc.execCommand("insertText", false, value);
            return;
        }
        const clipboard = new win.DataTransfer();
        clipboard.setData("text/plain", value);
        const handled = !field.dispatchEvent(new win.ClipboardEvent("paste", {bubbles: true, cancelable: true, clipboardData: clipboard}));
        if (!handled && !getText(field)) doc.execCommand("insertText", false, value);
    };

    const writeTitle = title && titleDifferent && (!fields.titleAt || Date.now() - fields.titleAt > 1800);
    const writeBody = !presentBody && (!fields.bodyAt || Date.now() - fields.bodyAt > 1800);
    if (verifyPassively && (writeTitle || writeBody)) return "needs-edit";
    if (writeTitle) {
        fields.titleAt = Date.now();
        writeField(title, draft.title);
    }
    if (writeBody) {
        fields.bodyAt = Date.now();
        writeField(editor, draft.body);
    }
    if (readBody() !== expectedBody || (title && getText(title) !== expectedTitle)) return "wait";

    if (uploadInProgress()) return draft.platform === "x" ? "wait" : "editable";
    if (draft.platform === "x") {
        const attached = find(spec.media).some(node => visible(node) &&
            node.querySelector('video, [data-testid="videoPlayer"], [data-testid="videoComponent"], [data-testid="removeMedia"]'));
        const submit = one('[data-testid="tweetButton"], [data-testid="tweetButtonInline"]');
        if (!attached || !submit) return "wait";
    } else if (draft.platform === "bilibili") {
        const completedUpload = find(".file-item").some(row =>
            [...row.querySelectorAll("[title]")].some(node =>
                [fileStem, normalize(draft.fileName)].includes(normalize(node.title))) &&
            [...row.querySelectorAll(".file-item-content-status-text .success")].some(node =>
                visible(node) && normalize(node.textContent) === "上传完成"));
        if (!completedUpload) return "editable";
    } else {
        const uploaded = find(spec.media).some(node => visible(node) &&
            (node.matches("video") || Boolean(node.childElementCount))) ||
            docs.some(doc => (doc.body?.innerText || "").includes(draft.fileName)) || douyinPost;
        if (!uploaded || uploadIndicator()) return "editable";
    }
    store("ready");
    return "ready";
})()

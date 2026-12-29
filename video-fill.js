// This script only edits Studio's dedicated video composer.
(() => {
    const target = new URL(base);
    const path = location.pathname.replace(/\/$/, "");
    const douyinPost = draft.platform === "douyin" && path === "/creator-micro/content/post/video";
    const composer = draft.platform === "bilibili" ? "/platform/upload/video/frame" : target.pathname.replace(/\/$/, "");
    const youtubeChannel = draft.platform === "youtube" &&
        /^\/channel\/[A-Za-z0-9_-]+(?:\/(?:content|videos))?$/.test(path);
    const facebookReel = draft.platform === "facebook" && /^\/reel\/\d+$/.test(path);
    if (location.origin !== target.origin || (path !== composer && !douyinPost && !youtubeChannel && !facebookReel)) return "wait";

    const key = stateKey + "." + token;
    const saved = sessionStorage.getItem(key);
    const owned = Boolean(saved) || (draft.platform === "bilibili"
        ? new URLSearchParams(location.search).get("studio_video_draft") === token
        : location.hash === marker);
    if (mode === "probe") return owned ? "owned" : "other";
    // Instagram can strip the fragment on its error page. Report this before
    // the ownership check, but never edit a page that lost its draft marker.
    if ((mode === "begin" || mode === "retry-instagram-page") && draft.platform === "instagram" && !saved &&
        (!location.hash || location.hash === marker) &&
        /^page couldn[’']t load\s*•\s*instagram$/i.test(document.title?.trim() || "") &&
        /the page could not be loaded/i.test(document.body?.innerText || "") &&
        !document.querySelector('[role="dialog"], [contenteditable="true"], input[type="file"], textarea') &&
        !window[stateKey]?.submittedAt && !window[stateKey]?.receive) {
        if (mode === "retry-instagram-page" && owned) {
            location.reload();
            return "reloading";
        }
        return "instagram-load-error";
    }
    if (!owned) return "wait";
    // TikTok can render its navigation plus a Retry screen instead of
    // mounting the uploader. This is distinct from a slow or blank page.
    if ((mode === "begin" || mode === "retry-tiktok-page") && draft.platform === "tiktok" &&
        !saved && location.hash === marker && !window[stateKey]?.submittedAt && !window[stateKey]?.receive &&
        /something went wrong\s*please try again[.!]?/i.test(document.body?.innerText || "") &&
        !document.querySelector('input[type="file"],textarea,video,[contenteditable="true"],[role="dialog"],[aria-modal="true"],[role="progressbar"],[data-e2e="upload-status"]')) {
        const retry = [...document.querySelectorAll('button,[role="button"]')].filter(node =>
            node.getClientRects().length && !node.matches(':disabled,[aria-disabled="true"]') &&
            /^retry$/i.test(node.innerText?.trim() || ""));
        if (retry.length === 1) {
            if (mode === "begin") return "tiktok-load-error";
            retry[0].click();
            return "retrying";
        }
    }
    if (mode === "retry-tiktok-page") return "wait";
    // Retry a stalled TikTok shell only before intake in the marked tab.
    if ((mode === "begin" || mode === "retry-empty-page") && draft.platform === "tiktok" &&
        !saved && location.hash === marker && document.title === "TikTok Studio" &&
        !document.body?.innerText?.trim() &&
        !document.querySelector('input,textarea,video,iframe,[contenteditable="true"],[role="dialog"]') &&
        !window[stateKey]?.submittedAt && !window[stateKey]?.receive) {
        // A slow document can have a title long before its body is parsed.
        // Never interrupt a navigation in progress, including the reload itself.
        if (document.readyState !== "complete") return "tiktok-loading";
        if (mode === "retry-empty-page") {
            location.reload();
            return "reloading";
        }
        return "tiktok-empty-page";
    }
    // The composer may have mounted between the observation and this command.
    if (mode === "retry-empty-page") return "wait";
    const visible = node => node.getClientRects().length > 0;
    const normalize = text => (text || "").replace(/[\u200b\ufeff]/g, "").replace(/\s+/g, " ").trim();
    const youtube = draft.platform === "youtube";
    const bilibili = draft.platform === "bilibili";
    const xiaohongshu = draft.platform === "xiaohongshu";
    const foregroundIntake = bilibili || xiaohongshu;
    const activePage = () => document.visibilityState === "visible" && document.hasFocus();
    if (["topics", "bilibili-tags", "caption-topics"].includes(mode)) {
        const limit = topicMatching.limitNotice(document, visible);
        if (limit) throw Error("平台提示话题或标签数量受限 · " + limit);
    }
    const youtubeUploadComplete = youtube && [...document.querySelectorAll('ytcp-uploads-dialog [aria-label="Upload complete"], ytcp-uploads-dialog [aria-label="上传完成"]')].some(visible);
    if (youtube && ["begin", "verify", "verify-passive", "youtube-review-resume", "youtube-cover-step", "youtube-publish-screen", "schedule"].includes(mode)) {
        const identity = [...document.querySelectorAll('h1,h2,h3,[role="heading"]')].some(node => visible(node) &&
            /^(?:verify it['’]s you|验证您的身份|驗證您的身分|确认是您本人)$/i.test(normalize(node.textContent)));
        if (identity) throw Error("YouTube 要求在 Safari 完成「Verify it’s you」身份验证后才能继续。");
        const status = [...document.querySelectorAll('ytcp-uploads-dialog, ytcp-video-upload-progress, [role="alert"], tp-yt-paper-dialog')]
            .filter(visible).map(node => normalize(node.innerText)).join(" ");
        if (/daily upload limit reached|每日上传.{0,12}(?:上限|限制)|(?:已达到|已达).{0,12}上传上限/i.test(status)) {
            throw Error("YouTube 已达每日上传上限，平台未接收成片。请等待配额恢复后重试。");
        }
    }
    if (mode === "submission") return ["submitted", "ready"].includes(saved) ? "submitted" : "not-submitted";
    if (mode === "topic-notes") {
        const fields = window[stateKey];
        return JSON.stringify([
            ...Object.values(fields?.topicChoices || {}).map(choice => choice.note),
            ...(draft.topics || []).map(tag => fields?.topicChoices?.[tag]?.metric),
            ...(fields?.captionTopicFlow?.notes || [])
        ].filter(Boolean));
    }
    if (mode === "caption-topic-skips") {
        const flow = window[stateKey]?.captionTopicFlow;
        return JSON.stringify(flow?.complete ? flow.missing : []);
    }
    if (mode === "declare-ai") {
        const job = window[stateKey];
        if (!xiaohongshu || draft.declareAI !== true || job?.token !== token ||
            !["submitted", "ready"].includes(saved) || typeof xhsDeclaration !== "function") return "wait";
        return xhsDeclaration(job.aiDeclaration ||= {});
    }
    if (mode === "schedule-status") return window.__studioNativeSchedule ? "SCHEDULE_REVIEW" : "READY";
    if (mode === "schedule-diagnostics") return window.__studioNativeSchedule?.status || "";
    if (mode === "schedule-reset" && ["submitted", "ready"].includes(saved)) {
        delete window.__studioNativeSchedule;
        return "reset";
    }
    if (!saved && draft.platform === "xiaohongshu" && location.search !== target.search) return "wait";


    const enabled = node => !node.matches(':disabled, [aria-disabled="true"], .disabled, .semi-button-disabled');
    const overseas = typeof overseasControls === "function" ?
        overseasControls({platform: draft.platform, visible, enabled, normalize}) : null;
    if (mode === "probe-reusable") {
        // A Reel URL can outlive the composer after it has been closed.
        return overseas?.facebookComposer(["create reel", "edit reel", "reel settings", "edit thumbnail"])
            ? "owned" : "other";
    }
    if (["schedule", "schedule-available"].includes(mode) &&
        ["submitted", "ready"].includes(saved) && typeof nativeSchedule === "function") {
        return nativeSchedule(draft.platform, draft.schedule, mode === "schedule-available", youtube ?
            flow => overseas.youtubeVisibility(flow, draft.youtubeMadeForKids) : undefined);
    }
    if (mode === "youtube-publish-screen") {
        if (!youtubeUploadComplete || saved !== "ready" || draft.schedule) return "wait";
        const fields = window[stateKey] ||= {token};
        return overseas.youtubeVisibility(fields.youtubePublish ||= {}, draft.youtubeMadeForKids, true);
    }
    if (mode === "manual-post-ready") return overseas?.manualPost() ? "available" : "wait";
    if (mode === "instagram-review-ready") return overseas?.instagramReviewReady() ? "available" : "wait";
    if (mode === "tiktok-cover-step") return overseas?.tiktokUploadReady() ? "available" : "wait";
    if (mode === "youtube-cover-step") {
        const pending = window[stateKey]?.youtubePending;
        if ((draft.youtubePass === "finish" && !pending) ||
            (pending && (!pending.dialog.isConnected || !visible(pending.dialog)))) return "changed";
        if (!youtubeUploadComplete) return "uploading";
        const finished = [...document.querySelectorAll(
            'ytcp-uploads-dialog [aria-label="Finished processing"], ytcp-uploads-dialog [aria-label="处理完成"]')].some(visible);
        return finished ? "available" : "wait";
    }
    if (mode === "instagram-cover-step") return ["edit", "编辑"].includes(overseas?.instagramStep()?.heading) ? "available" : "wait";
    if (mode === "instagram-upload-started") {
        return saved === "submitted" && ["crop", "裁切", "裁剪", "edit", "编辑"].includes(overseas?.instagramStep()?.heading)
            ? "available" : "wait";
    }
    if (mode === "facebook-handoff-ready") {
        return draft.platform === "facebook" && saved === "transferring" &&
            document.visibilityState === "visible" && document.hasFocus() &&
            overseas.facebookComposer(["create reel"]) ? "available" : "wait";
    }
    if (mode === "facebook-upload-started") {
        return draft.platform === "facebook" && (overseas.facebookPreviewReady() ||
            overseas.facebookComposer(["edit reel", "reel settings"])) ? "available" : "wait";
    }
    if (mode === "youtube-review-resume") {
        if (!youtubeUploadComplete || saved !== "ready") return "wait";
        const dialog = document.querySelector("ytcp-uploads-dialog");
        const panel = dialog?.querySelector("ytcp-video-visibility-select");
        const visibleTitle = dialog?.querySelector("#dialog-title, #title, [slot='title']");
        return panel && visible(panel) && normalize(visibleTitle?.innerText).includes(normalize(draft.title))
            ? "available" : "wait";
    }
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
            upload: '.bcc-upload-wrapper input[type="file"], input[name="buploader"]',
            title: 'input[placeholder*="标题"], .title-input input',
            body: 'textarea[placeholder*="简介"], [contenteditable="true"][data-placeholder*="简介"], .desc [contenteditable="true"], .ql-editor[contenteditable="true"]',
            media: 'video, [class*="file-item"], [class*="upload-item"], [class*="video-preview"]'
        }
    };
    const spec = overseas?.configuration || specs[draft.platform];
    const docs = [document];
    if (draft.platform === "bilibili") {
        for (const frame of document.querySelectorAll("iframe")) {
            try {
                if (visible(frame) && frame.contentDocument?.location.origin === target.origin) docs.push(frame.contentDocument);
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
            !node.disabled && !node.readOnly && !node.closest('[aria-disabled="true"], [aria-readonly="true"], [inert]'));
        return matches.length === 1 ? matches[0] : null;
    };
    const fileInput = () => {
        const inputs = find('input[type="file"]:not(:disabled)').filter(input => {
            const root = spec.uploadRoot && input.closest(spec.uploadRoot);
            return !input.webkitdirectory && (!spec.uploadRoot || (root && visible(root)));
        });
        const explicit = inputs.filter(input => input.matches(spec.upload || 'input[type="file"]') &&
            /video|\.(?:mp4|mov|m4v|webm|avi|mkv|flv)/i.test(input.accept));
        if (bilibili) {
            const videoInputs = explicit.concat(inputs.filter(input => !input.accept.trim() && input.matches(spec.upload)));
            const uploaderInputs = videoInputs.filter(input => {
                const wrapper = input.closest(".bcc-upload-wrapper");
                return wrapper && visible(wrapper);
            });
            if (uploaderInputs.length) return uploaderInputs.length === 1 ? uploaderInputs[0] : null;
            const legacyInputs = videoInputs.filter(input => biliDropArea(input));
            return legacyInputs.length === 1 ? legacyInputs[0] : null;
        }
        if (draft.platform === "facebook" && explicit.length > 1) {
            const reelInputs = explicit.filter(input => input.parentElement?.parentElement?.querySelector(
                '[role="button"][aria-label="Upload video for Reel"], button[aria-label="Upload video for Reel"]'));
            return reelInputs.length === 1 ? reelInputs[0] : null;
        }
        if (xiaohongshu) {
            const uploaders = inputs.filter(input => input.matches(spec.upload) &&
                visible(input.closest(".upload-wrapper") || input.parentElement));
            return uploaders.length === 1 ? uploaders[0] : null;
        }
        if (draft.platform === "x") {
            const matches = inputs.filter(input => input.matches(spec.upload));
            return matches.length === 1 ? matches[0] : null;
        }
        if (explicit.length) return explicit.length === 1 ? explicit[0] : null;
        const fallback = inputs.filter(input => !input.accept.trim() && (!spec.upload || input.matches(spec.upload)));
        return fallback.length === 1 ? fallback[0] : null;
    };
    const biliDropArea = input => {
        const parent = input.closest(".upload-area");
        if (parent && visible(parent)) return parent;
        const zones = [...input.ownerDocument.querySelectorAll(".upload-area")].filter(visible);
        return zones.length === 1 ? zones[0] : null;
    };

    const state = window[stateKey];
    const getText = field => {
        if (!field) return "";
        if ("value" in field) return normalize(field.value);
        if (field.matches(".public-DraftEditor-content")) return normalize(field.innerText);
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

    function setBilibiliInput(input, value) {
        const win = input.ownerDocument.defaultView;
        const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value").set;
        setter.call(input, value);
        input.dispatchEvent(new win.InputEvent("input", {bubbles: true, inputType: "insertText", data: value}));
        input.dispatchEvent(new win.CompositionEvent("compositionend", {bubbles: true, data: value}));
        input.dispatchEvent(new win.Event("change", {bubbles: true}));
    }

    if (["bilibili-tags", "bilibili-tags-available", "bilibili-tag-target", "bilibili-tags-receipt"].includes(mode)) {
        if (draft.platform !== "bilibili" || !submitted) return "wait";
        const boxes = find(".tag-container").filter(box => visible(box) && box.querySelector('input[placeholder*="创建标签"], svg.close'));
        if (boxes.length !== 1) return "wait";
        const box = boxes[0];
        const input = box.querySelector('input[placeholder*="创建标签"]');
        if (mode === "bilibili-tags-available") {
            const category = one(".video-human-type p.select-item-cont");
            return input && visible(input) && enabled(input) &&
                normalize(category?.textContent) === "知识" ? "available" : "wait";
        }
        const fields = window[stateKey] ||= {token};
        // Bilibili accepts custom tags via Enter. Only an explicit rejection
        // enables the search fallback, never a slow chip render.
        const requested = draft.topics || [];
        const choices = fields.topicChoices ||= Object.create(null);
        const expected = requested.map(tag => choices[tag] ? choices[tag].name : tag).filter(Boolean);
        const chips = [...box.querySelectorAll("svg.close")].map(icon => ({icon, name: normalize(icon.parentElement.textContent)}));
        const names = chips.map(chip => chip.name);
        const snapshot = JSON.stringify(names);
        const matchesRequested = names.length === expected.length && expected.every(tag => names.includes(tag)) && !normalize(input?.value);
        if (mode === "bilibili-tags-receipt") return matchesRequested ? "bilibili-tags-ready" : "bilibili-tags-mismatch " + snapshot;
        if (mode === "bilibili-tag-target") {
            const probe = fields.bilibiliPointer;
            return probe?.snapshot === snapshot && probe.icon.isConnected && probe.matched &&
                probe.icon.contains(probe.icon.ownerDocument.elementFromPoint(probe.x, probe.y)) ? "bilibili-target-verified" : "wait";
        }
        const pending = fields.bilibiliTag;
        if (pending?.selected) {
            const chosen = pending.selected;
            if (!names.includes(chosen.name)) {
                return Date.now() - pending.clickedAt < 2400 ? "wait" : "bilibili-tags-review " + JSON.stringify([pending.name]);
            }
            choices[pending.name] = {name: chosen.name, metric: topicMatching.tagNote(pending.name, chosen.name), note: topicMatching.receipt(pending.name, chosen, "", pending.query)};
            if (input?.value === pending.query || input?.value === chosen.name) setBilibiliInput(input, "");
            delete fields.bilibiliTag;
            return "wait";
        }
        if (pending && names.includes(pending.name)) {
            choices[pending.name] = {name: pending.name, metric: topicMatching.tagNote(pending.name, pending.name)};
            if (input?.value && (input.value === pending.name || input.value === pending.query)) setBilibiliInput(input, "");
            delete fields.bilibiliTag;
            return "wait";
        }
        const removable = fields.bilibiliTagsCleared ? chips.filter(chip => !expected.includes(chip.name)) : chips;
        const extra = removable[0];
        const missing = expected.filter(tag => !names.includes(tag));
        if (extra || missing.length || names.length !== expected.length) delete fields.bilibiliTagsVerifiedAt;
        if (extra) {
            const previous = fields.bilibiliTagRemoval;
            if (previous?.snapshot === snapshot) {
                if (Date.now() - previous.at < 750) return "wait";
                if (!previous.native) {
                    const doc = extra.icon.ownerDocument;
                    const win = doc.defaultView;
                    extra.icon.scrollIntoView({block: "center", inline: "nearest", behavior: "instant"});
                    const rect = extra.icon.getBoundingClientRect();
                    const x = Math.round(rect.left + rect.width / 2), y = Math.round(rect.top + rect.height / 2);
                    if (rect.width && rect.height && extra.icon.contains(doc.elementFromPoint(x, y))) {
                        fields.bilibiliPointer?.controller.abort();
                        const controller = new win.AbortController();
                        const probe = fields.bilibiliPointer = {snapshot, icon: extra.icon, x, y, matched: false, controller};
                        doc.addEventListener("mousemove", event => {
                            if (event.isTrusted) {
                                probe.matched = probe.icon.contains(event.target) && Math.abs(event.clientX - x) <= 2 && Math.abs(event.clientY - y) <= 2;
                            }
                        }, {capture: true, signal: controller.signal});
                        previous.native = true;
                        previous.at = Date.now();
                        return "bilibili-tag-click " + JSON.stringify({
                            x: win.screenX + Math.max(0, win.outerWidth - win.innerWidth) + x,
                            y: win.screenY + Math.max(0, win.outerHeight - win.innerHeight) + y
                        });
                    }
                }
                if (Date.now() - previous.at < 1600) return "wait";
                return "bilibili-tags-extra " + JSON.stringify(removable.map(chip => chip.name));
            }
            // Vue can reuse the same icon when a different chip shifts into its position.
            fields.bilibiliPointer?.controller.abort();
            delete fields.bilibiliPointer;
            fields.bilibiliTagRemoval = {snapshot, at: Date.now()};
            const win = extra.icon.ownerDocument.defaultView;
            extra.icon.dispatchEvent(new win.MouseEvent("click", {bubbles: true, cancelable: true}));
            return "wait";
        }
        fields.bilibiliTagsCleared = true;
        fields.bilibiliPointer?.controller.abort();
        delete fields.bilibiliPointer;
        delete fields.bilibiliTagRemoval;
        if (matchesRequested) {
            fields.bilibiliTagsVerifiedAt ??= Date.now();
            return Date.now() - fields.bilibiliTagsVerifiedAt >= 650 ? "bilibili-tags-ready" : "wait";
        }
        if (!missing.length) return "bilibili-tags-mismatch " + snapshot;
        if (!input || !visible(input) || !enabled(input)) return "wait";
        const name = missing[0];
        const doc = input.ownerDocument;
        const needsReview = "bilibili-tags-review " + JSON.stringify(missing);
        function tagSuggestions() {
            const options = new Set([...topicMatching.linkedOptions(input),
                ...box.querySelectorAll('[role="listbox"] [role="option"], .tag-suggest-item, .tag-recommend-item')]);
            return [...options].filter(node => visible(node) && enabled(node) &&
                !node.closest('a, [type="submit"], [class*="activity"], [class*="topic"]')).map(node => {
                const text = node.innerText || node.textContent || "";
                const label = node.querySelector(".tag-name, .name")?.textContent || text.trim().split(/\s+/)[0];
                return {node, name: topicMatching.name(label), metrics: text, create: topicMatching.isCreate(text)};
            });
        }
        if (pending?.committedAt != null) {
            if (pending.name !== name || (input.value && input.value !== (pending.query || name))) return needsReview;
            const now = Date.now();
            if (!pending.query) {
                const invalid = input.getAttribute("aria-invalid") === "true" || input.validity?.tooLong ||
                    [...box.querySelectorAll('[role="alert"], .tag-error, .error-message')].some(node =>
                        visible(node) && /不可用|无法创建|不支持|不合法|无效|过长|不能使用|格式错误|不允许/.test(node.innerText));
                pending.rejected ||= invalid;
                if (!pending.rejected || now - pending.committedAt < 650) {
                    return now - pending.committedAt < 2400 ? "wait" : needsReview;
                }
            } else {
                if (input.value !== pending.query) return needsReview;
                // Stay in the tag input's own suggestions, never the campaign topic picker.
                const rows = tagSuggestions();
                const elapsed = now - pending.at;
                const selected = topicMatching.choose(name, rows, {query: pending.query,
                    reserved: names.concat(requested.filter(tag => tag !== name))});
                if (selected && topicMatching.ready(pending, rows, elapsed)) {
                    pending.selected = selected;
                    pending.clickedAt = now;
                    selected.node.click();
                    return "wait";
                }
                if (selected || (elapsed < 2100 && !topicMatching.emptyPrefixExpired(name, pending.query, elapsed))) return "wait";
            }
            const query = pending.query ? topicMatching.nextQuery(name, pending.query) : topicMatching.searchName(name);
            if (!query) {
                if (input.value) setBilibiliInput(input, "");
                choices[name] = {name: null, metric: topicMatching.tagNote(name, null), note: "已跳过 " + name + "（B 站原标签不可用，未找到可用推荐）"};
                delete fields.bilibiliTag;
                return "wait";
            }
            input.focus();
            if (doc.activeElement !== input) return "wait";
            setBilibiliInput(input, query);
            fields.bilibiliTag = {name, committedAt: pending.committedAt, query, at: now};
            return "wait";
        }
        if (input.value && (!pending || input.value !== name)) return needsReview;
        input.focus();
        if (doc.activeElement !== input) return "wait";
        if (!input.value) {
            setBilibiliInput(input, name);
            if (!input.isConnected || doc.activeElement !== input || input.value !== name) return needsReview;
            fields.bilibiliTag = {name};
            return "wait";
        }

        pending.committedAt = Date.now();
        // Dispatch Enter on the tag input alone so the browser cannot submit the form.
        const win = doc.defaultView;
        for (const type of ["keydown", "keyup"]) {
            if (!input.isConnected || doc.activeElement !== input || input.value !== name) break;
            input.dispatchEvent(new win.KeyboardEvent(type, {key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true}));
        }
        return "wait";
    }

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

    if (mode === "native-topic-receipt") {
        if (!submitted || (!isDouyin && !xiaohongshu) || !videoTopics.length) return "wait";
        const editor = one(spec.body);
        if (!editor || editorTextWithoutTopics(editor) !== normalize(draft.body)) return "wait";
        const names = topicNodes(editor).map(topicName);
        const choices = window[stateKey]?.topicChoices;
        const expected = videoTopics.filter(name => choices?.[name]?.name !== null)
            .map(name => choices?.[name]?.name ?? name);
        if (names.length !== expected.length || new Set(names).size !== names.length ||
            !expected.every(name => names.includes(name))) return "wait";
        return JSON.stringify(names);
    }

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
        const attached = () => topicNodes(editor).map(topicName);
        const choices = fields.topicChoices ||= Object.create(null);
        const actualName = name => choices[name]?.name ?? name;
        const current = attached();
        for (const name of videoTopics) {
            if (!choices[name] && current.includes(name) && fields.topicFlow?.selected?.name !== name) choices[name] = {name, metric: topicMatching.metricNote(name, {name})};
        }
        const pendingName = fields.topicFlow?.selected?.name;
        if (current.some(name => name !== pendingName && !videoTopics.some(original => actualName(original) === name))) {
            throw Error("草稿含有本次清单之外的话题，请在 Safari 核对。");
        }
        if (!fields.topicFlow && videoTopics.every(name => current.includes(actualName(name))) &&
            editorTextWithoutTopics(editor) === normalize(draft.body)) return "topics-ready";
        const flow = fields.topicFlow ||= {index: 0, missing: []};
        const bodyMatches = editorTextWithoutTopics(editor, flow.query) === normalize(draft.body) ||
            (flow.phase === "search" && editorTextWithoutTopics(editor, "#") === normalize(draft.body));
        if (!bodyMatches && flow.phase !== "douyin-trim") {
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
            delete flow.search;
            delete flow.retryQuery;
            delete flow.selected;
            delete flow.createSeen;
            delete flow.lowExact;
            delete flow.unknownExact;
        };

        const name = videoTopics[flow.index];
        if (!name) {
            if (flow.missing.length) {
                const missing = flow.missing.filter(item => !attached().includes(actualName(item.name))).map(item => item.message);
                delete fields.topicFlow;
                if (missing.length) {
                    return "topics-missing " + JSON.stringify(missing);
                }
            }
            editor.blur();
            delete fields.topicFlow;
            return "topics-ready";
        }
        if (flow.selected && attached().includes(flow.selected.name)) {
            choices[name] = {name: flow.selected.name, metric: topicMatching.metricNote(name, flow.selected), note: topicMatching.receipt(name, flow.selected, "#", flow.query)};
            advance();
            return "topics-working";
        }
        if (attached().includes(actualName(name))) {
            advance();
            return "topics-working";
        }
        // The Douyin editor still lists search suggestions after reaching its five linked topics.
        const douyinTopicLimit = 5;
        if (isDouyin && !flow.phase && attached().length >= douyinTopicLimit) {
            const skipped = videoTopics.slice(flow.index).filter(original => !attached().includes(actualName(original)))
                .map(original => "#" + original + "（抖音已达 " + douyinTopicLimit + " 个话题上限）");
            delete fields.topicFlow;
            editor.blur();
            return "topics-missing " + JSON.stringify([...flow.missing.map(item => item.message), ...skipped]);
        }
        const query = "#" + name;
        const preferredQuery = "#" + topicMatching.searchName(name);
        const fullQuery = flow.retryQuery || preferredQuery;
        const expectedBody = normalize(draft.body);
        if (flow.phase === "douyin-trim") {
            const text = editorTextWithoutTopics(editor, null);
            const suffix = text.slice(expectedBody.length).trim();
            const trim = flow.trim;
            if (!text.startsWith(expectedBody) || !trim.original.startsWith(suffix)) {
                throw Error("正文已有变化，请在 Safari 核对后再加话题。");
            }
            if (suffix === trim.target) {
                delete flow.trim;
                delete flow.search;
                flow.at = Date.now();
                if (suffix) {
                    flow.query = suffix;
                    flow.retryQuery = suffix;
                    flow.phase = "search";
                } else if (trim.retry) {
                    flow.query = null;
                    flow.retryQuery = trim.retry;
                    flow.phase = null;
                } else {
                    flow.missing.push({name, message: trim.skip});
                    advance();
                }
                return "topics-working";
            }
            if (trim.last === suffix) {
                if (Date.now() - flow.at > 2000) throw Error("抖音未移除临时话题搜索词 " + suffix);
                return "topics-working";
            }
            const lastCharacter = Array.from(suffix).at(-1);
            if (!lastCharacter || !eraseTopicText(editor, lastCharacter)) {
                throw Error("抖音未移除临时话题搜索词 " + suffix);
            }
            flow.query = suffix.slice(0, -lastCharacter.length);
            trim.last = suffix;
            flow.at = Date.now();
            return "topics-working";
        }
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
            if (Date.now() - flow.at < 120) return "topics-working";
            focus();
            if (!insert("#")) throw Error("小红书未打开话题搜索。");
            flow.query = "#";
            flow.phase = "hash";
            flow.at = Date.now();
            return "topics-working";
        }
        if (flow.phase === "hash") {
            if (expectedBody === editorTextWithoutTopics(editor, null)) {
                if (Date.now() - flow.at > 4000) throw Error("网站未生成话题搜索框，请在 Safari 核对。");
                return "topics-working";
            }
            flow.query = fullQuery;
            const word = fullQuery.slice(1);
            if (isDouyin) {
                const withHash = editorTextWithoutTopics(editor, null);
                if (normalize(withHash.slice(0, -1)) !== expectedBody || !withHash.endsWith("#")) {
                    throw Error("抖音未在正文末尾生成单个话题标记，请在 Safari 核对。");
                }
                const prefix = Array.from(word).slice(0, 2).join("");
                if (!insert(prefix)) throw Error("抖音未接收话题搜索词 " + query);
                flow.query = "#" + prefix;
            } else {
                focus();
                if (!insert(word)) throw Error("小红书未接收话题搜索词 " + query);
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
        const elapsed = Date.now() - flow.at;
        if (isDouyin && flow.query !== fullQuery && !flow.search) {
            if (elapsed < 1250) return "topics-working";
            if (!insert(fullQuery.slice(flow.query.length))) {
                throw Error("网站未接收完整话题搜索词 " + query);
            }
            flow.query = fullQuery;
            flow.at = Date.now();
            return "topics-working";
        }
        const candidates = isDouyin
            ? find('[class*="tag-hash-view-name"]').filter(visible).map(topicMatching.douyinCandidate)
            : find("#creator-editor-topic-container .item").filter(visible).map(node => ({
                node, name: topicMatching.name((node.querySelector(".name") || node.firstElementChild)?.textContent),
                metrics: node.innerText, create: topicMatching.isCreate(node.innerText)
            }));
        const search = flow.search ||= {};
        const reserved = attached().concat(videoTopics.filter(original => original !== name));
        flow.createSeen ||= topicMatching.offersCreation(name, candidates);
        const original = topicMatching.choose(name, candidates, {reserved});
        if (original?.tier <= 1 && topicMatching.low(original.count)) flow.lowExact = original;
        if (original?.tier <= 1 && !original.count) flow.unknownExact = true;
        const xhs = !isDouyin && topicMatching.xhsSearch(search, name, flow.query, candidates, reserved, elapsed, true);
        if (!isDouyin && !xhs) return "topics-working";
        const selected = isDouyin ? topicMatching.choose(name, candidates, {query: flow.query, reserved, videoFilter: true}) : xhs.choice;
        const stable = !isDouyin || topicMatching.ready(search, candidates, elapsed);
        const fallbackReady = stable && elapsed >= 1500;
        const searchTimeout = flow.retryQuery ? 2600 : 5500;
        if (selected && stable && (!isDouyin || selected.tier === 0 || fallbackReady)) {
            flow.selected = {...selected, filteredLow: !!flow.lowExact, filteredUnknown: flow.unknownExact};
            flow.phase = "selected";
            flow.at = Date.now();
            selected.node.click();
        } else if (!isDouyin || (!selected && (topicMatching.emptyPrefixExpired(name, flow.query, elapsed) ||
            (fallbackReady && flow.createSeen))) || elapsed >= searchTimeout + (selected ? 800 : 0)) {
            const nextQuery = !selected && topicMatching.nextQuery(name, flow.query);
            if (!nextQuery && !selected) {
                choices[name] = {name: null, metric: topicMatching.metricNote(name, flow.lowExact || {name}, false)};
            }
            const reason = flow.lowExact ? "#" + name + "（同名流量偏低 " + flow.lowExact.count.label + "，未找到合适推荐）"
                : topicMatching.skipped(name, flow.createSeen ? [{create:true}] : candidates);
            if (isDouyin) {
                const retry = nextQuery ? "#" + nextQuery : "";
                const target = retry && flow.query.startsWith(retry) ? retry : "";
                flow.trim = {original: flow.query, target, retry,
                    skip: reason};
                flow.phase = "douyin-trim";
                return "topics-working";
            }
            if (!eraseTopicText(editor, flow.query)) throw Error("请在 Safari 核对尚未关联的话题 " + flow.query);
            if (nextQuery) {
                flow.retryQuery = "#" + nextQuery;
                flow.search = {previousSignature: search.signature};
                flow.query = null;
                flow.phase = "xhs-retry";
                flow.at = Date.now();
            } else {
                flow.missing.push({name, message: reason});
                advance();
            }
        }
        return "topics-working";
    }

    // Cover uploads are restricted to a single verified image chooser in the owned draft.
    if (overseas && ["open-composer", "advance-composer", "instagram-retry-intake"].includes(mode)) {
        const fields = window[stateKey] ||= {token};
        if (mode === "open-composer" && !submitted && !fileInput() && !one(spec.body)) {
            overseas.openComposer(fields);
        }
        if (["advance-composer", "instagram-retry-intake"].includes(mode) && submitted && !one(spec.body)) {
            if (!overseas.advance(fields) && draft.platform === "instagram" &&
                (!fields.instagramDrop || mode === "instagram-retry-intake") && Date.now() - (fields.submittedAt || 0) >= 1500) {
                const file = fields.instagramFile || fileInput()?.files[0];
                if (file?.name === draft.fileName && file.size === draft.size) {
                    fields.instagramDrop = overseas.dropInstagramVideo(file);
                    if (fields.instagramDrop) fields.instagramDropAt = Date.now();
                }
            }
        }
        return "wait";
    }

    if (youtube && ["youtube-prepare", "youtube-prepared"].includes(mode)) {
        const dialogs = find("ytcp-uploads-dialog").filter(visible);
        const dialog = dialogs.length === 1 && dialogs[0];
        if (!submitted || state?.token !== token || !dialog) return "changed";
        const title = one(spec.title), editor = one(spec.body);
        if (!title || !editor || !dialog.contains(title) || !dialog.contains(editor)) return "changed";
        if (mode === "youtube-prepared") {
            const pending = state.youtubePending;
            return pending?.dialog === dialog && state.overseasCover?.buffered &&
                pending.title === getText(title) && pending.body === getText(editor) ?
                JSON.stringify(pending.warnings) : "changed";
        }
        // Studio can replace an early custom thumbnail with its generated frame.
        // Buffer the original in this tab without changing the file input yet.
        const {bytes, warnings} = JSON.parse(chunk);
        const cover = draft.covers[0];
        const flow = state.overseasCover ||= {};
        if (flow.applied || !cover || cover.ratio !== "9:16") return "changed";
        const file = new File([decode(bytes)], cover.fileName, {type: cover.mimeType});
        if (file.size !== cover.size) throw Error("YouTube 封面传输不完整。");
        flow.buffered = file;
        state.youtubePending = {dialog, warnings, title: getText(title), body: getText(editor)};
        overseas.youtubeVisibility(state.youtubePublish ||= {}, draft.youtubeMadeForKids, false, true);
        return "prepared";
    }

    // Never initiate a second Save. Only a previously matched image
    // followed by a verified click and a new thumbnail may recover here.
    if (mode === "saved-cover-receipt") {
        const flow = state?.overseasCover;
        if (!submitted || state?.token !== token || !flow?.save ||
            !["facebook", "tiktok"].includes(draft.platform)) return "unavailable";
        if (overseas.coverCheck(flow) !== "accepted") return "wait";
        flow.confirmed = true;
        return "confirmed";
    }
    if (mode.startsWith("cover-")) {
        if (!submitted || !draft.covers.length) return "wait";
        if (overseas) {
            const fields = window[stateKey] ||= {token};
            const flow = fields.overseasCover ||= {};
            const cover = draft.covers[0];
            if (flow.confirmed) return "confirmed";
            if (mode === "cover-available") {
                return overseas.coverInput() || overseas.coverControl() ? "available" : "unavailable";
            }
            if (mode === "cover-begin") {
                if (flow.accepted) return "finish";
                if (flow.applied) return "check 0";
                if (draft.platform === "facebook" && flow.originalCover === undefined) {
                    flow.originalCover = overseas.facebookSavedCover();
                }
                const input = overseas.coverInput();
                if (!input) {
                    const control = overseas.coverControl();
                    if (control && control !== flow.opened) {
                        flow.opened = control;
                        control.click();
                    }
                    return "wait";
                }
                if (input.files.length) throw Error("封面选择器已有文件，请在 Safari 核对。");
                if (youtube && flow.buffered && state.youtubePending?.dialog !== input.closest("ytcp-uploads-dialog")) {
                    throw Error("YouTube 封面控件不在当前投稿页。");
                }
                flow.input = input;
                flow.before = overseas.coverPreview();
                if (youtube && flow.buffered) return "buffered";
                if (draft.platform === "tiktok") flow.originalCover = overseas.tiktokCoverImage();
                flow.parts = [];
                flow.size = 0;
                return "transfer 0";
            }
            if (mode === "cover-chunk" || mode === "cover-upload") {
                if (!flow.input?.isConnected || flow.input !== overseas.coverInput() || flow.input.files.length) {
                    throw Error("封面上传控件已变化。");
                }
                if (mode === "cover-chunk") {
                    const bytes = decode(chunk);
                    flow.size += bytes.length;
                    if (flow.size > cover.size) throw Error("封面文件大小与原文件不符。");
                    flow.parts.push(new Blob([bytes]));
                    return "received";
                }
                const file = flow.buffered || new File(flow.parts, cover.fileName, {type: cover.mimeType});
                if (file.size !== cover.size) throw Error("封面传输不完整。");
                const data = new DataTransfer();
                data.items.add(file);
                flow.input.files = data.files;
                flow.applied = true;
                flow.coverFile = file;
                delete flow.buffered;
                delete flow.parts;
                flow.input.dispatchEvent(new Event("change", {bubbles: true}));
                return "submitted";
            }
            if (mode === "cover-check") return overseas.coverCheck(flow);
            if (mode === "cover-finish" && flow.accepted) {
                flow.confirmed = true;
                return "confirmed";
            }
            return "wait";
        }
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
                const choices = [...root.querySelectorAll('input[type="file"]:not(:disabled)')].filter(input =>
                    /image|\.(?:jpe?g|png|webp)/i.test(input.accept) ||
                    [input.getAttribute("aria-label"), input.title, ...Array.from(input.labels || [], label => label.textContent)]
                        .some(label => /上传封面/.test(label || "")));
                return {root, chooser: only(choices), ambiguous: choices.length > 1, done};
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
                        const context = sample.getContext("2d");
                        context.imageSmoothingQuality = "high";
                        context.drawImage(item, 0, 0, 24, 24);
                        return sample.toDataURL();
                    } catch (_) { return ""; }
                }
                if (item.tagName === "IMG") return item.complete && item.naturalWidth ? item.currentSrc || item.src : "";
                const image = item.ownerDocument.defaultView.getComputedStyle(item).backgroundImage;
                return image === "none" ? "" : image;
            }).filter(Boolean).join("|");
        };
        // Reordering or removing old images does not prove a new preview.
        const changedPreview = (current, previous) => {
            const before = new Set(previous.split("|"));
            return current.split("|").some(src => src && !before.has(src));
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
            // A transiently absent or re-encoded thumbnail does not authorize a second upload.
            if (draft.platform === "xiaohongshu") return "cover-recheck";
            sessionStorage.removeItem(coverKey);
            delete fields.coverFlow;
        }
        const previous = fields.coverFlow;
        // The editor may close before its saved thumbnail finishes rendering.
        // Resume the readback rather than uploading the same file again.
        if (mode === "cover-begin" && previous?.saving) return "finish";
        if (mode === "cover-begin" && !dialog && (previous?.biliDialogSeen || previous?.uploadedAt)) {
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
                    if (!flow.accepted.every((item, i) => changedPreview(pagePreview(item), flow.original[i]))) return "wait";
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
            if (!chooser && xhs) return xhs.ambiguous ? "cover-input-ambiguous" : "cover-input-missing";
            if (!chooser) return "wait";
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
            if (!changedPreview(current, flow.before) || (needsCommit && (!commit || !enabled(commit)))) {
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
                .every((item, i) => changedPreview(pagePreview(item), flow.original[i]));
            if (dialog || !flow.saving || !checked) return "wait";
            sessionStorage.setItem(coverKey, previewReceipt());
            return "confirmed";
        }
        return "wait";
    }

    const bilibiliFileRows = () => {
        const names = [normalize(draft.fileName), normalize(draft.fileName.replace(/\.[^.]+$/, ""))];
        return find(".file-item").filter(item => visible(item) &&
            ([...item.querySelectorAll("[title]")].some(node => names.includes(normalize(node.title))) ||
                (item.innerText || "").split(/\r?\n/).some(line => names.includes(normalize(line)))));
    };
    if (mode === "instagram-handoff-ready") {
        return draft.platform === "instagram" && saved === "transferring" && activePage() && fileInput()
            ? "available" : "wait";
    }
    if (mode === "domestic-upload-focus") {
        return foregroundIntake && activePage() && fileInput() ? "available" : "wait";
    }
    if (mode === "domestic-upload-started") {
        if (!submitted) return "wait";
        const accepted = bilibili ? bilibiliFileRows().length > 0 :
            xiaohongshu && (Boolean(one(spec.title) && one(spec.body)) ||
                find('video, [role="progressbar"], [class*="upload-progress"]').some(visible));
        return accepted ? "available" : "wait";
    }

    // A recovery banner beside Select video is not an editor. A blocking
    // recovery dialog or an already opened TikTok editor must be left alone.
    const tikTokBlocked = () => draft.platform === "tiktok" && (
        find('[role="dialog"], [aria-modal="true"]').some(visible) ||
        find('[data-e2e="caption-editor"], .public-DraftEditor-content, [data-e2e="upload-status"], .info-status.success').some(visible));
    const occupied = input => input.files.length || getText(one(spec.body)) || getText(spec.title && one(spec.title)) ||
        (draft.platform === "x" && find(spec.media).some(node => node.childElementCount));
    if (mode === "begin" || mode === "resume-transfer") {
        if (mode === "resume-transfer" && (saved !== "transferring" || (state && state.token !== token))) {
            return "transfer-changed";
        }
        if (saved === "ready") return "submitted";
        if (saved === "submitted") {
            // Beta 4 marked the outer control as submitted even when no file reached the uploader.
            const emptyLegacyDraft = draft.platform === "bilibili" && !state?.submittedAt && fileInput()?.files.length === 0;
            if (!emptyLegacyDraft) return "submitted";
            sessionStorage.removeItem(key);
        }
        if (foregroundIntake && !activePage()) return "wait";
        const input = fileInput();
        const editor = one(spec.body);
        if (draft.platform === "x" && !editor) return "wait";
        if (!input || douyinPost) {
            return overseas && !editor ? "open-composer" : "wait";
        }
        if (tikTokBlocked() || occupied(input)) {
            throw Error("当前投稿页已有内容，请在 Safari 核对，Studio 已保留原内容。");
        }
        store("transferring");
        // Uploaders can remount while Safari is receiving bytes. Keep the buffer independent of the DOM.
        const transfer = {token, chunks: [], size: 0};
        transfer.receive = value => {
            if (window[stateKey] !== transfer || sessionStorage.getItem(key) !== "transferring") return "transfer-lost";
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
        if (saved === "transferring" && state?.token === token && state.receive) {
            delete window[stateKey];
            sessionStorage.removeItem(key);
        }
        return "discarded";
    }
    if (mode === "chunk" || mode === "upload") {
        if (saved !== "transferring" || (state && state.token !== token)) return "wait";
        if (!state?.receive) return "transfer-lost";
        if (mode === "chunk") return state.receive(chunk);
        // Resolve the unique video picker again immediately before dispatch. Only a pre-dispatch miss can wait.
        const input = fileInput();
        if (!input?.isConnected || (foregroundIntake && !activePage())) return "upload-wait";
        if (state.size !== draft.size || tikTokBlocked() || occupied(input)) {
            throw Error("上传控件或草稿已有变化，请在 Safari 核对。");
        }
        const data = new DataTransfer();
        data.items.add(new File(state.chunks, draft.fileName, {type: draft.mimeType}));
        if (draft.platform === "bilibili" && !input.closest(".bcc-upload-wrapper")) {
            // The older uploader exposes its drop zone separately.
            const dropArea = biliDropArea(input);
            if (dropArea) {
                store("submitted");
                window[stateKey] = {token, submittedAt: Date.now()};
                const DropEvent = dropArea.ownerDocument.defaultView.DragEvent;
                for (const type of ["dragenter", "dragover", "drop"]) {
                    dropArea.dispatchEvent(new DropEvent(type, {bubbles: true, cancelable: true, dataTransfer: data}));
                }
                return "submitted";
            }
        }
        const reelDropTarget = overseas?.facebookDropTarget();
        if (reelDropTarget) {
            // The Facebook upload button can accept a synthetic change without loading the Reel preview.
            // Its dedicated drop area delivers the same File to the preview and upload flow.
            store("submitted");
            window[stateKey] = {token, submittedAt: Date.now()};
            for (const type of ["dragenter", "dragover", "drop"]) {
                reelDropTarget.dispatchEvent(new DragEvent(type, {bubbles: true, cancelable: true, dataTransfer: data}));
            }
            return "submitted";
        }
        input.files = data.files;
        store("submitted");
        window[stateKey] = {token, submittedAt: Date.now()};
        if (draft.platform === "instagram") window[stateKey].instagramFile = data.files[0];
        input.dispatchEvent(new input.ownerDocument.defaultView.Event("change", {bubbles: true}));
        return "submitted";
    }

    const verifyPassively = mode === "verify-passive";
    if ((!verifyPassively && !["verify", "final-receipt", "reel-review-status", "copy-diagnostics", "caption-topics", "caption-topics-readback",
        "caption-topics-restore", "caption-topics-keyboard-target", "caption-topics-picker-target", "caption-topics-retry"].includes(mode)) || !submitted) return "wait";
    const title = spec.title && (draft.platform === "bilibili" && one('input[placeholder="请输入稿件标题"]') || one(spec.title));
    const editor = draft.platform === "facebook"
        ? overseas.facebookComposer(["reel settings"]) && one(spec.body + ', [contenteditable="true"][aria-label*="Reel description" i]')
        : one(spec.body);
    if (mode === "final-receipt" && (state?.token !== token || draft.schedule || !editor)) return "wait";
    const fields = window[stateKey] ||= {token};
    const facebook = draft.platform === "facebook";
    const captionPicker = ["x", "tiktok", "instagram", "youtube", "facebook"].includes(draft.platform);
    const captionPlan = captionPicker && draft.topics?.length ? captionTopics.plan(draft.body, draft.topics, false, Boolean(overseas)) : null;
    const comparableBody = captionPlan ? captionTopics.compare : normalize;
    if (mode.startsWith("caption-topics")) {
        if (!captionPlan) return "caption-topics-ready";
        if (!editor) return "wait";
        const flow = fields.captionTopicFlow;
        const current = getText(editor);
        if (mode === "caption-topics-retry") {
            if (!youtube || saved !== "ready" || !flow?.complete || flow.used?.length || !flow.missing?.length ||
                comparableBody(current) !== comparableBody(captionPlan.lead)) return "wait";
            delete fields.captionTopicFlow;
            store("submitted");
            return "retry";
        }
        if (mode === "caption-topics-picker-target") {
            return flow && captionTopics.pickerTarget(editor, flow, current) ? "ready" : "wait";
        }
        if (mode === "caption-topics-keyboard-target") {
            return flow && captionTopics.keyboardTarget(editor, flow, current) ? "ready" : "wait";
        }
        if (!flow && comparableBody(current) === comparableBody(draft.body)) return "caption-topics-ready";
        if (!flow || (mode === "caption-topics-readback" && !flow.complete)) return "wait";
        if (mode === "caption-topics-restore") return captionTopics.restore(editor, captionPlan, flow, current);
        const before = flow.index || 0;
        const status = captionTopics.step(editor, captionPlan, flow, current, {platform: draft.platform, visible, enabled,
            nativeTyping: draft.platform === "tiktok"});
        // Relinquish the shared foreground lock instead of keeping other
        // uploads waiting while this Safari tab is no longer active.
        if (mode === "caption-topics" && flow.pausedAt != null && Date.now() - flow.pausedAt >= 1800) {
            return "caption-topics-inactive";
        }
        if (mode === "caption-topics" && status === "wait" && flow.index > before && !flow.pending &&
            flow.index < captionPlan.steps.length && chunk === "yield-between-topics") return "caption-topics-yield";
        return status;
    }
    const copyDiagnostics = () => {
        const warnings = [];
        const errors = /超出|超过|字数.*(?:上限|限制)|too long|character limit|maximum.*characters/i;
        for (const [label, field] of [["标题", title], ["正文", editor]]) {
            if (!field) continue;
            const nodes = (field.getAttribute("aria-errormessage") || "").split(/\s+/)
                .map(id => field.ownerDocument.getElementById(id)).filter(node => node && visible(node));
            const message = nodes.map(node => normalize(node.innerText)).find(Boolean) || field.validationMessage;
            if (message || field.getAttribute("aria-invalid") === "true") {
                warnings.push(label + (message ? "「" + normalize(message).slice(0, 140) + "」" : "校验未通过"));
            }
        }
        const limits = {douyin: [30, 1000], xiaohongshu: [20], bilibili: [80, 2000], youtube: [100, 5000], instagram: [null, 2200]}[draft.platform] || [];
        const counters = new Set();
        for (const field of [title, editor]) {
            for (let box = field?.parentElement, depth = 0; box && depth < 3; box = box.parentElement, depth++) {
                for (const node of box.querySelectorAll("span,p,div")) {
                    if (node.childElementCount || !visible(node)) continue;
                    const match = node.textContent.trim().match(/^(\d+)\s*\/\s*(\d+)$/);
                    if (!match || Number(match[1]) <= Number(match[2]) || !limits.includes(Number(match[2]))) continue;
                    counters.add((Number(match[2]) === limits[0] ? "标题 " : "正文 ") + match[1] + "/" + match[2]);
                }
            }
        }
        warnings.push(...counters);
        const alert = topicMatching.limitNotice(document, visible) || find('[role="alert"], [aria-live="assertive"]').filter(visible)
            .map(node => normalize(node.innerText)).find(text => text.length <= 180 && errors.test(text));
        if (alert) warnings.push(alert);
        return [...new Set(warnings)].join(" · ");
    };
    // Observe the final editor without invoking any edit, upload or publish action.
    if (mode === "reel-review-status") {
        if (state?.token !== token || !(facebook || draft.platform === "instagram")) return "wait";
        if (facebook && overseas.facebookComposer(["edit thumbnail"])) return "thumbnail";
        if (!editor) return "editor";
        if (!overseas.manualPost()) return "button";
        if (!(facebook ? overseas.facebookPreviewReady() : overseas.instagramReviewReady())) return "preview";
        const flow = state.captionTopicFlow;
        const expected = flow?.complete ? flow.expected : draft.body;
        if (!expected || comparableBody(getText(editor)) !== comparableBody(expected)) return "copy";
        return "available";
    }
    if (mode === "final-receipt") {
        // Recover only from an independently verifiable final composer. No editor interaction.
        const ready = draft.platform === "tiktok" ? overseas.tiktokUploadReady() :
            draft.platform === "instagram" ? overseas.instagramReviewReady() :
            facebook && overseas.facebookPreviewReady() && overseas.manualPost();
        if (!ready || copyDiagnostics() || window.__studioNativeSchedule) return "wait";
        const flow = fields.captionTopicFlow;
        if (captionPlan && !flow?.complete) return "wait";
        const expected = captionPlan ? flow.expected : draft.body;
        if (!expected || comparableBody(getText(editor)) !== comparableBody(expected)) return "wait";
        if (captionPlan && (facebook || draft.platform === "tiktok")) {
            const linked = captionTopics.nativeNames(editor, draft.platform);
            if (flow.used.some(tag => !linked.includes(topicMatching.folded(tag)))) return "wait";
        }
        return "confirmed " + JSON.stringify({notes: flow?.notes || [], skips: flow?.missing || [],
            cover: !draft.covers.length || !!fields.overseasCover?.confirmed});
    }
    if (mode === "copy-diagnostics") return copyDiagnostics();
    if (!editor || (spec.title && !title)) {
        if (overseas && ["instagram", "facebook"].includes(draft.platform) &&
            (find(spec.media).some(visible) || overseas.instagramIntake() || overseas.advanceControls())) {
            if (draft.platform === "instagram" && fields.instagramDropAt &&
                Date.now() - fields.instagramDropAt > 4000 &&
                normalize(overseas.instagramIntake()?.innerText).toLowerCase() === "select from computer") {
                return "instagram-intake-stalled";
            }
            return "advance-composer";
        }
        if (bilibili && saved === "submitted" && fileInput() && !bilibiliFileRows().length) {
            fields.submittedAt ||= Date.now();
            if (Date.now() - fields.submittedAt >= 20000) {
                sessionStorage.removeItem(key);
                delete window[stateKey];
                return "not-accepted";
            }
        }
        return "wait";
    }
    delete fields.instagramFile;
    const expectedTitle = normalize(draft.title);
    // Populate the base copy first. Trigger suggestion lookup with a separate edit in the active field.
    const bodyToWrite = (overseas ? captionPlan?.lead : captionPlan?.initial) ?? draft.body;
    const expectedBody = comparableBody(bodyToWrite);
    const captionFlow = fields.captionTopicFlow;
    if (verifyPassively && captionPlan && captionFlow?.pausedAt != null && !captionFlow.complete) {
        // A partial query is checked against the exact saved tail in step().
        return "caption-topics-editable";
    }
    const matchesBody = text => text === expectedBody || (captionPlan && (
        text === comparableBody(draft.body) ||
        (captionFlow?.expected !== undefined && text === comparableBody(captionFlow.expected)) ||
        (captionFlow?.pending && text === comparableBody(captionFlow.pending.prefix + captionFlow.pending.query))));
    const fileStem = normalize(draft.fileName.replace(/\.[^.]+$/, ""));
    const presentTitle = getText(title);

    const readBody = () => comparableBody(facebook ? getText(editor) : editorTextWithoutTopics(editor, fields.topicFlow?.query));
    const presentBody = readBody();
    const draftJS = draft.platform === "tiktok" && editor.matches(".public-DraftEditor-content");
    const draftBlocks = () => [...editor.querySelectorAll('[data-block="true"]')];
    const needsDraftSync = draftJS && !captionFlow && presentBody === expectedBody &&
        normalize(draftBlocks().map(block => block.textContent).join("\n")) !== expectedBody;
    const titleDifferent = Boolean(title && presentTitle !== expectedTitle);
    const repairTikTokCopy = draftJS && captionFlow && !fields.repairedTikTokCopy &&
        captionTopics.repeatsLead(presentBody, captionPlan);
    const bodyDifferent = !matchesBody(presentBody) || needsDraftSync;
    const automaticTitle = [fileStem, normalize(draft.fileName)];
    if (draft.platform === "youtube") automaticTitle.push(normalize(fileStem.replace(/[-_]+/g, " ")));
    const titleConflict = titleDifferent && Boolean(presentTitle) && !automaticTitle.includes(presentTitle);
    const autoCaption = draft.platform === "tiktok" && automaticTitle.some(prefix =>
        presentBody === prefix || presentBody === prefix + expectedBody || presentBody === prefix + " " + expectedBody);
    const bodyConflict = bodyDifferent && Boolean(presentBody) && !autoCaption && !needsDraftSync;

    // Draft.js may transiently report a partial caption during a focus
    // handoff, then restore the file name. Never write over an unknown value.
    if (draftJS && saved !== "ready" && !captionFlow) {
        if (bodyConflict) {
            delete fields.tikTokFocus;
            fields.captionConflictAt ??= Date.now();
            if (Date.now() - fields.captionConflictAt < 3500) return "wait";
        } else {
            delete fields.captionConflictAt;
        }
        if (!activePage()) delete fields.tikTokFocus;
    }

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
    if (titleConflict || (bodyConflict && !repairTikTokCopy)) {
        if ((fields.titleAt || fields.bodyAt) && copyDiagnostics()) return "review-length";
        throw Error("投稿页的标题或正文与 Markdown 不一致，请在 Safari 核对。");
    }
    if (saved === "ready" && (titleDifferent || (bodyDifferent && !repairTikTokCopy))) {
        throw Error("已填草稿有改动，请在 Safari 核对。");
    }

    const writeField = (field, value) => {
        const win = field.ownerDocument.defaultView;
        if ("value" in field) {
            if (draft.platform === "bilibili" && field === title) {
                field.focus();
                if (field.ownerDocument.activeElement !== field) return;
                field.select();
                if (!field.ownerDocument.execCommand("insertText", false, value) || field.value !== value) {
                    setBilibiliInput(field, value);
                }
                field.blur();
                return;
            }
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
        if (!overseas) range.collapse(false);
        selection.removeAllRanges();
        selection.addRange(range);
        // Replace the selected range directly. TikTok's synthetic paste handler appends to its default caption.
        if (overseas || draft.platform === "bilibili") {
            doc.execCommand("insertText", false, value);
            return;
        }
        const clipboard = new win.DataTransfer();
        clipboard.setData("text/plain", value);
        const handled = !field.dispatchEvent(new win.ClipboardEvent("paste", {bubbles: true, cancelable: true, clipboardData: clipboard}));
        if (!handled && (overseas || !getText(field))) doc.execCommand("insertText", false, value);
    };

    const writeTitle = title && titleDifferent && (!fields.titleAt || Date.now() - fields.titleAt > 1800);
    const writeBody = bodyDifferent && (!presentBody || autoCaption || needsDraftSync || repairTikTokCopy) &&
        (!fields.bodyAt || Date.now() - fields.bodyAt > 1800);
    if (verifyPassively && (writeTitle || writeBody)) return "needs-edit";
    if (writeTitle) {
        if (draft.platform === "bilibili" && (fields.bilibiliTitleAttempts || 0) >= 2) {
            throw Error("B 站未保留 Markdown 第一行标题，请在 Safari 核对标题。");
        }
        if (draft.platform === "bilibili") fields.bilibiliTitleAttempts = (fields.bilibiliTitleAttempts || 0) + 1;
        fields.titleAt = Date.now();
        writeField(title, draft.title);
    }
    if (writeBody) {
        if (draftJS) {
            const doc = editor.ownerDocument;
            if (!activePage() || !editor.isConnected ||
                (doc.activeElement !== editor && doc.activeElement?.matches?.('input,textarea,[contenteditable="true"]'))) {
                delete fields.tikTokFocus;
                return "needs-edit";
            }
            editor.focus();
            if (!activePage() || doc.activeElement !== editor || readBody() !== presentBody) {
                delete fields.tikTokFocus;
                return "needs-edit";
            }
            const prior = fields.tikTokFocus;
            if (prior?.editor !== editor || prior.text !== presentBody) {
                fields.tikTokFocus = {editor, text:presentBody, at:Date.now()};
                return "wait";
            }
            if (Date.now() - prior.at < 400) return "wait";
            delete fields.tikTokFocus;
            if (captionTopics.writeDraftEditor(editor, bodyToWrite)) {
                fields.bodyAt = Date.now();
                if (repairTikTokCopy) {
                    fields.repairedTikTokCopy = true;
                    delete fields.captionTopicFlow;
                }
                return "wait";
            }
            const nodes = [...editor.querySelectorAll('[data-offset-key] [data-text="true"]')]
                .map(node => node.firstChild).filter(node => node?.nodeType === 3);
            const first = nodes[0];
            const last = nodes.at(-1);
            if (!first || !last) {
                fields.selectionMissingAt ??= Date.now();
                if (Date.now() - fields.selectionMissingAt < 5000) return "wait";
                throw Error("TikTok 描述的编辑选区还未就绪，请在 Safari 核对配文。");
            }
            delete fields.selectionMissingAt;
            const selection = doc.getSelection();
            if (fields.tikTokSelection !== editor || selection.anchorNode !== first || selection.focusNode !== last ||
                selection.anchorOffset !== 0 || selection.focusOffset !== last.length) {
                fields.tikTokSelection = editor;
                const range = doc.createRange();
                range.setStart(first, 0);
                range.setEnd(last, last.length);
                selection.removeAllRanges();
                selection.addRange(range);
                doc.dispatchEvent(new Event("selectionchange"));
                editor.dispatchEvent(new MouseEvent("mouseup", {bubbles: true}));
                return "wait";
            }
            fields.bodyAt = Date.now();
            if (repairTikTokCopy) {
                fields.repairedTikTokCopy = true;
                fields.captionTopicFlow = {
                    expected: bodyToWrite, complete: true, used: [],
                    missing: draft.topics.map(name => "#" + name + "（编辑器改动了正文，待核对）")
                };
            }
            const clipboardData = new DataTransfer();
            clipboardData.setData("text/plain", bodyToWrite);
            editor.dispatchEvent(new ClipboardEvent("paste", {bubbles: true, cancelable: true, clipboardData}));
            return "wait";
        }
        fields.bodyAt = Date.now();
        writeField(editor, bodyToWrite);
    }
    if (!matchesBody(readBody()) || (title && getText(title) !== expectedTitle)) {
        return copyDiagnostics() ? "review-length" : "wait";
    }

    if (captionPlan && !captionFlow && comparableBody(getText(editor)) === expectedBody &&
        saved !== "ready") {
        fields.captionTopicFlow = {};
        return "caption-topics-editable";
    }
    // The first request for the foreground can lose to another lane, or
    // yield between topics. A flow exists in both cases but is not done.
    if (captionPlan && captionFlow && !captionFlow.complete) return "caption-topics-editable";
    if (facebook && !overseas.facebookPreviewReady()) return "editable";
    if (facebook && !overseas.manualPost()) return "facebook-post-pending";
    if (draft.platform === "tiktok" && !overseas.tiktokUploadReady()) return "editable";
    if (youtube && !youtubeUploadComplete) return "editable";
    if (draft.platform === "instagram" && !overseas.instagramReviewReady()) {
        if (!overseas.manualPost()) return "editable";
        fields.instagramFinalReviewAt ??= Date.now();
        return Date.now() - fields.instagramFinalReviewAt >= 3500 ? "instagram-preview-stalled" : "editable";
    }
    if (["instagram", "facebook", "tiktok"].includes(draft.platform)) {
        store("ready");
        return "ready";
    }
    if (uploadInProgress() && !youtubeUploadComplete) return draft.platform === "x" ? "wait" : "editable";
    if (overseas) {
        const uploaded = find(spec.media).some(visible) ||
            (document.body?.innerText || "").includes(draft.fileName);
        if ((!uploaded || uploadIndicator()) && !youtubeUploadComplete) return "editable";
    } else if (draft.platform === "x") {
        const attached = find(spec.media).some(node => visible(node) &&
            node.querySelector('video, [data-testid="videoPlayer"], [data-testid="videoComponent"], [data-testid="removeMedia"]'));
        const submit = one('[data-testid="tweetButton"], [data-testid="tweetButtonInline"]');
        if (!attached || !submit) return "wait";
    } else if (draft.platform === "bilibili") {
        const titleBox = title.closest(".title-input") || title.parentElement?.parentElement;
        const readback = [...(titleBox?.querySelectorAll("span, p") || [])].map(node =>
            node.textContent.trim().match(/^(\d+)\s*\/\s*80$/)).find(Boolean);
        if (readback && Number(readback[1]) !== title.value.length) {
            fields.bilibiliCounterMismatchAt ??= Date.now();
            if (Date.now() - fields.bilibiliCounterMismatchAt > 3000) {
                throw Error("B 站标题字数未跟随更新，请在 Safari 核对标题。");
            }
            return "editable";
        }
        delete fields.bilibiliCounterMismatchAt;
        if (fields.titleAt && Date.now() - fields.titleAt < 900) return "editable";
        const completedUpload = bilibiliFileRows().some(row =>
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

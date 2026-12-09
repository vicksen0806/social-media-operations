({platform, visible, enabled, normalize}) => {
    const coverDialog = '[role="dialog"], [aria-modal="true"], [class*="cover-modal" i], [class*="coverModal" i]';
    const configuration = {
        tiktok: {
            upload: 'input[type="file"]',
            body: '[data-e2e="caption-editor"] [contenteditable="true"], [data-e2e="video-caption"] [contenteditable="true"], [contenteditable="true"][role="textbox"], [data-lexical-editor="true"][contenteditable="true"], .public-DraftEditor-content[contenteditable="true"], textarea[placeholder*="description" i]',
            media: 'video, [data-e2e*="video-preview" i], [class*="video-preview" i]',
            coverEntry: '[data-e2e*="edit-cover" i], [data-e2e*="edit_cover" i], [class*="edit-cover" i]',
            coverPreview: '[data-e2e*="cover" i] img, [class*="cover" i] img',
            coverDialog
        },
        instagram: {
            upload: '[role="dialog"] input[type="file"]',
            uploadRoot: '[role="dialog"]',
            body: '[role="dialog"] [contenteditable="true"][aria-label*="caption" i], [role="dialog"] [contenteditable="true"][aria-label*="说明"], [role="dialog"] textarea[placeholder*="caption" i], [role="dialog"] [contenteditable="true"][role="textbox"]',
            media: '[role="dialog"] video',
            coverPreview: '[role="dialog"] [class*="cover" i] img, [role="dialog"] img[src^="blob:"]',
            coverDialog: '[role="dialog"]'
        },
        youtube: {
            upload: 'ytcp-uploads-file-picker input[type="file"], input[name="Filedata"][type="file"]',
            uploadRoot: 'ytcp-uploads-file-picker, ytcp-uploads-dialog',
            title: '#title-textarea #textbox[contenteditable="true"], #textbox[aria-label*="title" i], #textbox[aria-label*="标题"]',
            body: '#description-container #textbox[contenteditable="true"], #description-textarea #textbox[contenteditable="true"], #textbox[aria-label*="description" i], #textbox[aria-label*="描述"]',
            media: 'ytcp-uploads-video-preview, ytcp-video-info, ytcp-video-preview',
            coverInput: 'ytcp-thumbnail-uploader input[type="file"], input#file-loader[type="file"][accept*="image" i]',
            coverPreview: 'ytcp-thumbnail-uploader img, ytcp-thumbnail-editor img, ytcp-video-thumbnails-compact-editor img'
        },
        facebook: {
            upload: '[role="main"] input[type="file"], [role="dialog"] input[type="file"], input[type="file"][accept*="video" i]',
            body: '[contenteditable="true"][aria-label*="describe your reel" i], [contenteditable="true"][data-placeholder*="describe your reel" i], textarea[placeholder*="describe your reel" i], [contenteditable="true"][aria-label*="短片说明"]',
            media: '[aria-label="Reels Creation Preview"] video, [aria-label="Reels Creation Preview"] canvas',
            coverPreview: '[role="dialog"] [class*="cover" i] img, [role="main"] [class*="thumbnail" i] img',
            coverDialog: '[role="dialog"]'
        }
    }[platform];

    const all = (root, selector) => selector ? [...root.querySelectorAll(selector)] : [];
    const unique = nodes => nodes.length === 1 ? nodes[0] : null;
    function button(root, labels, selector = 'button, [role="button"], [role="menuitem"]') {
        return unique(all(root, selector).filter(node => visible(node) && enabled(node) &&
            labels.includes(normalize(node.getAttribute("aria-label") || node.innerText).toLowerCase())));
    }
    function openComposer(state) {
        if (platform === "youtube") {
            const item = button(document, ["upload videos", "上传视频"],
                'tp-yt-paper-item, ytcp-text-menu-item, [role="menuitem"]');
            const ready = selector => unique(all(document, selector).filter(node => visible(node) && enabled(node)));
            const shortcut = ready('ytcp-upload-video-button #upload-button button') ||
                ready('#upload-icon') || ready('#upload-button');
            const plainUpload = button(document, ["upload videos", "上传视频"], 'button');
            const create = ready('ytcp-button.ytcpAppHeaderCreateIcon button, #create-icon');
            return click(state, item || shortcut || plainUpload || create);
        }
        if (platform === "instagram" && !all(document, '[role="dialog"]').some(visible)) {
            // Post here is a creation-menu item. The final Share button is never selected.
            const createPost = button(document, ["post", "帖子", "貼文"], '[role="menu"] [role="menuitem"], [role="menu"] [role="button"]');
            const create = button(document, ["create", "new post", "创建", "创建新帖子", "新增"],
                'a, button, [role="button"]') ||
                unique(all(document, 'svg[aria-label="New post"], svg[aria-label="创建"]').map(node =>
                    node.closest('a, button, [role="button"]')).filter(node => node && visible(node) && enabled(node)));
            return click(state, createPost || create);
        }
        return false;
    }
    function click(state, control) {
        if (!control || Date.now() < (state.advanceAt || 0) || state.lastControl === control) return false;
        state.advanceAt = Date.now() + 850;
        state.lastControl = control;
        control.click();
        return true;
    }
    function youtubeVisibility(state, audience, publishNow = false) {
        const actionable = node => visible(node) && enabled(node) &&
            !node.closest('[hidden], [aria-hidden="true"], [inert]') && getComputedStyle(node).visibility !== "hidden";
        const dialog = unique(all(document, "ytcp-uploads-dialog").filter(actionable));
        if (!dialog) return "wait";
        const find = (selector, root = dialog) => unique(all(root, selector).filter(actionable));
        const selected = node => node && (node.checked || node.getAttribute("aria-checked") === "true");
        const label = node => normalize(node.getAttribute("aria-label") || node.innerText).toLowerCase();
        const panel = find("ytcp-video-visibility-select");
        if (panel) {
            if (!publishNow) return "available";
            const publicRadio = find('[name="PUBLIC"], input[value="PUBLIC"]', panel) ||
                unique(all(panel, '[role="radio"]').filter(node => actionable(node) && ["public", "公开"].includes(label(node))));
            if (!publicRadio) {
                click(state, find("#first-container-expand-button", panel));
                return "wait";
            }
            if (!selected(publicRadio)) {
                click(state, publicRadio);
                return "wait";
            }
            // Read the final button's state. Only the user can submit the video.
            const publish = button(dialog, ["publish", "发布", "發布"]);
            return publish && actionable(publish) ? "ready" : "wait";
        }
        const yes = find('[name="VIDEO_MADE_FOR_KIDS_MFK"], #made-for-kids-radio-button');
        const no = find('[name="VIDEO_MADE_FOR_KIDS_NOT_MFK"], #not-made-for-kids-radio-button');
        if (yes && no) {
            const choice = typeof audience === "boolean" ? (audience ? yes : no) : null;
            if (choice && !selected(choice)) {
                click(state, choice);
                return "wait";
            }
            if (!selected(yes) && !selected(no)) return "audience";
        }
        const visibility = find('[test-id="REVIEW"]');
        if (click(state, visibility)) return "wait";
        const next = find("#next-button");
        if (next && ["next", "下一步"].includes(label(next)) && (state.steps || 0) < 3 && Date.now() >= (state.advanceAt || 0)) {
            state.steps = (state.steps || 0) + 1;
            state.advanceAt = Date.now() + 850;
            next.click();
        }
        return "wait";
    }
    function instagramIntake() {
        if (platform !== "instagram") return null;
        const dialogs = all(document, '[role="dialog"]').filter(visible);
        const notice = unique(dialogs.filter(dialog => [
            dialog.getAttribute("aria-label"), dialog.querySelector('h1,h2,[role="heading"]')?.innerText
        ].some(value => normalize(value).toLowerCase() === "video posts are now shared as reels")));
        if (notice) return button(notice, ["ok"]);
        return unique([...new Set(dialogs.filter(dialog => {
            const heading = normalize(dialog.querySelector('h1,h2,[role="heading"]')?.innerText).toLowerCase();
            return !["crop", "edit"].includes(heading) &&
                !all(dialog, 'input[type="file"]').some(input => /image\//i.test(input.accept) && !/video\//i.test(input.accept));
        }).map(dialog => button(dialog, ["select from computer"])).filter(Boolean))]);
    }
    function dropInstagramVideo(file) {
        const select = instagramIntake();
        if (!select || normalize(select.innerText).toLowerCase() !== "select from computer") return false;
        const transfer = new DataTransfer();
        transfer.items.add(file);
        select.parentElement.dispatchEvent(new DragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: transfer}));
        return true;
    }
    function facebookComposer(names) {
        if (platform !== "facebook") return null;
        const heading = unique(all(document, 'h1,h2,[role="heading"]').filter(node =>
            visible(node) && names.includes(normalize(node.innerText).toLowerCase())));
        return heading && {
            heading: normalize(heading.innerText),
            root: heading.closest('[role="dialog"], [role="main"]') || document
        };
    }
    function facebookPreviewReady() {
        if (platform !== "facebook") return false;
        const preview = unique(all(document, '[aria-label="Reels Creation Preview"]').filter(visible));
        return Boolean(preview && all(preview, "video, canvas").some(node => visible(node) &&
            (node.matches("canvas") ? node.width > 0 && node.height > 0 : node.readyState >= 2)));
    }
    function facebookDropTarget() {
        const composer = facebookComposer(["create reel"]);
        if (!composer || composer.root === document) return null;
        return unique(all(composer.root, '[role="button"], button').filter(node =>
            visible(node) && /(?:or drag and drop|或拖放)/i.test(normalize(node.innerText))));
    }
    const hashtags = /(?<![\p{L}\p{M}\p{N}_#\/])#[\p{L}\p{M}\p{N}_]+/gu;
    const comparableFacebookCaption = text => normalize(text).replace(hashtags, tag => tag.toLowerCase());

    function facebookCaptionPlan(body) {
        const matches = [...body.matchAll(hashtags)];
        const lead = body.slice(0, matches[0]?.index ?? body.length).trimEnd();
        let offset = lead.length;
        const steps = matches.map(match => {
            const end = match.index + match[0].length;
            const step = {tag: match[0].toLowerCase(), input: body.slice(offset, end), expected: body.slice(0, end)};
            offset = end;
            return step;
        });
        return {lead, initial: steps[0]?.expected ?? lead, steps, tail: body.slice(offset), body};
    }

    const facebookTopicNode = 'span[data-lexical-text="true"][spellcheck="false"], a[href*="/hashtag/"]';
    function facebookTopicReceipt(editor, plan) {
        const native = new Set(all(editor, facebookTopicNode).map(node => normalize(node.textContent).toLowerCase()));
        const missing = plan.steps.map(step => step.tag).filter(tag => !native.has(tag));
        return missing.length ? "facebook-topics-review " + JSON.stringify(missing) : "facebook-topics-ready";
    }
    function replaceFacebookCaption(editor, value) {
        const doc = editor.ownerDocument;
        editor.focus();
        if (doc.activeElement !== editor) return false;
        const range = doc.createRange();
        range.selectNodeContents(editor);
        const selection = doc.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        return doc.execCommand("insertText", false, value);
    }

    function appendFacebookCaption(editor, value) {
        const doc = editor.ownerDocument;
        editor.focus();
        if (doc.activeElement !== editor) return false;
        const walker = doc.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
        let last;
        while (walker.nextNode()) last = walker.currentNode;
        // Selecting a native suggestion can leave its own trailing space.
        if (value.startsWith(" ") && /[^\S\r\n]$/.test(last?.textContent || "")) value = value.slice(1);
        const range = doc.createRange();
        const lastTopic = last?.parentElement.closest(facebookTopicNode);
        if (lastTopic) range.setStartAfter(lastTopic);
        else if (last) range.setStart(last, last.length);
        else range.selectNodeContents(editor);
        range.collapse(false);
        const selection = doc.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        return doc.execCommand("insertText", false, value);
    }

    function facebookTopics(editor, plan, flow, text) {
        const compare = comparableFacebookCaption;
        const actual = compare(text);
        const native = new Set(all(editor, facebookTopicNode).map(node => normalize(node.textContent).toLowerCase()));
        const index = flow.index ||= 0;
        const step = plan.steps[index];
        const previous = index ? plan.steps[index - 1].expected : plan.lead;
        if (!step) {
            if (actual === compare(plan.body)) {
                if (editor.ownerDocument.activeElement === editor) editor.blur();
                return facebookTopicReceipt(editor, plan);
            }
            if (actual !== compare(previous)) return "facebook-topics-copy-changed";
            if (flow.tailWritten) return "wait";
            flow.tailWritten = appendFacebookCaption(editor, plan.tail);
            return "wait";
        }
        if (!flow.pending) {
            if (index === 0 && actual === compare(plan.initial)) {
                flow.pending = {deadline: Date.now() + 5000, expected: step.expected};
                return "wait";
            }
            if (actual !== compare(previous)) return "facebook-topics-copy-changed";
            // Query the native picker with one lowercase tag at the end of the caption.
            // A selection can use the platform's canonical capitalization.
            if (!appendFacebookCaption(editor, step.input)) return "wait";
            flow.pending = {deadline: Date.now() + 5000, expected: step.expected};
            return "wait";
        }
        const pending = flow.pending;
        if (actual === compare(step.expected) && (native.has(step.tag) || pending.restoring)) {
            flow.index++;
            delete flow.pending;
            return "wait";
        }
        if (actual !== compare(pending.expected)) {
            const stillUpdating = [previous, pending.before, step.expected].some(value => actual === compare(value));
            return stillUpdating && Date.now() < pending.deadline ? "wait" : "facebook-topics-copy-changed";
        }
        if (Date.now() >= pending.deadline) {
            if (index === 0 && step.tag.length >= 5) {
                // The picker only shows a short list. A lowercase prefix can expose
                // an exact tag missing from the full query's first set of results.
                const queries = [step.tag.slice(0, -1), step.tag.slice(0, -2), step.tag];
                const attempt = pending.attempt ?? 0;
                const restoring = attempt >= queries.length;
                const query = restoring ? step.tag : queries[attempt];
                const expected = step.expected.slice(0, -step.tag.length) + query;
                if (replaceFacebookCaption(editor, expected)) {
                    flow.pending = {expected, before: pending.expected, attempt: attempt + 1, restoring,
                        deadline: Date.now() + 3500};
                    return "wait";
                }
            }
            flow.index++;
            delete flow.pending;
            return "wait";
        }
        const doc = editor.ownerDocument;
        if (pending.clicked || doc.activeElement !== editor) return "wait";
        const options = all(doc, 'ul[role="listbox"] li[role="option"]').filter(visible);
        const exact = unique(options.filter(option =>
            all(option, "div, span").some(label => normalize(label.textContent).toLowerCase() === step.tag)));
        const control = exact && unique(all(exact, 'div[role="none"][tabindex="-1"], button, [role="button"]')
            .filter(node => visible(node) && enabled(node)));
        if (control) {
            pending.clicked = true;
            control.click();
        }
        return "wait";
    }
    function advanceControls() {
        const reel = facebookComposer(["create reel", "edit reel"]);
        const root = platform === "facebook" ? reel?.root :
            unique(all(document, '[role="dialog"]').filter(visible));
        if (!root) return null;
        const control = button(root, ["next", "下一步"]);
        if (!control) return null;
        if (reel) {
            const uploadBusy = all(root, 'button, [role="button"]').some(node => visible(node) &&
                normalize(node.getAttribute("aria-label") || node.innerText).toLowerCase() === "uploading video");
            if (uploadBusy || !facebookPreviewReady()) return null;
        }
        return {control, heading: reel?.heading || normalize(root.querySelector('h1,h2,[role="heading"]')?.innerText)};
    }
    function advance(state) {
        if (!["instagram", "facebook"].includes(platform)) return false;
        const intake = instagramIntake();
        if (intake && normalize(intake.innerText).toLowerCase() === "ok") return click(state, intake);
        const current = advanceControls();
        if (!current) return false;
        const {control, heading} = current;
        if (state.lastControl === control && heading && heading !== state.lastHeading) state.lastControl = null;
        if (!click(state, control)) return false;
        state.lastHeading = heading;
        return true;
    }
    function manualPost() {
        if (platform === "instagram") {
            return unique(all(document, '[role="dialog"]').filter(visible)
                .map(dialog => button(dialog, ["share"])).filter(Boolean));
        }
        const reel = facebookComposer(["reel settings"]);
        if (reel) return button(reel.root, ["post"]);
        return null;
    }
    function instagramReviewReady() {
        if (platform !== "instagram") return false;
        const share = manualPost();
        const dialog = share?.closest('[role="dialog"]');
        return Boolean(dialog && all(dialog, "video").some(video =>
            visible(video) && video.readyState >= 2 && Number.isFinite(video.duration) && video.duration > 0));
    }
    function tiktokCoverDialog() {
        if (platform !== "tiktok") return null;
        return unique(all(document, '[role="dialog"]').filter(node =>
            visible(node) && node.querySelector(".CoverEditor__mainPanel")));
    }
    function tiktokUploadReady() {
        return platform === "tiktok" && all(document, '.info-status.success, [data-e2e="upload-status"]').some(node =>
            visible(node) && /^(?:uploaded\b|已上传)/i.test(normalize(node.innerText)));
    }
    function tiktokCoverImage() {
        if (platform !== "tiktok") return "";
        const preview = unique(all(document, ".cover-container img.cover-image").filter(img =>
            visible(img) && img.complete && img.naturalWidth > 0));
        return preview?.currentSrc || preview?.src || "";
    }
    function coverInput() {
        if (platform === "tiktok") {
            const dialog = tiktokCoverDialog();
            return dialog && unique(all(dialog, '.ImageUpload__uploadArea input[type="file"]').filter(node =>
                enabled(node) && /image\//i.test(node.accept)));
        }
        if (configuration.coverInput) {
            const entry = unique(all(document, configuration.coverInput).filter(enabled));
            if (entry) return entry;
        }
        const thumbnailEditor = facebookComposer(["edit thumbnail"]);
        const dialogs = thumbnailEditor ? [thumbnailEditor.root] :
            all(document, configuration.coverDialog).filter(visible);
        const inputs = new Set(dialogs.flatMap(dialog => all(dialog, 'input[type="file"]')
            .filter(node => enabled(node) && /image|\.(?:png|jpe?g|webp)/i.test(node.accept) && !/video/i.test(node.accept))));
        return unique([...inputs]);
    }
    function coverControl() {
        const reel = facebookComposer(["reel settings"]);
        if (reel && manualPost()) return button(reel.root, ["add thumbnail", "edit thumbnail", "edit"]);
        if (platform === "facebook") return null;
        if (platform === "tiktok") {
            // The editor accepts a custom image as soon as the upload is confirmed,
            // even while the generated video frame still shows "Loading...".
            if (!tiktokUploadReady() || tiktokCoverDialog()) return null;
            return button(document, ["edit cover"], ".cover-container .edit-container");
        }
        const known = unique(all(document, configuration.coverEntry).filter(node => visible(node) && enabled(node)));
        if (known) return known;
        if (platform === "youtube" || platform === "instagram") return null;
        return button(document, ["edit cover", "edit thumbnail", "change cover", "add cover", "add thumbnail", "upload thumbnail", "编辑封面", "更换封面", "添加封面"],
            'button, [role="button"], [class*="edit-cover" i]');
    }
    function coverPreview() {
        if (platform === "tiktok") {
            const dialog = tiktokCoverDialog();
            const preview = dialog && unique(all(dialog, 'img.ImageUpload__preview').filter(node =>
                visible(node) && node.complete && node.naturalWidth > 0));
            return preview?.currentSrc || preview?.src || "";
        }
        if (platform === "youtube") return youtubeCoverImages().map(img => img.currentSrc || img.src).join("|");
        const dialog = all(document, configuration.coverDialog).filter(visible);
        if (platform === "instagram") {
            // The Edit panel renders the selected image as a background rather than an img element.
            const backgrounds = dialog.flatMap(node => all(node, '[style*="background-image"]')).filter(visible)
                .map(node => node.style.backgroundImage.match(/^url\(["']?((?:blob:|data:image\/)[^"')]+)["']?\)$/i)?.[1])
                .filter(Boolean);
            const images = all(document, configuration.coverPreview).filter(img => visible(img) && img.complete)
                .map(img => img.currentSrc || img.src).filter(src => /^(?:blob:|data:image\/)/i.test(src));
            return [...new Set([...backgrounds, ...images])].join("|");
        }
        if (platform === "facebook" && facebookComposer(["edit thumbnail"])) {
            return unique(all(document, 'img[alt="Custom uploaded thumbnail image preview"]').filter(visible))?.src || "";
        }
        const nodes = new Set([...all(document, configuration.coverPreview), ...dialog.flatMap(node => all(node, 'img[src^="blob:"], img[src^="data:"]'))]);
        return [...nodes].filter(visible).map(node => node.currentSrc || node.src).filter(Boolean).join("|");
    }
    function youtubeCoverImages() {
        return all(document, configuration.coverPreview).filter(img =>
            visible(img) && img.complete && img.naturalWidth > 0 &&
            /^(?:blob:|data:image\/)/i.test(img.currentSrc || img.src));
    }
    async function coverMatches(file, preview) {
        if (!file || !preview) return false;
        let reference;
        const previews = [];
        try {
            const expectedBytes = new Uint8Array(await file.arrayBuffer());
            for (const src of preview.split("|")) {
                try {
                    const blob = await (await fetch(src)).blob();
                    const actual = new Uint8Array(await blob.arrayBuffer());
                    if (actual.length === expectedBytes.length && actual.every((byte, index) => byte === expectedBytes[index])) return true;
                    previews.push(await createImageBitmap(blob));
                } catch (_) {
                    // A preview can change or be removed during processing.
                }
            }
            if (!previews.length) return false;
            reference = await createImageBitmap(file);
            // Allow resize and JPEG compression while rejecting generated video frames.
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 32;
            const context = canvas.getContext("2d", {willReadFrequently: true});
            const pixels = image => {
                context.clearRect(0, 0, 32, 32);
                context.drawImage(image, 0, 0, 32, 32);
                return context.getImageData(0, 0, 32, 32).data;
            };
            const ratio = reference.width / reference.height;
            const expected = pixels(reference);
            return previews.some(image => {
                if (Math.abs(image.width / image.height / ratio - 1) > 0.03) return false;
                const actual = pixels(image);
                const error = actual.reduce((total, value, index) => total + Math.abs(value - expected[index]), 0);
                return error / actual.length < 4;
            });
        } catch (_) {
            return false;
        } finally {
            reference?.close();
            previews.forEach(image => image.close());
        }
    }
    function coverConfirm() {
        // Saving the image is only allowed in an identifiable cover dialog, never in a post dialog.
        if (platform === "instagram" || platform === "youtube") return null;
        if (platform === "tiktok") {
            const dialog = tiktokCoverDialog();
            return dialog && button(dialog, ["save"], "button.header-button");
        }
        const thumbnailEditor = facebookComposer(["edit thumbnail"]);
        if (thumbnailEditor) return button(thumbnailEditor.root, ["save"]);
        const dialogs = all(document, configuration.coverDialog).filter(node => visible(node) &&
            /cover|thumbnail|封面/i.test(node.querySelector('h1,h2,h3,[role="heading"]')?.innerText || node.getAttribute("aria-label") || ""));
        const dialog = unique(dialogs);
        return dialog && button(dialog, ["save", "apply", "done", "confirm", "保存", "应用", "完成", "确认"]);
    }

    return {configuration, openComposer, advance, advanceControls, manualPost, youtubeVisibility, facebookComposer, facebookPreviewReady, facebookDropTarget, facebookCaptionPlan, comparableFacebookCaption, facebookTopics, facebookTopicReceipt, instagramReviewReady, instagramIntake, dropInstagramVideo,
        coverInput, coverControl, coverPreview, coverConfirm, coverMatches, tiktokCoverDialog, tiktokCoverImage, tiktokUploadReady};
}

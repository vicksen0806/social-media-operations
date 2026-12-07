// Stream local video bytes into the dedicated composer in the selected Safari profile.
ObjC.import("Foundation");

function readText(path) {
    const value = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null);
    if (!value || value.isNil()) throw Error("无法读取本地视频分发资料。");
    return ObjC.unwrap(value);
}

let stage = "读取视频分发资料";

function isMissingReference(error) {
    const code = Number(error.errorNumber ?? error.number);
    return code === -1719 || code === -1728 || /\(-17(?:19|28)\)/.test(String(error.message));
}

function ifPresent(action) {
    try { return action(); }
    catch (error) { if (!isMissingReference(error)) throw error; }
}

function run(args) {
    stage = "读取视频分发资料";
    try { return prepare(args); }
    catch (error) {
        const detail = isMissingReference(error)
            ? "Safari 投稿窗口或标签页暂时不可用。请在 Safari 核对草稿后重试。"
            : (error.message || String(error)) + (error.errorNumber ? "（" + error.errorNumber + "）" : "");
        return "填稿提示：" + stage + " · " + detail;
    }
}

function prepare([payloadPath, editorPath, token, profile, opened, stopFile, foregroundPath]) {
    const stopRequested = () => Boolean(stopFile && $.NSFileManager.defaultManager.fileExistsAtPath(stopFile));
    function showStage(label) {
        if (stage === label) return;
        stage = label;
        try {
            if (stopFile) $(label).writeToFileAtomicallyEncodingError(stopFile + ".progress", true, $.NSUTF8StringEncoding, null);
        } catch (_) {}
    }
    if (stopRequested()) return "STOPPED";
    const draft = JSON.parse(readText(payloadPath));
    const targets = {
        x: "https://x.com/compose/post",
        xiaohongshu: "https://creator.xiaohongshu.com/publish/publish?target=video",
        douyin: "https://creator.douyin.com/creator-micro/content/upload",
        bilibili: "https://member.bilibili.com/platform/upload?page_from=creative_home_top_upload"
    };
    if (!Object.keys(targets).includes(draft.platform) || !/^[a-f0-9]{64}$/.test(token) ||
        !["First Account", "Second Account"].includes(profile) || !Number.isSafeInteger(draft.size) ||
        draft.size <= 0 || !draft.body?.trim()) throw Error("视频分发资料不完整。");

    const base = targets[draft.platform];
    const marker = "#studio-video-" + token;
    // A fragment on Bilibili's entry redirects to the Creator Center homepage.
    const url = draft.platform === "bilibili" ? base + "&studio_video_draft=" + token : base + marker;
    const script = readText(editorPath);
    const safari = Application("com.apple.Safari");
    const foreground = foregroundPath && $.NSFileHandle.fileHandleForUpdatingAtPath(foregroundPath);
    if (foregroundPath) {
        if (!foreground || foreground.isNil()) throw Error("无法协调 Safari 投稿窗口，请重试分发。");
        // Darwin advisory lock: the OS releases it if osascript exits or is cancelled.
        ObjC.bindFunction("flock", ["int", ["int", "int"]]);
    }
    const belongs = win => ifPresent(() => win.name().startsWith(profile + " — "));
    const profileWindows = () => (ifPresent(() => safari.windows.id()) || [])
        .map(id => safari.windows.byId(id)).filter(belongs);
    showStage("查找 Safari 账号窗口");
    if (!foreground) safari.activate();
    function waitFor(find, timeout, interval = 0.2) {
        const deadline = Date.now() + timeout;
        while (!stopRequested()) {
            const found = find();
            if (found || Date.now() >= deadline) return found;
            delay(interval);
        }
    }
    const windows = waitFor(() => {
        const matches = profileWindows();
        return matches.length ? matches : undefined;
    }, opened === "opened" ? 8000 : 1000);
    if (stopRequested()) return "STOPPED";
    if (!windows) return "PROFILE_WINDOW_MISSING";

    const onComposer = address => {
        const path = address.split(/[?#]/)[0].replace(/\/$/, "");
        if (draft.platform === "bilibili") return path === "https://member.bilibili.com/platform/upload/video/frame";
        return path === base.split("?")[0] || (draft.platform === "douyin" &&
            path === "https://creator.douyin.com/creator-micro/content/post/video");
    };

    const {videoPath, covers = [], ...metadata} = draft;
    // Larger messages reduce Apple Event round trips while Blob parts keep assembly bounded.
    const videoChunkBytes = 6 * 1024 * 1024;
    const coverChunkLength = 512 * 1024;
    metadata.covers = covers.map(({bytes, ...cover}) => {
        cover.size = bytes.length / 4 * 3 - (bytes.endsWith("==") ? 2 : bytes.endsWith("=") ? 1 : 0);
        return cover;
    });
    const stateKey = "__studioVideoDraft";
    const config = JSON.stringify({draft: metadata, token, marker, stateKey, base});
    function step(win, tab, mode, chunk = "") {
        // The receiver is installed only in this tab, for this draft, until upload starts.
        // Avoid retransmitting and evaluating all of the editor code for every video chunk.
        if (mode !== "chunk" && (!belongs(win) || !onComposer(tab.url() || ""))) return;
        // The chunk uses the Base64 alphabet. Only the smaller draft data needs JSON encoding.
        const code = mode === "chunk" ? "(()=>{try { const transfer=window.__studioVideoDraft;" +
            "return transfer?.token===" + JSON.stringify(token) + " && transfer.receive ? transfer.receive('" +
            chunk + "') : 'ERROR 投稿页已刷新，请重试。';" +
            "} catch(e) { return 'ERROR ' + e.message; }})()" :
            "(()=>{ try { const {draft,token,marker,stateKey,base}=" + config +
            ",mode=" + JSON.stringify(mode) + ",chunk=" + JSON.stringify(chunk) +
            ";return (" + script + "\n); } catch (e) { return 'ERROR ' + e.message; } })()";
        const result = safari.doJavaScript(code, {in: tab});
        if (typeof result === "string" && result.startsWith("ERROR ")) throw Error(result.slice(6));
        return result;
    }

    function findDraft(window) {
        if (!window || !ifPresent(() => window.name().startsWith(profile + " — "))) return;
        const exact = ifPresent(() => window.tabs.whose({url})())?.[0];
        if (exact) return exact;
        return (ifPresent(() => window.tabs()) || []).find(item => ifPresent(() =>
            onComposer(item.url() || "") && step(window, item, "probe") === "owned"
        ));
    }

    showStage("定位 Safari 投稿标签页");
    let win = windows[0], tab;
    for (const candidate of windows) {
        const match = findDraft(candidate);
        if (match) { win = candidate; tab = match; break; }
    }
    let canClose = !tab;
    if (stopRequested()) return "STOPPED";
    if (!tab) {
        if (!belongs(win)) return "PROFILE_WINDOW_MISSING";
        showStage("打开 Safari 投稿页");
        // Safari may acknowledge creation before the tab list reflects it.
        // Resolve the new tab by its draft marker, never by its position.
        ifPresent(() => win.tabs.push(safari.Tab({url})));
        tab = waitFor(() => findDraft(win), 8000, 0.12);
        if (!tab && stopRequested()) return "STOP_UNCONFIRMED";
        if (!tab) throw Error("找不到新打开的投稿标签页，请在 " + profile + " 检查平台登录和投稿页。");
    }
    function poll(mode) {
        const result = ifPresent(() => step(win, tab, mode));
        if (result !== undefined) return result;

        // A redirect can briefly invalidate the tab reference. Reacquire only
        // this draft in this account window, and never resend video bytes here.
        const found = waitFor(() => findDraft(win), 8000);
        checkStop();
        if (!found) throw Error("Safari 投稿标签页已关闭、移走或离开投稿页，请核对草稿后重试。");
        tab = found;
        return "wait";
    }

    function checkStop() {
        if (stopRequested()) throw Error("停止上传");
    }

    function withForeground(action, opening = false) {
        const fd = foreground ? foreground.fileDescriptor : -1;
        if (foreground && $.flock(fd, 2 | 4) !== 0) {
            if (!opening) showStage("等待 Safari 填稿");
            return "foreground-busy";
        }
        try {
            checkStop();
            // During batch startup, give the first located composer the foreground once.
            // The other upload lanes stay in the background until they need to fill fields.
            if (opening && foreground && Number(foreground.readDataOfLength(1).length)) return;
            if (!ifPresent(() => {
                const address = tab.url() || "";
                if (!belongs(win) || (!onComposer(address) && !(opening && address === url))) return false;
                if (!safari.frontmost()) safari.activate();
                win.currentTab = tab;
                win.index = 1;
                return true;
            })) {
                if (opening) return;
                throw Error("Safari 投稿标签页已关闭或切换，请核对草稿后重试。");
            }
            if (opening && foreground) foreground.truncateFileAtOffset(1);
            return action();
        } finally {
            if (foreground) $.flock(fd, 8);
        }
    }

    let requestedHover = false;
    try {
        return uploadDraft();
    } catch (error) {
        if (!stopRequested()) throw error;
        const ownedTab = canClose && findDraft(win);
        if (ownedTab && ifPresent(() => { ownedTab.close(); return true; })) return "STOPPED";
        return "STOP_UNCONFIRMED";
    }

    function uploadDraft() {
        withForeground(() => {}, true);
        showStage("等待视频投稿页");
        let status;
        const readyDeadline = Date.now() + 45000;
        while (Date.now() < readyDeadline) {
            checkStop();
            const address = ifPresent(() => tab.url()) || "";
            if (/\/(?:login|i\/flow\/login|account\/access)(?:[/?#]|$)|^https:\/\/passport\./.test(address)) {
                throw Error("请先在 " + profile + " 登录平台，再点分发。");
            }
            status = poll("begin");
            if (status === "transfer") canClose = true;
            if (["transfer", "submitted", "ready"].includes(status)) break;
            delay(0.12);
        }
        if (status === "ready") return "READY";
        if (status === "transfer") {
            showStage("传送视频到 Safari 0%");
            const file = $.NSFileHandle.fileHandleForReadingAtPath(videoPath);
            if (!file || file.isNil()) throw Error("无法读取原视频，请重新选择。");
            try {
                let remaining = draft.size;
                while (remaining > 0) {
                    checkStop();
                    const data = file.readDataOfLength(Math.min(remaining, videoChunkBytes));
                    const length = Number(data.length);
                    if (!length || step(win, tab, "chunk", ObjC.unwrap(data.base64EncodedStringWithOptions(0))) !== "received") {
                        throw Error("视频传输中断，请确认文件未移动或修改后再试。");
                    }
                    remaining -= length;
                    const percent = Math.floor((draft.size - remaining) / draft.size * 10) * 10;
                    if (percent > 0 && remaining > 0) showStage("传送视频到 Safari " + percent + "%");
                }
                checkStop();
                showStage("交给平台上传视频");
                if (Number(file.readDataOfLength(1).length)) throw Error("原视频大小有变化，请重新选择。");
                let submitted = ifPresent(() => step(win, tab, "upload"));
                if (submitted === undefined) {
                    // Douyin can navigate while Safari is returning the upload response.
                    // Check the page's saved state without dispatching another upload.
                    submitted = waitFor(() => {
                        const status = poll("submission");
                        return status === "wait" ? undefined : status;
                    }, 8000);
                }
                if (submitted !== "submitted") throw Error("视频未传到投稿页，请核对 Safari 中的草稿。");
            } catch (error) {
                if (!stopRequested()) {
                    try { step(win, tab, "discard"); } catch (_) {}
                }
                throw error;
            } finally {
                file.closeFile;
            }
        } else if (status !== "submitted") {
            throw Error("找不到视频上传控件，请检查 " + profile + " 的登录状态和投稿页。");
        }

        showStage("核对上传和配文");
        const deadline = Date.now() + 900000;
        const earlyTasks = draft.platform === "x" ? [] : [
            ...(draft.topics?.length ? [["topics-available", addTopics]] : []),
            ...(draft.platform === "bilibili" ? [["category-available", setBilibiliCategory]] : []),
            ...(covers.length ? [["cover-available", uploadCovers]] : [])
        ];
        while (Date.now() < deadline) {
            checkStop();
            let result = poll("verify-passive");
            if (result === "needs-edit") result = withForeground(() => {
                showStage("填写标题和正文");
                return poll("verify");
            });
            const douyinReview = draft.platform === "douyin" &&
                ["review-title", "review-body", "review-both"].includes(result);
            if (result === "ready" || douyinReview) {
                canClose = false;
                const finished = withForeground(() => {
                    if (covers.length) uploadCovers();
                    if (draft.platform === "bilibili") setBilibiliCategory();
                    if (draft.topics?.length && (result === "ready" || result === "review-title")) addTopics();
                    return result.toUpperCase().replace("-", "_");
                });
                if (finished !== "foreground-busy") return finished;
            }
            if (result === "not-accepted") {
                throw Error("B 站没有接收视频。请重试分发，或在投稿页手动选择视频。");
            }
            if (result === "editable") {
                // The site's upload keeps running while these native editing controls are used.
                // Use one control at a time because dialogs and topic searches both move focus.
                const next = earlyTasks.findIndex(([probe]) => poll(probe) === "available");
                if (next >= 0) {
                    try {
                        if (withForeground(() => {
                            const [[, edit]] = earlyTasks.splice(next, 1);
                            edit(true);
                            showStage("等待视频上传完成");
                        }) !== "foreground-busy") continue;
                    } catch (error) {
                        checkStop();
                        // Some controls are rendered before they accept edits. Recheck after upload.
                        earlyTasks.length = 0;
                        showStage("等待视频上传完成后继续填稿");
                    }
                }
            }
            delay(draft.platform === "x" ? 1 : 0.5);
        }
        throw Error("平台尚未确认视频和配文，请在 Safari 检查上传进度和稿件。");
    }

    function setBilibiliCategory() {
        showStage("设置 B 站分区");
        const confirmed = waitFor(() => poll("bilibili-category") === "category-ready", 12000);
        checkStop();
        if (!confirmed) throw Error("草稿已带入，请在 Safari 检查「分区」是否为「知识」。");
    }

    function addTopics() {
        showStage("关联平台话题");
        const deadline = Date.now() + Math.min(draft.topics.length * 16000 + 5000, 240000);
        while (Date.now() < deadline) {
            checkStop();
            const result = poll("topics");
            if (result === "topics-ready") return;
            if (typeof result === "string" && result.startsWith("topics-missing ")) {
                const {missing, createOnly} = JSON.parse(result.slice(15));
                const format = names => names.map(name => "#" + name).join("、");
                const unresolved = missing.filter(name => !createOnly.includes(name));
                const details = [
                    createOnly.length ? "平台仅提供新建话题：" + format(createOnly) : "",
                    unresolved.length ? "平台未确认同名话题：" + format(unresolved) : ""
                ].filter(Boolean);
                throw Error("草稿已带入。" + details.join("；"));
            }
            delay(0.25);
        }
        throw Error("草稿已带入，请在 Safari 核对尚未关联的话题。");
    }

    function hoverCover(value) {
        if (requestedHover || draft.platform !== "xiaohongshu") return;
        requestedHover = true;
        const point = JSON.parse(value.slice(6));
        try {
            ObjC.import("CoreGraphics");
            if ($.CGPreflightPostEventAccess() &&
                safari.frontmost() && win.currentTab().url() === tab.url() &&
                Number.isFinite(point.x) && Number.isFinite(point.y)) {
                const near = $.CGEventCreateMouseEvent(null, 5, $.CGPointMake(point.x - 80, point.y), 0);
                const hover = $.CGEventCreateMouseEvent(null, 5, $.CGPointMake(point.x, point.y), 0);
                $.CGEventPost(0, near);
                delay(0.15);
                $.CGEventPost(0, hover);
            }
        } catch (_) {}
        showStage("打开小红书封面：可在 Safari 点击「编辑封面」");
    }

    function waitForCover(mode, acceptable, timeout = 25000) {
        const result = waitFor(() => {
            const value = poll(mode);
            if (mode === "cover-begin" && typeof value === "string" && value.startsWith("hover ")) hoverCover(value);
            if (value === "cover-input-missing" && stage !== "查找封面上传控件") showStage("查找封面上传控件");
            if (value === "cover-preview-missing" && stage !== "等待封面预览") showStage("等待封面预览");
            if (typeof value === "string" && value.startsWith("cover-select ")) {
                const label = "切换到 B 站 " + value.slice(13) + " 编辑画布";
                if (stage !== label) showStage(label);
            }
            if (value === "bili-entry-missing" && stage !== "定位 B 站封面缩略图") showStage("定位 B 站封面缩略图");
            if (value === "bili-entry-opening" && stage !== "打开 B 站封面编辑器") showStage("打开 B 站封面编辑器");
            return acceptable.includes(value) ? value : undefined;
        }, timeout);
        checkStop();
        if (!result && stage.startsWith("切换到 B 站")) {
            throw Error("请在 Safari 点击对应比例的封面画布，再重试。已上传的封面仍在当前编辑器。");
        }
        if (!result) throw Error(mode === "cover-begin" && draft.platform === "xiaohongshu"
            ? "视频和配文已填入。请在 Safari 悬停封面并点击「编辑封面」，然后重试小红书。"
            : "请在 Safari 核对封面编辑器，并手动补齐未确认的封面。");
        return result;
    }

    function uploadCovers(early = false) {
        requestedHover = false;
        const slots = covers.flatMap((_, index) => ["transfer " + index, "check " + index]);
        for (let attempt = 0; attempt <= covers.length; attempt++) {
            showStage("打开封面编辑器");
            const status = waitForCover("cover-begin", ["confirmed", "finish", ...slots], early ? 6000 : 25000);
            if (status === "confirmed") return;
            if (status === "finish") break;
            const [action, index] = status.split(" ");
            const cover = covers[Number(index)];
            showStage("上传 " + cover.ratio + " 封面");
            if (action === "transfer") {
                for (let offset = 0; offset < cover.bytes.length; offset += coverChunkLength) {
                    checkStop();
                    if (step(win, tab, "cover-chunk", cover.bytes.slice(offset, offset + coverChunkLength)) !== "received") {
                        throw Error("封面传输中断，请在 Safari 核对草稿。");
                    }
                }
                checkStop();
                if (step(win, tab, "cover-upload") !== "submitted") throw Error("网页未接收封面。");
            }
            waitForCover("cover-check", ["accepted"], 35000);
        }
        showStage("核对封面");
        waitForCover("cover-finish", ["confirmed"]);
    }
}

// Stream local video bytes into the dedicated composer in the selected Safari profile.
ObjC.import("Foundation");

function readText(path) {
    const value = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null);
    if (!value || value.isNil()) throw Error("无法读取本地视频分发资料。");
    return ObjC.unwrap(value);
}

let stage = "读取视频分发资料";
let topicNotes = [];
let topicSkips = [];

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
    topicNotes = [];
    topicSkips = [];
    let result;
    try { result = prepare(args); }
    catch (error) {
        const detail = isMissingReference(error)
            ? "Safari 投稿窗口或标签页暂时不可用。请在 Safari 核对草稿后重试。"
            : (error.message || String(error)) + (error.errorNumber ? "（" + error.errorNumber + "）" : "");
        result = "填稿提示：" + stage + " · " + detail;
    }
    if (result === "STOPPED" || result === "STOP_UNCONFIRMED") return result;
    return [result, ...topicNotes.map(note => "TOPIC " + note),
        ...topicSkips.map(note => "TOPIC 已跳过 " + note)].join("\n");
}

function prepare([payloadPath, editorPath, token, profile, opened, stopFile, foregroundPath, presentation, topicKeyHelper, recovery]) {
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
        bilibili: "https://member.bilibili.com/platform/upload?page_from=creative_home_top_upload",
        tiktok: "https://www.tiktok.com/tiktokstudio/upload?lang=en",
        instagram: "https://www.instagram.com/",
        youtube: "https://studio.youtube.com/",
        facebook: "https://www.facebook.com/reels/create/"
    };
    if (!Object.keys(targets).includes(draft.platform) || !/^[a-f0-9]{64}$/.test(token) ||
        !["First Account", "Second Account"].includes(profile) || !Number.isSafeInteger(draft.size) ||
        draft.size <= 0 || !draft.body?.trim()) throw Error("视频分发资料不完整。");

    const base = targets[draft.platform];
    const marker = "#studio-video-" + token;
    const youtube = draft.platform === "youtube";
    const facebook = draft.platform === "facebook";
    const finishYouTube = youtube && draft.youtubePass === "finish";
    const foregroundIntake = ["xiaohongshu", "bilibili"].includes(draft.platform);
    const captionPicker = ["x", "tiktok", "instagram", "youtube", "facebook"].includes(draft.platform);
    // YouTube turns the fragment into a route, while Facebook drops it when creating a reel editor.
    const claimAfterNavigation = youtube || facebook;
    const url = claimAfterNavigation ? "about:blank" + marker :
        draft.platform === "bilibili" ? base + "&studio_video_draft=" + token : base + marker;
    const script = readText(editorPath);
    const matchingSource = readText(editorPath.replace(/video-fill\.js$/, "topic-matching.js"));
    const captionSource = readText(editorPath.replace(/video-fill\.js$/, "caption-topics.js"));
    const needAI = draft.platform === "xiaohongshu" && draft.declareAI === true;
    const declarationSource = needAI ? readText(editorPath.replace(/video-fill\.js$/, "xhs-declaration.js")) : "null";
    const scheduleSource = draft.schedule ? readText(editorPath.replace(/video-fill\.js$/, "native-schedule.js")) : "null";
    const overseas = ["tiktok", "instagram", "youtube", "facebook"].includes(draft.platform);
    // A sibling may be searching a long hashtag. Queue time is separate from the upload/cover timeout.
    const foregroundQueueTimeout = 900000;
    const topicWorkTime = (draft.topics || []).reduce((time, name) =>
        time + 20000 + Array.from(name).length * (captionPicker ? 3500 : 6000), 5000);
    const overseasSource = overseas ? readText(editorPath.replace(/video-fill\.js$/, "overseas-video-fill.js")) : "null";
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
    const receiptOnly = recovery === "receipt-only";
    if (!windows && (receiptOnly || finishYouTube)) throw Error("原 Safari 账号窗口不可用，未重新上传。");
    if (!windows) return "PROFILE_WINDOW_MISSING";

    const onComposer = address => {
        const path = address.split(/[?#]/)[0].replace(/\/$/, "");
        if (draft.platform === "bilibili") return path === "https://member.bilibili.com/platform/upload/video/frame";
        if (youtube) {
            return /^https:\/\/studio\.youtube\.com(?:\/channel\/[A-Za-z0-9_-]+(?:\/(?:videos|content))?)?$/.test(path);
        }
        if (facebook) {
            return /^https:\/\/www\.facebook\.com\/(?:reels\/create|reel\/\d+)$/.test(path);
        }
        return path === base.split("?")[0].replace(/\/$/, "") || (draft.platform === "douyin" &&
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
    // A timeout means the reply was lost, not that Safari cancelled the command.
    // Retry only observations. For edits, recover the exact reply from this draft.
    const retryableReads = new Set(["verify-passive", "cover-available", "tiktok-cover-step",
        "instagram-cover-step", "instagram-review-ready", "youtube-cover-step", "youtube-review-resume", "youtube-prepared",
        "manual-post-ready", "native-topic-receipt", "saved-cover-receipt", "reel-review-status", "copy-diagnostics", "topic-notes", "caption-topic-skips",
        "submission", "schedule-status", "schedule-diagnostics", "facebook-upload-started",
        "domestic-upload-started", "instagram-upload-started", "instagram-handoff-ready", "facebook-handoff-ready", "bilibili-tags-receipt"]);
    const trackedEdits = new Set(["declare-ai", "verify", "youtube-prepare", "advance-composer", "instagram-retry-intake",
        "upload", "cover-upload", "cover-check", "cover-finish", "caption-topics", "topics", "bilibili-tags"]);
    const runId = token + "." + Date.now() + "." + Math.random();
    let invocation = 0, foregroundHeld = false;
    const timedOut = error => Number(error.errorNumber ?? error.number) === -1712 ||
        /AppleEvent timed out|\(-1712\)/i.test(error.message || "");
    function step(win, tab, mode, chunk = "") {
        // The receiver is installed only in this tab, for this draft, until upload starts.
        // Avoid retransmitting and evaluating all of the editor code for every video chunk.
        if (mode !== "chunk" && (!belongs(win) || !onComposer(tab.url() || ""))) return;
        // The chunk uses the Base64 alphabet. Only the smaller draft data needs JSON encoding.
        const code = mode === "chunk" ? "(()=>{try { const transfer=window.__studioVideoDraft;" +
            "return transfer?.token===" + JSON.stringify(token) + " && transfer.receive ? transfer.receive('" +
            chunk + "') : 'transfer-lost';" +
            "} catch(e) { return 'ERROR ' + e.message; }})()" :
            "(()=>{ try { const {draft,token,marker,stateKey,base}=" + config +
            ",mode=" + JSON.stringify(mode) + ",chunk=" + JSON.stringify(chunk) +
            ";const xhsDeclaration=(" + (mode === "declare-ai" ? declarationSource : "null") + ")" +
            ";const overseasControls=(" + overseasSource + ");const nativeSchedule=(" +
            (mode === "schedule" || mode === "schedule-available" ? scheduleSource : "null") +
            ");" + matchingSource + "\n" + captionSource + "\nreturn (" + script + "\n); } catch (e) { return 'ERROR ' + e.message; } })()";
        const id = trackedEdits.has(mode) ? JSON.stringify(runId + "." + ++invocation) : null;
        const request = id ? "(()=>{const result=" + code + ";if(sessionStorage.getItem(" +
            JSON.stringify(stateKey + "." + token) + "))window.__studioVideoReply={id:" + id +
            ",result};return result})()" : code;
        let result;
        try { result = safari.doJavaScript(request, {in: tab}); }
        catch (error) {
            if (!timedOut(error) || (!id && !retryableReads.has(mode))) throw error;
            checkStop();
            const recover = () => {
                checkStop();
                if (!belongs(win) || !onComposer(tab.url() || "") ||
                    win.currentTab().index() !== tab.index() || step(win, tab, "probe") !== "owned") {
                    throw Error("Safari 投稿页已切换，已停止回读。");
                }
                if (!id) return {value: safari.doJavaScript(code, {in: tab})};
                const reply = safari.doJavaScript("(()=>{const r=window.__studioVideoReply;return r?.id===" +
                    id + "?JSON.stringify(r):''})()", {in: tab});
                if (!reply) throw Error("Safari 超时且未确认上一步，已保留草稿，请核对。");
                return {value: JSON.parse(reply).result};
            };
            showStage("等待 Safari 响应并复查草稿");
            const check = foregroundHeld ? recover() : waitFor(() => {
                const response = withForeground(recover, {temporary: true});
                return response === "foreground-busy" ? undefined : response;
            }, foregroundQueueTimeout, 0.25);
            checkStop();
            if (!check) throw Error("Safari 尚未恢复响应，请核对现有草稿。");
            result = check.value;
        }
        if (typeof result === "string" && result.startsWith("ERROR ")) throw Error(result.slice(6));
        return result;
    }

    function findDraft(window, checkReusable = false) {
        if (!window || !ifPresent(() => window.name().startsWith(profile + " — "))) return;
        const exact = ifPresent(() => window.tabs.whose({url})())?.[0];
        if (exact) return exact;
        const probe = facebook && checkReusable ? "probe-reusable" : "probe";
        return (ifPresent(() => window.tabs()) || []).find(item => ifPresent(() =>
            onComposer(item.url() || "") && (!(item.url() || "").includes("#studio-video-") ||
                item.url().endsWith(marker)) && step(window, item, probe) === "owned"
        ));
    }

    showStage("定位 Safari 投稿标签页");
    let win = windows[0], tab;
    for (const candidate of windows) {
        const match = findDraft(candidate, true);
        if (match) { win = candidate; tab = match; break; }
    }
    if (receiptOnly) {
        checkStop();
        showStage("复查原投稿页回执");
        const receipt = tab && step(win, tab, "final-receipt");
        if (typeof receipt !== "string" || !receipt.startsWith("confirmed ")) {
            throw Error("未能确认原草稿的最终状态，请在 Safari 核对。未重新上传。");
        }
        const report = JSON.parse(receipt.slice(10));
        topicNotes = report.notes;
        topicSkips = report.skips;
        return report.cover ? "READY" : "REVIEW_COVER";
    }
    let canClose = !tab;
    if (stopRequested()) return "STOPPED";
    if (finishYouTube && !tab) throw Error("找不到原 YouTube 投稿页，未重新上传。");
    if (!tab) {
        if (!belongs(win)) return "PROFILE_WINDOW_MISSING";
        showStage("打开 Safari 投稿页");
        ifPresent(() => win.tabs.push(safari.Tab({url})));
        tab = waitFor(() => findDraft(win), 12000, 0.12);
        if (!tab && stopRequested()) return "STOP_UNCONFIRMED";
        if (!tab) throw Error("找不到新打开的投稿标签页，请在 " + profile + " 检查平台登录和投稿页。");
    }
    if (!finishYouTube && presentation === "foreground" && !foregroundIntake) {
        waitFor(() => withForeground(() => true, {opening: true}) === true, 12000, 0.12);
        checkStop();
    }
    if (!finishYouTube && claimAfterNavigation && ifPresent(() => tab.url()) === url) {
        // Resolve the tab by its temporary URL before navigating. Existing creator tabs are read only.
        showStage(youtube ? "打开 YouTube Studio 频道页" : "打开 Facebook Reels 投稿页");
        const candidates = (ifPresent(() => win.tabs()) || []).map(item => ({
            index: ifPresent(() => item.index()),
            address: ifPresent(() => item.url()) || ""
        })).filter(item => onComposer(item.address));
        const reservedIndex = tab.index();
        const channelPath = /^https:\/\/studio\.youtube\.com\/channel\/[A-Za-z0-9_-]+/;
        const activeChannel = (ifPresent(() => win.currentTab().url()) || "").match(channelPath)?.[0];
        const channels = [...new Set(candidates.map(item => item.address.match(channelPath)?.[0]).filter(Boolean))];
        const entry = youtube ? activeChannel || (channels.length === 1 ? channels[0] : base) : base;
        tab.url = entry;
        const openedTab = waitFor(() => ifPresent(() => {
            if (!belongs(win)) return;
            const tabs = win.tabs();
            if (candidates.some(item => !tabs.some(other =>
                other.index() === item.index && other.url() === item.address))) return;
            const pending = tabs.find(item => item.index() === reservedIndex);
            const address = pending?.url() || "";
            if (!onComposer(address)) return;
            const claimed = safari.doJavaScript(`(() => {
                if (location.href !== ${JSON.stringify(address)}) return false;
                const editor = ${youtube}
                    ? document.querySelector('ytcp-app-header, ytcp-navigation-drawer, #create-icon, #upload-button')
                    : [...document.querySelectorAll('h1,h2,[role="heading"]')].some(node =>
                        node.getClientRects().length && /^(?:create reel|创建(?:快拍|短视频|reel))$/i.test(node.innerText.trim()));
                if (!editor) return false;
                const key = ${JSON.stringify(stateKey + "." + token)};
                if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, "opened");
                return true;
            })()`, {in: pending});
            return claimed ? pending : undefined;
        }), 22000, 0.25);
        if (!openedTab && stopRequested()) return "STOP_UNCONFIRMED";
        if (!openedTab) throw Error(youtube
            ? "YouTube Studio 频道页未就绪。请在当前 Safari 账号打开频道仪表板后重试。"
            : "Facebook Reels 投稿页未就绪。请在 Safari 核对「Create reel」页面。");
        tab = openedTab;
    }
    function poll(mode, chunk = "") {
        const result = ifPresent(() => step(win, tab, mode, chunk));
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

    function withForeground(action, {opening = false, temporary = false} = {}) {
        const fd = foreground ? foreground.fileDescriptor : -1;
        if (foreground && $.flock(fd, 2 | 4) !== 0) {
            if (!opening) showStage("等待 Safari 填稿");
            return "foreground-busy";
        }
        let previous;
        try {
            checkStop();
            if (!ifPresent(() => {
                const address = tab.url() || "";
                if (!belongs(win) || (!onComposer(address) && !(opening && address === url))) return false;
                if (temporary) {
                    const selected = win.currentTab();
                    previous = {windowId: safari.windows()[0]?.id(), index: selected.index(), address: selected.url(),
                        workingIndex: tab.index()};
                }
                if (!safari.frontmost()) safari.activate();
                if (win.currentTab().index() !== tab.index()) win.currentTab = tab;
                if (win.index() !== 1) win.index = 1;
                return true;
            })) {
                if (opening) return;
                throw Error("Safari 投稿标签页已关闭或切换，请核对草稿后重试。");
            }
            foregroundHeld = true;
            return action();
        } finally {
            foregroundHeld = false;
            try {
                if (previous) ifPresent(() => {
                    if (!safari.frontmost() || win.index() !== 1 || win.currentTab().index() !== previous.workingIndex) return;
                    if (previous.index !== previous.workingIndex) {
                        const priorTab = win.tabs().find(item => item.index() === previous.index && item.url() === previous.address);
                        if (priorTab) win.currentTab = priorTab;
                    }
                    if (previous.windowId != null && previous.windowId !== win.id()) {
                        safari.windows.byId(previous.windowId).index = 1;
                    }
                });
            } finally {
                if (foreground) $.flock(fd, 8);
            }
        }
    }

    function withEditor(action) {
        if (!overseas) return withForeground(action);
        checkStop();
        return action();
    }

    let requestedHover = false;
    let tiktokCoverFocused = false;
    try {
        if (finishYouTube) return finishYouTubeCover(Date.now() + 900000);
        return uploadDraft();
    } catch (error) {
        if (!stopRequested()) throw error;
        const ownedTab = canClose && findDraft(win);
        if (ownedTab && ifPresent(() => { ownedTab.close(); return true; })) return "STOPPED";
        return "STOP_UNCONFIRMED";
    }

    function uploadDraft() {
        showStage("等待视频投稿页");
        let status;
        const ready = value => ["transfer", "submitted", "ready"].includes(value);
        const checkLogin = () => {
            const address = ifPresent(() => tab.url()) || "";
            if (/\/(?:login|i\/flow\/login|account\/access)(?:[/?#]|$)|^https:\/\/passport\./.test(address)) {
                throw Error("请先在 " + profile + " 登录平台，再点分发。");
            }
        };
        if (foregroundIntake) {
            // Safari can defer mounting the composer and its SDK until the tab is selected.
            status = waitFor(() => {
                const result = withForeground(() => {
                    showStage("加载 Safari 视频投稿页");
                    return waitFor(() => {
                        checkLogin();
                        const value = ifPresent(() => step(win, tab, "begin"));
                        return ready(value) ? value : undefined;
                    }, 18000, 0.2);
                }, {opening: true, temporary: presentation !== "foreground"});
                checkLogin();
                return ready(result) ? result : undefined;
            }, foregroundQueueTimeout, 0.25);
            checkStop();
        }
        const tiktokIntake = draft.platform === "tiktok";
        // Several simultaneous video uploads can delay even the first HTML
        // body. Keep checking the original page; never create a second draft.
        const intakeBudget = tiktokIntake ? 180000 : 45000;
        const intakeStart = Date.now();
        let readyDeadline = intakeStart + intakeBudget;
        let retriedLoad = false, emptySince;
        let wakeAt = intakeStart + 5000;
        let queueRemaining = foregroundQueueTimeout;
        let retryScreenAt, retryCount = 0;
        const youtubeFocusAfter = Date.now() + 5000;
        let youtubeFocused = false;
        while (!foregroundIntake && Date.now() < readyDeadline) {
            checkStop();
            checkLogin();
            status = poll("begin");
            if (ready(status)) break;
            if (tiktokIntake) {
                const elapsed = Date.now() - intakeStart;
                if (status === "tiktok-load-error" && canClose) {
                    retryScreenAt ??= Date.now();
                    if (Date.now() - retryScreenAt >= (retryCount ? 12000 : 1500)) {
                        if (retryCount >= 2) throw Error("TikTok 仍提示 Something went wrong，尚未传送视频，请在 Safari 检查网络后重试。");
                        checkStop();
                        if (poll("retry-tiktok-page") === "retrying") {
                            retryCount++;
                            showStage("TikTok 页面加载失败，正在重试 " + retryCount + "/2");
                            readyDeadline = Date.now() + intakeBudget;
                            wakeAt = Date.now() + 5000;
                        }
                        retryScreenAt = undefined;
                    }
                    emptySince = undefined;
                    delay(0.5);
                    continue;
                }
                retryScreenAt = undefined;
                const progress = status === "tiktok-loading" ? "等待 TikTok 加载页面" :
                    status === "tiktok-empty-page" ? "等待 TikTok 显示投稿页" : "等待 TikTok 视频上传控件";
                showStage(progress + " · " + Math.floor(elapsed / 1000) + " 秒");
                // Safari may defer mounting the picker in a background tab.
                // Poll normally while a sibling owns the foreground. Never
                // repeat begin after it has allocated the transfer buffer.
                if (Date.now() >= wakeAt) {
                    const queuedAt = Date.now();
                    const focused = withForeground(() => {
                        showStage("前台核对 TikTok 上传控件");
                        waitFor(() => {
                            checkLogin();
                            status = ifPresent(() => step(win, tab, "begin"));
                            return ready(status);
                        }, elapsed < 45000 ? 2000 : 6000, 0.35);
                        return true;
                    }, {temporary: true});
                    if (ready(status)) break;
                    if (focused === "foreground-busy") {
                        delay(0.3);
                        const queued = Date.now() - queuedAt;
                        queueRemaining -= queued;
                        if (queueRemaining <= 0) throw Error("Safari 忙于其他投稿，TikTok 尚未传送视频。");
                        readyDeadline += queued;
                        emptySince = undefined;
                        continue;
                    }
                    wakeAt = Date.now() + 15000;
                }
                // Only a persistently empty, fully loaded, newly opened tab is
                // eligible for one reload. Give the next document its full budget.
                if (canClose && !retriedLoad && status === "tiktok-empty-page") {
                    emptySince ??= Date.now();
                    if (Date.now() - emptySince >= 12000) {
                        if (poll("retry-empty-page") === "reloading") {
                            retriedLoad = true;
                            showStage("等待 TikTok 投稿页重新加载");
                            readyDeadline = Date.now() + intakeBudget;
                            wakeAt = Date.now() + 5000;
                        }
                        emptySince = undefined;
                    }
                } else emptySince = undefined;
                delay(elapsed < 15000 ? 0.3 : 0.75);
                continue;
            }
            if (status === "instagram-load-error") {
                const failure = "Instagram 投稿页加载失败，尚未传送视频。请稍后重试。";
                if (!canClose || retriedLoad || draft.platform !== "instagram") throw Error(failure);
                retriedLoad = true;
                showStage("重新打开 Instagram 空白投稿页");
                delay(2);
                checkStop();
                const retry = step(win, tab, "retry-instagram-page");
                if (retry !== "reloading" && retry !== "instagram-load-error") continue;
                if (retry === "instagram-load-error") {
                    const address = tab.url();
                    if (address !== base && address !== base.slice(0,-1)) throw Error(failure);
                    // No marker: leave the page alone and open a fresh, marked tab.
                    win.tabs.push(safari.Tab({url}));
                    tab = waitFor(() => findDraft(win), 12000, 0.12);
                    if (!tab) throw Error(failure);
                }
                readyDeadline = Date.now() + 45000;
                delay(2);
                continue;
            }
            if (overseas && status === "open-composer") withEditor(() => poll("open-composer"));
            if (youtube && !youtubeFocused && Date.now() >= youtubeFocusAfter && !["transfer", "submitted", "ready"].includes(status)) {
                const foregroundResult = withForeground(() => {
                    youtubeFocused = true;
                    return poll("begin");
                }, {temporary: true});
                if (foregroundResult !== "foreground-busy") status = foregroundResult;
            }
            if (ready(status)) break;
            delay(0.12);
        }
        if (status === "ready" && !needAI) return "READY";
        if (status === "ready") status = "submitted";
        if (status !== "transfer" && status !== "submitted") {
            if (tiktokIntake) throw Error("等待 TikTok 视频上传控件超时，尚未传送视频。请在 Safari 核对当前投稿页。");
            throw Error("找不到视频上传控件，请检查 " + profile + " 的登录状态和投稿页。");
        }
        // Only restart local buffering on explicit loss before dispatch. A lost upload reply is never replayed.
        transfer: for (let attempt = 0; status === "transfer"; attempt++) {
            if (attempt) {
                if (attempt > 1) throw Error("Safari 多次丢失视频缓存，已停止传送，请检查投稿页。");
                showStage("重新核对原投稿页并恢复视频传送");
                const resumed = waitFor(() => {
                    checkLogin();
                    const resume = () => {
                        const value = ifPresent(() => step(win, tab, "resume-transfer"));
                        if (value === "transfer-changed") throw Error("草稿状态已变化，已停止重传。");
                        if (overseas && value === "open-composer") poll("open-composer");
                        return value === "transfer";
                    };
                    return foregroundIntake ? withForeground(resume, {temporary:true}) === true : resume();
                }, 20000, 0.3);
                checkStop();
                if (!resumed) throw Error("未能确认原投稿页的空白上传控件，已停止重传。");
            }
            canClose = true;
            showStage("传送视频到 Safari 0%");
            const file = $.NSFileHandle.fileHandleForReadingAtPath(videoPath);
            if (!file || file.isNil()) throw Error("无法读取原视频，请重新选择。");
            try {
                let remaining = draft.size;
                while (remaining > 0) {
                    checkStop();
                    const data = file.readDataOfLength(Math.min(remaining, videoChunkBytes));
                    const length = Number(data.length);
                    const receipt = length && step(win, tab, "chunk", ObjC.unwrap(data.base64EncodedStringWithOptions(0)));
                    if (receipt === "transfer-lost") continue transfer;
                    if (receipt !== "received") {
                        throw Error("视频传输中断，请确认文件未移动或修改后再试。");
                    }
                    remaining -= length;
                    const percent = Math.floor((draft.size - remaining) / draft.size * 10) * 10;
                    if (percent > 0 && remaining > 0) showStage("传送视频到 Safari " + percent + "%");
                }
                checkStop();
                showStage("交给平台上传视频");
                if (Number(file.readDataOfLength(1).length)) throw Error("原视频大小有变化，请重新选择。");
                const handOff = () => {
                    const receipt = waitFor(() => {
                        const value = ifPresent(() => step(win, tab, "upload"));
                        if (value === "upload-wait") {
                            showStage("等待视频上传控件恢复");
                            return;
                        }
                        // Keep an unknown outcome distinct from a confirmed missing control.
                        return {value};
                    }, 12000, 0.25);
                    checkStop();
                    if (!receipt) throw Error("未找到唯一可用的视频上传控件，请核对 Safari 投稿页。");
                    return receipt.value;
                };
                let submitted;
                if (facebook || draft.platform === "instagram") {
                    const site = facebook ? "Facebook" : "Instagram";
                    // Keep the renderer active during video handoff and initial preview.
                    // Release the foreground as soon as the preview starts, while all uploads continue.
                    const handoff = waitFor(() => {
                        const result = withForeground(() => {
                            if (!waitFor(() => poll(draft.platform + "-handoff-ready") === "available", 3500)) {
                                throw Error(site + " 投稿页未能取得焦点，请核对 Safari 后重试。");
                            }
                            const receipt = handOff();
                            if (receipt === "submitted") {
                                waitFor(() => poll(draft.platform + "-upload-started") === "available", 5000);
                            }
                            return {receipt};
                        }, {temporary: true});
                        return result === "foreground-busy" ? undefined : result;
                    }, foregroundQueueTimeout);
                    checkStop();
                    if (!handoff) throw Error("Safari 暂时无法切到 " + site + " 上传控件，请重试该平台。");
                    submitted = handoff.receipt;
                } else if (foregroundIntake) {
                    const handoff = waitFor(() => {
                        const result = withForeground(() => {
                            showStage("交给平台上传视频");
                            if (!waitFor(() => poll("domestic-upload-focus") === "available", 12000)) {
                                checkStop();
                                throw Error("Safari 投稿页的上传控件还未就绪，请核对投稿页后重试。");
                            }
                            const receipt = handOff();
                            if (receipt === "submitted") {
                                waitFor(() => poll("domestic-upload-started") === "available", 12000);
                            }
                            return {receipt};
                        }, {temporary: true});
                        return result === "foreground-busy" ? undefined : result;
                    }, foregroundQueueTimeout);
                    checkStop();
                    if (!handoff) throw Error("Safari 暂时无法切到上传控件，请重试该平台。");
                    submitted = handoff.receipt;
                } else {
                    submitted = handOff();
                }
                if (submitted === undefined) {
                    // Douyin can navigate while Safari is returning the upload response.
                    // Check the page's saved state without dispatching another upload.
                    submitted = waitFor(() => {
                        const status = poll("submission");
                        return status === "wait" ? undefined : status;
                    }, 8000);
                }
                if (submitted === "transfer-lost") continue transfer;
                if (submitted !== "submitted") throw Error("视频未传到投稿页，请核对 Safari 中的草稿。");
                break;
            } catch (error) {
                if (!stopRequested()) {
                    try { step(win, tab, "discard"); } catch (_) {}
                }
                throw error;
            } finally {
                file.closeFile;
            }
        }

        if (youtube && !canClose && draft.topics?.length) poll("caption-topics-retry");
        showStage("核对上传和配文");
        const deadline = Date.now() + 900000 + topicWorkTime;
        let overseasCoverTried = false;
        let instagramCoverChecked = false;
        let instagramFocused = false;
        let instagramPreviewFocused = false;
        let focusRetries = 0;
        let captionTopicsChecked = false;
        let captionTopicWarning = null;
        const earlyTasks = draft.platform === "x" || overseas ? [] : [
            ...(draft.topics?.length && draft.platform !== "bilibili" ? [["topics-available", addTopics]] : []),
            ...(draft.platform === "bilibili" ? [["category-available", setBilibiliCategory]] : []),
            // XHS can replace the thumbnail on video completion. Open its editor only after that transition.
            ...(covers.length && draft.platform !== "xiaohongshu" ? [["cover-available", uploadCovers]] : [])
        ];
        const earlySteps = [
            ...(draft.platform === "bilibili" && draft.topics ? [{
                mode: "bilibili-tags", available: "bilibili-tags-available", label: "上传期间填写 B 站标签", timeout: 35000
            }] : []),
            ...(draft.schedule ? [{
                mode: "schedule", available: "schedule-available", label: "上传期间填写平台定时", timeout: 24000
            }] : [])
        ];
        while (Date.now() < deadline) {
            checkStop();
            if (youtube && poll("youtube-review-resume") === "available") {
                const needsCoverReview = covers.length > 0 && poll("cover-finish") !== "confirmed";
                return finishDraft("ready", false, {needsCoverReview}, deadline);
            }
            const tiktok = draft.platform === "tiktok";
            const instagram = draft.platform === "instagram";
            if (covers.length && !overseasCoverTried &&
                ((tiktok && poll("tiktok-cover-step") === "available") ||
                 (instagram && poll("cover-available") === "available"))) {
                const covered = withForeground(() => {
                    overseasCoverTried = true;
                    try { uploadCovers(instagram); } catch (_) { checkStop(); }
                    return true;
                }, {temporary: true});
                if (covered === "foreground-busy") { delay(0.25); continue; }
            }
            let result = poll("verify-passive");
            if (facebook && result === "facebook-post-pending") {
                showStage("Facebook 视频已有预览，等待发布按钮可用");
                delay(0.8);
                continue;
            }
            if (result === "instagram-intake-stalled") {
                if (!instagramFocused) {
                    withForeground(() => {
                        instagramFocused = true;
                        return poll("instagram-retry-intake");
                    }, {temporary: true});
                }
                delay(0.5);
                continue;
            }
            if (result === "instagram-preview-stalled") {
                showStage("等待 Instagram 视频预览");
                if (!instagramPreviewFocused) withForeground(() => {
                    instagramPreviewFocused = true;
                    waitFor(() => poll("instagram-review-ready") === "available", 4500);
                }, {temporary: true});
                delay(0.35);
                continue;
            }
            if (result === "advance-composer") {
                // The Instagram cover input exists only between Crop and New reel.
                if (instagram && !instagramCoverChecked && covers.length && poll("instagram-cover-step") === "available" &&
                    poll("cover-finish") !== "confirmed") {
                    const covered = withForeground(() => {
                        instagramCoverChecked = true;
                        overseasCoverTried = true;
                        try { uploadCovers(); } catch (_) { checkStop(); }
                        return true;
                    }, {temporary: true});
                    if (covered === "foreground-busy") { delay(0.25); continue; }
                }
                withEditor(() => poll("advance-composer"));
                delay(0.5);
                continue;
            }
            if (result === "needs-edit") {
                const fillCopy = () => {
                    showStage("填写标题和正文");
                    return poll("verify");
                };
                result = draft.platform === "tiktok" ? withForeground(() =>
                    waitFor(() => {
                        if (!isCurrentCaptionTab()) {
                            showStage("等待 TikTok 编辑器恢复焦点");
                            return "focus-lost";
                        }
                        const value = fillCopy();
                        return value !== "wait" && value !== "needs-edit" ? value : undefined;
                    }, 3500, 0.2), {temporary: true}) : withEditor(fillCopy);
                if (result === "focus-lost") {
                    delay(1);
                    continue;
                }
            }
            const canCheckCaption = result === "ready" || (overseas && result === "editable");
            if (result === "caption-topics-editable" ||
                (canCheckCaption && captionPicker && draft.topics?.length && !captionTopicsChecked && !captionTopicWarning)) {
                const applyTopics = () => {
                    try {
                        const action = addCaptionTopics();
                        if (action === "inactive") return "inactive";
                        focusRetries = 0;
                        if (action === "yield") return "yield";
                        captionTopicsChecked = true;
                    } catch (error) {
                        checkStop();
                        captionTopicWarning = error.message;
                        if (!waitFor(() => poll("caption-topics-restore") === "caption-topics-restored", 2500, 0.15)) {
                            throw error;
                        }
                    }
                    return true;
                };
                const applied = overseas ? withForeground(applyTopics, {temporary: true}) : withEditor(applyTopics);
                if (applied === "foreground-busy") delay(0.25);
                if (applied === "inactive") {
                    // Leave a resumable query intact. Restore would mark every
                    // remaining topic as skipped, despite no search failure.
                    if (++focusRetries > 10) throw Error("Safari 持续失去焦点，已保留话题进度，请在投稿页恢复后重试。");
                    delay(0.8);
                }
                if (applied === "yield") delay(0.6);
                continue;
            }
            const douyinReview = draft.platform === "douyin" &&
                ["review-title", "review-body", "review-both"].includes(result);
            // Once the copy is complete, even an upload still in progress can
            // yield its slot. A deferred pass never enters the upload loop.
            const youtubeDetails = youtube && covers.length && (result === "ready" || result === "editable");
            if (result === "ready" || douyinReview || result === "review-length" || youtubeDetails) {
                canClose = false;
                const finished = withEditor(() => {
                    let topicWarning = captionTopicWarning;
                    let needsCoverReview = false;
                    if (covers.length) {
                        if (overseas) {
                            try {
                                if (!youtube && poll("cover-finish") !== "confirmed") {
                                    uploadFocusedCover(facebook ? "Facebook" : instagram ? "Instagram" : "TikTok");
                                }
                            } catch (error) {
                                checkStop();
                                needsCoverReview = true;
                            }
                        } else {
                            needsCoverReview = uploadCovers() === "review";
                        }
                    }
                    // Saving a thumbnail can replace the entire editor for a
                    // few seconds. Wait for its return before reading topics.
                    if (facebook || (instagram && result === "ready")) {
                        const problem = checkReelReview();
                        if (problem) {
                            const notes = draft.topics?.length && poll("topic-notes");
                            if (notes) topicNotes = JSON.parse(notes);
                            const warnings = [problem, topicWarning, needsCoverReview && "9:16 自定义封面未确认",
                                poll("copy-diagnostics")].filter(Boolean);
                            throw Error(warnings.join(" · ") + "，请在 Safari 核对。");
                        }
                    }
                    if (needsCoverReview && (facebook || tiktok)) {
                        showStage("核对已保存的封面");
                        const receipt = waitFor(() => {
                            const status = poll("saved-cover-receipt");
                            return status === "confirmed" || status === "unavailable" ? status : undefined;
                        }, 20000, 0.5);
                        checkStop();
                        needsCoverReview = receipt !== "confirmed";
                    }
                    if (captionPicker && draft.topics?.length && !topicWarning) {
                        try { addCaptionTopics(true); }
                        catch (error) {
                            checkStop();
                            topicWarning = error.message;
                        }
                    }
                    if (draft.platform === "bilibili") setBilibiliCategory();
                    try {
                        if (draft.platform === "bilibili" && draft.topics) topicWarning = addBilibiliTags();
                        if (draft.topics?.length && !overseas && draft.platform !== "bilibili" &&
                            (result === "ready" || result === "review-title")) addTopics();
                    } catch (error) {
                        checkStop();
                        topicWarning = error.message;
                    }
                    if (draft.topics?.length) {
                        const snapshot = poll("topic-notes");
                        if (typeof snapshot === "string" && snapshot.startsWith("[")) topicNotes = JSON.parse(snapshot);
                    }
                    if (needAI) {
                        showStage("核对小红书「笔记含AI合成内容」");
                        const confirmed = waitFor(() => poll("declare-ai") === "confirmed", 14000, 0.3);
                        checkStop();
                        if (!confirmed) throw Error("未确认「笔记含AI合成内容」，已保留草稿，请勿直接发布。");
                    }
                    return {needsCoverReview, topicWarning, pageWarning: poll("copy-diagnostics")};
                });
                if (youtubeDetails && poll("cover-finish") !== "confirmed") {
                    showStage("准备 YouTube 受众和 9:16 封面");
                    const prepared = poll("youtube-prepare", JSON.stringify({bytes: covers[0].bytes, warnings: finished}));
                    if (prepared !== "prepared") throw Error("未能确认当前 YouTube 投稿页，请核对原稿。");
                    if (draft.youtubePass === "prepare" && poll("youtube-cover-step") !== "available") {
                        readTopicReceipt();
                        return "YOUTUBE_PENDING";
                    }
                    return finishYouTubeCover(deadline);
                }
                if (finished !== "foreground-busy") return finishDraft(result, douyinReview, finished, deadline);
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
                        if (withEditor(() => {
                            const [[, edit]] = earlyTasks.splice(next, 1);
                            edit(true);
                            showStage("等待视频上传完成");
                        }) !== "foreground-busy") continue;
                    } catch (error) {
                        checkStop();
                        // Some controls are rendered before they accept edits. Recheck after upload.
                        earlyTasks.length = 0;
                        earlySteps.length = 0;
                        showStage("等待视频上传完成后继续填稿");
                    }
                } else {
                    const step = earlySteps.find(item => !item.done &&
                        (item.until ? item.until > Date.now() : poll(item.available) === "available"));
                    if (step) {
                        try {
                            withEditor(() => {
                                showStage(step.label);
                                if (!step.until) {
                                    step.until = Date.now() + step.timeout;
                                    if (step.mode === "schedule") poll("schedule-reset");
                                }
                                const state = step.mode === "bilibili-tags" ? stepBilibiliTags() : poll(step.mode);
                                if (typeof state === "string" && state !== "wait") step.done = true;
                            });
                        } catch (_) {
                            checkStop();
                            step.done = true;
                        }
                    } else {
                        showStage("等待视频上传完成");
                    }
                }
            }
            delay(draft.platform === "x" ? 1 : 0.5);
        }
        throw Error("平台尚未确认视频和配文，请在 Safari 检查上传进度和稿件。");
    }

    function finishYouTubeCover(deadline) {
        // Never reopen a composer, retype a caption, or replay the upload here.
        const prepared = poll("youtube-prepared");
        const changed = "YouTube 原稿已变化，已停止填稿，未重新上传。";
        if (!prepared || !prepared.startsWith("{")) throw Error(changed);
        const warnings = JSON.parse(prepared);
        readTopicReceipt();
        let processingBy;
        const ready = waitFor(() => {
            const state = poll("youtube-cover-step");
            if (state === "changed") throw Error(changed);
            if (state === "available") return true;
            if (state === "uploading") {
                showStage("配文和封面已备好，等待 YouTube 上传完成");
            } else {
                processingBy ??= Date.now() + 360000;
                showStage("配文和封面已备好，等待 YouTube 处理完成");
            }
            if (processingBy && Date.now() >= processingBy) return "timeout";
        }, Math.max(360000, deadline - Date.now()), 1);
        checkStop();
        if (ready !== true) throw Error("YouTube 仍在上传或处理，已保留详情页，请在处理后核对并补上封面。");
        if (poll("verify-passive") !== "ready" || poll("youtube-prepared") !== prepared) throw Error(changed);

        showStage("应用 YouTube 9:16 封面");
        const input = waitFor(() => poll("cover-begin") === "buffered", 15000, 0.4);
        checkStop();
        if (!input) throw Error("YouTube 封面入口尚未就绪，已保留详情页，请核对原稿。");
        const applied = waitFor(() => withForeground(() => {
            if (poll("verify-passive") !== "ready" || poll("youtube-prepared") !== prepared) throw Error(changed);
            showStage("应用 YouTube 9:16 封面");
            if (poll("cover-upload") !== "submitted") throw Error("YouTube 封面交接未确认，请在原稿核对。");
            return true;
        }, {temporary: true}) === true, foregroundQueueTimeout, 0.3);
        checkStop();
        if (!applied) throw Error("YouTube 封面交接未确认，请在原稿核对。");
        showStage("核对 YouTube 封面预览");
        const checked = waitFor(() => poll("cover-check") === "accepted" && poll("cover-finish") === "confirmed", 15000, 0.4);
        checkStop();
        return finishDraft("ready", false, {...warnings, needsCoverReview: !checked}, deadline);
    }

    function readTopicReceipt() {
        const notes = draft.topics?.length && poll("topic-notes");
        if (typeof notes === "string" && notes.startsWith("[") && notes !== "[]") topicNotes = JSON.parse(notes);
        if (draft.topics?.length && ["douyin", "xiaohongshu"].includes(draft.platform)) {
            showStage("回读已关联话题和正文");
            const receipt = waitFor(() => {
                const value = poll("native-topic-receipt");
                return typeof value === "string" && value.startsWith("[") ? JSON.parse(value) : undefined;
            }, 6500, 0.4);
            checkStop();
            if (!receipt) throw Error("未确认全部 " + draft.topics.length + " 个话题与正文，请核对现有稿件。");
            if (receipt.length < draft.topics.length && !topicSkips.length) {
                throw Error("话题数量与清单不一致，请核对现有稿件。");
            }
            topicNotes.push("已关联 " + receipt.length + " 个话题 " + receipt.map(name => "#" + name).join(" "));
        }
        if (captionPicker && draft.topics?.length) {
            const skipped = poll("caption-topic-skips");
            if (skipped) topicSkips = JSON.parse(skipped);
        }
    }

    function finishDraft(result, douyinReview, {needsCoverReview, topicWarning, pageWarning}, deadline) {
        readTopicReceipt();
        let scheduled, scheduleReceipt;
        if (draft.schedule) {
            const scheduleTimeout = youtube ? 90000 : 24000;
            let scheduleDeadline;
            let waitingForForeground;
            scheduled = waitFor(() => {
                const state = withEditor(() => {
                    showStage("核对平台定时");
                    const now = Date.now();
                    if (!scheduleDeadline) {
                        scheduleDeadline = now + scheduleTimeout;
                        poll("schedule-reset");
                    } else if (waitingForForeground) {
                        scheduleDeadline += now - waitingForForeground;
                    }
                    waitingForForeground = undefined;
                    if (now >= scheduleDeadline) return "SCHEDULE_REVIEW";
                    return poll("schedule");
                });
                if (state === "foreground-busy") waitingForForeground ??= Date.now();
                return typeof state === "string" && state.startsWith("SCHEDULE_") ? state : undefined;
            }, Math.max(scheduleTimeout, deadline - Date.now()), 0.35);
            checkStop();
            scheduleReceipt = poll("schedule-diagnostics");
        }
        topicWarning ||= checkBilibiliTags();
        if (topicWarning) showStage("核对平台话题");
        const warnings = [pageWarning && "Safari 页面回读 · " + pageWarning, topicWarning].filter(Boolean).join(" · ");
        if (draft.schedule) {
            if (warnings) throw Error(warnings + (scheduled === "SCHEDULE_FIELDS"
                ? " 定时" + scheduleReceipt + "。"
                : " 定时未确认" + (scheduleReceipt ? " · " + scheduleReceipt : "。")));
            if ((!scheduled || scheduled === "SCHEDULE_REVIEW") &&
                ["facebook", "instagram"].includes(draft.platform) && poll("manual-post-ready") === "available") {
                return needsCoverReview ? "COVER_AND_MANUAL_POST" : "MANUAL_POST";
            }
            if ((!scheduled || scheduled === "SCHEDULE_REVIEW") && scheduleReceipt) {
                throw Error("素材已填稿，定时未确认 · " + scheduleReceipt + "。");
            }
            if (needsCoverReview) return scheduled === "SCHEDULE_FIELDS"
                ? "SCHEDULED_REVIEW_COVER" : "COVER_AND_SCHEDULE_REVIEW";
            if (douyinReview) return "COPY_AND_SCHEDULE_REVIEW";
            return scheduled || "SCHEDULE_REVIEW";
        }
        const coverWarning = () => needsCoverReview ? covers[0].ratio + " 自定义封面未确认。" : "";
        if (youtube) {
            showStage("核对 YouTube 发布确认页");
            const review = waitFor(() => {
                checkStop();
                const state = poll("youtube-publish-screen");
                return ["ready", "audience"].includes(state) ? state : undefined;
            }, 90000, 0.35);
            checkStop();
            if (review === "ready" && needsCoverReview) {
                // Visibility can expose the poster after Details has timed out.
                // Recheck only the image already sent, never resubmit a file.
                showStage("核对 YouTube 发布页封面");
                const checked = waitFor(() => {
                    const status = poll("cover-check");
                    if (status === "unavailable" || status === "confirmed") return status;
                    if (status === "accepted") return poll("cover-finish");
                }, 12000, 0.4);
                checkStop();
                needsCoverReview = checked !== "confirmed";
            }
            const reviewWarning = review === "audience" ? "请在 Safari 选择 YouTube 视频受众。" :
                review !== "ready" ? "YouTube 发布确认页尚未就绪。" : "";
            if (topicWarning) showStage("核对平台话题");
            if (reviewWarning || warnings) throw Error([reviewWarning, coverWarning(), warnings].filter(Boolean).join(" · "));
            return needsCoverReview ? "REVIEW_COVER" : "READY";
        }
        if (warnings) throw Error([warnings, coverWarning()].filter(Boolean).join(" · "));
        if (result === "review-length") return "REVIEW_BOTH";
        if (poll("schedule-status") === "SCHEDULE_REVIEW") {
            return needsCoverReview ? "COVER_AND_SCHEDULE_REVIEW" : "SCHEDULE_REVIEW";
        }
        return needsCoverReview ? "REVIEW_COVER" : result.toUpperCase().replace("-", "_");
    }

    function setBilibiliCategory() {
        showStage("设置 B 站分区");
        const confirmed = waitFor(() => poll("bilibili-category") === "category-ready", 12000);
        checkStop();
        if (!confirmed) throw Error("草稿已带入，请在 Safari 检查「分区」是否为「知识」。");
    }

    function isCurrentCaptionTab() {
        return safari.frontmost() && win.index() === 1 && win.currentTab().index() === tab.index() &&
            win.currentTab().url() === tab.url();
    }

    function runCaptionHelper(args, {capture = false, restoring = false} = {}) {
        if (!topicKeyHelper) throw Error("找不到 Studio 的原生话题输入组件。");
        if (!restoring) {
            checkStop();
            if (!isCurrentCaptionTab()) throw Error("Safari 投稿标签已切换，已暂停话题输入。");
        }
        const helper = $.NSTask.alloc.init;
        helper.launchPath = topicKeyHelper;
        helper.arguments = args;
        const output = capture ? $.NSPipe.pipe : null;
        if (output) helper.standardOutput = output;
        helper.launch;
        helper.waitUntilExit;
        if (helper.terminationStatus === 3) throw Error("系统尚未允许 Studio 在 Safari 键入话题，请检查设备控制权限。");
        if (helper.terminationStatus === 6) throw Error("Safari 未确认当前焦点为 TikTok 的话题按钮。");
        if (helper.terminationStatus === 7) throw Error("Safari 未能切换话题输入法。");
        if (helper.terminationStatus !== 0) throw Error("Safari 投稿页失去焦点或未接收话题输入。");
        if (output) return ObjC.unwrap($.NSString.alloc.initWithDataEncoding(
            output.fileHandleForReading.readDataToEndOfFile, $.NSUTF8StringEncoding)).trim();
    }

    function typeCaptionQuery({text, afterHashtag}) {
        const valid = afterHashtag
            ? draft.platform === "tiktok" && /^[\p{L}\p{M}\p{N}_]{1,100}$/u.test(text)
            : /^ ?#[\p{L}\p{M}\p{N}_]{1,100}$/u.test(text);
        if (!valid) throw Error("收到无效的原生话题查询。");
        const keyboardReady = () => isCurrentCaptionTab() && poll("caption-topics-keyboard-target") === "ready";
        const readyFromButton = afterHashtag && waitFor(keyboardReady, 600, 0.1);
        if (afterHashtag && !readyFromButton &&
            waitFor(() => isCurrentCaptionTab() && poll("caption-topics-picker-target") === "ready", 1300, 0.1)) {
            runCaptionHelper(["--open-safari-tiktok-topic-picker"]);
        }
        if (!readyFromButton && !waitFor(keyboardReady, 3000, 0.1)) {
            throw Error("Safari 投稿编辑框失去焦点，已暂停话题输入。");
        }
        runCaptionHelper(afterHashtag ? ["--type-safari-video-topic", text, "--after-hashtag"] : ["--type-safari-video-topic", text]);
    }

    function checkReelReview() {
        const site = facebook ? "Facebook" : "Instagram";
        const label = "核对 " + site + " 最终填稿页";
        showStage(label);
        let last;
        const confirmed = () => {
            checkStop();
            last = poll("reel-review-status");
            return last === "available";
        };
        // Cover dialogs and topic menus can briefly unmount the editor. A
        // missing observation must never replay an upload, edit or click.
        if (waitFor(confirmed, 3000, 0.3)) return;
        const result = waitFor(() => {
            if (confirmed()) return "ready";
            const focused = withForeground(() => {
                showStage(label);
                return waitFor(confirmed, 6000, 0.35) ? "ready" : "pending";
            }, {temporary: true});
            if (focused !== "foreground-busy") return focused;
        }, foregroundQueueTimeout, 0.5);
        checkStop();
        if (result === "ready") return;
        showStage(label);
        if (waitFor(confirmed, 45000, 0.5)) return;
        const reason = {thumbnail: "封面编辑器尚未关闭", editor: "配文编辑框未就绪",
            preview: "视频预览未就绪", button: "发布按钮暂不可用", copy: "最终配文与填稿内容不一致"};
        return site + " 视频已交接，" + (reason[last] || "未能确认原填稿页");
    }

    function addCaptionTopics(readback = false) {
        showStage("核对平台话题");
        const mode = readback ? "caption-topics-readback" : "caption-topics";
        let inputSource;
        let inputStarted = false;
        const yieldAfter = Date.now() + 8000;
        // A previously paused page can report inactive immediately after a
        // tab switch. Give Safari time to focus on each new lock acquisition.
        const focusBy = Date.now() + 2000;
        const startNativeInput = () => {
            if (inputStarted) return;
            if (!waitFor(isCurrentCaptionTab, 2000, 0.1)) throw Error("Safari 投稿标签尚未获得焦点。");
            inputSource = runCaptionHelper(["--begin-safari-topic-input"], {capture: true});
            inputStarted = true;
        };
        let result;
        try {
            result = waitFor(() => {
                // Give other uploads a turn only between completed queries, never with a live picker.
                const canYield = foreground && overseas && !readback && Date.now() >= yieldAfter;
                const response = poll(mode, canYield ? "yield-between-topics" : "");
                if (response === "caption-topics-inactive" && Date.now() < focusBy) return;
                const action = "caption-type ";
                if (!readback && typeof response === "string" && response.startsWith(action)) {
                    startNativeInput();
                    typeCaptionQuery(JSON.parse(response.slice(action.length)));
                    return;
                }
                return typeof response === "string" && response.startsWith("caption-topics-") ? response : undefined;
            }, readback ? 3500 : topicWorkTime, readback ? 0.25 : 0.16);
        } finally {
            if (inputSource) {
                runCaptionHelper(["--end-safari-topic-input", ...inputSource.split("\n")], {restoring: true});
            }
        }
        checkStop();
        if (result === "caption-topics-inactive" && !readback) return "inactive";
        if (result === "caption-topics-yield") return "yield";
        if (result === "caption-topics-ready") {
            topicSkips = [];
            return;
        }
        const prefix = "caption-topics-review ";
        if (result?.startsWith(prefix)) {
            topicSkips = JSON.parse(result.slice(prefix.length));
            return;
        }
        if ((!result || result === "caption-topics-copy-changed") && !readback) {
            const restored = waitFor(() => {
                const response = poll("caption-topics-restore");
                return response === "caption-topics-restored" || response === "caption-topics-copy-changed" ? response : undefined;
            }, 2200, 0.25);
            checkStop();
            if (restored === "caption-topics-restored") {
                topicSkips = JSON.parse(poll("caption-topic-skips") || "[]");
                return;
            }
        }
        if (result === "caption-topics-copy-changed") {
            throw Error("平台编辑器改动了配文，请在 Safari 核对正文和话题。");
        }
        if (result === "caption-topics-picker-unavailable") {
            throw Error("TikTok 话题按钮未就绪，请在 Safari 检查话题。");
        }
        throw Error("草稿已带入，请在 Safari 核对尚未确认的话题。");
    }

    function addTopics() {
        showStage("关联平台话题");
        const deadline = Date.now() + topicWorkTime;
        while (Date.now() < deadline) {
            checkStop();
            const result = poll("topics");
            if (result === "topics-ready") {
                topicSkips = [];
                return;
            }
            if (typeof result === "string" && result.startsWith("topics-missing ")) {
                topicSkips = JSON.parse(result.slice(15));
                return;
            }
            delay(0.16);
        }
        throw Error("草稿已带入，请在 Safari 核对尚未关联的话题。");
    }

    function stepBilibiliTags() {
        const state = poll("bilibili-tags");
        if (typeof state === "string" && state.startsWith("bilibili-tag-click ")) {
            clickBilibiliTag(JSON.parse(state.slice("bilibili-tag-click ".length)));
            return "wait";
        }
        return state;
    }

    function addBilibiliTags() {
        showStage("填写 B 站标签");
        const result = waitFor(() => {
            checkStop();
            const state = stepBilibiliTags();
            return state !== "wait" && typeof state === "string" ? state : undefined;
        }, Math.max(35000, topicWorkTime), 0.25);
        checkStop();
        if (result === "bilibili-tags-ready") {
            topicSkips = [];
            return null;
        }
        const extraPrefix = "bilibili-tags-extra ";
        if (result?.startsWith(extraPrefix)) {
            const extra = JSON.parse(result.slice(extraPrefix.length));
            return "B 站未确认删除旧标签「" + extra.join("、") + "」，请在 Safari 核对标签。";
        }
        const mismatch = "bilibili-tags-mismatch ";
        if (result?.startsWith(mismatch)) {
            const actual = JSON.parse(result.slice(mismatch.length));
            return "B 站标签回读与预期不一致，网页现有「" + actual.join("、") + "」，请在 Safari 核对。";
        }
        const prefix = "bilibili-tags-review ";
        const names = result?.startsWith(prefix) ? JSON.parse(result.slice(prefix.length)) : draft.topics;
        return "B 站未确认添加标签「" + names.join("、") + "」，请在 Safari 核对。";
    }

    function checkBilibiliTags() {
        if (draft.platform !== "bilibili" || !draft.topics) return null;
        const receipt = poll("bilibili-tags-receipt");
        if (receipt === "bilibili-tags-ready") {
            topicSkips = [];
            return null;
        }
        const prefix = "bilibili-tags-mismatch ";
        const actual = receipt?.startsWith(prefix) ? JSON.parse(receipt.slice(prefix.length)) : null;
        return "B 站标签最终回读未通过" + (actual ? "，网页现有「" + actual.join("、") + "」" : "") + "。请在 Safari 核对。";
    }

    function clickBilibiliTag(point) {
        try {
            ObjC.import("CoreGraphics");
            if (!$.CGPreflightPostEventAccess() || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
            const isCurrent = () => safari.frontmost() && win.index() === 1 && win.currentTab().url() === tab.url();
            if (!isCurrent()) return;
            const location = $.CGPointMake(point.x, point.y);
            // The next chip may occupy exactly the same point as the last one.
            $.CGEventPost(0, $.CGEventCreateMouseEvent(null, 5, $.CGPointMake(point.x - 8, point.y), 0));
            delay(0.06);
            $.CGEventPost(0, $.CGEventCreateMouseEvent(null, 5, location, 0));
            delay(0.12);
            checkStop();
            if (!isCurrent() || poll("bilibili-tag-target") !== "bilibili-target-verified") return;
            $.CGEventPost(0, $.CGEventCreateMouseEvent(null, 1, location, 0));
            $.CGEventPost(0, $.CGEventCreateMouseEvent(null, 2, location, 0));
        } catch (_) { checkStop(); }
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

    function waitForCover(mode, acceptable, timeout = 25000, focusAfter = 0) {
        const focusAt = Date.now() + focusAfter;
        let lastStatus;
        const result = waitFor(() => {
            let value = poll(mode);
            if (focusAfter && !tiktokCoverFocused && !acceptable.includes(value) && Date.now() >= focusAt) {
                // Safari can defer TikTok's post-upload preview while its tab is inactive.
                const focused = withForeground(() => {
                    tiktokCoverFocused = true;
                    return poll(mode);
                }, {temporary: true});
                if (focused !== "foreground-busy") value = focused;
            }
            if (mode === "cover-begin" && typeof value === "string" && value.startsWith("hover ")) hoverCover(value);
            lastStatus = value;
            if (value === "cover-recheck") showStage("复核小红书已保存的封面");
            if (value === "cover-input-missing") showStage("查找封面上传控件");
            if (value === "cover-input-ambiguous") showStage("核对多个封面上传控件");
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
        if (!result && mode === "cover-begin" && draft.platform === "xiaohongshu") {
            if (lastStatus === "cover-recheck") return "review";
            if (lastStatus === "cover-input-missing" || lastStatus === "cover-input-ambiguous") {
                const reason = lastStatus === "cover-input-missing" ? "没有找到可用的上传控件" : "找到多个上传控件";
                throw Error("小红书封面编辑器已打开，" + reason + "。请在当前草稿手动核对 3:4 封面，无需重传视频。");
            }
        }
        if (!result && stage.startsWith("切换到 B 站")) {
            throw Error("请在 Safari 点击对应比例的封面画布，再重试。已上传的封面仍在当前编辑器。");
        }
        if (!result) throw Error(mode === "cover-begin" && draft.platform === "xiaohongshu"
            ? "视频和配文已填入。请在 Safari 悬停封面并点击「编辑封面」，然后重试小红书。"
            : "请在 Safari 核对封面编辑器，并手动补齐未确认的封面。");
        return result;
    }

    // Safari may defer the image preview in an inactive upload dialog.
    // Wait for video processing before taking the shared foreground lock.
    function uploadFocusedCover(platform) {
        const covered = waitFor(() => withForeground(() => {
            uploadCovers();
            return true;
        }, {temporary: true}) === true, foregroundQueueTimeout);
        checkStop();
        if (!covered) throw Error("Safari 忙于其他投稿，" + platform + " 封面未确认。");
    }

    function uploadCovers(early = false) {
        requestedHover = false;
        const slots = covers.flatMap((_, index) => ["transfer " + index, "check " + index]);
        for (let attempt = 0; attempt <= covers.length; attempt++) {
            const tiktok = draft.platform === "tiktok";
            showStage(tiktok && !early ? "等待 TikTok 封面可编辑" : "打开封面编辑器");
            const status = waitForCover("cover-begin", ["confirmed", "finish", ...slots],
                early ? 6000 : tiktok ? 30000 : overseas ? 15000 : 25000,
                tiktok && !early ? 12000 : 0);
            if (status === "confirmed") return;
            if (status === "review") return "review";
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
            waitForCover("cover-check", ["accepted"], overseas ? 15000 : 35000);
        }
        showStage("核对封面");
        waitForCover("cover-finish", ["confirmed"]);
    }
}

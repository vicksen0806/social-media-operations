// macOS JavaScript for Automation. Invoked once for the last distribution step.
ObjC.import("Foundation");

function readUTF8(path) {
    const text = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null);
    if (!text || text.isNil()) throw Error("无法读取本机填稿文件。");
    return ObjC.unwrap(text);
}

let operation = "连接 Safari";

function run(argv) {
    try { return fillSafari(argv); }
    catch (error) {
        const message = String(error.message || error);
        const number = error.errorNumber ?? error.number;
        const detail = /^An error occurred\.?$/i.test(message) ? "Safari 自动化调用失败" : message;
        return "填稿提示：" + operation + "：" + detail.slice(0, 300) +
            (number ? "（" + number + "）" : "") + (error.line ? " [L" + error.line + "]" : "");
    }
}

function fillSafari(argv) {
    const [payloadPath, scriptPath, digest, profile] = argv;
    if (!/^[0-9a-f]{64}$/.test(digest)) throw Error("填稿标记无效。");
    const url = "https://creator.xiaohongshu.com/publish/publish?target=image#content-tools-" + digest;
    if (!["First Account", "Second Account"].includes(profile)) throw Error("请选择有效的 Safari Profile。");
    const safari = Application("com.apple.Safari");
    safari.activate();
    operation = "查找本项目的编辑页";
    function matchesProfile(w) {
        // Compare the complete title, so a page title containing a profile name cannot match.
        const title = w.currentTab().name();
        return w.name() === profile + " — " + title;
    }
    function profileWindows() {
        return safari.windows().map(w => safari.windows.byId(w.id())).filter(matchesProfile);
    }
    let windows = profileWindows();
    // A newly opened window can take a moment to acquire its profile and tab title.
    if (!windows.length && argv[4] === "opened") {
        const deadline = Date.now() + 8000;
        while (!windows.length && Date.now() < deadline) {
            delay(0.15);
            windows = profileWindows();
        }
    }
    if (!windows.length) return "PROFILE_WINDOW_MISSING";
    let win = windows[0], tab;
    for (const w of windows) {
        const found = w.tabs.whose({url: url})();
        if (found.length) { win = w; tab = found[0]; break; }
    }
    if (argv[4] === "view") {
        if (!tab) return "DRAFT_MISSING";
        win.currentTab = tab;
        try { win.index = 1; } catch (_) {}
        return "READY";
    }
    if (!tab) {
        operation = "打开小红书上传图文页";
        if (!matchesProfile(win)) throw Error("Safari 窗口已切换，请重试。");
        win.tabs.push(safari.Tab({url: url}));
        tab = win.tabs[win.tabs.length - 1];
    }
    operation = "定位项目标签页";
    win.currentTab = tab;
    try { win.index = 1; } catch (_) { /* A full-screen window may keep its index. */ }
    const key = JSON.stringify("__contentWorkflow_" + digest);
    function evaluate(code) {
        // The window is bound by ID after a full profile match. During navigation Safari
        // updates the page and window titles on different ticks.
        if (!win.name().startsWith(profile + " — ") || tab.url() !== url) throw Error("Safari 页面已切换。请先检查编辑页，再点重试。");
        return safari.doJavaScript("(() => { if (location.href !== " + JSON.stringify(url) +
            ") return 'wrong-page'; const key = " + key + "; " + code + " })()", {in: tab});
    }
    operation = "等待编辑器就绪";
    for (let n = 0; n < 120; n++) {
        const current = tab.url() || "";
        if (current.startsWith("https://creator.xiaohongshu.com/login")) throw Error("请先在 Safari 登录小红书，再重试。");
        if (current === url && evaluate("return document.readyState !== 'loading' && document.body ? 'ready' : 'loading'") === "ready") break;
        if (n === 119) throw Error("小红书图文页未加载，请检查登录和网络后重试。");
        delay(0.25);
    }
    operation = "读取填稿进度";
    const state = evaluate("return window[key]?.state || 'new'");
    if (state === "error") throw Error("上次填稿停在此页。请核对已填内容；需要从头重试时，关闭这个标签页，再回Studio点重试。");
    if (state !== "running" && state !== "done") {
        operation = "读取本机配图和文案";
        const payload = readUTF8(payloadPath);
        operation = "读取填稿组件";
        const script = readUTF8(scriptPath.replace(/[^/]+$/, "topic-matching.js")) + "\n" + readUTF8(scriptPath);
        operation = "核对现有草稿";
        const occupied = evaluate("return document.querySelector('.img-preview-area .pr') || document.querySelector('.title-container input')?.value?.trim() ? 'occupied' : 'empty'");
        if (occupied === 'occupied') {
            throw Error("本项目的编辑页已有图文，已保留。请在 Safari 核对；需要重新填稿时，先关闭该标签页。");
        }
        operation = "初始化网页填稿";
        evaluate("window[key] = { state: 'loading', chunks: [] }; return true");
        for (let i = 0; i < payload.length; i += 98304) {
            operation = "传送图片和文案（" + (Math.floor(i / 98304) + 1) + "/" + Math.ceil(payload.length / 98304) + "）";
            if (evaluate("window[key].chunks.push(" + JSON.stringify(payload.slice(i, i + 98304)) + "); return 'copied'") !== "copied")
                throw Error("素材传送中断，请检查 Safari 标签页。");
        }
        operation = "启动网页填稿";
        const started = evaluate("const job = window[key]; const draft = JSON.parse(job.chunks.join('')); delete job.chunks;" +
            "job.state = 'running'; const contentWorkflowsAuto = {draft, finish(ok, message, notes, warnings) {job.message=message;job.notes=notes;job.warnings=warnings;job.state=ok?'done':'error';}};" +
            script + "\nreturn 'started'");
        if (started !== "started") throw Error("未能启动自动填稿。");
    }
    operation = "核对编辑器结果";
    const copy = JSON.parse(readUTF8(payloadPath));
    const tags = copy.body.match(/#[\p{L}\p{M}\p{N}_]+/gu) || [];
    const deadline = Date.now() + tags.reduce((ms, tag) => ms + 10000 + Array.from(tag).length * 5000, 300000);
    while (Date.now() < deadline) {
        const result = JSON.parse(evaluate("return JSON.stringify({state:window[key]?.state, message:window[key]?.message, notes:window[key]?.notes, warnings:window[key]?.warnings})"));
        if (result.state === "done") {
            if (copy.declareAI === true) declareAI();
            const status = fillSchedule(copy.schedule);
            return [status, ...(result.notes || []).map(note => "TOPIC " + note),
                ...(result.warnings || []).map(note => "TOPIC 已跳过 " + note)].join("\n");
        }
        if (result.state === "error") throw Error(result.message || "编辑器未确认填稿。");
        if (result.state !== "running") throw Error("Safari 编辑页已刷新，请检查后重试。");
        delay(0.4);
    }
    throw Error("等待编辑器确认超时，请先在 Safari 核对已填内容。");
    function declareAI() {
        operation = "核对小红书「笔记含AI合成内容」";
        const source = readUTF8(scriptPath.replace(/[^/]+$/, "xhs-declaration.js"));
        const until = Date.now() + 14000;
        while (Date.now() < until) {
            const status = evaluate("const job=window[key];if(job?.state!=='done')return 'lost';" +
                "return (" + source + ")(job.aiDeclaration ||= {});");
            if (status === "confirmed") return;
            if (status !== "pending") break;
            delay(0.3);
        }
        throw Error("未确认「笔记含AI合成内容」，已保留草稿，请勿直接发布。");
    }
    function fillSchedule(schedule) {
        if (!schedule) return evaluate("return Boolean(window.__studioNativeSchedule);") ? "SCHEDULE_REVIEW" : "READY";
        evaluate("delete window.__studioNativeSchedule; return true;");
        const source = readUTF8(scriptPath.replace(/[^/]+$/, "native-schedule.js"));
        const request = JSON.stringify(schedule);
        const until = Date.now() + 24000;
        while (Date.now() < until) {
            const result = evaluate("return (" + source + ")('xiaohongshu'," + request + ");");
            if (typeof result === "string" && result.startsWith("SCHEDULE_")) return result;
            delay(0.35);
        }
        return "SCHEDULE_REVIEW";
    }

}

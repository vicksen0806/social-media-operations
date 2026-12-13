// Run once per selected Safari profile. Use a dedicated composer to keep manual drafts intact.
ObjC.import("Foundation");
function read(path) {
    const s=$.NSString.stringWithContentsOfFileEncodingError(path,$.NSUTF8StringEncoding,null);
    if (!s || s.isNil()) throw Error("无法读取 X 发布素材。");
    return ObjC.unwrap(s);
}
function run(args) {
    try { return prepare(args); }
    catch(e) { return "填稿提示："+(e.message||String(e)); }
}
function prepare([payloadPath,editorPath,token,profile]) {
    if (!["First Account","Second Account"].includes(profile)||!/^[a-f0-9]{64}$/.test(token)) throw Error("无效的 X 分发目标。");
    const url="https://x.com/compose/post#content-workflows-"+token;
    const safari=Application("com.apple.Safari");
    function profileWindows() {
        return safari.windows().map(w=>safari.windows.byId(w.id())).filter(w=>w.name()===profile+" — "+w.currentTab().name());
    }
    let windows = profileWindows();
    // A newly opened window can take a moment to acquire its profile and tab title.
    if (!windows.length && arguments[0][4] === "opened") {
        const deadline = Date.now() + 8000;
        while (!windows.length && Date.now() < deadline) {
            delay(0.15);
            windows = profileWindows();
        }
    }
    if (!windows.length) return "PROFILE_WINDOW_MISSING";
    safari.activate();
    let win=windows[0],tab;
    for (const w of windows) {
        const matches=w.tabs.whose({url})();
        if(matches.length){win=w;tab=matches[0];break;}
    }
    if (arguments[0][4] === "view") {
        if (!tab) return "DRAFT_MISSING";
        win.currentTab = tab;
        try { win.index = 1; } catch (_) {}
        return "READY";
    }
    if (!tab) {
        win.tabs.push(safari.Tab({url}));
        tab=win.tabs[win.tabs.length-1];
    }
    win.currentTab=tab;
    try {win.index=1;} catch(_) {}
    function evaluate(code) {
        if (!win.name().startsWith(profile+" — ")||tab.url()!==url) throw Error("X 编辑页已切换，请检查后重试。");
        const result=safari.doJavaScript("(()=>{try { if(location.href!=="+JSON.stringify(url)+") return 'ERROR 页面已切换';"+code+"}catch(e){return 'ERROR '+e.message}})()",{in:tab});
        if(typeof result==="string"&&result.startsWith("ERROR ")) throw Error(result.slice(6));
        return result;
    }
    const until=Date.now()+35000;
    while(true) {
        const addr=tab.url()||"";
        if(/^https:\/\/(?:www\.)?x\.com\/(?:i\/flow\/login|login|account\/access)/.test(addr)) throw Error("请先在 "+profile+" 登录 X，再点分发。");
        if (!win.name().startsWith(profile+" — ")) throw Error("X 窗口的账号已切换，请检查后重试。");
        // Safari can report the requested tab URL while its document is still about:blank.
        // Only probe readiness here. Every subsequent edit uses the strict URL guard above.
        if (addr===url) {
            const ready=safari.doJavaScript("location.href==="+JSON.stringify(url)+
                " && !!document.querySelector('[data-testid=tweetTextarea_0][contenteditable=true]')",{in:tab});
            if (ready===true) break;
        }
        if(Date.now()>until) throw Error("未找到 X 发帖编辑框，请检查 "+profile+" 的登录和网络。");
        delay(0.25);
    }
    const payload=JSON.parse(read(payloadPath));
    if(payload.format!=="content-workflows.x.v1"||!payload.body?.trim()||!(payload.images || [payload.display]).every(Boolean))throw Error("项目缺少 X 正文或展示图。");
    const images=payload.images || [payload.display];
    const encoded=JSON.stringify(images);
    const script=read(editorPath);
    const matcher=read(editorPath.replace(/[^/]+$/, "topic-matching.js"));
    const captions=read(editorPath.replace(/[^/]+$/, "caption-topics.js"));
    function step(mode) {
        return evaluate("const draft="+JSON.stringify({body:payload.body,count:images.length})+",mode="+JSON.stringify(mode)+";" + matcher + "\n" + captions + "\nreturn ("+script+"\n);");
    }
    const status=step("inspect");
    if(status==="empty") {
        evaluate("window.__cwXImage='';return true;");
        for(let i=0;i<encoded.length;i+=98304) {
            if(evaluate("if(typeof window.__cwXImage!=='string')return false;window.__cwXImage+="+JSON.stringify(encoded.slice(i,i+98304))+";return true;")!==true)throw Error("展示图传输中断。");
        }
        if(step("fill")!=="pending")throw Error("X 页面已有变化，请核对草稿。");
    } else if(status!=="pending"&&status!=="ready") throw Error("请核对当前 X 草稿。");
    const tags = payload.body.match(/#[\p{L}\p{M}\p{N}_]+/gu) || [];
    const end = Date.now() + tags.reduce((ms, tag) => ms + 10000 + Array.from(tag).length * 3500, 90000);
    while(Date.now()<end) {
        if (step("verify") === "ready") {
            const receipt = JSON.parse(evaluate("const topics=window.__cwXTopics; return JSON.stringify({notes:topics?.notes,warnings:topics?.missing});"));
            const status = fillSchedule(payload.schedule);
            return [status, ...(receipt.notes || []).map(note => "TOPIC " + note),
                ...(receipt.warnings || []).map(note => "TOPIC 已跳过 " + note)].join("\n");
        }
        delay(0.25);
    }
    throw Error("X 尚未确认图片或正文，请检查网络、字数与当前草稿。");
    function fillSchedule(schedule) {
        if (!schedule) return evaluate("return Boolean(window.__studioNativeSchedule);") ? "SCHEDULE_REVIEW" : "READY";
        const source = read(editorPath.replace(/[^/]+$/, "native-schedule.js"));
        const request = JSON.stringify(schedule);
        const until = Date.now() + 24000;
        while (Date.now() < until) {
            const result = evaluate("return (" + source + ")('x'," + request + ");");
            if (typeof result === "string" && result.startsWith("SCHEDULE_")) return result;
            delay(0.35);
        }
        return "SCHEDULE_REVIEW";
    }

}

// Safari JavaScript for Automation. Use the selected Safari profile.
ObjC.import("Foundation");
function readFile(path) {
    const data = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null);
    if (!data || data.isNil()) throw Error("无法读取本地分发素材。");
    return ObjC.unwrap(data);
}
function run(args) {
    try { return prepare(args); }
    catch (e) { return "填稿提示：" + (e.message || String(e)) + (e.errorNumber ? "（" + e.errorNumber + "）" : ""); }
}
function prepare([payloadPath, editorPath, token, profile]) {
    if (!["First Account", "Second Account"].includes(profile) || !/^[a-f0-9]{64}$/.test(token)) throw Error("抖音分发目标无效。");
    const base = "https://creator.douyin.com/creator-micro/content/";
    const upload = base + "upload?default-tab=3";
    const post = base + "post/image";
    const marker = "content-workflows.douyin.project";
    const safari = Application("com.apple.Safari");
    safari.activate();
    function profileWindows() {
        return safari.windows().map(w => safari.windows.byId(w.id())).filter(w =>
        w.name() === profile + " — " + w.currentTab().name());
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
    function js(w,t,code) {
        if (!w.name().startsWith(profile + " — ") || !(t.url() || "").startsWith(base)) throw Error("抖音编辑页已切换，请核对草稿。");
        return safari.doJavaScript("(() => { if (!location.href.startsWith("+JSON.stringify(base)+")) throw Error('页面已切换'); const marker="+JSON.stringify(marker)+", token="+JSON.stringify(token)+"; "+code+" })()",{in:t});
    }
    let win, tab, blank;
    for (const w of windows) {
        for (const t of w.tabs()) {
            const current=t.url() || "";
            if (current !== upload && current.split(/[?#]/)[0] !== post) continue;
            const owner=js(w,t,"return sessionStorage.getItem(marker) || ''");
            if (owner === token && current.split(/[?#]/)[0] === post &&
                js(w,t,"return history.state?.contentWorkflowDouyin===token || window.__cwDyUpload===token")) { win=w;tab=t;break; }
            if (current === upload && (!owner || owner===token) && !blank) blank={w,t};
        }
        if(tab) break;
    }
    if (arguments[0][4] === "view") {
        if (!tab) return "DRAFT_MISSING";
        win.currentTab = tab;
        try { win.index = 1; } catch (_) {}
        return "READY";
    }
    if (!tab) {
        win=blank ? blank.w : windows[0];
        if (blank) tab=blank.t;
        else { win.tabs.push(safari.Tab({url:upload}));tab=win.tabs[win.tabs.length-1]; }
    }
    win.currentTab=tab;
    try {win.index=1;} catch(_) {}
    function evaluate(code){return js(win,tab,code);}
    function wait(read,seconds,message) {
        const end=Date.now()+seconds*1000;
        while(Date.now()<end) {if(read()) return;delay(0.15);}
        throw Error(message);
    }
    wait(()=> (tab.url()||"").startsWith(base),20,"请先在 " + profile + " 登录抖音创作者中心。");
    const payload=JSON.parse(readFile(payloadPath));
    if(payload.format!=="content-workflows.douyin.v1") throw Error("抖音分发包格式有误。");
    if (!payload.title || !payload.body || Array.from(payload.title).length > 20 || Array.from(payload.body).length > 1000) {
        throw Error("请将抖音标题控制在 1 至 20 字，正文控制在 1 至 1000 字后重试。");
    }
    let startedUpload=false;
    if(tab.url()===upload) {
        // Some builds describe accepted image types as file extensions or image/*.
        const imageInputs = `[...document.querySelectorAll('input[type=file][multiple]')].filter(el=>{
            const types=el.accept.toLowerCase().split(',').map(s=>s.trim());
            return types.some(t=>['image/png','image/*','.png'].includes(t)) &&
                !types.some(t=>t.startsWith('video/')||t==='.mp4');
        })`;
        let landing = "加载中";
        try {
            wait(()=>{
                if(!win.name().startsWith(profile+" — ")) throw Error("Safari 账号窗口已切换");
                const target=tab.url()||"";
                if(!target.startsWith(base)) {
                    if(/^https:\/\/(?:creator|sso|passport)\.douyin\.com\//.test(target))throw Error("请在 "+profile+" 登录抖音创作者中心后重试");
                    landing="未进入创作者中心";return false;
                }
                const state=safari.doJavaScript(`(()=>{
                    if(location.origin!=="https://creator.douyin.com")return "加载中";
                    if(location.pathname!=="/creator-micro/content/upload")return "跳转中";
                    if((${imageInputs}).length===1)return "ready";
                    const text=document.body?.innerText||"";
                    if(/扫码登录|登录后即可|手机号登录|验证码登录|请先登录/.test(text))return "需要登录";
                    if(/网络异常|网络错误|重新加载/.test(text))return "网页加载失败";
                    if(!text.trim())return "页面空白";
                    if(document.querySelector('input[type=file]'))return "已加载其他上传类型";
                    return "网页已打开，未显示图文上传区";
                })()`,{in:tab});
                landing=state||"加载中";
                if(landing==="需要登录")throw Error("请在 "+profile+" 登录抖音创作者中心后重试");
                return landing==="ready";
            },30,"upload unavailable");
        } catch(e) {
            if(e.message==="upload unavailable")throw Error("抖音"+landing+"，请在 "+profile+" 打开「发布图文」后重试");
            throw e;
        }
        const start=evaluate("if(location.href!=="+JSON.stringify(upload)+" || (sessionStorage.getItem(marker) && sessionStorage.getItem(marker)!==token)) return false;window.__cwDyChunks=[];return true");
        if(!start) throw Error("当前上传页已变化。");
        const images=JSON.stringify(payload.images || [payload.display,payload.order]);
        for(let n=0;n<images.length;n+=98304) {
            if(!evaluate("if(!Array.isArray(window.__cwDyChunks))return false;window.__cwDyChunks.push("+JSON.stringify(images.slice(n,n+98304))+");return true"))throw Error("传送发布图中断。");
        }
        const result=evaluate(`
            if(location.href!==${JSON.stringify(upload)})return false;
            const inputs=${imageInputs};
            if(inputs.length!==1)return false;
            const bytes=JSON.parse(window.__cwDyChunks.join(''));delete window.__cwDyChunks;
            const transfer=new DataTransfer();
            bytes.forEach((image,i)=>transfer.items.add(new File([Uint8Array.from(atob(image),c=>c.charCodeAt(0))],'image-'+(i+1)+'.png',{type:'image/png'})));
            sessionStorage.setItem(marker,token);window.__cwDyUpload=token;
            inputs[0].files=transfer.files;inputs[0].dispatchEvent(new Event('change',{bubbles:true}));return true;`);
        startedUpload=true;
        if(!result)throw Error("未找到唯一可用的抖音图文上传框。");
    }
    wait(()=> (tab.url()||"").split(/[?#]/)[0]===post,100,"抖音还未进入图文编辑页，请检查图片上传状态。");
    const script=readFile(editorPath).trim();
    const matcher = readFile(editorPath.replace(/[^/]+$/, "topic-matching.js"));
    const text=JSON.stringify({title:payload.title,body:payload.body,exactTopics:payload.exactTopics===true,count:payload.images?.length ?? 2});
    const tailTopics = payload.body.match(/(?:^|\s)((?:#[^#\s]+\s*)+)$/u)?.[1].trim().split(/\s+/) || [];
    const topicSearchTime = tailTopics.reduce((time, tag) => time + 10 + Array.from(tag).length * 5, 45);
    // The upload form and editor share a document during the site's SPA transition.
    // Only this document may resume an interrupted fill. A manually opened tab is read-only.
    const canResume = startedUpload || evaluate("return window.__cwDyUpload===token && history.state?.contentWorkflowDouyin!==token");
    let wrote=false;
    wait(()=>{
        const ready=evaluate("try { if(location.pathname!='/creator-micro/content/post/image'||sessionStorage.getItem(marker)!==token) throw Error('抖音编辑页已切换');"+
            "const draft="+text+";const canFill="+(canResume && !wrote)+";" + matcher + "\nreturn ("+script+"\n) } catch(e) {return 'ERROR '+e.message}");
        if(typeof ready==="string" && ready.startsWith("ERROR ")) throw Error(ready.slice(6));
        if(ready==="CHECK") wrote=true;
        if(ready==="READY") {
            evaluate("history.replaceState({...history.state,contentWorkflowDouyin:token},'');delete window.__cwDyUpload;return true");
            return true;
        }
        return false;
    },topicSearchTime,"图片或文案尚未完整核对，请在抖音编辑页检查。");
    const receipt = JSON.parse(evaluate("return JSON.stringify(window.__cwDyTopicReceipt || {});"));
    const status = fillSchedule(payload.schedule);
    return [status, ...(receipt.notes || []).map(note => "TOPIC " + note),
        ...(receipt.warnings || []).map(note => "TOPIC 已跳过 " + note)].join("\n");
    function fillSchedule(schedule) {
        if (!schedule) return evaluate("return Boolean(window.__studioNativeSchedule);") ? "SCHEDULE_REVIEW" : "READY";
        const source = readFile(editorPath.replace(/[^/]+$/, "native-schedule.js"));
        const request = JSON.stringify(schedule);
        const until = Date.now() + 24000;
        while (Date.now() < until) {
            const result = evaluate("if(location.pathname!=='/creator-micro/content/post/image'||sessionStorage.getItem(marker)!==token) return 'SCHEDULE_REVIEW'; return (" + source + ")('douyin'," + request + ");");
            if (typeof result === "string" && result.startsWith("SCHEDULE_")) return result;
            delay(0.35);
        }
        return "SCHEDULE_REVIEW";
    }

}

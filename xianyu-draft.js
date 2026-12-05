ObjC.import("Foundation");
function readFile(path) {
    const data=$.NSString.stringWithContentsOfFileEncodingError(path,$.NSUTF8StringEncoding,null);
    if(!data || data.isNil()) throw Error("无法读取闲鱼分发素材");
    return ObjC.unwrap(data);
}
function run(args) {
    try { return prepare(args); }
    catch(e) { return "填稿提示："+(e.message||String(e))+(e.errorNumber?"（"+e.errorNumber+"）":""); }
}
function prepare([payloadPath,editorPath,token,profile,mode]) {
    if(!["First Account","Second Account"].includes(profile)||!/^[a-f0-9]{64}$/.test(token)) throw Error("闲鱼分发目标无效");
    const post="https://author.goofish.com/#/post", base="https://author.goofish.com/";
    const safari=Application("com.apple.Safari");
    safari.activate();
    function wait(read,seconds,reason){
        const end=Date.now()+seconds*1000;
        do { const result=read(); if(result)return result; delay(.20); } while(Date.now()<end);
        throw Error(reason);
    }
    function windows(){return safari.windows().map(w=>safari.windows.byId(w.id())).filter(w=>w.name()===profile+" — "+w.currentTab().name());}
    let group=windows();
    if(!group.length && mode==="opened") {
        for(let i=0;i<40 && !group.length;i++){delay(.2);group=windows();}
    }
    if(!group.length)return "PROFILE_WINDOW_MISSING";
    function js(w,t,code) {
        if(!w.name().startsWith(profile+" — ")||t.url()!==post)throw Error("闲鱼页面已切换，请检查账号和登录状态");
        const result=safari.doJavaScript("(()=>{try{if(location.href!=="+JSON.stringify(post)+")throw Error('闲鱼编辑页已切换');const token="+JSON.stringify(token)+";return JSON.stringify({value:(()=>{"+code+"})()})}catch(e){return JSON.stringify({error:e.message})}})()",{in:t});
        const parsed=JSON.parse(result);
        if(parsed.error)throw Error(parsed.error);
        return parsed.value;
    }
    let owned,blank,landing;
    for(const w of group) {
        for(const t of w.tabs()){
            const url=t.url()||"";
            if(url===post){
                // Safari may expose the destination URL before its document has committed.
                if(!safari.doJavaScript("location.href === "+JSON.stringify(post),{in:t}))continue;
                const status=js(w,t,"const state=window.__cwXianyuDraft;return {owned:state?.token===token,confirmed:!!state?.confirmed && document.querySelectorAll('.ant-upload-list-item-done').length===(state.count ?? 3),empty:!state && !document.querySelector('.ant-upload-list-picture-card .anticon-spin') && !!document.querySelector('.ant-upload-list-picture-card input[type=file]') && !document.querySelector('.ant-upload-list-item') && document.querySelector('input[placeholder*=请输入标题]')?.value==='' && document.querySelector('textarea[placeholder*=写正文]')?.value===''}");
                if(status.owned && (mode!=="view"||status.confirmed))owned={w,t};
                else if(status.empty&&!blank)blank={w,t};
            } else if([base+"#/contentManager",base+"#/home"].includes(url) && !landing) landing={w,t};
        }
    }
    if(mode==="view" && !owned)return "DRAFT_MISSING";
    const w=(owned||blank||landing||{w:group[0]}).w;
    let t;
    if(owned||blank) t=(owned||blank).t;
    else if(landing) {
        t=landing.t;
        const opened=safari.doJavaScript("(()=>{let a=document.querySelector('a[href=\"#/post\"]');if(a){a.click();return true}return false})()",{in:t});
        if(!opened){w.tabs.push(safari.Tab({url:post}));t=w.tabs[w.tabs.length-1];}
    } else { w.tabs.push(safari.Tab({url:post}));t=w.tabs[w.tabs.length-1]; }
    w.currentTab=t;try{w.index=1;}catch(_){}
    if(mode==="view")return "READY";
    wait(()=>{const url=t.url()||"";if(url.includes("goofish.com/login"))throw Error("请在 "+profile+" 登录闲鱼创作者平台后重试");return url===post && safari.doJavaScript("location.href === "+JSON.stringify(post),{in:t});},25,"未进入闲鱼图文编辑页，请检查登录状态");
    const p=JSON.parse(readFile(payloadPath));
    if(p.format!=="content-workflows.xianyu.v1"||!(p.images || [p.display,p.order,p.preview]).every(x=>typeof x==="string"&&x.length)||!p.title.trim()||!p.body.trim()||p.title.length>20||p.body.length>1000)throw Error("请核对闲鱼配图，标题限20字，正文限1000字");
    const editor=readFile(editorPath).trim(),draft=JSON.stringify({title:p.title,body:p.body,count:p.images?.length ?? 3});
    function edit(action,extra){
        return js(w,t,"const action="+JSON.stringify(action)+",draft="+draft+";"+(extra||"")+";return ("+editor+"\n)");
    }
    const status=()=>edit("status");
    wait(()=>status().ready,25,"找不到闲鱼上传区、标题或正文，请检查登录状态");
    edit("claim");
    const s=edit("resume");
    if(s.confirmed){
        if(s.done===(p.images?.length ?? 3) && s.total===s.done)return "READY";
        throw Error("已有草稿的图片已更改，请在闲鱼核对");
    }
    const images=p.images || [p.display,p.order,p.preview];
    for(let i=0;i<images.length;i++){
        const current=status();
        if(current.sent<=i){
            if(current.sent!==i||current.done!==i||current.total!==i)throw Error("闲鱼上传列表发生变化，请检查编辑页");
            js(w,t,"if(window.__cwXianyuDraft?.token!==token)throw Error('草稿已切换');window.__cwXianyuDraft.chunks=[];return true");
            for(let n=0;n<images[i].length;n+=131072)js(w,t,"const s=window.__cwXianyuDraft;if(s?.token!==token||!s.chunks)throw Error('传送中断');s.chunks.push("+JSON.stringify(images[i].slice(n,n+131072))+");return true");
            edit("upload","const index="+i+",filename="+JSON.stringify("image-"+(i+1)+".png"));
        }
        wait(()=>status().done>=i+1,70,"闲鱼尚未确认第"+(i+1)+"张图片上传成功，请检查网页提示与闲鱼登录状态后重试");
    }
    edit("write");
    wait(()=>edit("verify"),8,"闲鱼标题或正文未核对成功");
    return "READY";
}

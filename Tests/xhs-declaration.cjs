const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const source = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const declaration = source("xhs-declaration.js");
const target = "笔记含AI合成内容";

function mock({selected = false, stuck = false, duplicate = false} = {}) {
    const clicks = [], nodes = [];
    function element(text, parentElement, action) {
        const el = {
            innerText: text, get textContent() { return this.innerText; }, parentElement,
            getClientRects: () => el.hidden ? [] : [{}], closest: () => null, matches: () => false,
            scrollIntoView() {}, querySelector: () => null,
            contains(child) { return child === this || Boolean(child.parentElement && this.contains(child.parentElement)); },
            click() { clicks.push(this.innerText); action?.(); }
        };
        nodes.push(el);
        return el;
    }
    const body = element("发布笔记", null);
    const settings = element("内容设置 原创声明", body);
    element("内容设置", settings);
    element("原创声明", settings);
    element("发布", body);
    element(target, element("预览", body));
    const menu = element("虚构演绎，仅供娱乐 笔记含AI合成内容 内容包含营销广告", body);
    const trigger = element(selected ? target : "添加内容类型声明", settings, () => {
        option.hidden = false;
        if (duplicate) element(target, menu);
    });
    const option = element("笔记含 AI 合成内容", menu, () => {
        if (!stuck) { trigger.innerText = target; option.hidden = true; }
    });
    option.hidden = true;
    const document = {body, querySelectorAll: () => nodes};
    const context = {document, getComputedStyle: () => ({visibility: "visible"})};
    const run = vm.runInNewContext(declaration, context);
    const flow = {};
    return {poll: () => run(flow), clicks, option, trigger, context};
}
test("read back the selected form value twice, never click publish or original declaration", () => {
    const page = mock();
    assert.equal(page.poll(), "pending");
    assert.equal(page.poll(), "pending");
    assert.equal(page.poll(), "pending");
    assert.equal(page.poll(), "confirmed");
    assert.deepEqual(page.clicks, ["添加内容类型声明", "笔记含 AI 合成内容"]);
});
test("existing selection is not toggled", () => {
    const page = mock({selected:true});
    page.poll();
    assert.equal(page.poll(), "confirmed");
    assert.deepEqual(page.clicks, []);
});
test("dropdown, preview and failed click cannot prove a declaration", () => {
    const page = mock({stuck:true});
    for (let n=0; n<10; n++) assert.equal(page.poll(), "pending");
    assert.equal(page.clicks.length, 2);
    page.trigger.hidden = true;
    assert.equal(page.poll(), "pending");
});
test("multiple choices fail safely", () => {
    const page = mock({duplicate:true});
    page.poll();
    assert.throws(page.poll, /不唯一/);
    assert.equal(page.clicks.length, 1);
});
test("video requires matching draft token and explicit flag", () => {
    const page = mock();
    const base = "https://creator.xiaohongshu.com/publish/publish?target=video";
    const job = {token:"a"}, draft = {platform:"xiaohongshu"};
    const fill = () => vm.runInNewContext(source("video-fill.js"), {...page.context, draft, base, URL, location:new URL(base),
        stateKey:"job", token:"a", window:{job}, sessionStorage:{getItem:()=>"submitted"}, mode:"declare-ai",
        xhsDeclaration:vm.runInNewContext(declaration, page.context)});
    assert.equal(fill(), "wait");
    draft.declareAI = true;
    job.token = "b";
    assert.equal(fill(), "wait");
    assert.deepEqual(page.clicks, []);
    job.token = "a";
    for(let i=0;i<3;i++) assert.equal(fill(), "pending");
    assert.equal(fill(), "confirmed");
});
test("image draft only returns READY once declaration is verified, opt-out leaves page alone", () => {
    function fill(declareAI, stuck) {
        const page = mock({stuck});
        let time = 0;
        const digest = "a".repeat(64);
        const url = "https://creator.xiaohongshu.com/publish/publish?target=image#content-tools-" + digest;
        const tab = {url:()=>url,name:()=>"小红书"};
        const win = {currentTab:()=>tab,id:()=>1,name:()=>"Second Account — 小红书",tabs:{whose:()=>()=>[tab]}};
        const windows = Object.assign(()=>[win],{byId:()=>win});
        const window = {["__contentWorkflow_"+digest]:{state:"done"}};
        const safari = {activate(){}, windows,doJavaScript(code){
            return vm.runInNewContext(code, {...page.context, window, location:{href:url}});
        }};
        const driver = {Application:()=>safari, ObjC:{import(){},unwrap:t=>t.value},
            $:{NSString:{stringWithContentsOfFileEncodingError:file=>({isNil:()=>false,
                value:file==="draft" ? JSON.stringify({declareAI,body:"x"}) : source(file)})}},
            Date:{now:()=>time},delay:seconds=>{time+=seconds*1000;}};
        const output = vm.runInNewContext(source("safari-draft.js") + '\nrun(["draft","xiaohongshu-fill.js","'+digest+'","Second Account"])',driver);
        return {output,clicks:page.clicks};
    }
    assert.deepEqual(fill(false,false),{output:"READY",clicks:[]});
    assert.equal(fill(true,false).output,"READY");
    assert.match(fill(true,true).output,/未确认「笔记含AI合成内容」/);
});

function creatorSelect({ignoreFirstFocus=false, refuse=false, other=false}={}) {
    const page = mock(), doc = page.context.document, nodes = doc.querySelectorAll();
    const settings = nodes.find(e=>e.innerText==="内容设置").parentElement;
    const actions=[];
    let open=false;
    const base={...page.trigger,getBoundingClientRect:()=>({width:300}),getAttribute:()=>null};
    const value={...base,innerText:other?"内容包含营销广告":"添加内容类型声明"};
    const control={...base,querySelector:()=>value,scrollIntoView(){actions.push("scroll");},
        focus(){actions.push("focus");if(ignoreFirstFocus){ignoreFirstFocus=false;return;}doc.activeElement=control;open=true;}};
    const row={...base,innerText:target,click(){actions.push("choose");open=false;doc.activeElement=null;if(!refuse)value.innerText=target;}};
    const name={...base,innerText:target,closest:s=>s===".d-option"?row:null,getBoundingClientRect:()=>({width:open?306:0})};
    settings.querySelector=s=>s===".declaration-control"?control:null;
    settings.querySelectorAll=()=>[control];
    doc.querySelectorAll=s=>s.startsWith(".d-options")?[name]:nodes;
    return {...page,actions};
}
test("Safari creator select needs focus, ignores hidden mounted options and retries lost focus",()=>{
    const p=creatorSelect({ignoreFirstFocus:true});
    for(let i=0;i<5;i++)assert.equal(p.poll(),"pending");
    assert.equal(p.poll(),"confirmed");
    assert.deepEqual(p.actions,["scroll","focus","focus","choose"]);
    assert.deepEqual(p.clicks,[]);
});
test("closed menu without a selected value never passes or repeats selection",()=>{
    const p=creatorSelect({refuse:true});
    for(let i=0;i<12;i++)assert.equal(p.poll(),"pending");
    assert.deepEqual(p.actions,["scroll","focus","choose"]);
});
test("leave unrelated declarations alone",()=>{
    const p=creatorSelect({other:true});
    for(let i=0;i<6;i++)assert.equal(p.poll(),"pending");
    assert.deepEqual(p.actions,[]);
});

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const fill = new vm.Script(source("video-fill.js"));
const controls = new vm.Script("(" + source("overseas-video-fill.js") + ")");
const bytes = Buffer.from([0, 255, 9, 35, 128, 42, 123, 1, 2, 10]);

const targets = {
    tiktok:"https://www.tiktok.com/tiktokstudio/upload?lang=en",
    instagram:"https://www.instagram.com/",
    facebook:"https://www.facebook.com/reels/create/",
    youtube:"https://studio.youtube.com/",
    x:"https://x.com/compose/post",
    douyin:"https://creator.douyin.com/creator-micro/content/upload",
    xiaohongshu:"https://creator.xiaohongshu.com/publish/publish?target=video",
    bilibili:"https://member.bilibili.com/platform/upload/video/frame"
};
function composer(platform = "tiktok") {
    const base = targets[platform];
    const token = "a".repeat(64), marker = "#studio-video-" + token;
    const stateKey = "__studioVideoDraft", storage = new Map(), window = {};
    const visible = {getClientRects: () => [{}], closest: () => null};
    const caption = {...visible, value:""};
    const changes = [];
    let input;
    const document = {
        visibilityState:"visible", hasFocus:()=>true, defaultView:{Event},
        querySelectorAll(selector) {
            if (selector === 'input[type="file"]:not(:disabled)') return input ? [input] : [];
            if (selector.includes("contenteditable")) return [caption];
            return [];
        }
    };
    const mount = () => {
        if (input) input.isConnected = false;
        input = {
            isConnected:true, ownerDocument:document, files:[], accept:"video/mp4",
            closest: selector => ['[role="dialog"]','.upload-wrapper','.bcc-upload-wrapper',
                'ytcp-uploads-file-picker, ytcp-uploads-dialog'].includes(selector) ? visible : null,
            matches: selector => selector.includes('input'),
            dispatchEvent(event) { changes.push([this, event.type]); }
        };
        return input;
    };
    const first = mount();
    const draft = {platform, size:bytes.length, fileName:"sample.mp4", mimeType:"video/mp4", body:"text"};
    const context = vm.createContext({
        window, document, draft, location:new URL(base + marker), token, base, marker, stateKey,
        URL, URLSearchParams, File, Blob, atob, Event,
        DataTransfer:class { files = []; items = {add: file => this.files.push(file)}; },
        sessionStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)}
    });
    if (platform === "bilibili") context.location.searchParams.set("studio_video_draft", token);
    if (["tiktok","instagram","youtube","facebook"].includes(platform)) {
        context.overseasControls = controls.runInContext(context);
    }
    const step = mode => {context.mode = mode; return fill.runInContext(context);};
    const receive = part => assert.equal(window[stateKey].receive(part.toString("base64")), "received");
    assert.equal(step("begin"), "transfer");
    return {step, receive, mount, first, changes, caption, window, stateKey, context};
}

for (const platform of Object.keys(targets)) {
    test(platform + " remount at 10% keeps the bytes and delivers one change to the current file input", async () => {
        const page = composer(platform);
        page.receive(bytes.subarray(0,1));
        const replacement = page.mount();
        page.receive(bytes.subarray(1));
        if (platform === "instagram") assert.equal(page.step("instagram-handoff-ready"), "available");
        assert.equal(page.step("upload"), "submitted");
        assert.equal(page.first.files.length, 0);
        assert.equal(page.changes.length, 1);
        assert.equal(page.changes[0][0], replacement);
        assert.equal(page.changes[0][1], "change");
        assert.equal(replacement.files.length, 1);
        const file = replacement.files[0];
        assert.equal(file.name, "sample.mp4");
        assert.equal(file.type, "video/mp4");
        assert.deepEqual(Buffer.from(await file.arrayBuffer()), bytes);
        assert.equal(page.step("begin"), "submitted");
        assert.equal(page.changes.length, 1);
    });
}

for (const conflict of ["caption", "selected file", "other draft"]) {
    test("TikTok protects " + conflict + " after a remount", () => {
        const page = composer();
        page.receive(bytes);
        const input = page.mount();
        if (conflict === "caption") page.caption.value = "user edit";
        if (conflict === "selected file") input.files = [new File(["private"], "user.mp4")];
        if (conflict === "other draft") page.window[page.stateKey] = {token:"b".repeat(64)};
        const original = input.files;
        let result;
        try { result = page.step("upload"); }
        catch (error) {
            assert.match(error.message, /草稿|控件|投稿页|已变化|已切换|已有内容/);
            result = "rejected";
        }
        assert.notEqual(result, "submitted");
        assert.equal(page.changes.length, 0);
        assert.equal(page.first.files.length, 0);
        assert.equal(input.files, original);
        if (conflict === "caption") assert.equal(page.caption.value, "user edit");
    });
}

test("TikTok waits for the new picker after the last chunk without resending bytes", async () => {
    const page = composer();
    page.receive(bytes);
    page.first.isConnected = false;
    assert.equal(page.step("upload"), "upload-wait");
    assert.equal(page.changes.length, 0);
    const current = page.mount();
    assert.equal(page.step("upload"), "submitted");
    assert.deepEqual(Buffer.from(await current.files[0].arrayBuffer()), bytes);
    assert.equal(page.changes.length, 1);
});

test("only an owned incomplete transfer can restart after a reload", async () => {
    const page = composer();
    page.receive(bytes.subarray(0,1));
    const previous = page.window[page.stateKey];
    delete page.window[page.stateKey];
    assert.equal(previous.receive("AA=="), "transfer-lost");
    assert.equal(page.step("resume-transfer"), "transfer");
    page.receive(bytes);
    assert.equal(page.step("upload"), "submitted");
    assert.deepEqual(Buffer.from(await page.first.files[0].arrayBuffer()), bytes);
    assert.equal(page.step("resume-transfer"), "transfer-changed");
    page.step("discard");
    assert.equal(page.step("submission"), "submitted");
    assert.equal(page.changes.length, 1);
});

test("receipt-only check cannot approve missing media, a changed caption, pending topics or a different draft",()=>{
    const page = composer();
    page.receive(bytes);
    assert.equal(page.step("upload"), "submitted");
    const {context, caption, step, window, stateKey} = page;
    vm.runInContext(source("topic-matching.js")+"\n"+source("caption-topics.js"),context);
    const fields = window[stateKey];
    context.draft.covers = [{ratio:"9:16"}];
    context.draft.body = "text #requested";
    context.draft.topics = ["requested"];
    caption.value = "text #selected";
    caption.getAttribute = () => null;
    caption.ownerDocument = {getElementById:()=>null};
    caption.querySelectorAll = () => [{textContent:"#selected"}];
    const query = context.document.querySelectorAll;
    const flow = fields.captionTopicFlow = {expected:caption.value, complete:true, used:["selected"],notes:["replacement"],missing:[]};
    assert.equal(step("final-receipt"),"wait");
    context.document.querySelectorAll = selector => selector.includes(".info-status.success")
        ? [{getClientRects:()=>[{}],innerText:"Uploaded"}] : query(selector);
    const read = () => JSON.parse(step("final-receipt").slice("confirmed ".length));
    assert.equal(read().cover,false);
    fields.overseasCover = {confirmed:true};
    assert.deepEqual(read(),{notes:["replacement"],skips:[],cover:true});
    flow.complete = false;
    assert.equal(step("final-receipt"),"wait");
    flow.complete = true;
    caption.value = "changed";
    assert.equal(step("final-receipt"),"wait");
    assert.equal(caption.value,"changed");
    caption.value = flow.expected;
    fields.token = "z".repeat(64);
    assert.equal(step("final-receipt"),"wait");
    assert.equal(page.changes.length,1);
});

test("a slow shared picker yields only between completed topic selections",()=>{
    const {receive,step,context,caption,window,stateKey}=composer();
    receive(bytes);
    assert.equal(step("upload"),"submitted");
    vm.runInContext(source("topic-matching.js")+"\n"+source("caption-topics.js"),context);
    context.draft.body="text #one #two";
    context.draft.topics=["one","two"];
    context.chunk="yield-between-topics";
    const flow=window[stateKey].captionTopicFlow={expected:"text",index:0,missing:[],used:[],notes:[],
        pending:{prefix:"text ",original:"text #one",query:"#one",at:Date.now(),clickedAt:Date.now(),selected:{name:"one"}}};
    caption.value="text #one";
    caption.ownerDocument=context.document;
    caption.matches=()=>true;
    caption.querySelectorAll=()=>[];
    assert.equal(step("caption-topics"),"wait");
    assert.equal(flow.index,0);
    caption.querySelectorAll=()=>[{textContent:"#one"}];
    assert.equal(step("caption-topics"),"caption-topics-yield");
    assert.equal(flow.index,1);
    assert.equal(flow.pending,undefined);
    assert.deepEqual(flow.used,["one"]);
    assert.equal(flow.expected,"text #one");
});

test("Instagram recognizes its empty load error even after losing the marker, never an occupied draft",()=>{
    const {step,context,window,stateKey}=composer("instagram");
    const doc=context.document;
    doc.title="Page couldn't load • Instagram";
    doc.body={innerText:"Something went wrong. There's an issue and the page could not be loaded."};
    doc.querySelector=()=>null;
    assert.notEqual(step("begin"),"instagram-load-error");
    delete window[stateKey];
    context.sessionStorage.getItem=()=>null;
    assert.equal(step("begin"),"instagram-load-error");
    let reloads=0;
    context.location.reload=()=>reloads++;
    assert.equal(step("retry-instagram-page"),"reloading");
    assert.equal(reloads,1);
    context.location.hash="";
    assert.equal(step("begin"),"instagram-load-error");
    assert.equal(step("retry-instagram-page"),"instagram-load-error");
    assert.equal(reloads,1);
    doc.querySelector=()=>({});
    assert.equal(step("begin"),"wait");
    doc.querySelector=()=>null;
    context.location.hash="#studio-video-"+"b".repeat(64);
    assert.equal(step("begin"),"wait");
    context.location.hash="";
    doc.title="Instagram";
    assert.equal(step("begin"),"wait");
});

test("an inactive Safari picker releases the lock, then resumes without shortening or duplicating",()=>{
    const {receive,step,context,caption,window,stateKey}=composer();
    receive(bytes);
    assert.equal(step("upload"),"submitted");
    vm.runInContext(source("topic-matching.js")+"\n"+source("caption-topics.js"),context);
    context.draft.body="text #one #two";
    context.draft.topics=["one","two"];
    const flow=window[stateKey].captionTopicFlow={expected:"text",index:0,
        pending:{prefix:"text ",original:"text #one",query:"#one",at:Date.now()-9000}};
    caption.value="text #one";
    caption.ownerDocument=context.document;
    caption.matches=()=>false;
    caption.closest=()=>null;
    caption.getAttribute=()=>null;
    caption.querySelectorAll=()=>[];
    context.document.visibilityState="hidden";
    assert.equal(step("caption-topics"),"wait");
    flow.pausedAt-=2000;
    assert.equal(step("caption-topics"),"caption-topics-inactive");
    assert.equal(step("verify-passive"),"caption-topics-editable");
    context.document.visibilityState="visible";
    assert.equal(step("caption-topics"),"wait");
    assert.equal(flow.pausedAt,undefined);
    assert.equal(flow.pending.query,"#one");
    assert.equal(flow.pending.splitQuery,undefined);
    assert.equal(caption.value,"text #one");
});

test("only a blank marked TikTok shell with no saved transfer or composer can reload",()=>{
    const {step,context,window,stateKey}=composer();
    let reloads=0;
    const doc=context.document;
    doc.title="TikTok Studio";
    doc.readyState="loading";
    doc.querySelector=()=>null;
    context.location.reload=()=>reloads++;
    step("retry-empty-page");
    assert.equal(reloads,0);
    delete window[stateKey];
    context.sessionStorage.getItem=()=>null;
    assert.equal(step("begin"),"tiktok-empty-page");
    assert.equal(step("retry-empty-page"),"reloading");
    assert.equal(reloads,1);
    doc.querySelector=()=>({});
    step("retry-empty-page");
    doc.querySelector=()=>null;
    doc.body={innerText:"Description"};
    doc.readyState="complete";
    step("retry-empty-page");
    context.location.hash="#other";
    doc.body.innerText="";
    step("retry-empty-page");
    assert.equal(reloads,1);
});

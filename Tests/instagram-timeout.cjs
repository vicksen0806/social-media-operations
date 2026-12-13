// Simulate the Safari JXA driver and lose one reply after a command has run.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const driver = fs.readFileSync(path.join(__dirname, "..", "video-draft.js"), "utf8");
function run({fault, platform = "instagram", lost = false, foreign = false, persistent = false, busy = false, transfer = false}) {
    const token = "d".repeat(64);
    let now = 0, read = false, didFail = false, advanced = false, reply;
    const calls = [];
    let opens = 0, submitted = 0;
    const original = {url: () => "https://example.test", index: () => 1};
    let active = original;
    const pages = [original];
    const host = {
        name: () => "First Account — editor", id: () => 1, index: () => 1,
        tabs: Object.assign(() => pages, {
            push: page => pages.push(page), whose: ({url}) => () => pages.filter(p => p.url() === url)
        }),
        get currentTab() { return () => active; }, set currentTab(value) { active = value; }
    };
    const browser = {
        windows: Object.assign(() => [host], {id: () => [1], byId: () => host}),
        Tab({url}) { return {url: () => url, index: () => 2}; },
        frontmost: () => true,
        doJavaScript(code, {in: tab}) {
            const mode = code.includes("transfer.receive") ? "chunk" : code.match(/,mode="([^"]+)"/)?.[1];
            calls.push([mode, active === tab]);
            if (transfer) {
                if (mode === "resume-transfer") return foreign ? "transfer-changed" : "transfer";
                if (mode === fault && (!didFail || persistent)) {
                    didFail = true;
                    return mode === "chunk" ? "transfer-lost" : "upload-wait";
                }
                if (mode === "upload") submitted++;
            }
            if (!mode) return vm.runInNewContext(code, {window:{__studioVideoReply: reply}});
            if (mode === "probe") return foreign ? "other" : "owned";
            const value = ({"reel-review-status":"available","instagram-handoff-ready":"available","instagram-upload-started":"available",begin:"transfer", chunk:"received", upload:"submitted", "verify-passive":
                fault === "advance-composer" && !advanced ? "advance-composer" : "ready", "advance-composer":"wait"})[mode] || "";
            if (mode === "advance-composer") advanced = true;
            if (!transfer && mode === fault && (!didFail || persistent)) {
                didFail = true;
                if (!lost && code.includes("__studioVideoReply=")) {
                    // Execute the real reply wrapper with a simulated page response.
                    const wrapper = code.slice(0, code.indexOf("const result=")) + "const result=" + JSON.stringify(value) +
                        code.slice(code.indexOf(";if(sessionStorage.getItem("));
                    const window = {};
                    vm.runInNewContext(wrapper, {window, sessionStorage: {getItem: () => "submitted"}});
                    reply = window.__studioVideoReply;
                }
                throw Object.assign(Error("AppleEvent timed out."), {errorNumber: -1712});
            }
            return value;
        }
    };
    const payload = JSON.stringify({platform, size:1, videoPath:"/file", body:"Copy", fileName:"test.mp4", covers:[]});
    const $ = () => ({writeToFileAtomicallyEncodingError() {}});
    $.NSString = {stringWithContentsOfFileEncodingError: file => ({isNil: () => false, value:file === "/data" ? payload : ""})};
    $.NSFileManager = {defaultManager: {fileExistsAtPath: () => false}};
    $.NSFileHandle = {
        fileHandleForUpdatingAtPath: () => ({isNil: () => false, fileDescriptor:1}),
        fileHandleForReadingAtPath: () => ({open: ++opens, isNil: () => false, readDataOfLength() {
            const length = read === opens ? 0 : 1;
            read = opens;
            return {length, base64EncodedStringWithOptions: () => ({value:"AA=="})};
        }})
    };
    $.flock = (_, op) => { if (op === 6 && busy) {busy = false; return 1;} return 0; };
    const result = vm.runInNewContext(driver + "\nrun(args)", {
        $, ObjC: {import(){}, bindFunction(){}, unwrap: item=>item.value}, Application: () => browser,
        Date: {now:()=>now}, delay:seconds => {now += seconds * 1000;},
        args:["/data","/code/video-fill.js",token,"First Account","normal","/stop","/lock","background"]
    });
    assert.ok(didFail, "timeout injected");
    assert.equal(active, platform === "x" ? pages[1] : original); // X stays selected for manual review.
    assert.equal(pages.length, 2);
    if (!transfer) assert.equal(calls.filter(([mode]) => mode === "upload").length, 1);
    assert.equal(calls.some(([mode]) => ["post","publish","submit","schedule"].includes(mode)), false);
    return {result, opens, submitted, attempts:calls.filter(([mode])=>mode===fault).map(([,focused])=>focused)};
}
for (const platform of ["instagram","tiktok","x"]) {
    test(platform + " retries passive checks under the shared foreground lock",()=>{
        const {result, attempts} = run({platform, fault:"verify-passive", busy:true});
        assert.equal(result, "READY");
        assert.deepEqual(attempts, [false,true]);
    });
}
for (const fault of ["upload","advance-composer"]) {
    test(fault + " recovers the completed command without replay",()=>{
        const {result, attempts} = run({fault});
        assert.equal(result, "READY");
        assert.deepEqual(attempts,[fault === "upload"]);
    });
}
test("unconfirmed edit, other draft and persistent timeout fail closed",()=>{
    assert.match(run({fault:"advance-composer",lost:true}).result,/未确认上一步/);
    const foreign = run({fault:"verify-passive",foreign:true});
    assert.match(foreign.result,/投稿页已切换/);
    assert.equal(foreign.attempts.length,1);
    const repeated = run({fault:"verify-passive",persistent:true});
    assert.match(repeated.result,/timed out/);
    assert.equal(repeated.attempts.length,2);
});

test("Safari loss before handoff restarts once and never resends to the platform",()=>{
    const reload = {platform:"tiktok", transfer:true, fault:"chunk"};
    const recovered = run(reload);
    assert.equal(recovered.result,"READY");
    assert.equal(recovered.opens,2);
    assert.equal(recovered.submitted,1);
    const changed = run({...reload,foreign:true});
    assert.match(changed.result,/已停止重传/);
    assert.equal(changed.opens,1);
    assert.equal(changed.submitted,0);
    const repeated = run({...reload,persistent:true});
    assert.match(repeated.result,/多次丢失视频缓存/);
    assert.equal(repeated.opens,2);
    assert.equal(repeated.submitted,0);
});
test("Safari waits for the upload control without re-reading the file",()=>{
    const missing = {platform:"tiktok", transfer:true, fault:"upload"};
    const recovered = run(missing);
    assert.equal(recovered.result,"READY");
    assert.equal(recovered.opens,1);
    assert.equal(recovered.submitted,1);
    const repeated = run({...missing,persistent:true});
    assert.match(repeated.result,/未找到唯一可用/);
    assert.equal(repeated.opens,1);
    assert.equal(repeated.submitted,0);
});

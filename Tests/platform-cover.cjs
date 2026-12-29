// Offline preview check. No account, browser session or network required.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "..", "overseas-video-fill.js"), "utf8");

function fixture(platform) {
    const file = new Blob(["design"]);
    const flow = {applied: true, coverFile: file, before: "blob:old", originalCover: "blob:original"};
    let now = 0, tries = 0, saves = 0;
    let open = true;
    const image = src => ({src, complete: true, naturalWidth: 1080});
    const preview = image("blob:old"), saved = image("blob:original");
    const control = (innerText, click) => ({innerText, click, getAttribute: () => null});
    const save = control("Save", () => saves++);
    const post = control("Post", () => assert.fail("must never publish"));
    const dialog = {
        querySelector: selector => selector === ".CoverEditor__mainPanel",
        querySelectorAll(selector) {
            if (selector.includes("img")) return open ? [preview] : [saved];
            if (selector.includes("button")) return open ? [save] : [post];
            return [];
        }
    };
    const document = {
        querySelectorAll(selector) {
            if (selector.includes("heading")) return [{closest: () => dialog, innerText: open ? "Edit thumbnail" : "Reel settings"}];
            if (selector.includes("cover-container")) return [saved];
            return open && selector.includes("dialog") ? [dialog] : [];
        }
    };
    const controls = vm.runInNewContext(source, {
        document, Date: {now: () => now}, fetch: async src => {
            tries++;
            if (src === "blob:retry" && tries === 1) throw Error("try again later");
            return {ok: true, blob: async () => src === "blob:wrong" ? new Blob(["different"]) : file};
        }
    })({platform, visible: () => true, enabled: () => true, normalize: text => text});
    return {flow, preview, saved, check: () => controls.coverCheck(flow),
        saves: () => saves, tries: () => tries, close: () => {open = false;},
        tick: async () => {await new Promise(resolve => setImmediate(resolve)); now += 1200;}};
}
for (const platform of ["tiktok", "instagram", "facebook"]) {
    test(platform + " retries the same URL and confirms only after the required save", async () => {
        const f = fixture(platform);
        assert.equal(f.check(), "wait");
        assert.equal(f.tries(), 0);
        f.preview.src = "blob:retry";
        assert.equal(f.check(), "wait");
        await f.tick();
        assert.equal(f.check(), "wait");
        await f.tick();
        assert.equal(f.tries(), 2);
        if (platform !== "instagram") {
            assert.equal(f.check(), "wait");
            assert.equal(f.check(), "wait");
            assert.equal(f.saves(), 1);
            f.close();
            assert.equal(f.check(), "wait");
            f.saved.src = "blob:saved";
        }
        assert.equal(f.check(), "accepted");
        assert.equal(f.saves(), platform === "instagram" ? 0 : 1);
        assert.equal(f.flow.coverFile, undefined);
    });

    test(platform + " ignores removed and wrong previews", async () => {
        const f = fixture(platform);
        f.preview.src = "blob:design";
        assert.equal(f.check(), "wait");
        f.preview.src = "blob:wrong";
        await f.tick();
        assert.equal(f.check(), "wait");
        await f.tick();
        assert.equal(f.check(), "wait");
        assert.equal(f.saves(), 0);
        assert.equal(f.flow.accepted, undefined);
    });
}

const video = fs.readFileSync(path.join(__dirname, "..", "video-fill.js"), "utf8");
const start = video.indexOf('    if (mode.startsWith("cover-"))');
const domestic = video.slice(start, video.indexOf('\n    }\n', start) + 6);
for (const platform of ["douyin", "bilibili", "xiaohongshu"]) {
    test(platform + " resumes a pending save and rejects removed or reordered thumbnail sources", () => {
        const draft = {platform, covers: [{ratio: "3:4"}]};
        const flow = {saving: true, index: 1, accepted: draft.covers.slice(), original: ["one|two"]};
        let receipt;
        const img = src => ({tagName: "IMG", src, complete: true, naturalWidth: 100});
        let images = [img("two")];
        const slot = {...img("one"), querySelector: () => ({textContent: "3:4"}), querySelectorAll: () => images};
        const run = mode => vm.runInNewContext("(() => {" + domestic + "})()", {
            mode, draft, window: {state: {coverFlow: flow}}, submitted: true, overseas: null,
            key: "test", stateKey: "state", sessionStorage: {getItem: () => receipt, setItem: (_, v) => receipt = v},
            visible: () => true, normalize: x => x, find: selector =>
                /coverControl|cover-main|cover-plugin-preview/.test(selector) ? [slot] : []
        });
        assert.equal(run("cover-begin"), "finish");
        assert.equal(run("cover-finish"), "wait");
        slot.src = "two";
        images = [img("one")];
        assert.equal(run("cover-finish"), "wait");
        images = [];
        assert.equal(run("cover-finish"), "wait");
        slot.src = "new";
        assert.equal(run("cover-finish"), "confirmed");
        assert.ok(receipt.includes("new"));
        if (platform === "xiaohongshu") {
            const originalReceipt = receipt;
            assert.equal(run("cover-begin"), "confirmed");
            for (const src of ["", "https://cdn.example.test/new.jpg"]) {
                slot.src = src;
                assert.equal(run("cover-begin"), "cover-recheck");
                assert.equal(run("cover-finish"), "wait");
                assert.equal(receipt, originalReceipt);
            }
            slot.src = "new";
            assert.equal(run("cover-begin"), "confirmed");
        }
    });
}

test("XHS only selects a unique image uploader in an open editor", () => {
    const draft = {platform: "xiaohongshu", covers: [{ratio: "3:4"}]};
    const input = {accept: "image/jpeg"};
    const unrelated = {accept: "video/*", getAttribute: () => null};
    const canvas = {tagName: "CANVAS", width: 100, height: 100, querySelectorAll: () => []};
    for (const [inputs, expected] of [
        [[unrelated], "cover-input-missing"],
        [[input, unrelated, {...input}], "cover-input-ambiguous"],
        [[input, unrelated], "transfer 0"]
    ]) {
        const root = {
            innerText: "裁剪 贴纸 滤镜",
            querySelectorAll: selector => selector.startsWith("input") ? inputs : selector === "canvas" ? [canvas] : []
        };
        const done = {textContent: "完成", parentElement: root, ownerDocument: {body: {}}};
        const window = {};
        const result = vm.runInNewContext("(() => {" + domestic + "})()", {
            mode: "cover-begin", draft, window, submitted: true, overseas: null, token: "test",
            key: "test", stateKey: "state", sessionStorage: {getItem: () => null},
            visible: () => true, normalize: x => x, find: selector => selector === "button" ? [done] : []
        });
        assert.equal(result, expected);
        assert.equal(window.state.coverFlow.input, expected === "transfer 0" ? input : undefined);
    }
});

// Isolated checks for the async YouTube thumbnail receipt. No network or account.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "..", "overseas-video-fill.js"), "utf8");

function fixture() {
    const file = new Blob(["design"]);
    const flow = {applied: true, coverFile: file, before: "blob:old"};
    let now = 0, tries = 0;
    const video = {poster: "blob:old"};
    const player = {querySelectorAll: () => [video]};
    const dialog = {querySelectorAll: selector => selector.includes("ytcp-video-preview") ? [player] : []};
    const document = {querySelectorAll: selector => selector === "ytcp-uploads-dialog" ? [dialog] : []};
    const controls = vm.runInNewContext(source, {
        document, Date: {now: () => now}, fetch: async src => {
            tries++;
            if (src === "blob:retry" && tries === 1) throw Error("not ready");
            return {ok: true, blob: async () => src === "blob:wrong" ? new Blob(["other"]) : file};
        }
    })({platform: "youtube", visible: () => true});
    return {flow, video, tries: () => tries, check: () => controls.youtubeCoverCheck(flow),
        tick: async () => {await new Promise(resolve => setImmediate(resolve)); now += 1200;}};
}

test("old poster and unrelated frame cannot confirm an upload, a late matching poster can", async () => {
    const f = fixture();
    assert.equal(f.check(), "wait");
    assert.equal(f.tries(), 0);
    f.video.poster = "blob:wrong";
    assert.equal(f.check(), "wait");
    await f.tick();
    assert.equal(f.check(), "wait");
    f.video.poster = "blob:new";
    assert.equal(f.check(), "wait");
    await f.tick();
    assert.equal(f.check(), "accepted");
    assert.equal(f.flow.accepted, true);
    assert.equal(f.flow.coverFile, undefined);
});

test("same URL is retried after transient failure without accepting a removed poster", async () => {
    const f = fixture();
    f.video.poster = "blob:retry";
    assert.equal(f.check(), "wait");
    await f.tick();
    assert.equal(f.check(), "wait");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.tries(), 2);
    f.video.poster = "blob:old";
    await f.tick();
    assert.equal(f.check(), "wait");
    f.video.poster = "blob:retry";
    assert.equal(f.check(), "accepted");
});

test("no upload cannot be confirmed by the player", () => {
    const f = fixture();
    f.flow.applied = false;
    f.video.poster = "blob:new";
    assert.equal(f.check(), "unavailable");
    assert.equal(f.tries(), 0);
});

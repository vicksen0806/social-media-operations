// Run with node --test Tests/bilibili-tags.cjs. No browser or account required.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const script = new vm.Script(source("video-fill.js"));
const matcher = new vm.Script(source("topic-matching.js") + "\ntopicMatching");

function run({topics, reject, slow, suggest = () => [], accept = true}) {
    const tags = [], enters = [], clicks = [], writes = [];
    let now = 1, invalid = false;
    class Event { constructor(type) { this.type = type; } }
    class Input {
        set value(value) { this.text = value; writes.push(value); }
        get value() { return this.text || ""; }
    }
    const element = {getClientRects: () => [1], matches: () => false, closest: () => null};
    const doc = {
        defaultView: {HTMLInputElement: Input, KeyboardEvent: Event, Event, InputEvent: Event, CompositionEvent: Event},
        querySelectorAll: selector => selector === ".tag-container" ? [box] : []
    };
    const input = Object.assign(new Input(), element, {
        ownerDocument: doc, isConnected: true, focus() { doc.activeElement = input; },
        getAttribute: key => key === "aria-invalid" && invalid ? "true" : null,
        dispatchEvent(event) {
            if (event.type === "input") invalid = false;
            if (event.type !== "keydown") return;
            enters.push(input.value);
            if (input.value === reject) invalid = true;
            else if (input.value !== slow) {tags.push(input.value); input.value = "";}
        }
    });
    const box = {...element, querySelector: () => input, querySelectorAll(selector) {
        if (selector === "svg.close") return tags.map(textContent => ({parentElement: {textContent}}));
        if (!selector.includes("listbox")) return [];
        return suggest(input.value).map(([name, count, activity]) => ({
            ...element, innerText: name + "\n" + count + "播放",
            querySelector: () => null, closest: () => activity ? {} : null,
            click() { clicks.push(name); if (accept) {tags.push(name); input.value = "";} }
        }));
    }};
    const base = "https://member.bilibili.com/platform/upload/video/frame";
    const context = vm.createContext({Date: {now: () => now}, document: doc, window: {},
        stateKey: "fixture", token: "test", URL, location: new URL(base), base,
        sessionStorage: {getItem: () => "submitted"}, draft: {platform: "bilibili", topics}});
    context.topicMatching = matcher.runInContext(context);
    function poll(mode) {
        context.mode = mode;
        now += 300;
        return script.runInContext(context);
    }
    let state;
    for (let step = 0; step < 180; step++) {
        state = poll("bilibili-tags");
        if (state !== "wait") break;
    }
    return {state, tags, writes, clicks, enters, notes: JSON.parse(poll("topic-notes")), receipt: poll("bilibili-tags-receipt")};
}

const suggest = query => query === "网站" ? [
    ["网站活动", "1000万", true], ["网站教程", "500万"], ["网站工具", "3万"], ["网站设计", "60万"]
] : [];

test("Bilibili commits the original custom tags with Enter and does not search on delayed receipt", () => {
    const ok = run({topics: ["WebDesign", "网站"], suggest});
    assert.equal(ok.state, "bilibili-tags-ready");
    assert.equal(ok.receipt, ok.state);
    assert.deepEqual(ok.enters, ["WebDesign", "网站"]);
    assert.deepEqual(ok.clicks, []);
    const wait = run({topics: ["网站"], slow: "网站", suggest});
    assert.match(wait.state, /^bilibili-tags-review/);
    assert.deepEqual(wait.clicks, []);
});

test("rejected tags shorten one character per search, rank unreserved native tags and verify the replacement", () => {
    const result = run({topics: ["先行", "网站搭建", "网站教程"], reject: "网站搭建", suggest});
    assert.equal(result.state, "bilibili-tags-ready");
    assert.equal(result.receipt, result.state);
    assert.deepEqual(result.writes.filter(Boolean), ["先行", "网站搭建", "网站搭建", "网站搭", "网站", "网站教程"]);
    assert.deepEqual(result.enters, ["先行", "网站搭建", "网站教程"]);
    assert.deepEqual(result.tags, ["先行", "网站设计", "网站教程"]);
    assert.deepEqual(result.clicks, ["网站设计"]);
    assert.match(result.notes[0], /网站搭建.*网站设计.*60万/);
});

test("no recommendation clears the query and continues, an unconfirmed click never reports success", () => {
    const empty = run({topics: ["甲乙", "丙"], reject: "甲乙"});
    assert.equal(empty.state, "bilibili-tags-ready");
    assert.deepEqual(empty.tags, ["丙"]);
    assert.match(empty.notes[0], /已跳过 甲乙/);
    const lost = run({topics: ["网站搭建"], reject: "网站搭建", suggest, accept: false});
    assert.match(lost.state, /^bilibili-tags-review/);
    assert.deepEqual(lost.notes, []);
    assert.match(lost.receipt, /^bilibili-tags-mismatch/);
});

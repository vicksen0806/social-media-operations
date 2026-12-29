// Run with node --test Tests/facebook-topics.cjs. No account or browser required.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

let now;
const source = ["topic-matching.js", "caption-topics.js"]
    .map(file => fs.readFileSync(path.join(__dirname, "..", file), "utf8")).join("\n");
const {captionTopics, topicMatching} = vm.runInNewContext(source + "\n({captionTopics, topicMatching})",
    {Date: {now: () => now}});
const top = "smallbusinesssupportingsmallbusiness";
const menu = [[top, "4.7M"], ["smallbusinessph", "3.2M"], ["smallbusinesstips", "1.9M"],
    ["smallbusinessuk", "3.3M"], ["smallbusinesslife", "827K"], ["smallbusinesslove", "3.1M"]];

function search(items, direct = false) {
    const plan = captionTopics.plan("Body #smallbusiness", ["smallbusiness"], false, true);
    const flow = {};
    let text = plan.initial;
    let clicked, native;
    const rows = items.map(([name, count]) => {
        const button = {click() { clicked = name; }};
        return {
            innerText: "#" + name + (count ? "\n" + count + " posts" : ""),
            matches: selector => selector === '[role="option"]',
            querySelectorAll: selector => selector.includes("button") ? direct ? [] : [button] :
                [{textContent: "#smallbusiness"}],
            click: direct ? button.click : () => assert.fail("expected the nested button")
        };
    });
    const editor = {
        ownerDocument: {querySelectorAll: () => rows},
        closest: () => null, getAttribute: () => null,
        querySelectorAll: () => native ? [{textContent: "#" + native}] : []
    };
    function poll(time) {
        now = time;
        return captionTopics.step(editor, plan, flow, text, {platform: "facebook", visible: () => true, enabled: () => true});
    }
    poll(0);
    poll(500);
    assert.equal(clicked, undefined);
    poll(1500);
    assert.ok(clicked);
    text = "Body #" + clicked;
    poll(1700);
    assert.equal(flow.notes.length, 0, "plain text does not confirm a Facebook topic");
    assert.equal(flow.used.length, 0);
    native = clicked;
    poll(1900);
    poll(2200);
    assert.equal(poll(2500), "caption-topics-ready");
    assert.equal(flow.used[0], clicked);
    assert.equal(flow.missing.length, 0);
    const metrics = flow.notes.filter(note => note.startsWith("METRIC "));
    assert.equal(metrics.length, 1);
    const receipt = JSON.parse(metrics[0].slice("METRIC ".length));
    const count = items.find(([name]) => name === clicked)[1];
    assert.equal(receipt.requested, "smallbusiness");
    assert.equal(receipt.actual, clicked);
    if (count) assert.equal(receipt.label, count + " posts");
    else assert.equal(receipt.value, null);
    if (count === "10") assert.equal(receipt.status, "low");
    return {clicked, note: flow.notes.find(note => !note.startsWith("METRIC "))};
}

test("Facebook selects the 4.7M compound tag, confirms it and reports the replacement", () => {
    assert.deepEqual(search(menu), {clicked: top,
        note: "无完全同名，已用推荐 #smallbusiness → #" + top + "（4.7M posts）"});
});

test("Facebook compares post counts even when the first suggestion is smaller and keeps the first tie", () => {
    assert.equal(search([menu[4], menu[1], menu[3], ["supportsmallbusiness", "3.3M"]], true).clicked, "smallbusinessuk");
    assert.equal(search([["smallbusinesslife"], [top]]).clicked, "smallbusinesslife");
});

test("Facebook prefers a case-insensitive exact match without reporting a replacement", () => {
    assert.deepEqual(search([...menu, ["SmallBusiness", "10"]]), {clicked: "SmallBusiness", note: undefined});
});

test("reserved, create-only and stale suggestions are excluded, compound tags are shared across pickers", () => {
    const rows = [{name: "previousquery", metrics: "2B posts"}, {name: "smallbusiness", create: true},
        {name: top, metrics: "4.7M posts"}, {name: "supportsmallbusiness", metrics: "2M posts"}];
    assert.equal(topicMatching.choose("smallbusiness", rows, {reserved: [top.toUpperCase()]}).name,
        "supportsmallbusiness");
    assert.equal(topicMatching.choose("smallbusiness", rows).name, top);
});

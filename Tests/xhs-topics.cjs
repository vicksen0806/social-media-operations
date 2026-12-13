// Run with node --test Tests/xhs-topics.cjs. No browser or account required.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

let now;
const source = fs.readFileSync(path.join(__dirname, "..", "topic-matching.js"), "utf8");
const matcher = vm.runInNewContext(source + "\ntopicMatching", {Date: {now: () => now}});
const row = (name, count, create = false) => ({name, metrics: "#" + name + "\n" + count + "浏览", create});
function search(original, key, reserved = []) {
    const flow = {};
    return (time, rows) => {
        now = time;
        return matcher.xhsSearch(flow, original, "#" + key, rows, reserved, time);
    };
}
function complete(original, key, rows, reserved) {
    const poll = search(original, key, reserved);
    assert.equal(poll(0, rows), null);
    return poll(matcher.xhsSearchTimeout, rows).choice;
}

test("full spelling and original case precede shorter queries, exact match outranks views", () => {
    const tag = "AI建站";
    let key = matcher.searchName(tag);
    for (const expected of ["ai建站", "AI建站"]) {
        assert.equal(key, expected);
        assert.equal(complete(tag, key, [row("ai", "221.1亿")]), null);
        key = matcher.nextQuery(tag, key);
    }
    assert.equal(key, "AI建");
    const match = complete(tag, key, [row("AI建", "897"), row("AI建模", "2987.7万"),
        row("AI建筑", "1067.1万"), row("AI建站", "418.2万")]);
    assert.equal(match.name, tag);
    assert.equal(matcher.receipt(tag, match, "#", key), null);
});

test("stale prefix suggestions, late same-name row, and broad-prefix fallback", () => {
    const poll = search("个人网站", "个人网站");
    const old = [row("个人成长", "98.5亿")];
    const next = [row("个人网站搭建", "233.1万"), row("个人网站", "1987.1万")];
    assert.equal(poll(0, old), null);
    assert.equal(poll(1500, old), null);
    assert.equal(poll(2100, next), null);
    assert.equal(poll(2500, next).choice.name, "个人网站");
    assert.equal(complete("个人网站", "个人网", old), null);
    assert.equal(complete("个人网站", "个人", old), null);
    const flow = {previousSignature: "[]"};
    const fresh = [row("个人网站制作", "2亿"), row("个人网页", "4亿")];
    now = 0;
    assert.equal(matcher.xhsSearch(flow, "个人网站", "#个人", fresh, [], 0), null);
    now = 3500;
    assert.equal(matcher.xhsSearch(flow, "个人网站", "#个人", fresh, [], now).choice.name, "个人网页");
});

test("same-name ignores case, reserved and create-only options are excluded", () => {
    const rows = [row("AI干货", "30亿", true), row("ai干货", "11万"), row("ai干货分享", "20亿")];
    const match = complete("AI干货", "ai干货", rows);
    assert.equal(match.name, "ai干货");
    assert.equal(matcher.receipt("AI干货", match), null);
    assert.equal(complete("AI干货", "ai干货", rows, ["ai干货", "ai干货分享"]), null);
});

test("related alternatives still use views and report replacements", () => {
    const rows = [row("网页搭建", "1万", true), row("网页搭建方法", "3万"), row("网页搭建教程", "20万")];
    const match = complete("网页搭建", "网页搭建", rows);
    assert.equal(match.name, "网页搭建教程");
    assert.match(matcher.receipt("网页搭建", match), /网页搭建 → #网页搭建教程（20万浏览）/);
    assert.equal(complete("网页搭建", "网页搭建", []), null);
});

test("an empty shorter prefix ends promptly, an available suggestion still gets time to settle",()=>{
    const empty=search("个人网站","个人网");
    assert.equal(empty(0,[]),null);
    assert.equal(empty(500,[]).choice,null);
    const delayed=search("个人网站","个人网");
    assert.equal(delayed(0,[]),null);
    assert.equal(delayed(500,[row("个人网店","10万")]),null);
    const refreshed=[row("个人网店","10万"),row("个人网站","1万")];
    assert.equal(delayed(1000,refreshed),null);
    assert.equal(delayed(1300,refreshed).choice.name,"个人网站");
});

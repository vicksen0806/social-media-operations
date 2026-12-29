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

test("a blank menu waits for results, a confirmed create-only prefix advances promptly",()=>{
    const empty=search("个人网站","个人网");
    assert.equal(empty(0,[]),null);
    assert.equal(empty(500,[]),null);
    assert.equal(empty(4000,[]).choice,null);
    const create=search("个人网站","个人网");
    const rows=[row("个人网","0",true)];
    assert.equal(create(0,rows),null);
    assert.equal(create(1000,rows).choice,null);
    const delayed=search("个人网站","个人网");
    assert.equal(delayed(0,[]),null);
    assert.equal(delayed(500,[row("个人网店","10万")]),null);
    const refreshed=[row("个人网店","10万"),row("个人网站","1万")];
    assert.equal(delayed(1000,refreshed),null);
    assert.equal(delayed(1300,refreshed).choice.name,"个人网站");
});

const website = "网页风格参考";
const styles = [row("网页风格", "1.5万"), row("网页风格设计", "0"), row("网页风格PPT", "3"),
    row("网页风格的可爱", "1040"), row("网页风格PPT模板", "1")];
const tennis = row("网球", "81.3亿");

test("XHS stops at the first useful prefix even if its menu arrives after 480ms", () => {
    const seen = [];
    let previousSignature;
    for (let key = website; key; key = matcher.nextQuery(website, key)) {
        seen.push(key);
        const flow = {previousSignature};
        for (now = 0; now < 6000; now += 160) {
            const rows = key === "网页风格" && now >= 1120 ? styles : key === "网" ? [tennis] : [];
            const result = matcher.xhsSearch(flow, website, "#" + key, rows, [], now);
            if (!result) continue;
            previousSignature = flow.signature;
            if (!result.choice) break;
            assert.deepEqual(seen, [website, "网页风格参", "网页风格"]);
            assert.equal(result.choice.name, "网页风格");
            assert.match(matcher.receipt(website, result.choice, "#", key), /网页风格参考 → #网页风格（1.5万浏览）.*「网页风格」/);
            return;
        }
    }
    assert.fail("missed the matching menu");
});

test("a fresh single Han character menu cannot redirect a longer original to tennis", () => {
    for (const [rows, expected] of [[[tennis], null], [[tennis, ...styles], "网页风格"],
        [[tennis, row(website, "1")], website]]) {
        const flow = {previousSignature:"[]"};
        now = 0;
        matcher.xhsSearch(flow, website, "#网", rows, [], now);
        now = 4000;
        assert.equal(matcher.xhsSearch(flow, website, "#网", rows, [], now).choice?.name ?? null, expected);
    }
    assert.equal(complete("网球", "网球", [tennis]).name, "网球");
});

test("XHS waits through a transient blank and only returns a live stable option", () => {
    const poll = search(website, "网页风格");
    assert.equal(poll(800, styles), null);
    assert.equal(poll(960, []), null);
    const live = styles.map(item => ({...item, node: {}}));
    assert.equal(poll(1200, live), null);
    assert.equal(poll(1600, live).choice.node, live[0].node);
});

test("late candidates receive a bounded settling window even at the deadline", () => {
    const poll = search(website, "网页风格");
    assert.equal(poll(0, []), null);
    assert.equal(poll(3900, styles), null);
    assert.equal(poll(4000, styles), null);
    assert.equal(poll(4250, styles).choice.name, "网页风格");
    const churn = search(website, "网页风格");
    assert.equal(churn(3900, styles), null);
    assert.equal(churn(5000, [row("网页风格设计","1")]).choice, null);
});

test("a disappearing row at timeout is never clicked or replaced during the grace period", () => {
    const poll = search(website, "网页风格");
    assert.equal(poll(3900, styles), null);
    assert.equal(poll(4000, []), null);
    assert.equal(poll(4100, styles), null);
    assert.equal(poll(4400, styles).choice.name, "网页风格");
    const gone = search(website, "网页风格");
    assert.equal(gone(3900, styles), null);
    assert.equal(gone(matcher.xhsSearchDeadline, []).choice, null);
});

test("a shorter key still ranks by views, excluding used topics and create rows", () => {
    const rows = [...styles, row("网页风格模板", "2万"), row("网页风格素材", "10万", true)];
    assert.equal(complete(website, "网页风格", rows).name, "网页风格模板");
    assert.equal(complete(website, "网页风格", rows, ["网页风格模板"]).name, "网页风格");
});

const video = fs.readFileSync(path.join(__dirname, "..", "video-fill.js"), "utf8");
const readback = video.slice(video.indexOf("    const videoTopics ="), video.indexOf("    function eraseTopicText"));
for (const platform of ["douyin", "xiaohongshu"]) {
    test(platform + " reads live native topics and rejects lost, duplicate, extra or changed content", () => {
        const read = (actual, body = "正文") => vm.runInNewContext("(() => {" + readback + "})()", {
            mode: "native-topic-receipt", submitted: true, xiaohongshu: platform === "xiaohongshu",
            draft: {platform, topics: ["开店", "找货"], body: "正文"}, spec: {body: "editor"},
            stateKey: "state", window: {state: {topicChoices: {"找货": {name: "找货源"}}}},
            one: () => ({querySelectorAll: () => actual.map(name => ({
                textContent: "#" + name, dataset: {topic: JSON.stringify({name})}
            })), cloneNode: () => ({querySelectorAll: () => [], children: [], textContent: body})}),
            normalize: text => text.trim(), getText: () => body
        });
        const names = ["开店", "找货源"];
        assert.deepEqual(JSON.parse(read(names)), names);
        for (const wrong of [[], ["开店"], ["开店","开店"], [...names, "其他"], ["开店","错误"]]) {
            assert.equal(read(wrong), "wait");
        }
        assert.equal(read(names, "已修改"), "wait");
    });
}

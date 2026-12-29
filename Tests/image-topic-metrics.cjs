// Replay the image editors' topic selection only. No browser, files or network.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const matcher = read("topic-matching.js");
const douyin = new vm.Script(read("douyin-fill.js"));
const xhs = read("xiaohongshu-fill.js");
const visible = {getClientRects: () => [1]};

for (const exactTopics of [true, false]) {
    test("Douyin reports the chosen row once after native confirmation, exact mode " + exactTopics, () => {
        const name = exactTopics ? "通勤包" : "通勤包分享";
        let now = 0, linked = false, text = "正文 #通勤包";
        const row = {innerText: "#" + name + "\n31.5万播放", click() { text = "正文 #" + name; }};
        const label = {...visible, textContent: name, parentElement: {parentElement: row}};
        const editor = {...visible, querySelectorAll: selector => selector === ".ace-line" ? [{textContent: text}] :
            linked ? [{textContent: "#" + name}] : []};
        const state = {token: "a", phase: "search", index: 0, at: 0, query: "#通勤包"};
        const window = {__cwDyTopicState: state};
        const context = vm.createContext({window, token: "a", Date: {now: () => now},
            draft: {title: "标题", body: "正文 #通勤包", count: 1, exactTopics},
            document: {body: {innerText: "已添加1张图片"}, querySelectorAll: selector =>
                selector.startsWith("input") ? [{...visible, value: "标题"}] :
                selector.includes("data-slate-editor") ? [editor] : selector.includes("tag-hash") ? [label] : []}});
        vm.runInContext(matcher, context);
        const poll = () => douyin.runInContext(context);
        poll();
        now = 1600;
        poll();
        assert.equal(state.phase, "selected");
        poll();
        assert.equal(state.notes.length, 0);
        linked = true;
        poll();
        assert.equal(poll(), "READY");
        assert.equal(poll(), "READY");
        const notes = window.__cwDyTopicReceipt.notes;
        if (!exactTopics) assert.match(notes[0], /#通勤包 → #通勤包分享/);
        assert.equal(notes.length, exactTopics ? 1 : 2);
        assert.match(notes.at(-1), /^METRIC .*31\.5万播放/);
        assert.ok(notes.at(-1).includes(name));
        assert.equal(text, "正文 #" + name);
    });
}

// Use the production search/confirmation code with synchronous picker polling.
async function xhsNotes(tag, rows, exactTopics = true) {
    const anchors = [], notes = [], messages = [];
    let now = 0;
    const editor = {textContent: "", lastElementChild: {matches: () => true, textContent: ""},
        focus() {}, blur() {}, querySelectorAll: () => anchors};
    const items = rows.map(([name, metric]) => ({...visible, innerText: "#" + name + "\n" + metric,
        querySelector: () => ({textContent: "#" + name}),
        click() { anchors.push({dataset: {topic: JSON.stringify({name})}}); }}));
    const context = {editor, tag, topicNotes: notes, automatic: {draft: {exactTopics}},
        Date: {now: () => now}, onPublishPage: () => true, bodyField: () => editor,
        visible: () => true, delay() {}, show: message => messages.push(message),
        waitForTopic(read) {
            const result = read();
            now += 3500;
            return result || read();
        },
        document: {getSelection: () => ({selectAllChildren() {}, collapseToEnd() {}, collapseToStart() {}}),
            execCommand(command, _, value) { editor.textContent += value; return true; },
            querySelectorAll: selector => selector.includes("creator-editor-topic-container") ? items : []}};
    await vm.runInNewContext(matcher + "\n" +
        xhs.slice(xhs.indexOf("  const topicAnchors"), xhs.indexOf("  function waitForTopic")) +
        xhs.slice(xhs.indexOf("  async function fillTopics"), xhs.indexOf("  async function fillProject")) +
        "\nfillTopics(editor, [tag])", context);
    assert.doesNotMatch(messages.join(" ") + editor.textContent, /METRIC/);
    return notes;
}

test("XHS existing brand and recommendations keep the selected row's traffic", async () => {
    const existing = await xhsNotes("STATIQ", [["STATIQ", "新建话题"], ["STATIQ", "2.7万浏览"]]);
    assert.equal(existing.length, 1);
    assert.match(existing[0], /^METRIC .*2\.7万浏览/);
    const replacement = await xhsNotes("通勤包", [["通勤包分享", "23万浏览"]], false);
    assert.match(replacement[0], /#通勤包 → #通勤包分享/);
    assert.match(replacement[1], /^METRIC .*23万浏览/);
});

test("XHS brand exception has no invented count and unlinked text gets no metric", async () => {
    const brand = await xhsNotes("STATIQ", [["STATIQ", "新建话题 100浏览"]]);
    assert.match(brand[0], /已选择新建 #STATIQ/);
    assert.match(brand[1], /^METRIC .*STATIQ/);
    assert.doesNotMatch(brand[1], /100/);
    const skipped = await xhsNotes("通勤包", [["通勤包", "新建话题"]]);
    assert.equal(skipped.length, 1);
    assert.match(skipped[0], /已保留原文/);
});

test("X image draft collects one metric even when verification repeats", () => {
    let now = 0, open = true;
    const body = "Text #webdesign";
    const row = {...visible, innerText: "#webdesign\n13K posts", matches: () => false, click() { open = false; }};
    const document = {querySelectorAll: selector => selector.includes("tweetTextarea") ? [editor] :
        open && selector.includes("typeaheadResult") ? [row] : [],
        querySelector: selector => selector.includes("tweetButton") ? {getAttribute: () => null} : null};
    const editor = {...visible, ownerDocument: document, closest: () => null, getAttribute: () => null,
        innerText: body, querySelectorAll: () => []};
    const window = {__cwXStarted: true};
    const context = vm.createContext({document, window, Date: {now: () => now}, draft: {body, count: 0}});
    vm.runInContext(matcher + "\n" + read("caption-topics.js"), context);
    const poll = new vm.Script(read("x-fill.js"));
    for (; now <= 2400; now += 400) {
        const status = poll.runInContext(context);
        if (now >= 2000) assert.equal(status, "ready");
    }
    assert.equal(window.__cwXTopics.notes.length, 1);
    assert.match(window.__cwXTopics.notes[0], /^METRIC .*13K posts/);
    assert.equal(editor.innerText, body);
});

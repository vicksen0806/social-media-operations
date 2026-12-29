const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const source = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const matcher = vm.runInNewContext(source("topic-matching.js") + "\ntopicMatching");
const metric = (requested, row, linked) => JSON.parse(matcher.metricNote(requested, row, linked).slice(7));
const pick = (name, rows, options = {}) => matcher.choose(name, rows, {videoFilter:true, ...options});

test("keep counters and units for exact matches, distinguish volume from activity", () => {
    for (const [text, kind, value] of [
        ["2.4亿次播放", "views", 240000000], ["1,230 人参与 · 31.5万浏览", "views", 315000],
        ["浏览量：2.4亿","views",240000000], ["5万人看过","views",50000], ["5K posts 12.5M views", "views",12500000], ["1.7K posts", "posts", 1700], ["5万人参与", "participants", 50000],
        ["3.1M views", "views", 3100000], ["1万次观看", "views", 10000],
        ["12.5万篇笔记", "posts", 125000], ["0次浏览", "views", 0], ["", "unknown", null]
    ]) {
        const receipt = metric("1688", {name:"1688",metrics:"#1688\n"+text});
        assert.equal(receipt.kind,kind,text);
        assert.equal(receipt.value,value,text);
        assert.equal(receipt.actual,"1688");
    }
});
test("reject a low-volume exact match before ranking eligible recommendations, retain overseas behavior", () => {
    const rows = [{name:"开店",metrics:"23次播放"},{name:"开店经验",metrics:"12万次播放"},
        {name:"开店技巧",metrics:"1.2亿次播放",create:true},{name:"开店教程",metrics:"4亿播放"},
        {name:"无关",metrics:"9亿播放"}];
    const chosen = pick("开店", rows, {reserved:["开店教程"]});
    assert.equal(chosen.name,"开店经验");
    assert.equal(pick("开店",[{name:"开店"},rows[1]]).name,"开店经验");
    assert.equal(pick("1688测试",[{name:"16岁",metrics:"1亿播放"}],{query:"16"}),undefined);
    assert.equal(metric("开店",chosen).value,120000);
    assert.equal(matcher.choose("开店",rows).name,"开店");
    assert.equal(pick("开店",rows.slice(0,1)),undefined);
    assert.equal(pick("开店",[{name:"开店技巧"}]),undefined);
    assert.equal(pick("开店",[{name:"开学",metrics:"9亿播放"}],{query:"开"}),undefined);
    assert.equal(pick("开店",[{name:"开店",metrics:"1万播放"},...rows]).name,"开店");
    assert.equal(metric("开店", rows[0], false).actual, null);
});
test("a confirmed topic without a counter stays unknown and a Bilibili tag carries no traffic claim", () => {
    assert.equal(metric("开店",{name:"开店"}).status,"unknown");
    const row = JSON.parse(matcher.tagNote("找货源","货源").slice(7));
    assert.equal(row.status,"notProvided");
    assert.equal(row.value,null);
    assert.equal(row.actual,"货源");
    assert.equal(JSON.parse(matcher.tagNote("开店",null).slice(7)).status,"skipped");
});
const video = source("video-fill.js");
const notes = video.slice(video.indexOf('    if (mode === "topic-notes")'), video.indexOf('    if (mode === "caption-topic-skips")'));
for (const platform of ["xiaohongshu","douyin"]) {
    test(platform+" sends confirmed counters in input order without unrelated notes or unconfirmed rows", () => {
        const topicChoices = {b:{name:"bb",note:"替换",metric:matcher.metricNote("b",{name:"bb",metrics:"1万次播放"})},
            a:{name:"a",metric:matcher.metricNote("a",{name:"a",metrics:"2万浏览"})}};
        const lines = JSON.parse(vm.runInNewContext("(() => {"+notes+"})()",{
            window:{draft:{topicChoices}},stateKey:"draft",draft:{platform,topics:["a","b","c"]},mode:"topic-notes"}));
        assert.equal(lines[0],"替换");
        assert.deepEqual(lines.slice(1).map(line=>JSON.parse(line.slice(7)).value),[20000,10000]);
    });
}

for (const platform of ["douyin", "xiaohongshu"]) for (const exact of [true,false]) {
    test(platform + " full native video picker and final receipt " + (exact ? "with exact" : "after filtering low row"), () => {
        const base = "https://example.invalid/form";
        const name = "开店", actual = exact ? name : "开店经验";
        let linked = "", clock = 0;
        const ui = {closest:()=>null, getClientRects:()=>[1], matches:()=>false};
        const editor = {...ui, get innerText(){return linked ? "正文" : "正文 #开店"},blur(){},
            querySelectorAll: key => linked && ["a[data-topic]",'[data-mention="#"]'].includes(key) ?
                [{textContent:"#"+linked, dataset:{topic:JSON.stringify({name:linked})}}] : [],
            cloneNode:()=>({textContent:editor.innerText, children:[],querySelectorAll:()=>[]})};
        const options = [[name,exact?"10万":"51"],["开店经验","23万"]].map(([tag,value])=>{
            const label = {...ui,textContent:tag};
            const row = {...ui,innerText:"#"+tag+"\n"+value+(platform==="douyin"?"次播放":"浏览"),
                querySelector:()=>label,click(){linked=tag}};
            label.parentElement = {parentElement:row};
            return platform==="douyin" ? label : row;
        });
        const state = {topicFlow:{index:0,missing:[],phase:"search",at:0,query:"#"+name}};
        const context = vm.createContext({
            base, URL, location:new URL(base), stateKey:"state", window:{state},token:"test",
            Date:{now:()=>clock},sessionStorage:{getItem:()=>"submitted"},
            draft:{platform,topics:[name],body:"正文"},
            document:{querySelectorAll: selector => selector.includes("contenteditable")?[editor]:
                /tag-hash-view-name|creator-editor-topic-container/.test(selector)?options:[]}
        });
        context.topicMatching = vm.runInContext(source("topic-matching.js")+"\ntopicMatching", context);
        const poll = mode => {context.mode=mode; return vm.runInContext(video,context);};
        for (clock=0;clock<5000 && !linked;clock+=400) poll("topics");
        assert.equal(linked,actual);
        assert.deepEqual(JSON.parse(poll("topic-notes")),[]);
        poll("topics");
        assert.equal(poll("topics"),"topics-ready");
        assert.deepEqual(JSON.parse(poll("native-topic-receipt")),[actual]);
        const all=JSON.parse(poll("topic-notes")).filter(x=>x.startsWith("METRIC "));
        assert.equal(all.length,1);
        const record=JSON.parse(all[0].slice(7));
        assert.equal(record.actual,actual);
        assert.equal(record.value,exact?100000:230000);
    });
}

test("Douyin's unitless numbers stay attached to their own name including numeric prefixes", () => {
    for (const [name,display,value] of [["城市记录","2.7亿",270000000],["摄影技巧","57.6亿",5760000000],
        ["光影构图","8.2亿",820000000],["2025摄影","407.2万",4072000],["城市构图","123.4亿",12340000000]]) {
        for (const sep of ["", " ", "\n"]) {
            const row = {innerText:"# "+name+sep+display, querySelectorAll:()=>[{}]};
            const label = {textContent:name,parentElement:{innerText:"#"+name,parentElement:row}};
            const chosen=pick(name,[matcher.douyinCandidate(label)]);
            const result=metric(name,chosen);
            assert.equal(result.value,value);
            assert.equal(result.label,display);
            assert.equal(result.kind,"platform");
            assert.equal(result.status,"ok");
        }
    }
    const shared={innerText:"#1688\n#1688工厂\n1亿",querySelectorAll:()=>[{},{}]};
    const item=matcher.douyinCandidate({textContent:"1688",parentElement:{innerText:"#1688",parentElement:shared}});
    assert.equal(metric("1688",item).value,null);
    assert.equal(matcher.popularity("#1688\n1.9亿","1688"),null);
    const tiny=matcher.douyinCandidate({textContent:"小众",parentElement:{parentElement:{innerText:"#小众\n233"}}});
    assert.equal(pick("小众",[tiny]),undefined);
});

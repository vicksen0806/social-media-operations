const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const source = ["topic-matching.js", "caption-topics.js"].map(file =>
    fs.readFileSync(path.join(__dirname, "..", file), "utf8")).join("\n");
let now;
const {captionTopics, topicMatching} = vm.runInNewContext(source+"\n({captionTopics,topicMatching})",
    {Date:{now:()=>now},NodeFilter:{SHOW_TEXT:4}});
const original = "retrodesktopdesign";
function run(platform, tag, list) {
    const plan=captionTopics.plan("Text #"+tag,[tag],false,true), flow={}, seen=[], clicks=[];
    const doc={
        hasFocus:()=>true, defaultView:{MouseEvent:class {},Event:class {}},
        createTreeWalker:()=>({nextNode:()=>false}),
        execCommand:()=>false, querySelectorAll:selector=>selector==="*" ? [] : rows
    };
    let rows=[], native;
    const editor={
        value:plan.initial,ownerDocument:doc,focus(){doc.activeElement=editor},blur(){doc.activeElement=null},
        getAttribute:()=>null,closest:()=>null,matches:()=>platform==="tiktok",
        querySelectorAll:()=>native?[{textContent:"#"+native}]:[],
        dispatchEvent(){},setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end},
        setRangeText(value,start,end){this.value=this.value.slice(0,start)+value+this.value.slice(end)}
    };
    for(now=0;now<120000;now+=300) {
        const pending=flow.pending;
        const key=pending?.query.slice(1);
        if(key && key!==seen.at(-1))seen.push(key);
        rows=key && !pending.selected ? list(key).map(([name,metric])=>({
            innerText:"#"+name+"\n"+metric, localName:"div",matches:()=>true,
            querySelectorAll:selector=>selector.includes("button")?[]:[{textContent:"#"+key}],
            isConnected:true,dispatchEvent(){},click(){clicks.push(name);native=name;editor.value="Text #"+name}
        })):[];
        const status=captionTopics.step(editor,plan,flow,editor.value,{platform,visible:()=>true,enabled:()=>true});
        if(status.startsWith("caption-type "))editor.value+=JSON.parse(status.slice(13)).text;
        else if(status!=="wait")return {status,seen,clicks,flow,text:editor.value.trim()};
    }
    assert.fail("timed out on "+platform+" "+editor.value);
}

for(const platform of ["youtube","facebook","instagram","tiktok","x"]) {
    test(platform+" shortens through empty lists and selects the highest metric on the first usable round",()=>{
        const r=run(platform,original,key=>key==="retrodes"?
            [["retrodes","580 videos"],["retrodesign","6.6K videos • 3.6K channels"],["retrodesigns","1.6K videos"],["stale","5B videos"]]:[]);
        assert.equal(r.status,"caption-topics-ready");
        assert.deepEqual(r.seen,Array.from({length:original.length-7},(_,i)=>original.slice(0,original.length-i)));
        assert.deepEqual(r.clicks,["retrodesign"]);
        assert.equal(r.text,"Text #retrodesign");
        assert.match(r.flow.notes[0],/retrodesktopdesign → #retrodesign（6.6K videos）.*retrodes/);
    });
    test(platform+" uses the full compound label and skips create-only results through the last character",()=>{
        const top="smallbusinesssupportingsmallbusiness";
        const full=run(platform,"smallbusiness",()=>[["smallbusinessph","3.2M posts"],[top,"4.7M posts"]]);
        assert.deepEqual(full.clicks,[top]);
        const empty=run(platform,"AI站",key=>[[key,"Create hashtag"]]);
        assert.deepEqual(empty.seen,["ai站","AI站","AI","A"]);
        assert.equal(empty.text,"Text");
        assert.equal(empty.clicks.length,0);
        assert.equal(empty.flow.missing.length,1);
    });
}
test("one grapheme per step, never a blank search",()=>{
    assert.equal(topicMatching.nextQuery("a𠀀","a𠀀"),"a");
    assert.equal(topicMatching.nextQuery("aé","aé"),"a");
    assert.equal(topicMatching.nextQuery("𠀀","𠀀"),null);
});

for (const platform of ["tiktok", "instagram"]) {
    test(platform+" keeps seven topics when a delayed picker appears without keyboard permission", () => {
        const tags = platform === "tiktok"
            ? "webdesign portfoliowebsite aiwebdesign nocode designinspo retrowebdesign personalbrand".split(" ")
            : "portfoliowebsite webdesigninspo aiagent creatorportfolio minimaldesign retrodesktop webdesigntrends".split(" ");
        const body = "Intro " + tags.map(tag => "#"+tag).join(" ");
        const plan = captionTopics.plan(body, tags, false, true);
        const flow = {}, confirmed = [];
        const button = {innerText:"Hashtags", getAttribute:()=>null, click(){assert.fail("unnecessary system picker")}};
        let rows = [], status;
        const doc = {defaultView:{MouseEvent:class{},Event:class{}},execCommand:()=>false,
            querySelectorAll:()=>rows, hasFocus:()=>true};
        const editor = {
            ownerDocument:doc, value:"Intro", parentElement:{querySelectorAll:()=>[button]},
            focus(){doc.activeElement=this}, blur(){doc.activeElement=null},
            getAttribute:()=>null, closest:()=>null, matches:()=>platform==="tiktok",
            querySelectorAll:()=>confirmed.map(name=>({textContent:"#"+name})),
            setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end},
            setRangeText(text,start,end){this.value=this.value.slice(0,start)+text+this.value.slice(end)},
            dispatchEvent(){}
        };
        let split = false;
        for (now=0; now<90000; now+=300) {
            const pending = flow.pending, tag = tags[flow.index];
            split ||= !!pending?.splitQuery;
            rows = pending && !pending.selected && (flow.index!==4 || pending.splitRetried && !pending.splitQuery) ? [{
                innerText:"#"+tag+"\n10K posts", localName:"div", matches:()=>true, isConnected:true,
                querySelectorAll:()=>[], dispatchEvent(){}, click(){confirmed.push(tag);rows=[]}
            }] : [];
            status=captionTopics.step(editor,plan,flow,editor.value,{platform,visible:()=>true,enabled:()=>true,nativeTyping:platform==="tiktok"});
            if(status!=="wait")break;
        }
        assert.equal(status,"caption-topics-ready");
        assert.equal(split,true);
        assert.deepEqual(confirmed,tags);
        assert.equal(editor.value,body);
        assert.equal(flow.missing.length,0);
    });
}

test("interrupted search preserves previous tags and distinguishes unattempted tags",()=>{
    const plan=captionTopics.plan("Intro #one #two #three",["one","two","three"],false,true);
    const flow={expected:"Intro #one",index:1,used:["one"],pending:{prefix:"Intro #one ",query:"#two"}};
    const doc={execCommand:()=>false,defaultView:{Event:class{}}};
    const editor={ownerDocument:doc,value:"Intro #one ",focus(){doc.activeElement=this},blur(){},
        setSelectionRange(){},setRangeText(value){this.value+=value},dispatchEvent(){}};
    assert.equal(captionTopics.restore(editor,plan,flow,editor.value),"wait");
    assert.equal(captionTopics.restore(editor,plan,flow,editor.value),"caption-topics-restored");
    assert.equal(editor.value.trim(),"Intro #one");
    assert.match(flow.missing[0],/^#two.*输入中断/);
    assert.match(flow.missing[1],/^#three.*尚未搜索/);
    assert.doesNotMatch(flow.missing.join(""),/未找到/);
});

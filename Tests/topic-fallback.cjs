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

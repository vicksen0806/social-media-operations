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

function replayPicker(tags, platform="instagram", change=()=>{}) {
    const body="Intro "+tags.map(tag=>"#"+tag).join(" ");
    const plan=captionTopics.plan(body,tags,false,true);
    const flow={}, clicked=[], edits=[], unlocked=new Set(), restarts=[];
    let rows=[], focused=true;
    const doc={hasFocus:()=>focused,visibilityState:"visible",execCommand:()=>false,
        defaultView:{MouseEvent:class{},Event:class{}}, createTreeWalker:()=>({nextNode:()=>false}),
        querySelectorAll:selector=>selector==="*"?[]:rows};
    const editor={ownerDocument:doc,value:"Intro",focus(){doc.activeElement=this},blur(){doc.activeElement=null},
        matches:()=>platform==="tiktok",closest:()=>null,getAttribute:()=>null,
        querySelectorAll:()=>clicked.map(tag=>({textContent:"#"+tag})),
        setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end},
        setRangeText(value,start,end){this.value=this.value.slice(0,start)+value+this.value.slice(end)},
        dispatchEvent(){edits.push(this.value)}};
    const blocked=new Set(["webdesigninspo","aiagent","minimaldesign","never"]);
    for(now=0;now<180000;now+=300) {
        const tag=tags[flow.index], value=editor.value;
        if(value.endsWith(" #") && edits.at(-2)?.endsWith(" ") && !unlocked.has(tag)){
            unlocked.add(tag);
        }
        if(value.endsWith(" #") && edits.at(-2)?.endsWith(" ") && edits.at(-1)!==edits.at(-2))restarts.push(tag);
        change({flow,editor,doc,focus:v=>{focused=v},edits});
        rows=tag && tag!=="never" && (!blocked.has(tag)||unlocked.has(tag)) && value.endsWith(" #"+tag)
            && !flow.pending?.selected ? [{
            innerText:"#"+tag+"\n42K posts",localName:"div",matches:()=>true,querySelectorAll:()=>[],
            isConnected:true,dispatchEvent(){},click(){clicked.push(tag);rows=[]}
        }] : [];
        const status=captionTopics.step(editor,plan,flow,editor.value,{platform,visible:()=>true,enabled:()=>true});
        if(status!=="wait")return {status,flow,clicked,restarts,edits,value:editor.value.trim(),body};
    }
    assert.fail("unbounded picker retry");
}

test("Instagram restarts only the three unresponsive lookups and confirms all seven in order",()=>{
    const tags="portfoliowebsite webdesigninspo aiagent creatorportfolio minimaldesign retrodesktop webdesigntrends".split(" ");
    const result=replayPicker(tags);
    assert.equal(result.status,"caption-topics-ready");
    assert.deepEqual(result.clicked,tags);
    assert.equal(result.value,result.body);
    assert.deepEqual(result.restarts,["webdesigninspo","aiagent","minimaldesign"]);
});
for(const site of ["instagram","tiktok","youtube","facebook","x"]) {
    test(site+" retries one empty lookup before shortening and never leaves a bare hash",()=>{
        const result=replayPicker(["one","aiagent","never","three"],site);
        assert.deepEqual(result.restarts,["aiagent","never"]);
        assert.deepEqual(result.clicked,["one","aiagent","three"]);
        assert.equal(result.value,"Intro #one #aiagent #three");
        assert.equal(result.flow.missing.length,1);
        assert.match(result.flow.missing[0],/^#never/);
        assert.ok(result.edits.includes("Intro #one #aiagent #n"));
    });
}
test("do not spend picker time or click candidates on a hidden or unfocused page",()=>{
    const result=replayPicker(["one"],"instagram",({doc,focus,edits})=>{
        doc.visibilityState=now>=300 && now<9000?"hidden":"visible";
        focus(now<9000 || now>=18000);
        if(now>=300 && now<=18000)assert.deepEqual(edits,["Intro #one"]);
    });
    assert.ok(now>=18600);
    assert.equal(result.status,"caption-topics-ready");
    assert.deepEqual(result.clicked,["one"]);
});
test("stop if the user edits the caption after restarting a query",()=>{
    const result=replayPicker(["one","aiagent"],"instagram",({editor})=>{
        if(editor.value==="Intro #one #")editor.value="Intro #one my edit";
    });
    assert.equal(result.status,"caption-topics-copy-changed");
    assert.equal(result.value,"Intro #one my edit");
    assert.deepEqual(result.clicked,["one"]);
});

test("cancel after removing a stalled query does not backspace into the previous topic",()=>{
    const plan=captionTopics.plan("Intro #one #two",["one","two"],false,true);
    const flow={expected:"Intro #one",index:1,used:["one"],pending:{prefix:"Intro #one ",query:"#two",
        splitQuery:{partial:"",last:"two"}}};
    const editor={ownerDocument:{execCommand:()=>assert.fail("no deletion needed")},value:"Intro #one ",
        setSelectionRange(){},focus(){this.ownerDocument.activeElement=this},blur(){}};
    assert.equal(captionTopics.restore(editor,plan,flow,editor.value),"wait");
    assert.equal(flow.complete,true);
    assert.equal(flow.expected.trim(),"Intro #one");
    assert.deepEqual(flow.used,["one"]);
});

test("a controlled editor that restores the entire query is retried without duplicating the body",()=>{
    const result=replayPicker(["one","aiagent","three"],"tiktok",({editor,flow})=>{
        if(flow.pending?.splitQuery?.partial==="")editor.value="Intro #one #aiagent";
    });
    assert.equal(result.status,"caption-topics-ready");
    assert.deepEqual(result.clicked,["one","aiagent","three"]);
    assert.equal(result.value,result.body);
});
test("a restored query with a changed lead remains untouched",()=>{
    const result=replayPicker(["one","aiagent"],"tiktok",({editor,flow})=>{
        if(flow.pending?.splitQuery?.partial==="")editor.value="User edit #one #aiagent";
    });
    assert.equal(result.status,"caption-topics-copy-changed");
    assert.equal(result.value,"User edit #one #aiagent");
});

test("empty intermediate prefixes advance quickly, then keep a late, changing recommendation list",()=>{
    const times=new Map();
    const result=run("youtube",original,key=>{
        if(!times.has(key))times.set(key,now);
        if(key!=="retrodes")return [];
        const elapsed=now-times.get(key);
        if(elapsed<300)return [];
        const rows=[["retrodesktops","9K views"]];
        if(elapsed>=900)rows.push(["retrodesign","6.6M views"]);
        return rows;
    });
    assert.equal(result.status,"caption-topics-ready");
    assert.deepEqual(result.clicks,["retrodesign"]);
    const ticks=Array.from(times.values());
    assert.equal(ticks.length,11);
    assert.ok(ticks[1]-ticks[0]>3000,"do not rush the original spelling");
    for(let i=2;i<ticks.length;i++)assert.ok(ticks[i]-ticks[i-1]<=600,"slow deletion after step "+i);
    assert.equal(result.text,"Text #retrodesign");
});

test("a single remaining character gets extra time and an empty full spelling is retried first",()=>{
    assert.equal(topicMatching.emptyPrefixExpired("AI站","#ai站",3000),false);
    assert.equal(topicMatching.emptyPrefixExpired("AI站","#AI站",3000),false);
    assert.equal(topicMatching.emptyPrefixExpired("AI站","#AI",479),false);
    assert.equal(topicMatching.emptyPrefixExpired("AI站","#AI",480),true);
    assert.equal(topicMatching.emptyPrefixExpired("AI站","#A",480),false);
    assert.equal(topicMatching.emptyPrefixExpired("AI站","#A",1000),true);
});

test("a completely silent picker gets a final, bounded original lookup after the last character",()=>{
    for (const platform of ["tiktok","instagram","youtube","facebook","x"]) {
        let last=false, retries=0;
        const result=run(platform,"nocode",key=>{
            if(key==="n")last=true;
            if(last && key==="nocode") {
                retries++;
                return [["nocode","1.7K posts"],["nocodetips","720K posts"]];
            }
            return [];
        });
        assert.equal(result.status,"caption-topics-ready",platform);
        assert.deepEqual(result.seen,["nocode","nocod","noco","noc","no","n","nocode"]);
        assert.equal(result.text,"Text #nocode");
        assert.deepEqual(result.clicks,["nocode"]);
        assert.ok(retries<10);
    }
});

test("one stray letter in a popular unrelated caption cannot replace the original",()=>{
    for (const site of ["instagram","tiktok","facebook","youtube","x"]) {
        let last = false;
        const result=run(site,"portfoliowebsite",key=>{
            if (key==="p") last=true;
            if (last && key==="portfoliowebsite") return [["portfoliowebsite","32K posts"]];
            return key==="p" ? [["wildlifeplanet","5742917 posts"],["pizza","9M posts"]] : [];
        });
        assert.equal(result.status,"caption-topics-ready",site);
        assert.deepEqual(result.clicks,["portfoliowebsite"]);
        assert.equal(result.seen.at(-1),"portfoliowebsite");
    }
});

test("short Latin searches keep related recommendations and exact short tags",()=>{
    const pick=(name,key,labels)=>topicMatching.choose(name,labels.map(name=>({name})),{query:key})?.name;
    assert.equal(pick("portfoliowebsite","p",["wildlifeplanet","pizza"]),undefined);
    assert.equal(pick("portfoliowebsite","po",["popular","portfolio"]), "portfolio");
    assert.equal(pick("portfoliowebsite","p",["portfoliodesign"]), "portfoliodesign");
    assert.equal(pick("ai","ai",["aiart"]), "aiart");
    assert.equal(pick("aiart","ai",["ai"]), "ai");
    assert.equal(pick("猫咪","猫",["猫咖"]), "猫咖");
});

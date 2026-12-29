const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const source = ["topic-matching.js", "caption-topics.js"].map(file =>
    fs.readFileSync(path.join(__dirname,"..",file),"utf8")).join("\n");
const names = "webdesign portfoliowebsite aiwebdesign nocode designinspo retrowebdesign personalbrand".split(" ");

function simulate({tags=names, behavior="link", wait=0, history=true, popup=true}={}) {
    let now=0;
    const api=vm.runInNewContext(source+"\ncaptionTopics",{Date:{now:()=>now}});
    const original="Intro "+tags.map(t=>"#"+t).join(" ");
    const plan=api.plan(original,tags,false,true), flow={}, linked=[], clicks=[], list=[], edits=[];
    const doc={hasFocus:()=>true,execCommand:()=>false,defaultView:{Event:class{},MouseEvent:class{}},
        querySelectorAll:selector=>selector===".mention-list-popover .hash-tag-topic" ? list : []};
    const box={querySelectorAll:s=>s===".public-DraftEditor-content"?[editor]:history?chips:[]};
    const editor={value:"Intro", ownerDocument:doc, matches:s=>s===".public-DraftEditor-content",
        getAttribute:()=>null,closest:s=>s===".caption-markup-caption"?box:null,
        querySelectorAll:()=>linked.map(t=>({textContent:"#"+t})),
        focus(){doc.activeElement=this},blur(){doc.activeElement=null},
        setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end},
        setRangeText(value,start,end){this.value=this.value.slice(0,start)+value+this.value.slice(end)},
        dispatchEvent(){edits.push(this.value)}};
    const chip = tag=>({isConnected:true,closest:()=>null,querySelector:s=>s===".suggest-item"?{textContent:"# "+tag}:null,
        click(){
            clicks.push("chip:"+tag);
            assert.ok(editor.value.endsWith(" "),"no hashtag joined to the body");
            if(behavior==="ignore")return;
            if(behavior==="manual"){editor.value="User edit";return;}
            editor.value+="#"+tag;
            if(behavior==="link")linked.push(tag);
        }});
    const chips=["aiwebdesigntrends",...tags].map(chip);
    if(behavior==="ambiguous")chips.push(chip(tags[0]));
    const option=(tag,count)=>{
        const label={textContent:"#\n"+tag};
        label.parentElement={isConnected:true,innerText:"#\n"+tag+"\n"+count+" posts",
            querySelectorAll:()=>[label],querySelector:s=>s===".hash-tag-topic"?label:{},
            dispatchEvent(){},click(){clicks.push("row:"+tag);linked.push(tag);list.length=0}};
        return label;
    };
    for(;now<90000;now+=160) {
        list.length=0;
        const pending=flow.pending,tag=tags[flow.index];
        if(popup && pending && !pending.history && !pending.selected &&
            editor.value.endsWith("#"+tag) && now-pending.at>=wait) {
            list.push(option(tag+"tips","724K"),option(tag,"1.7K"));
        }
        const status=api.step(editor,plan,flow,editor.value,{platform:"tiktok",visible:()=>true,enabled:()=>true});
        if(status!=="wait")return {status,clicks,linked,edits,text:editor.value.trim(),original,flow};
    }
    assert.fail("retry did not terminate");
}

test("TikTok links all seven exact history chips in order with no recommendation popup",()=>{
    const r=simulate({popup:false});
    assert.equal(r.status,"caption-topics-ready");
    assert.deepEqual(r.linked,names);
    assert.equal(r.text,r.original);
    assert.deepEqual(r.clicks,names.map(t=>"chip:"+t));
    assert.equal(r.flow.notes.length,names.length);
    r.flow.notes.forEach((note,i)=>{
        assert.match(note,/^METRIC /);
        const metric=JSON.parse(note.slice("METRIC ".length));
        assert.equal(metric.actual,names[i]);
        assert.equal(metric.value,null);
        assert.equal(metric.status,"unknown");
    });
});
test("a late split TikTok label without an option role beats a higher count alternative",()=>{
    const r=simulate({history:false,wait:2240});
    assert.equal(r.status,"caption-topics-ready");
    assert.equal(r.text,r.original);
    assert.deepEqual(r.clicks,names.map(t=>"row:"+t));
    assert.equal(r.edits.length,7);
    assert.equal(r.flow.notes.length,names.length);
    r.flow.notes.forEach((note,i)=>{
        assert.match(note,/^METRIC /);
        const metric=JSON.parse(note.slice("METRIC ".length));
        assert.equal(metric.actual,names[i]);
        assert.equal(metric.value,1700);
        assert.equal(metric.label,"1.7K posts");
    });
});
for(const behavior of ["ignore","plain","ambiguous"]) {
    test("TikTok "+behavior+" history falls back to real options without duplication",()=>{
        const r=simulate({behavior,tags:["aiwebdesign","designinspo"]});
        assert.equal(r.status,"caption-topics-ready");
        assert.deepEqual(r.linked,["aiwebdesign","designinspo"]);
        assert.equal(r.text,r.original);
        assert.equal(r.clicks.filter(v=>v==="chip:aiwebdesign").length,behavior==="ambiguous"?0:1);
    });
}
test("TikTok never counts an unlinked plain history term as a real hashtag",()=>{
    const r=simulate({behavior:"plain",popup:false,tags:["aiwebdesign"]});
    assert.match(r.status,/^caption-topics-review/);
    assert.equal(r.text,"Intro");
    assert.equal(r.linked.length,0);
    assert.equal(r.flow.notes.length,0);
});
test("changed TikTok caption stops the lookup instead of writing the remaining tags",()=>{
    const r=simulate({behavior:"manual"});
    assert.equal(r.status,"caption-topics-copy-changed");
    assert.equal(r.text,"User edit");
    assert.equal(r.clicks.length,1);
});

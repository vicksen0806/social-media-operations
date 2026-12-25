const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const source = require('node:fs').readFileSync(require('node:path').join(__dirname,'..','verify-note.js'),'utf8')
const verify = vm.runInNewContext(source + '\nverifyExistingNote',{delay(){}})
const local = {title:'示例',body:'文字\n第二段',topics:['测试','穿搭'],imageCount:2}
function fixture({profile='Second Account',count=1,menu=false,wrong=false,changed=false}={}){
  const element=(innerText,children={})=>({innerText,querySelectorAll:s=>children[s]||[],
    getClientRects:()=>[1],closest:()=>null,getAttribute:()=>null})
  const title=Object.assign(element(''),{value:local.title})
  const topics=local.topics.map(name=>Object.assign(element('#'+name),{dataset:{topic:JSON.stringify({name})}}))
  const editor=element(local.body+'\n\n#测试 #穿搭',{'a[data-topic]':topics})
  const control=element('',{'.d-select-content':[element('笔记含AI合成内容')]})
  const area=element('',{'.pr':wrong?[1]:[1,2]})
  const page={URLSearchParams,performance:{timeOrigin:7},getComputedStyle:()=>({visibility:'visible'}),
    location:{origin:'https://creator.xiaohongshu.com',pathname:'/publish/publish',search:'?target=image'},
    document:{querySelectorAll:s=>s.startsWith('.title-')?[title]:s.startsWith('.edit-')?[editor]:
      s.startsWith('.declaration-')?[control]:s.startsWith('.img-')?[area]:menu?[element('')]:[]}}
  const tab={url:()=>page.location.origin+page.location.pathname+page.location.search,name:()=>'创作'}
  const window={id:()=>1,name:()=>profile+' — 创作',tabs:()=>Array(count).fill(tab),currentTab:()=>tab}
  const safari={windows:Object.assign(()=>[window],{byId:()=>window}),doJavaScript(code){
    if(changed)page.performance.timeOrigin++
    return vm.runInNewContext(code,page)
  }}
  return verify(safari,local)
}
test('read-only note verification compares stable title, body, topic anchors, preview count and closed declaration',()=>{
  const result=fixture()
  assert.equal(Object.values(result.checks).every(v=>v===true),true)
  assert.equal(result.topicCount,2)
  assert.equal(fixture({wrong:true}).checks.imageCount,false)
  assert.equal(fixture({menu:true}).checks.aiDeclaration,null)
})
test('missing, nonunique and changed note editors never verify',()=>{
  assert.equal(fixture({profile:'First Account'}).reason,'missing')
  assert.equal(fixture({count:2}).reason,'ambiguous')
  assert.equal(fixture({changed:true}).reason,'unstable')
  assert.doesNotMatch(source,/\.(?:focus|click|activate|dispatchEvent|scrollIntoView|reload|close)\s*\(|\.currentTab\s*=|\.tabs\.push/)
})

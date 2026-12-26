const test=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm')
const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','product-driver.js'),'utf8')
const a={id:'a'.repeat(24),code:'TX-8',title:'托特包'}
const b={...a,id:'b'.repeat(24)}
function inspect(plan,items,total=items.length,options={}){
  const calls=[]
  const tabs=Object.assign(()=>[],{lengthIgnored:0})
  const w={id:()=>1,name:()=>'Second Account — 店',tabs}
  let current=()=>({name:()=>'店',url:()=>''})
  Object.defineProperty(w,'currentTab',{get:()=>current,set:v=>{current=()=>v}})
  Object.defineProperty(tabs,'length',{value:1})
  tabs.push=x=>{tabs[0]=x}
  const safari={windows:Object.assign(()=>[w],{byId:()=>w}),activate(){},
    Tab:({url})=>({get url(){return ()=>url},set url(next){url=next},name:()=>'店',close(){}}),
    doJavaScript:code=>code.includes('const body=')?'ready':code.startsWith('document.body')?true:vm.runInNewContext(code,{visit(op,p){
      calls.push([op,p.id||p.article])
      if(op==='results')return {total,items}
      if(op==='start')return {title:a.title,code:a.code,names:['红色'],...options}
      return true
    }})}
  const run=vm.runInNewContext(source+'\nrun',{ObjC:{import(){},unwrap:v=>v},
    $:{NSString:{stringWithContentsOfFileEncodingError:()=>'(function(op,p){return visit(op,p)})'},NSUUID:{UUID:{UUIDString:'test'}}},
    Application:()=>safari,delay(){}})
  const result=JSON.parse(run([JSON.stringify({id:'',...plan}),'page']))
  assert.equal(result.submitted,false)
  assert.equal(calls.filter(([op])=>op==='search').length,1)
  return {result,calls}
}
test('a truncated source option is flagged before binding and never triggers a size change',()=>{
  for(const separator of [';','；']){
    const plan={id:a.id,article:a.code,source:'托特包\n颜色：红色'+separator+'L、白色'}
    const {result,calls}=inspect(plan,[a])
    assert.equal(result.ok,true)
    assert.deepEqual(result.possibleSplitSpecs,['红色'+separator+'L'])
    const bind=inspect({...plan,folder:'mock',sku:{红色:'main-001.png'}},[a])
    assert.equal(bind.result.ok,false)
    assert.match(bind.result.error,/分号/)
    assert.deepEqual(bind.calls,calls)
  }
})
test('isolate split or intact material suffix, preserving exact normal names and missing article checks',()=>{
  const row={...a,code:'A#1234'}
  for(const separator of [';','；'])for(const extra of ['B','B'+separator+'足银',null]){
    const raw='B'+separator+'足银'
    const names=['红色','6','足银色'].concat(extra?[extra]:[])
    const plan={id:a.id,article:row.code,offerID:'1234',firstBinding:true,
      source:'托特包\n货号：A#1234\n供应商货号：原网页未列出\n颜色：红色、6、足银色、'+raw}
    const run=(args,options={})=>inspect({...plan,...args},[row],1,{names,code:row.code,...options}).result
    const info=run({})
    assert.equal(info.remainingSpecsMatch,true)
    assert.deepEqual(info.eligibleSpecs,['红色','6','足银色'])
    assert.deepEqual(info.abnormalSourceSpecs,[raw])
    assert.deepEqual(info.abnormalSpecs,extra?[extra]:[])
    const bind={folder:'mock',main:['main-001.png'],sku:{'红色':'main-001.png','6':'main-001.png'},
      skippedSpecs:['足银色',...info.abnormalSpecs]}
    assert.equal(run(bind).status,'checked')
    assert.equal(run(bind,{names:[...names,'其他']}).ok,false)
    assert.equal(run(bind,{disabledSpecs:['6']}).ok,false)
    assert.equal(run(bind,{unverifiedSpecs:['红色']}).ok,false)
    if(extra)assert.equal(run({...bind,sku:{...bind.sku,[extra]:'main-001.png'},skippedSpecs:['足银色']}).ok,false)
  }
})
test('no eligible rows remain when only a truncated option is valid',()=>{
  const src='托特包\n颜色：基础、7、B;足银'
  const info=inspect({id:a.id,article:a.code,source:src},[a],1,{names:['基础','B','7'],
    disabledSpecs:['基础'],unverifiedSpecs:['7']}).result
  assert.deepEqual(info.eligibleSpecs,[])
  assert.deepEqual(info.excludedSpecs,['基础','B','7'])
})
test('ID is authoritative even among duplicate article numbers',()=>{
  const {result,calls}=inspect({id:a.id,article:a.code},[b,a])
  assert.equal(result.id,a.id);assert.equal(result.ok,true)
  assert.equal(calls[0][1],a.id)
})
test('No ID match never falls back to an article',()=>{
  const {result,calls}=inspect({id:a.id,article:a.code},[b])
  assert.equal(result.ok,false);assert.ok(!calls.some(([op])=>op==='start'))
})
test('Only exact unique article resolves to ID',()=>{
  const {result}=inspect({article:a.code},[{...b,code:'TX-88'},a])
  assert.equal(result.id,a.id);assert.equal(result.ok,true)
})
test('Duplicate or incomplete article results stop before edit',()=>{
  for(const [items,total] of [[[a,b],2],[[a],21],[[],0]]){
    const {result,calls}=inspect({article:a.code},items,total)
    assert.equal(result.ok,false);assert.ok(!calls.some(([op])=>op==='start'))
  }
})
test('expired editor and list stop before any field or button interaction',()=>{
  const page=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','product-page.js'),'utf8')
  for (const message of ['页面过期提醒','当前页面已失效','您已在其他页面切换了账号']) {
    for (const op of ['query','search','start','begin','upload','accept','clear','verify']) {
      const run=vm.runInNewContext(page,{document:{body:{innerText:message}}})
      assert.throws(()=>run(op,{}),/页面已过期/)
    }
  }
})
test('verified editor skips expired background list and never navigates',()=>{
  const edit='https://ark.xiaohongshu.com/app-item/good/edit/'+a.id
  const editor={url:()=>edit,name:()=> '店'}
  const old={url:()=> 'https://ark.xiaohongshu.com/app-item/list/unShelf'}
  const w={id:()=>1,name:()=> 'Second Account — 店',tabs:()=>[old,editor]}
  Object.defineProperty(w,'currentTab',{get:()=>()=>editor,set:v=>assert.equal(v,editor)})
  const calls=[]
  const safari={activate(){},windows:Object.assign(()=>[w],{byId:()=>w}),
    doJavaScript:(code,{in:tab})=>{
      if(code.includes('const body='))return tab===editor?'ready':'expired'
      if(code.startsWith('document.body'))return true
      return vm.runInNewContext(code,{visit(op,p){
        calls.push(op)
        assert.equal(p.reuse,true)
        return {title:a.title,code:a.code,names:['红色']}
      }})
    }}
  const run=vm.runInNewContext(source+'\nrun',{ObjC:{import(){},unwrap:v=>v},
    $:{NSString:{stringWithContentsOfFileEncodingError:()=>'(function(op,p){return visit(op,p)})'},NSUUID:{UUID:{UUIDString:'test'}}},
    Application:()=>safari,delay(){}})
  const r=JSON.parse(run([JSON.stringify({id:a.id,article:a.code}),'page']))
  assert.equal(r.reusedEditor,true);assert.equal(r.ok,true)
  assert.equal(r.submitted,false);assert.deepEqual(calls,['start'])
})

function heightScope(lines,names,extra={}){
  const scope=vm.runInNewContext(source+'\nvariantScope',{ObjC:{import(){}}})
  return JSON.parse(JSON.stringify(scope(['颜色：蓝、蓝灰','颜色：蓝,蓝灰',...lines],{names,...extra})))
}
test('single height retains full names, order and SKU exclusions',()=>{
  for(const height of ['42cm（280g）','28.5厘米','15cm (100g)']){
    const names=['蓝灰 '+height,'蓝 '+height]
    const result=heightScope(['高度：'+height],names,{unverifiedSpecs:[names[1]]})
    assert.equal(result.matchedHeight,height)
    assert.equal(result.remainingSpecsMatch,true)
    assert.equal(result.specsMatch,true)
    assert.deepEqual(result.eligibleSpecs,[names[0]])
    assert.deepEqual(result.excludedSpecs,[names[1]])
  }
})
test('no partial match on missing, multiple or inconsistent dimensions',()=>{
  const pair=['蓝 42cm','蓝灰 42cm']
  for(const lines of [[],['高度：42cm','高度：30cm'],['高度：42cm、30cm'],['高度：42cm-44cm']])
    assert.deepEqual(heightScope(lines,pair).eligibleSpecs,[])
  for(const names of [[pair[0]], [pair[0],pair[0]], [...pair,'白 42cm'],[pair[0],'蓝灰 42cm（300g）'],[pair[0],'蓝灰 43cm']]){
    const result=heightScope(['高度：42cm'],names)
    assert.equal(result.remainingSpecsMatch,false)
    assert.deepEqual(result.eligibleSpecs,[])
  }
})

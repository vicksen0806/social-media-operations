const {test}=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm')
const read=name=>require('node:fs').readFileSync(require('node:path').join(__dirname,'..',name+'.js'),'utf8')
const driver=read('product-driver'),page=read('product-page')
const base='https://ark.xiaohongshu.com/app-item/'
const source='测试耳环 - 阿里巴巴\nhttps://detail.1688.com/offer/12345.html\n货号：S001'
const row={title:'其它 测试耳环',code:'A#12345',id:'a'.repeat(24)}
function fixture(items,opts={}){
  let reloads=0, origin=100, reads=0, navigations=0
  let url=base+'list/unShelf'
  const tab={index:()=>1,name:()=>'店铺',get url(){return ()=>url},set url(v){url=v;navigations++}}
  const editor={url:()=>base+'good/edit/'+row.id}
  let mismatches=opts.mismatches||0
  const w={name:()=>reloads&&mismatches-- > 0?'Second Account — 加载中':'Second Account — 店铺',id:()=>1,tabs:()=>opts.editor?[tab,editor]:[tab]}
  Object.defineProperty(w,'currentTab',{get:()=>()=>tab,set:v=>assert.equal(v,tab)})
  const show=innerText=>({innerText,offsetWidth:40})
  const ctx=vm.createContext({
    location:{origin:'https://ark.xiaohongshu.com',pathname:'/app-item/list/unShelf',reload(){reloads++}},
    performance:{get timeOrigin(){if(reloads&&++reads>=3&&!opts.stale)origin=200;return origin}},
    document:{readyState:'complete',body:{innerText:'STATIQ的店\n暂无数据'},
      querySelector:()=>({}),querySelectorAll(s){
        if(s==='tr')return items.map(x=>show([x.title,'商品ID：'+x.id,'商品货号：'+x.code,'已下架'].join('\n')))
        if(s.includes('placeholder'))return [{offsetWidth:30,value:opts.filter||''}]
        if(s==='.d-pagination-total')return [show('共 '+(opts.total??items.length)+' 条')]
        if(s.includes('dialog')&&opts.dialog)return [show('modal')]
        return []
      }}
  })
  const safari={windows:Object.assign(()=>[w],{byId:()=>w}),activate(){},doJavaScript(code){
    if(code.includes('const body='))return opts.expired?'expired':'ready'
    if(url.includes('good/edit/'))return code.startsWith('document.body')?true:
      JSON.stringify({data:{title:opts.title||'测试耳环',code:opts.code||items[0].code,names:['一对']}})
    return vm.runInContext(code,ctx)
  }}
  const run=vm.runInNewContext(driver+'\nrun',{ObjC:{import(){},unwrap:x=>x},$:{
    NSString:{stringWithContentsOfFileEncodingError:()=>page},NSUUID:{UUID:{UUIDString:'test'}}},
    Application:()=>safari,delay(){}})
  const plan={id:'',newList:true,source,article:'S001',offerID:'12345',...opts.plan}
  const result=JSON.parse(run([JSON.stringify(plan),'page']))
  assert.equal(result.submitted,false)
  return {result,reloads,navigations,reads}
}
test('reload once, ignore old document, confirm both exact article formats',()=>{
  for(const code of ['S001','A#12345']){
    const {result,reloads,navigations,reads}=fixture([{...row,code}])
    assert.equal(result.status,'inspected',result.error)
    assert.equal(result.matchedBy,code==='S001'?'article':'offerID')
    assert.equal(result.id,row.id)
    assert.ok(reads>=4)
    assert.deepEqual([reloads,navigations],[1,1])
  }
})
test('missing supplier code requires an exact platform ID, title and all variants',()=>{
  const plan={article:row.code,source:source.replace('S001',row.code)+'\n供应商货号：原网页未列出\n颜色：一对'}
  const {result}=fixture([row],{plan})
  assert.equal(result.matchedBy,'offerID')
  assert.equal(result.supplierArticle,undefined)
  assert.equal(result.specsMatch,true)
  assert.equal(fixture([row],{plan:{...plan,article:'A#1234'}}).reloads,0)
  assert.equal(fixture([row,row],{plan}).result.ok,false)
  assert.equal(fixture([row],{plan,title:'其他'}).result.ok,false)
  assert.equal(fixture([row],{plan:{...plan,source:plan.source+'、两对'}}).result.specsMatch,false)
})
test('a transient reload title mismatch settles without a second refresh',()=>{
  const {result,reloads,navigations}=fixture([row],{mismatches:2})
  assert.deepEqual([result.status,reloads,navigations],['inspected',1,1])
  const lost=fixture([row],{mismatches:100})
  assert.equal(lost.navigations,0)
  assert.match(lost.result.error,/已下架页面或账号变化/)
})
test('only confirmed empty refreshed list is eligible to wait',()=>{
  const {result}=fixture([])
  assert.equal(result.refreshed,true)
  assert.equal(result.resultCount,0)
  assert.equal(result.error,'Error: 已下架商品中未找到此货号')
})
test('no refresh with editor, dialog or expired list',()=>{
  for(const opts of [{editor:true},{dialog:true},{expired:true}]){
    const {result,reloads,navigations}=fixture([row],opts)
    assert.deepEqual([result.ok,reloads,navigations],[false,0,0])
  }
})
test('stale list, incomplete pagination, old filters, wrong ID or dual match never navigate',()=>{
  for(const [items,opts] of [[[row],{stale:true}],[[row],{total:25}],[[row],{filter:'old'}],
    [[{...row,code:'A#123456'}],{}],[[row,{...row,id:'b'.repeat(24),code:'S001'}],{}]]){
    const {result,navigations}=fixture(items,opts)
    assert.equal(result.ok,false)
    assert.equal(navigations,0)
    assert.doesNotMatch(result.error,/未找到此货号/)
  }
})
test('editor title and code must agree with source and list',()=>{
  assert.equal(fixture([row],{code:'S001'}).result.ok,false)
  assert.equal(fixture([{...row,title:'其它 别款'}],{title:'别款'}).result.ok,false)
})
test('new binding accepts platform alias, existing binding does not fall back',()=>{
  const plan={newList:false,id:row.id,folder:'mock',firstBinding:true,sku:{'一对':'main-001.png'},main:['main-001.png']}
  // Simulate a verified editor using the real driver and a read-only response.
  const tab={url:()=>base+'good/edit/'+row.id,name:()=>'商品'}
  const w={name:()=>'Second Account — 商品',id:()=>1,tabs:()=>[tab]}
  Object.defineProperty(w,'currentTab',{get:()=>()=>tab,set(){} })
  const safari={windows:Object.assign(()=>[w],{byId:()=>w}),activate(){},doJavaScript(code){
    if(code.includes('const body='))return 'ready'
    if(code.startsWith('document.body'))return true
    return JSON.stringify({data:{title:'测试耳环',code:row.code,names:['一对']}})
  }}
  const run=vm.runInNewContext(driver+'\nrun',{ObjC:{import(){},unwrap:x=>x},$:{
    NSString:{stringWithContentsOfFileEncodingError:()=>page},NSUUID:{UUID:{UUIDString:'test'}}},
    Application:()=>safari,delay(){}})
  const check=opts=>JSON.parse(run([JSON.stringify({...plan,source,article:'S001',offerID:'12345',...opts}),'page']))
  assert.equal(check({}).status,'checked')
  assert.equal(check({firstBinding:false}).ok,false)
  assert.equal(check({firstBinding:false,article:row.code,supplierArticle:'S001'}).status,'checked')
  assert.equal(check({sku:{'其他':'main-001.png'}}).ok,false)
  assert.equal(check({offerID:'1234'}).ok,false)
})
test('prefixed title detects conflicting article, never treats parameter text as title',()=>{
  const plan={source:'标题：'+source+'\n供应商：测试工厂'}
  const other={...row,code:'other',id:'b'.repeat(24)}
  assert.equal(fixture([row,other],{plan}).navigations,0)
  assert.equal(fixture([row],{plan}).result.ok,true)
  assert.equal(fixture([{...row,title:'供应商：测试工厂'}],{plan}).navigations,0)
})
test('manual list refresh never opens an editor',()=>{
  const {result,reloads,navigations}=fixture([row],{plan:{refreshList:true,newList:false,article:''}})
  assert.equal(result.status,'list',result.error)
  assert.equal(result.items[0].id,row.id)
  assert.deepEqual([reloads,navigations],[1,0])
})

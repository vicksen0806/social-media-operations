const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const source = require('node:fs').readFileSync(require('node:path').join(__dirname,'..','product-page.js'),'utf8')
const names = ['杏色皇冠','米白色','紫色','棕色','蓝色','咖色']
function fixture(hidden=false,namesOverride=names) {
  const names=namesOverride
  const node=(innerText='',children={})=>({
    innerText,offsetWidth:50,querySelectorAll:s=>children[s]||[],querySelector:s=>children[s]?.[0],
    contains:()=>false,closest:()=>null,scrollIntoView(){}
  })
  const group=node()
  const rows=names.map((name,i)=>{
    const price={type:'text',value:'93'}, stock={type:'text',value:'900'}
    const toggle=node()
    const cell=node(i===1?'上架':'下架',{'.d-switch,[role="switch"],input[type="checkbox"]':[toggle]})
    toggle.click=()=>{toggle.clicks++;cell.innerText=cell.innerText==='上架'?'下架':'上架'}
    toggle.clicks=0
    const row=node('',{input:[price,stock],td:[node(name),node(String(i)),cell]})
    return Object.assign(row,{price,stock,toggle,cell})
  })
  const fields=[
    node('货号',{input:[{value:'T1'}]}),node('商品标题',{input:[{value:'包'}]}),
    node('价格及库存',{tr:rows,input:rows.flatMap(r=>[r.price,r.stock])}),
    node('商品主图',{'.material-space[class*=mainImages] .upload-list':[group]}),
    node('详情页图片',{'.upload-list':[group]}),
    node('详情页描述\n0/500',{textarea:[{value:''}]})
  ]
  const variants=names.map(value=>Object.assign(node('',{input:[{value}]}),{parentElement:node('',{'.upload-list':[group]})}))
  const control=Object.assign(node(),{clicks:0,checked:false,type:'checkbox',getAttribute:()=>null})
  control.click=()=>{control.clicks++; control.checked=true}
  const lists=variants.map(v=>v.parentElement.querySelectorAll('.upload-list'))
  if(hidden)lists.forEach(l=>l.pop())
  const label=Object.assign(node('添加规格图',{'.d-switch,[role="switch"],input[type="checkbox"]':[control]}),
    {childNodes:[{nodeType:3,textContent:'添加规格图'}],closest:()=>true})
  const document=node('',{'.FormItemLine':fields,'.goods-variants .variant-value-compact':variants,'.goods-variants *':[label]})
  document.body=node('STATIQ的店')
  const window={}
  const page=vm.runInNewContext(source,{window,document,location:{origin:'https://ark.xiaohongshu.com',pathname:'/app-item/good/edit/abc'}})
  const call=(op,index=0,extra={})=>page(op,{key:'k',id:'abc',index,name:names[index],row:{id:'abc',title:'包',code:'T1'},...extra})
  function start(){call('start');window.__studioEdit.started=true}
  return {rows,document,window,call,start,control,show:()=>lists.forEach(l=>l.push(group))}
}
test('product-only images require the same preflight, never touch SKU controls and cannot replay',()=>{
  const f=fixture(true)
  for(const row of f.rows){row.cell.innerText='下架';row.toggle.disabled=true}
  f.call('start',0,{inspectOnly:true})
  const original=f.window.__studioEdit
  original.sizeChange={}
  const images=(op,p={})=>f.call(op,0,{imagesOnly:true,inspectOnly:true,reuse:true,article:'T1',expectedTitle:'包',...p})
  images('start')
  assert.throws(()=>images('imagesPlan',{stamp:'batch',execute:true}))
  images('imagesPlan',{stamp:'batch'})
  assert.throws(()=>images('begin',{group:'main'}))
  images('start')
  assert.throws(()=>images('imagesPlan',{stamp:'other',execute:true}))
  images('imagesPlan',{stamp:'batch',execute:true})
  for(const op of ['showImages','shelfOn','shelfOff','seal','start'])assert.throws(()=>images(op))
  assert.throws(()=>images('begin',{group:names[0]}))
  f.rows[1].price.value='94'
  assert.throws(()=>images('imagesVerify'))
  f.rows[1].price.value='93'
  assert.deepEqual([...images('imagesVerify').enabledSpecs],[])
  const inspect={imagesOnly:false,initialInspect:true}
  assert.equal(images('start',inspect).imagesVerified,true)
  assert.throws(()=>images('start'))
  assert.throws(()=>images('start',{...inspect,expectedTitle:'其他'}))
  f.rows[0].stock.value='901'
  assert.throws(()=>images('start',inspect))
  assert.equal(original,f.window.__studioEdit)
  assert.equal(f.control.clicks,0)
  assert.ok(f.rows.every(r=>r.toggle.clicks===0))
})
test('unverified SKU identities are reported and never enabled or bound',()=>{
  const f=fixture(true,['主款','B','8'])
  const opts={requireSkuID:true}
  const data=f.document.querySelectorAll('.FormItemLine')[2].querySelectorAll('tr')
  f.rows=data.slice()
  data.unshift({offsetWidth:0,innerText:'颜色分类\n行号\n规格ID\n条形码\n商家编码\n上下架'})
  for(const [i,r] of f.rows.entries()){
    r.querySelectorAll('td').splice(2,0,{innerText:i===1?'a'.repeat(24):'-'},{innerText:''},{innerText:''})
  }
  const missing=f.rows[0]
  missing.toggle.disabled=true
  missing.querySelectorAll('td')[0].innerText+='\n启用'
  const info=f.call('start',0,{...opts,inspectOnly:true})
  assert.deepEqual([...info.unverifiedSpecs],['主款','8'])
  assert.deepEqual([...info.disabledSpecs],['主款'])
  assert.throws(()=>f.call('start',0,{...opts,skippedSpecs:['主款']}),/规格 ID/)
  f.call('start',0,{...opts,skippedSpecs:['主款','8']})
  f.rows[2].querySelectorAll('td')[2].innerText='a'.repeat(24)
  assert.throws(()=>f.call('start',0,{...opts,skippedSpecs:['主款','8']}),/规格 ID/)
  assert.equal(f.control.clicks,0)
})
test('a previously changed dimension allows only identity-checked inspection without resetting the baseline',()=>{
  const f=fixture(true)
  f.call('start')
  const previous=f.window.__studioEdit
  previous.sizeChange={}
  const opts={reuse:true,expectedTitle:'包',initialInspect:true,inspectOnly:true,article:'T1'}
  assert.throws(()=>f.call('start',0,{...opts,inspectOnly:false}))
  assert.throws(()=>f.call('start',0,{...opts,article:'T2'}))
  assert.equal(f.call('start',0,opts).preservedChanges,true)
  assert.equal(f.window.__studioEdit,previous)
})
test('numeric SKU matches the first column only even when a different row number matches',()=>{
  const ns=['基础款','6','7','8','12','蓝色','16','17','19']
  const {rows,call,window}=fixture(false,ns)
  const target=rows[1]
  rows.reverse()
  const info=call('start',0,{skippedSpecs:ns.slice(1)})
  assert.deepEqual(Array.from(info.enabledSpecs),['6'])
  window.__studioEdit.started=true
  assert.equal(call('shelfOff',1),'requested')
  assert.equal(call('shelfRead',1),true)
  assert.ok(rows.every(r=>r.toggle.clicks===(r===target?1:0)))
})
test('row numbers never substitute for missing or duplicated numeric SKU values',()=>{
  for(const value of ['other','基础款']){
    const {rows,call}=fixture(true,['基础款','2','3','4','5','6','7','8','9'])
    rows[1].querySelectorAll('td')[0].innerText=value
    assert.throws(()=>call('start'),/规格行/)
    assert.ok(rows.every(r=>!r.toggle.clicks))
  }
})
test('skipped rows cannot receive an image or turn on, active skipped rows turn off once',()=>{
  const {rows,call,window}=fixture()
  call('start',0,{skippedSpecs:names.slice(0,2)})
  window.__studioEdit.started=true
  assert.throws(()=>call('begin',0,{group:names[0]}),/禁止修改/)
  assert.throws(()=>call('shelfOn',1),/绑定不符/)
  assert.equal(call('shelfOff',0),'disabled')
  assert.equal(call('shelfOff',1),'requested')
  assert.equal(call('shelfRead',1),true)
  for(let i=2;i<names.length;i++){call('shelfOn',i);assert.equal(call('shelfRead',i),true)}
  assert.equal(call('verify'),true)
  assert.deepEqual(rows.map(r=>r.toggle.clicks),[0,1,1,1,1,1])
  rows[1].cell.innerText='上架'
  assert.throws(()=>call('verify'))
})
test('no eligible, duplicate or unknown skipped specs are rejected, disabled skipped rows may stay off',()=>{
  const {rows,call}=fixture()
  for(const skippedSpecs of [names,[names[1],names[1]],['unknown']])assert.throws(()=>call('start',0,{skippedSpecs}))
  rows[0].toggle.disabled=true
  call('start',0,{inspectOnly:true})
  call('start',0,{skippedSpecs:[names[0]]})
  assert.ok(rows.every(r=>!r.toggle.clicks))
})
test('hidden uploaders do not imply missing images, only execute may reveal once',()=>{
  const {call,show,control}=fixture(true)
  const info=call('start')
  assert.ok(info.needsImageSwitch)
  assert.ok(Object.values(info.skuImageCounts).every(n=>n===null))
  assert.throws(()=>call('showImages'))
  assert.equal(control.clicks,0)
  call('showImages',0,{execute:true})
  assert.throws(()=>call('showImages',0,{execute:true}))
  assert.equal(call('imagesReady'),false)
  show()
  assert.equal(call('imagesReady')[names[0]],0)
  assert.equal(control.clicks,1)
})
test('an empty dimension cannot capture the switch for an occupied dimension',()=>{
  const f=fixture(true)
  const labels=f.document.querySelectorAll('.goods-variants *')
  const original=labels[0]
  const other={...original,querySelectorAll:()=>[]}
  labels.unshift(other)
  assert.throws(()=>f.call('start'),/无法唯一匹配/)
  const variants=f.document.querySelectorAll('.goods-variants .variant-value-compact')
  const boxes=variants.map(v=>v.parentElement)
  original.parentElement={closest:()=>true,contains:v=>boxes.includes(v)}
  f.call('start')
  assert.equal(f.control.clicks,0)
  f.call('showImages',0,{execute:true})
  assert.equal(f.control.clicks,1)
})
test('read-only inspection identifies a disabled combination without enabling it',()=>{
  const f=fixture(true)
  f.rows[0].toggle.disabled=true
  f.rows[0].querySelectorAll('td').splice(1,0,{innerText:'L;\n启用'})
  const result=f.call('start',0,{inspectOnly:true})
  assert.equal(result.disabledSpecs.length,1)
  assert.equal(result.firstDisabled.name,names[0])
  assert.equal(result.firstDisabled.cells[1],'L;\n启用')
  assert.throws(()=>f.call('start'),/规格无法切换/)
  assert.ok(f.rows.every(r=>!r.toggle.clicks))
  assert.equal(f.control.clicks,0)
})
test('an unverified editor requires first inspection with matching title and article',()=>{
  const {call,control,rows}=fixture(true)
  const p={reuse:true,expectedTitle:'包',article:'T1',initialInspect:true}
  for(const extra of [{initialInspect:false},{article:'T2'},{expectedTitle:'其他'}])
    assert.throws(()=>call('start',0,{...p,...extra}))
  call('start',0,p)
  rows[0].stock.value='0'
  assert.throws(()=>call('showImages',0,{execute:true}))
  assert.equal(control.clicks,0)
})
test('preflight reads all six SKU states, only off rows receive one click, verify all',()=>{
  const {call,rows,window}=fixture()
  assert.deepEqual(Array.from(call('start').enabledSpecs),['米白色'])
  assert.ok(rows.every(r=>!r.toggle.clicks))
  assert.throws(()=>call('shelfOn'),/无法核对/)
  window.__studioEdit.started=true
  assert.throws(()=>call('verify'),/仍有未上架/)
  for(const i of names.keys()){
    if(i===1) assert.equal(call('shelfOn',i),'enabled')
    else {
      assert.equal(call('shelfOn',i),'requested')
      assert.equal(call('shelfRead',i),true)
    }
  }
  assert.equal(call('verify'),true)
  assert.deepEqual(rows.map(r=>r.toggle.clicks),[1,0,1,1,1,1])
})
test('disabled, ambiguous, filtered or mislabeled rows stop before editing',()=>{
  for(const mutate of [r=>r[0].toggle.disabled=true,r=>r[0].cell.innerText='未知',r=>r.pop(),
      r=>r[0].querySelectorAll('td')[0].innerText='蓝色',r=>r[0].cell.querySelectorAll('.d-switch,[role="switch"],input[type="checkbox"]').push(r[1].toggle)]){
    const {call,rows}=fixture()
    mutate(rows); assert.throws(()=>call('start'));assert.ok(rows.every(r=>!r.toggle.clicks))
  }
})
test('price, inventory, other switches or expiry changing during a click stop the run',()=>{
  for(const mutate of [(r)=>r[0].price.value='12',r=>r[3].stock.value='1',r=>r[2].cell.innerText='上架',(_,d)=>d.body.innerText='页面过期提醒']){
    const {call,start,rows,document}=fixture()
    start();call('shelfOn');mutate(rows,document);assert.throws(()=>call('shelfRead'))
  }
})
test('delayed readback never triggers a second click',()=>{
  const {call,start,rows}=fixture()
  start()
  rows[0].toggle.click=()=>{rows[0].toggle.clicks++}
  call('shelfOn');assert.equal(call('shelfRead'),false)
  assert.throws(()=>call('shelfOn'))
  rows[0].cell.innerText='上架';assert.equal(call('shelfRead'),true)
  assert.equal(rows[0].toggle.clicks,1)
})
function revealFixture(){
  const f=fixture(true)
  const header={innerText:'颜色分类\n行号\n规格图\n售价\n*\n当前库存',offsetWidth:0}
  const body=f.rows.slice()
  f.rows.unshift(header)
  for(const r of body)r.querySelectorAll('td').splice(2,0,{innerText:''},{innerText:''},{innerText:'99\n增\n减'})
  f.call('start')
  f.call('showImages',0,{execute:true})
  f.show()
  header.innerText='颜色分类\n*\n行号\n售价\n*\n当前库存'
  for(const r of body)r.querySelectorAll('td').splice(2,1)
  return {...f,body}
}
test('image-column relocation compares all stock cells and inputs and locks the new layout',()=>{
  const f=revealFixture()
  assert.equal(f.call('imagesReady')[names[0]],0)
  f.body[1].stock.value='1'
  assert.throws(()=>f.call('shelfOn'))
  for(const change of [r=>r.price.value='1',r=>r.stock.value='0',r=>r.querySelectorAll('td')[3].innerText='98']){
    const g=revealFixture()
    change(g.body[0])
    assert.throws(()=>g.call('imagesReady'))
    assert.throws(()=>g.call('start',0,{reuse:true,recheckOpening:true}))
  }
})
test('interrupted reveal requires a matching read-only check and never repeats the switch',()=>{
  const {call,control}=revealFixture()
  assert.throws(()=>call('start',0,{reuse:true}))
  assert.throws(()=>call('start',0,{reuse:true,recheckOpening:true,skippedSpecs:[names[0]]}))
  assert.ok(call('start',0,{reuse:true,recheckOpening:true}).reconciledImageSwitch)
  assert.equal(call('start',0,{reuse:true}).needsImageSwitch,false)
  assert.equal(control.clicks,1)
})

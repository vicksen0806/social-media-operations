const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const source = require('node:fs').readFileSync(require('node:path').join(__dirname,'..','product-page.js'),'utf8')
const names = ['杏色皇冠','米白色','紫色','棕色','蓝色','咖色']
function fixture() {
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
  const document=node('',{'.FormItemLine':fields,'.goods-variants .variant-value-compact':variants})
  document.body=node('STATIQ的店')
  const window={}
  const page=vm.runInNewContext(source,{window,document,location:{origin:'https://ark.xiaohongshu.com',pathname:'/app-item/good/edit/abc'}})
  const call=(op,index=0)=>page(op,{key:'k',id:'abc',index,name:names[index],row:{id:'abc',title:'包',code:'T1'}})
  function start(){call('start');window.__studioEdit.started=true}
  return {rows,document,window,call,start}
}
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

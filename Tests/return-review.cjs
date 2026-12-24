const test=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm')
const read=name=>require('node:fs').readFileSync(require('node:path').join(__dirname,'..',name+'.js'),'utf8')
const id='a'.repeat(24), key='9d46bb8c-97e5-4977-b906-63a31ae366ff'
const edit='https://ark.xiaohongshu.com/app-item/good/edit/'+id
function fixture(){
  const node=(innerText,children={})=>({innerText,offsetWidth:100,contains:()=>false,closest:()=>null,
    querySelectorAll:q=>children[q]||[],querySelector:q=>children[q]?.[0],scrollIntoView(){}})
  const price={value:'123'}, cell=node('上架',{'.d-switch,[role="switch"],input[type="checkbox"]':[node()]})
  const row=node('',{td:[node('绿色'),cell],input:[price]})
  const img={dataset:{src:'source'}}
  const group=node('',{'.upload-image img':[img]})
  const fields=[node('商品标题',{input:[{value:'包'}]}),node('货号',{input:[{value:'XYZ'}]}),
    node('价格及库存',{tr:[row],input:[price]}),node('详情页描述\n0/500',{textarea:[{value:''}]}),
    node('商品主图',{'.material-space[class*=mainImages] .upload-list':[group]}),node('详情页图片',{'.upload-list':[group]})]
  const variant=node('',{input:[{value:'绿色'}]})
  variant.parentElement=node('',{'.upload-list':[group]})
  const document=node('',{'.FormItemLine':fields,'.goods-variants .variant-value-compact':[variant]})
  document.body=node('STATIQ的店')
  const events={},window={addEventListener:(name,f)=>events[name]=f},performance={timeOrigin:1234.5}
  const context={window,document,performance,location:new URL(edit)}
  const page=read('product-page')
  const call=vm.runInNewContext(page,context)
  call('start',{id,key,row:{id,title:'包',code:'XYZ'}})
  window.__studioEdit.started=true
  call('verify',{id,key})
  const origin=call('seal',{id,key})
  const editor=Object.freeze({url:()=>edit,index:()=>1,name:()=>'商品'})
  const note=Object.freeze({url:()=>'',index:()=>2,name:()=>'笔记'})
  let current=note,index=2,active=false
  const tabs=[editor,note], actions=[]
  const w={id:()=>42,tabs:()=>tabs,name:()=>'Second Account — '+current.name(),
      get currentTab(){return ()=>current},set currentTab(t){current=t;actions.push('tab')},
      get index(){return ()=>index},set index(i){index=i;actions.push('window')}}
  const safari={windows:Object.assign(()=>[w],{byId:()=>w}),frontmost:()=>active,activate(){actions.push('activate');active=true},
    doJavaScript(code,{in:t}){assert.equal(t,editor);return vm.runInNewContext(code,context)}}
  const run=vm.runInNewContext(read('product-driver')+'\nrun',{Application:()=>safari,delay(){},
    ObjC:{import(){},unwrap:x=>x},$:{NSString:{stringWithContentsOfFileEncodingError:()=>page}}})
  const plan={id,action:'return',reviewToken:[id,w.id(),origin,key].join(':')}
  return {run:()=>JSON.parse(run([JSON.stringify(plan),'page'])),actions,events,document,performance,plan,editor,tabs,w,price,cell,img}
}
test('return revalidates original editor, never navigates and already active review is a no-op',()=>{
  const f=fixture()
  for(let n=0;n<2;n++){
    assert.deepEqual(f.run(),{ok:true,status:'returned',submitted:false,id,completed:[],reusedEditor:true,enabledSpecs:['绿色']})
    assert.deepEqual(f.actions,['tab','window','activate'])
  }
})
test('invalid or stale return cannot fall through to a list or switch tabs',()=>{
  for(const change of [
    f=>f.plan.reviewToken='',f=>f.plan.id='b'.repeat(24),f=>f.plan.reviewToken=f.plan.reviewToken.replace(':42:',':43:'),
    f=>f.plan.reviewToken=f.plan.reviewToken.replace(key,'1'+key.slice(1)),
    f=>f.document.body.innerText='其他店',f=>f.performance.timeOrigin++,f=>f.w.name=()=>'First Account — 笔记',
    f=>f.events.pagehide(),f=>f.events.submit(),f=>f.events.click({target:{closest:()=>({innerText:'提交商品'})}}),
    f=>f.price.value='321',f=>f.img.dataset.src='new',f=>f.cell.innerText='下架',f=>f.tabs.shift(),f=>f.tabs.push(f.editor)
  ]){
    const f=fixture()
    change(f)
    assert.equal(f.run().status,'stopped',String(change))
    assert.deepEqual(f.actions,[])
  }
})
test('expiry is reported without navigation',()=>{
  const f=fixture()
  f.document.body.innerText+='\n当前页面已失效'
  assert.equal(f.run().status,'expired')
  assert.deepEqual(f.actions,[])
})

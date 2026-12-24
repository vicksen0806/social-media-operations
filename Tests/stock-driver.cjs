const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const src = require('node:fs').readFileSync(require('node:path').join(__dirname,'..','stock-driver.js'),'utf8')
function fixture() {
  let url='https://detail.1688.com/offer/1234567890123.html?spm=test'
  const calls=[]
  const tab={name:()=> '包',url:()=>url}
  const w={name:()=> 'Second Account — 包',id:()=>1,tabs:[]}
  Object.defineProperty(w,'currentTab',{get:()=>()=>tab,set:()=>{}})
  const windows=Object.assign(()=>[w],{byId:()=>w,0:w})
  const ctx=vm.createContext({window:{},record(action,id){
    assert.equal(id,'1234567890123')
    calls.push(action)
    return {ready:'ready',open:'opened',choose:'selected',submit:'submitted',result:'success'}[action]
  }})
  const safari={activate(){},windows,Tab:()=>tab,doJavaScript:js=>vm.runInContext(js,ctx)}
  const driver=vm.runInNewContext(src+'\nrun',{ObjC:{import(){},unwrap:x=>x},$:{NSString:{
    stringWithContentsOfFileEncodingError:()=>'(function(action,id){return record(action,id)})'
  }},Application:()=>safari,delay(){}})
  return {calls,run:(phase,token='abc')=>driver(['page',phase,'1234567890123',token,url]),change:()=>{url='https://detail.1688.com/offer/999.html'}}
}
test('same-tab only, no click before archive gate',()=>{
  const {run,calls}=fixture()
  assert.equal(run('prepare'),'ready')
  assert.match(run('select','changed'),/标签页已改变/)
  assert.deepEqual(calls,['ready'])
  assert.equal(run('select'),'selected')
  assert.equal(run('submit'),'success')
  assert.deepEqual(calls,['ready','open','choose','submit','result'])
})
test('navigation interrupts submission',()=>{
  const {run,calls,change}=fixture()
  run('prepare');run('select');change()
  assert.throws(()=>run('submit'),/切换页面/)
  assert.ok(!calls.includes('submit'))
})

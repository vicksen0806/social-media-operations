const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const src = require('node:fs').readFileSync(require('node:path').join(__dirname,'..','stock-driver.js'),'utf8')
function fixture(options={}) {
  let url='https://detail.1688.com/offer/1234567890123.html?spm=test'
  const calls=[]
  const tab={name:()=> '包',url:()=>options.url || url}
  const w={name:()=> 'Second Account — 包',id:()=>1,tabs:[]}
  Object.defineProperty(w,'currentTab',{get:()=>()=>tab,set:()=>{}})
  const windows=Object.assign(()=>[w],{byId:()=>w,0:w})
  const ctx=vm.createContext({window:{},record(action,id){
    assert.equal(id,'1234567890123')
    calls.push(action)
    if (options.next) return options.next(action)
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

test('only read-only preparation is retried during delayed navigation',()=>{
  const responses=[undefined,'wait','wait','ready']
  const {run,calls}=fixture({next:()=>responses.shift()})
  assert.equal(run('prepare'),'ready')
  assert.deepEqual(calls,['ready','ready','ready','ready'])
})
test('login redirect or wrong offer stops before any page action',()=>{
  for (const [url,reason] of [['https://login.1688.com/member/signin.htm',/要求登录/],
    ['https://detail.1688.com/offer/12345678901234.html',/切换页面/]]) {
    const {run,calls}=fixture({url})
    assert.throws(()=>run('prepare'),reason)
    assert.deepEqual(calls,[])
  }
})
test('missing success receipt never replays submit',()=>{
  const options={}
  const {run,calls}=fixture(options)
  run('prepare');run('select')
  options.next=action=>action==='submit'?'submitted':'wait'
  assert.match(run('submit'),/尚未收到成功/)
  assert.equal(calls.filter(x=>x==='submit').length,1)
})
test('readiness timeout is bounded with no click',()=>{
  const {run,calls}=fixture({next:()=>'wait'})
  assert.match(run('prepare'),/超时/)
  assert.equal(calls.length,110)
  assert.ok(calls.every(x=>x==='ready'))
})

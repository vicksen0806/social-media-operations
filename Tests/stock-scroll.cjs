const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm')
const src=require('fs').readFileSync(require('path').join(__dirname,'../stock-scroll.js'),'utf8')
function fixture(){
 const page={scrollHeight:3000}, img={complete:false,naturalWidth:640,naturalHeight:750,currentSrc:'https://cbu01.alicdn.com/a.jpg'}
 const root={querySelector:()=>null,querySelectorAll:()=>[img]}
 const env={document:{scrollingElement:page,querySelector:sel=>sel==='#description'?{getBoundingClientRect:()=>({bottom:(page.end??page.scrollHeight)-env.scrollY})}:sel==='#sameProduct .common-title'?page.title:{shadowRoot:root}},location:{origin:'https://detail.1688.com',pathname:'/offer/123.html'},scrollY:0,innerHeight:800,window:{scrollTo({top}){env.scrollY=Math.min(top,page.scrollHeight-env.innerHeight)}}}
 const run=vm.runInNewContext(src,env)
 return {env,page,img,tick:()=>run('scroll','123','token')}
}
test('tracks moving bottom and waits for loaded shadow images',()=>{
 const {env,page,img,tick}=fixture()
 for(let i=0;i<7;i++)assert.equal(tick(),'wait')
 assert.equal(env.scrollY,2200)
 img.complete=true
 for(let i=0;i<6;i++)assert.equal(tick(),'wait')
 page.scrollHeight+=2400
 for(let i=0;i<11;i++)assert.equal(tick(),'wait')
 assert.equal(env.scrollY,4600)
 assert.equal(tick(),JSON.stringify([img.currentSrc]))
})
test('broken or placeholder detail image stops archive',()=>{
 const {img,tick}=fixture()
 img.complete=true;img.naturalWidth=1
 let result='wait'
 for(let i=0;i<90 && result==='wait';i++)result=tick()
 assert.match(result,/未加载完整/)
})
test('stop at actual title, ignore continuously growing recommendations',()=>{
 const {page,img,env,tick}=fixture()
 page.end=2460
 page.title={getBoundingClientRect:()=>({top:2480-env.scrollY,bottom:2510-env.scrollY,height:30})}
 img.complete=true
 for(let i=0;i<16;i++){
   page.scrollHeight+=800
   tick()
   assert.ok(env.scrollY<=1710)
 }
 assert.equal(env.scrollY,1710)
 assert.equal(tick(),JSON.stringify([img.currentSrc]))
})
test('without a recommendation title stop at the end of description',()=>{
 const {page,img,env,tick}=fixture()
 page.end=1950
 page.scrollHeight=50000
 img.complete=true
 for(let i=0;i<15;i++)tick()
 assert.equal(env.scrollY,1150)
 assert.equal(tick(),JSON.stringify([img.currentSrc]))
})

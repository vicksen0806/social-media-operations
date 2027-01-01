const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm')
const src=require('fs').readFileSync(require('path').join(__dirname,'../stock-scroll.js'),'utf8')
test('join only the primary single-axis model to the visible labels',()=>{
 const capture=vm.runInNewContext('('+src.slice(src.indexOf('function captureOfferRows'),src.indexOf('  const root=document.documentElement'))+')')
 const skuInfoMap={S:{specAttrs:'S',skuId:'123',price:'1.02'},M:{specAttrs:'M',skuId:'456',price:'2.03'}}
 const skuModel={skuProps:[{prop:'规格'}],skuInfoMap}
 function read(data){
   return capture({querySelectorAll:q=>q.startsWith('script')?[{textContent:JSON.stringify(data)}]:[{textContent:'S'},{textContent:'M'}]},'87')
 }
 assert.equal(read({offerId:87,skuModel}).rows[1].skuId,'456')
 for(const data of [{offerId:87,recommendations:[{id:88,skuInfoMap}]},
   {offerId:87,recommend:{id:88,skuModel}},{offerId:87,recommendations:[{id:88,skuModel}]},
   {offerId:88,skuModel},{offerId:87,skuInfoMap}]) assert.equal(read(data),null)
})
function fixture(){
 const page={scrollHeight:3000}, img={complete:false,naturalWidth:640,naturalHeight:750,currentSrc:'https://cbu01.alicdn.com/a.jpg'}
 const nodes=[img]
 const root={querySelector:()=>null,querySelectorAll:()=>nodes}
 const env={document:{scrollingElement:page,querySelector:sel=>sel==='#description'?{getBoundingClientRect:()=>({bottom:(page.end??page.scrollHeight)-env.scrollY})}:sel==='#sameProduct .common-title'?page.title:{shadowRoot:root}},location:{origin:'https://detail.1688.com',pathname:'/offer/123.html'},scrollY:0,innerHeight:800,window:{scrollTo({top}){env.scrollY=Math.min(top,page.scrollHeight-env.innerHeight)}}}
 const run=vm.runInNewContext(src,env)
 return {env,page,img,nodes,tick:()=>run('scroll','123','token')}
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

function pixel(extra={}){
 return {complete:true,naturalWidth:1,naturalHeight:1,currentSrc:'https://cbu01.alicdn.com/img/ibank/pixel.jpg',
   getAttribute:key=>key==='usemap'?'#hot':null,...extra}
}
function finish(tick){
 let result='wait'
 for(let i=0;i<100 && result==='wait';i++) result=tick()
 return result
}
test('verified image map pixels do not displace product URLs',()=>{
 const {img,nodes,tick}=fixture()
 img.complete=true
 nodes.unshift(pixel())
 nodes.push(pixel(),{...img,currentSrc:'https://cbu01.alicdn.com/b.jpg'})
 assert.deepEqual(JSON.parse(finish(tick)),[img.currentSrc,'https://cbu01.alicdn.com/b.jpg'])
})
test('only a pixel, ordinary placeholders, broken maps or pending originals still block',()=>{
 for(const item of [pixel({complete:false}),pixel({naturalWidth:0}),pixel({getAttribute:()=>null}),
   pixel({getAttribute:key=>key==='usemap'?'#area':key==='data-src'?'original.jpg':null}),
   pixel({currentSrc:'https://example.org/pixel.jpg'})]){
   const {img,nodes,tick}=fixture()
   img.complete=true
   nodes.push(item)
   assert.match(finish(tick),/第2.2张/)
 }
 const {nodes,tick}=fixture()
 nodes[0]=pixel()
 assert.match(finish(tick),/未识别到图片/)
})
test('legacy Alibaba images retain position, object path and Safari dimensions',()=>{
 const {img,nodes,tick}=fixture()
 img.complete=true
 const file='/img/ibank/O1CN01Ab_C-2!!123456789-0-cib.jpg'
 nodes.push({...img,currentSrc:'http://img.china.alibaba.com'+file},pixel(),{...img,currentSrc:'https://cbu01.alicdn.com/b.jpg'})
 const url='https://cbu01.alicdn.com'+file
 assert.deepEqual(JSON.parse(finish(tick)),{urls:[img.currentSrc,url,nodes[3].currentSrc],legacy:[{index:1,url,width:640,height:750}]})
 nodes[1].naturalWidth=400
 assert.equal(tick(),'wait')
})
test('imgextra and ibank CDN preserve the full path and host over HTTPS',()=>{
 for(const path of ['img.alicdn.com/imgextra/i1/123/O1CN01XYZ!!123.jpg','cbu02.alicdn.com/img/ibank/123.jpg']){
   const {img,tick}=fixture()
   Object.assign(img,{complete:true,currentSrc:'http://'+path})
   const {urls,legacy}=JSON.parse(finish(tick))
   assert.deepEqual(urls,['https://'+path])
   assert.equal(legacy[0].url,urls[0])
 }
})
test('legacy conversion refuses unrelated URLs, empty images and placeholders',()=>{
 const base='http://img.china.alibaba.com/img/ibank/'
 for(const change of [{currentSrc:base+'x.jpg?resize=1'},{currentSrc:base+'../x.jpg'},{currentSrc:base+'x.svg'},
  {currentSrc:base.replace('.com/','.com.example/')+'x.jpg'},{currentSrc:base.replace('ibank','other')+'x.jpg'},
  {complete:false},{naturalWidth:1},{naturalHeight:0}]){
   const {img,tick}=fixture()
   Object.assign(img,{complete:true,currentSrc:base+'x.jpg'},change)
   assert.match(finish(tick),/未加载完整/)
 }
})
test('color and size models use only actual pairs and fail closed on broken keys',()=>{
 const capture=vm.runInNewContext('('+src.slice(src.indexOf('function captureOfferRows'),src.indexOf('  const root=document.documentElement'))+')')
 const skuProps=[{prop:'颜色',value:[{name:'蓝'},{name:'黄'}]},{prop:'规格',value:[{name:'S'},{name:'M'}]}]
 const rows=['蓝&gt;S','蓝&gt;M','黄&gt;S'].map((specAttrs,i)=>({specAttrs,skuId:String(i+1),price:'3.00',canBookCount:i}))
 const buttons=['蓝','黄'].map((textContent,i)=>({querySelector:()=>({textContent}),classList:{contains:()=>i===0}}))
 const read=(r)=>capture({querySelectorAll:q=>q.startsWith('script')?[{textContent:JSON.stringify({offerId:87,skuModel:{skuProps,skuInfoMap:Object.fromEntries(r.map(x=>[x.specAttrs,x]))}})}]:
   q.includes('button')?buttons:[{textContent:'S'},{textContent:'M'}]},'87')
 assert.equal(JSON.stringify(read(rows).rows.map(r=>[r.color,r.label,r.canBookCount])),JSON.stringify([['蓝','S','0'],['蓝','M','1'],['黄','S','2']]))
 for(const bad of [{skuId:'2'},{specAttrs:'绿&gt;M'},{canBookCount:null},{price:''}])
   assert.equal(read([rows[0],rows[1],{...rows[2],...bad}]),null)
 assert.equal(read(rows.slice(1)),null)
 skuProps[0].prop='规格';skuProps[1].prop='颜色'
 assert.equal(JSON.stringify(read(rows).rows.map(r=>[r.color,r.label,r.canBookCount])),JSON.stringify([['S','蓝','0'],['M','蓝','1'],['S','黄','2']]))
 assert.equal(read(rows.slice(1)),null)
 skuProps[1].prop='规格'
 assert.equal(read(rows),null)
})

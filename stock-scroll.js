(function(action,id,token){
  if(location.origin!=='https://detail.1688.com'||location.pathname!=='/offer/'+id+'.html') return '商品链接已改变'
  const key=Symbol.for('studio.scroll.'+token)
  const host=document.querySelector('#description .html-description')
  const scope=host?.shadowRoot||host
  const detail=scope?.querySelector('#detail')||scope
  // A transparent image map can sit over a real image. Keep source indices
  // until the clone is built so removing the map never shifts another URL.
  const nodes=Array.from(detail?.querySelectorAll('img')||[])
  const mappedPixel=img=>img.complete && img.naturalWidth===1 && img.naturalHeight===1 &&
    /^https:\/\/cbu\d+\.alicdn\.com\/img\/ibank\//.test(img.currentSrc||img.src) &&
    !!img.getAttribute?.('usemap') &&
    !['srcset','data-origin','data-original','data-lazyload-src','data-src'].some(k=>img.getAttribute(k))
  const overlays=new Set(nodes.filter(mappedPixel))
  const images=nodes.filter(img=>!overlays.has(img))
  // A legacy Alibaba ibank link can be displayed by Safari while its DOM
  // attribute still uses HTTP. Preserve the exact object path, never load HTTP.
  const legacy=[]
  const urls=images.map((img,index)=>{
    const src=img.currentSrc||img.src
    if(!/^http:\/\/(?:(?:img\.china\.alibaba\.com|cbu\d{2}\.alicdn\.com)\/img\/ibank|img\.alicdn\.com\/imgextra)\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_!-]+\.(?:jpe?g|png|webp)(?:_[A-Za-z0-9_-]+\.(?:jpe?g|png|webp))?$/i.test(src))return src
    const url=src.replace(/^http:\/\/img\.china\.alibaba\.com\//i,'https://cbu01.alicdn.com/').replace(/^http:/i,'https:')
    legacy.push({index,url,width:img.naturalWidth,height:img.naturalHeight})
    return url
  })
  const signature=JSON.stringify(legacy.length?{urls,legacy}:urls)
  // Only the in-page section counts. The sticky navigation repeats its title.
  const description=document.querySelector('#description')
  const title=document.querySelector('#sameProduct .common-title')
  const rect=title?.getBoundingClientRect()
  const end=description?.getBoundingClientRect().bottom
  if(!Number.isFinite(end)) return '未找到商品详情区，已停止滚动'
  const limit=rect?.height>0 && rect.top>=end-3 ? rect.bottom : end
  const boundary=Math.round(scrollY+limit)
  const reached=limit<=innerHeight+3
  const bad=images.findIndex((img,i)=>!img.complete || !(img.naturalWidth>1 && img.naturalHeight>1) || !/^https:\/\//.test(urls[i]))
  const loaded=images.length>0 && bad<0
  if(!window[key]){
    window[key]={stable:0,retries:0}
    window.scrollTo({top:0,behavior:'instant'})
    return 'wait'
  }
  const state=window[key]
  if(action==='scroll'){
    if(!reached){
      state.stable=0
      window.scrollTo({top:Math.min(boundary-innerHeight,scrollY+Math.max(1,Math.floor(innerHeight*0.75))),behavior:'instant'})
      return 'wait'
    }
    if(!loaded){
      state.stable=0
      images.forEach(img=>{img.loading='eager'})
      if(++state.retries===12) window.scrollTo({top:0,behavior:'instant'})
      if(state.retries>60){
        const error='商品详情图未加载完整'
        if(!images.length) return error+'：'+(host?'详情区未识别到图片':'未找到图文容器')
        const img=images[bad]
        const src=String(urls[bad]||'').split(/[?#]/)[0]
        const kind=!img.complete?'加载中':!src.startsWith('https://')?'非 HTTPS':'尺寸异常'
        const attrs=Array.from(img.attributes||[],a=>a.name).join(',')
        return error+'：第'+(bad+1)+'/'+images.length+'张 '+kind+' '+img.naturalWidth+'×'+img.naturalHeight+' '+src.slice(0,65)+' '+attrs.slice(0,50)
      }
      return 'wait'
    }
    state.stable=state.boundary===boundary && state.signature===signature ? state.stable+1 : 0
    state.boundary=boundary
    state.signature=signature
    return state.stable>=7 ? signature : 'wait'
  }
  if(action!=='snapshot'||!loaded||!reached||state.stable<7||state.signature!==signature||state.boundary!==boundary) return '页面或详情图仍在变化，请重试'
  // WebKit serializes markup, not the initial SKU model. Retain only the
  // product fields that can be joined back to a unique visible offer row.
  function captureOfferRows(doc,offerId){
    const labels=Array.from(doc.querySelectorAll('.module-od-sku-selection .expand-view-item .item-label'),n=>n.textContent.trim())
    if(!labels.length||labels.length>500||new Set(labels).size!==labels.length)return null
    function paired(model){
      const [first,second]=model.skuProps
      const reversed=first.prop==='规格'&&second.prop==='颜色'
      if(!reversed&&(first.prop!=='颜色'||second.prop!=='规格'))return
      // In either order validate the filter first, then the visible grid. Emit original column names.
      const colors=first.value.map(x=>x.name),sizes=second.value.map(x=>x.name)
      const buttons=Array.from(doc.querySelectorAll('.module-od-sku-selection button.sku-filter-button'))
      const visible=buttons.map(b=>b.querySelector('.label-name')?.textContent.trim())
      const active=buttons.filter(b=>b.classList.contains('active'))
      if(colors.length>50||active.length!==1||visible.length!==colors.length||
         colors.some(c=>!visible.includes(c))||new Set(visible).size!==colors.length||
         new Set(sizes).size!==sizes.length||[...colors,...sizes].some(n=>typeof n!=='string'||!n||/[<>\t\r\n]|&gt;/.test(n)))return
      const current=active[0].querySelector('.label-name').textContent.trim()
      const items=[]
      for(const [key,r] of Object.entries(model.skuInfoMap)){
        const parts=key.split('&gt;'),[color,label]=parts
        if(parts.length!==2||!colors.includes(color)||!sizes.includes(label)||r.specAttrs!==key||
           !/^[1-9]\d{0,19}$/.test(String(r.skuId))||(typeof r.skuId==='number'&&!Number.isSafeInteger(r.skuId))||
           !/^\d{1,12}$/.test(String(r.canBookCount))||!/^\d{1,10}(?:\.\d{1,2})?$/.test(String(r.price)))return
        items.push({color,label,skuId:String(r.skuId),gridPrice:String(r.price),canBookCount:String(r.canBookCount)})
      }
      const shown=items.filter(r=>r.color===current)
      if(!items.length||items.length>500||new Set(items.map(r=>r.skuId)).size!==items.length||
         shown.length!==labels.length||shown.some(r=>!labels.includes(r.label))||
         sizes.some(s=>!items.some(r=>r.label===s))||colors.some(c=>!items.some(r=>r.color===c)))return
      items.sort((a,b)=>colors.indexOf(a.color)-colors.indexOf(b.color)||sizes.indexOf(a.label)-sizes.indexOf(b.label))
      return reversed ? items.map(r=>({...r,color:r.label,label:r.color})) : items
    }
    const candidates=new Map()
    for(const script of doc.querySelectorAll('script:not([src])')){
      const text=script.textContent||''
      if(text.length>5000000||!text.includes('skuInfoMap'))continue
      const ids=new Set(Array.from(text.matchAll(/"offerId"\s*:\s*"?(\d+)"?(?=\s*[,}])/g),m=>m[1]))
      if(ids.size!==1||!ids.has(offerId))continue
      for(const match of text.matchAll(/"skuModel"\s*:\s*(?=\{)/g)){
        // Only the main model. Do not adopt a bare or nested recommendation map.
        const parents=[]
        for(const token of text.slice(0,match.index).matchAll(/"(?:\\.|[^"\\])*"\s*:\s*[\[{]|"(?:\\.|[^"\\])*"|[\[\]{}]/g)){
          const value=token[0]
          if(value.endsWith('{')||value.endsWith('['))parents.push(value)
          else if(value==='}'||value===']')parents.pop()
        }
        if(parents.some(k=>k.endsWith('[')||/recommend|related|similar|advert|guess|otherOffer|shopOffer/i.test(k)))continue
        const start=match.index+match[0].length
        let depth=0, quoted=false, map
        for(let pos=start;pos<text.length&&pos<start+1500000;pos++){
          const c=text[pos]
          if(quoted){if(c==='\\')pos++;else if(c==='"')quoted=false;continue}
          if(c==='"')quoted=true
          if(c==='{')depth++
          if(c==='}'&&--depth===0){
            try{
              const model=JSON.parse(text.slice(start,pos+1))
              if(Array.isArray(model.skuProps)&&model.skuProps.length===1)map=model.skuInfoMap
              if(Array.isArray(model.skuProps)&&model.skuProps.length===2){
                const rows=paired(model)
                if(rows)candidates.set(JSON.stringify(rows),rows)
              }
            }catch{}
            break
          }
        }
        if(!map||Object.keys(map).length!==labels.length)continue
        const items=[]
        for(const name of labels){
          if(!Object.prototype.hasOwnProperty.call(map,name))break
          const r=map[name]
          if(!r||r.specAttrs!==name||!/^\d{1,20}$/.test(String(r.skuId))||
              (typeof r.skuId==='number'&&!Number.isSafeInteger(r.skuId)))break
          const pair={label:name,skuId:String(r.skuId)}
          if(/^\d{1,12}$/.test(String(r.canBookCount)))pair.canBookCount=String(r.canBookCount)
          if(/^\d{1,10}(?:\.\d{1,2})?$/.test(String(r.price)))pair.gridPrice=String(r.price)
          items.push(pair)
        }
        if(items.length===labels.length&&new Set(items.map(r=>r.skuId)).size===labels.length)
          candidates.set(JSON.stringify(items),items)
      }
    }
    if(candidates.size!==1)return null
    return {offerId,rows:candidates.values().next().value}
  }
  const root=document.documentElement.cloneNode(true)
  const model=captureOfferRows(document,id)
  root.querySelectorAll('meta[name="studio-offer-rows"]').forEach(el=>el.remove())
  if(model){
    const meta=document.createElement('meta')
    meta.name='studio-offer-rows'
    meta.content=JSON.stringify(model)
    root.querySelector('head').append(meta)
  }
  const target=root.querySelector('#description .html-description')
  const block=document.createElement('div')
  block.className='html-description'
  block.style.cssText='display:block;width:100%;overflow:visible;height:auto'
  const copy=detail.cloneNode(true)
  const cloned=Array.from(copy.querySelectorAll('img'))
  if(cloned.length!==nodes.length) return '详情图数量变化，未保存'
  cloned.forEach((img,i)=>{if(overlays.has(nodes[i])) img.remove()})
  copy.querySelectorAll('style,script,source').forEach(el=>el.remove())
  copy.querySelectorAll('*').forEach(el=>{el.style.maxWidth='100%'})
  if(copy.querySelectorAll('img').length!==urls.length) return '详情图数量变化，未保存'
  copy.querySelectorAll('img').forEach((img,i)=>{
    img.removeAttribute('srcset')
    if(legacy.some(item=>item.index===i)){
      for(const attr of ['data-origin','data-original','data-lazyload-src','data-src'])img.removeAttribute(attr)
    }
    img.src=urls[i]
    img.style.cssText='display:block;max-width:100%;height:auto;margin:0 auto'
  })
  block.append(copy)
  target.replaceWith(block)
  root.querySelectorAll('iframe,frame,object,embed,meta[http-equiv],link[rel=preload],link[rel=prefetch]').forEach(el=>el.remove())
  // Drop recommendation cards before WebKit eagerly loads the cloned page.
  root.querySelectorAll('#sameProduct,#shopProductRecommend,[data-module="od_same_product"],[data-module="od_shop_product_recommend"]').forEach(el=>el.remove())
  root.querySelectorAll('img').forEach(img=>{img.loading='eager'})
  const security=document.createElement('meta')
  security.httpEquiv='Content-Security-Policy'
  security.content="default-src 'none'; img-src data: https://*.alicdn.com https://*.1688.com; style-src 'unsafe-inline' https://*.alicdn.com https://*.1688.com"
  root.querySelector('head').prepend(security)
  return '<!DOCTYPE html>'+root.outerHTML
})

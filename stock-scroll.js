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
  const root=document.documentElement.cloneNode(true)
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

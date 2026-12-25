(function page(op,p) {
  const all=(s,e=document)=>Array.from(e.querySelectorAll(s)), visible=e=>e.offsetWidth>0
  const one=(items,label)=>{if(items.length!==1)throw Error(label+' 数量异常 '+items.length);return items[0]}
  const check=(test,why)=>{if(!test)throw Error(why)}
  const text=e=>e.innerText.trim()
  check(!/页面过期提醒|当前页面已失效|您已在其他页面切换了账号/.test(document.body.innerText),'千帆页面已过期，操作已停止。请保留未提交内容并核对账号。')
  check(location.origin==='https://ark.xiaohongshu.com' && document.body.innerText.split('\n').some(x=>x.trim()==='STATIQ的店'),'请核对店铺')
  if(['list','query','search','results','refresh','fresh'].includes(op)){
    check(location.pathname==='/app-item/list/unShelf','请打开已下架')
    const rows=()=>all('tr').map(text).filter(x=>x.includes('商品ID')&&x.split('\n').some(t=>t.trim()==='已下架')).map(x=>({
      id:x.match(/商品ID[:：][ \t]*([a-f0-9]{24})/i)?.[1]?.toLowerCase(),title:x.split('\n')[0],
      code:x.match(/商品货号[:：][ \t]*([^\n]*)/)?.[1]?.trim()||''
    })).filter(x=>x.id)
    if(op==='list')return rows()
    const box=one(all('input[placeholder*="商品名称/ID/商品货号"]').filter(visible),'商品搜索框')
    if(op==='refresh'||op==='fresh'){
      check(!all('[role="dialog"],.d-modal,.d-drawer').some(visible),'请保留当前弹窗，停止刷新')
      const origin=performance.timeOrigin
      check(Number.isFinite(origin)&&origin>0,'无法识别列表文档')
      if(op==='refresh'){
        location.reload()
        return origin
      }
      if(origin===p.previous||document.readyState!=='complete'||all('.d-table-loading').some(visible))return null
      check(!box.value,'刷新后搜索条件未清空')
      const count=all('.d-pagination-total').filter(visible)[0]?.innerText.match(/共\s*(\d+)\s*条/)
      if(!count)return null
      const items=rows(),total=Number(count[1])
      if(!total&&!document.body.innerText.includes('暂无数据'))return null
      if(items.length!==total)return null
      return {total,items,origin}
    }
    const query=p.id||p.article
    check(query&&!/[,，\r\n]/.test(query),'请输入单个商品 ID 或货号')
    if(op==='query'){
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(box,query)
      box.dispatchEvent(new Event('input',{bubbles:true}))
      return true
    }
    check(box.value===query,'搜索条件已变化')
    if(op==='search'){
      const button=one(all('button').filter(b=>visible(b)&&text(b)==='搜索'),'搜索按钮')
      check(!button.disabled,'搜索按钮不可用')
      const state=window.__studioSearch={key:p.key,started:false}
      const observer=new MutationObserver(records=>{
        if(records.some(r=>[r.target,...r.addedNodes,...r.removedNodes].some(n=>n.classList?.contains('d-table-loading')))){
          state.started=true
          observer.disconnect()
        }
      })
      observer.observe(document.body,{attributes:true,subtree:true,childList:true})
      button.click()
      return true
    }
    const state=window.__studioSearch
    if(state?.key!==p.key||!state.started||all('.d-table-loading').some(visible))return null
    const count=all('.d-pagination-total').filter(visible)[0]?.innerText.match(/共\s*(\d+)\s*条/)
    if(!count)return null
    const items=rows(), total=Number(count[1])
    if(total===0&&!document.body.innerText.includes('暂无数据'))return null
    if(items.length<Math.min(total,20))return null
    return {total,items}
  }
  check(location.pathname==='/app-item/good/edit/'+p.id,'商品已变化')
  const field=name=>one(all('.FormItemLine').filter(e=>text(e).split('\n')[0]===name),name)
  const code=field('货号').querySelector('input').value
  const title=field('商品标题').querySelector('input').value
  const prices=field('价格及库存')
  const variants=all('.goods-variants .variant-value-compact').map(e=>[e.querySelector('input').value,e.parentElement]).filter(a=>a[0])
  const names=variants.map(a=>a[0])
  check(new Set(names).size===names.length && names.length>0,'规格不唯一或缺失')
  check(!names.some(n=>['main','detail'].includes(n)),'规格名称与图片组冲突')
  const imagesOnly=p.imagesOnly===true
  const skipped=(imagesOnly?[]:op==='start'?p.skippedSpecs:window.__studioEdit?.skippedSpecs)||[]
  check(Array.isArray(skipped)&&skipped.length<names.length&&new Set(skipped).size===skipped.length&&
    skipped.every(n=>names.includes(n)),'缺图规格不匹配或全部缺图')
  const enabled=names.filter(n=>!skipped.includes(n))
  // Only the final 上下架 cell of one exact SKU row may change.
  const tableRows=all('tr',prices)
  const liveRows=tableRows.filter(row=>visible(row)&&all('input',row).length)
  check(liveRows.length===names.length,'价格及库存行数与规格不符，请检查筛选或分页')
  // The first data cell is the single variant value. A row number or
  // inventory cell can have exactly the same text as a numeric SKU.
  const skuRows=liveRows.map(row=>({row,value:all('td',row)[0]}))
  const switches=names.map(name=>{
    const {row,value}=one(skuRows.filter(r=>r.value&&(text(r.value)===name||text(r.value)===name+'\n启用')),name+' 规格行')
    const cells=all('td',row), cell=cells[cells.length-1]
    const label=text(cell)
    check(label==='上架'||label==='下架',name+' 上下架状态不明确')
    const candidates=all('.d-switch,[role="switch"],input[type="checkbox"]',cell).filter(visible)
    const target=one(candidates.filter(t=>!candidates.some(c=>c!==t&&c.contains(t))),name+' 上下架开关')
    check(!target.closest('a[href],button[type="submit"],input[type="submit"]')&&!(target.type==='submit'&&target.form),name+' 开关指向提交或跳转')
    const input=cell.querySelector('input[type="checkbox"]')
    const aria=cell.querySelector('[aria-checked]')?.getAttribute('aria-checked')
    const on=label==='上架'
    check((!input||input.checked===on)&&(aria==null||aria===String(on)),name+' 开关与文字不一致')
    const lock=target.closest('[aria-disabled="true"],.d-switch-disabled,.is-disabled,[disabled]')
    const locked=!!(input?.disabled||target.disabled||lock)
    check(text(value)===name||(locked&&!on&&!names.includes(text(value))),'规格列有未核实的操作')
    check(imagesOnly||(op==='start'&&p.inspectOnly===true)||on===enabled.includes(name)||!locked,name+' 规格无法切换')
    return {name,row,cell,target,on,locked,lock}
  })
  check(new Set(switches.map(s=>s.row)).size===names.length,'规格行重复')
  const shelf=switches.map(s=>s.on)
  const fixed=JSON.stringify([code,title,
    all('input',prices).filter(i=>!switches.some(s=>s.cell.contains(i)&&i.type==='checkbox')).map(i=>[i.value,i.checked]),
    tableRows.map(row=>switches.some(s=>s.row===row)?all('td',row).slice(0,-1).map(text):text(row))])
  // Enabling per-variant uploaders moves the empty image column out of the price table.
  // Compare every input and all remaining cells, including visible inventory and SKU IDs.
  const revealedTableMatches=original=>{
    if(original===fixed)return true
    const before=JSON.parse(original),rows=before[3]
    const prefix='颜色分类\n行号\n规格图\n售价\n'
    if(rows.length!==names.length+1||typeof rows[0]!=='string'||!rows[0].startsWith(prefix))return false
    rows[0]='颜色分类\n*\n行号\n售价\n'+rows[0].slice(prefix.length)
    for(const cells of rows.slice(1)){
      if(!Array.isArray(cells)||cells[2]!=='')return false
      cells.splice(2,1)
    }
    return JSON.stringify(before)===fixed
  }
  const desc=one(all('textarea',field('详情页描述')),'描述')
  // The platform can hide all per-value uploaders behind a single image switch.
  // Inspect/bind must not click it. Do not infer a missing SKU from a hidden uploader.
  const imageSwitch=()=>{
    const labels=all('.goods-variants *').filter(e=>visible(e)&&
      Array.from(e.childNodes).some(n=>n.nodeType===3&&n.textContent.trim()==='添加规格图'))
    // Empty spec groups can also have an image switch. Only use a group
    // containing every checked variant and exactly one matching label.
    const owned=labels.length<=1?labels:labels.filter(label=>{
      for(let parent=label;parent&&parent.closest('.goods-variants');parent=parent.parentElement){
        if(labels.some(other=>other!==label&&parent.contains(other)))return false
        if(variants.every(([,value])=>parent.contains(value)))return true
      }
      return false
    })
    if(owned.length!==1){
      const groups=labels.map(label=>{
        const trail=[]
        for(let e=label;e&&e.closest('.goods-variants')&&trail.length<8;e=e.parentElement){
          trail.push([e.tagName,String(e.className||'').slice(0,48),all('.variant-value-compact',e).length,all('.d-switch',e).length])
        }
        return trail
      })
      throw Error('添加规格图标签无法唯一匹配 '+names.length+' 个规格 '+JSON.stringify(groups))
    }
    let box=owned[0]
    for(let i=0;i<6&&box&&box.closest('.goods-variants');i++,box=box.parentElement){
      const list=all('.d-switch,[role="switch"],input[type="checkbox"]',box)
      if(!list.length)continue
      const candidates=list.filter(visible)
      const target=one(candidates.filter(t=>!candidates.some(c=>c!==t&&c.contains(t))),'添加规格图开关')
      const input=target.type==='checkbox'?target:target.querySelector('input[type="checkbox"]')
      const aria=target.getAttribute('aria-checked')??target.querySelector('[aria-checked]')?.getAttribute('aria-checked')
      check(!target.closest('a[href],button[type="submit"],input[type="submit"],[disabled],[aria-disabled="true"],.d-switch-disabled,.is-disabled')&&
        !(target.type==='submit'&&target.form)&&!target.disabled&&!input?.disabled,'添加规格图开关不可用')
      check(input||aria!=null||target.classList.contains('d-switch'),'无法确认添加规格图开关状态')
      const on=input?input.checked:aria!=null?aria==='true':target.classList.contains('d-switch-checked')
      check(aria==null||aria===String(on),'添加规格图开关状态不一致')
      return {target,on}
    }
    throw Error('找不到添加规格图开关')
  }
  const counts=variants.map(([,box])=>all('.upload-list',box).length)
  const hidden=counts.every(n=>n===0)
  const thumbnails=()=>switches.map(s=>all('td img',s.row).map(i=>i.dataset.src||i.src||''))
  const group=k=>k==='main'?one(all('.material-space[class*=mainImages] .upload-list',field('商品主图')),'主图'):
    k==='detail'?one(all('.upload-list',field('详情页图片')),'详情图'):
    one(all('.upload-list',one(variants.filter(a=>a[0]===k),'规格')[1]),'规格图')
  const imgs=k=>all('.upload-image img',group(k))
  const url=e=>(e.dataset.src||e.src||'').split('?')[0]
  const read=k=>imgs(k).map(url)
  const snapshot=()=>Object.fromEntries(['main','detail',...names].map((k,i)=>[k,i>=2&&hidden?null:read(k)]))
  const sizes=data=>Object.fromEntries(names.map(n=>[n,data[n]?.length??null]))
  const drawer=sel=>one(all(sel).filter(visible),sel)
  const button=(box,label)=>{
    const b=one(all('button',box).filter(x=>visible(x)&&text(x)===label),label)
    check(!b.disabled,'按钮不可用 '+label);b.click()
  }
  const hover=(a,enter)=>{
    for(const e of [a.parentNode,a]) for(const type of enter?['mouseenter','mouseover']:['mouseleave','mouseout'])
      e.dispatchEvent(new MouseEvent(type,{bubbles:type==='mouseover'||type==='mouseout'}))
  }
  if(op==='start'){
    // Use the ID column, not an unrelated barcode or the product ID.
    const header=tableRows.filter(r=>!liveRows.includes(r)).map(text).join('').replace(/\s+/g,'')
    const known=/规格ID条形码商家编码上下架$/i.test(header)
    const ids=switches.map(s=>{
      const cells=all('td',s.row)
      const id=known&&cells.length>=5?text(cells[cells.length-4]):''
      return /^[0-9a-f]{24}$/i.test(id)?id.toLowerCase():''
    })
    const unverified=names.filter((_,i)=>!ids[i]||ids.lastIndexOf(ids[i])!==ids.indexOf(ids[i]))
    if(p.requireSkuID&&!p.inspectOnly)check(!enabled.some(n=>unverified.includes(n)),'入选规格 ID 缺失、重复或无法核实，跳过绑定及编辑')
    check(!all('.material-space-drawer,.material-upload-drawer,[role="dialog"],.d-modal,.d-popconfirm').some(visible),'已有图片面板或弹窗打开')
    if(hidden)check(!imageSwitch().on,'规格图已开启但上传区未就绪')
    const data=snapshot()
    const previous=window.__studioEdit
    const savedImages=window.__studioImages
    const imagesVerified=!!(savedImages?.started&&savedImages.finished&&!imagesOnly&&p.reuse&&
      p.initialInspect&&p.inspectOnly&&p.expectedTitle===title&&p.article===code&&
      savedImages.fixed===fixed&&savedImages.names===JSON.stringify(names)&&
      JSON.stringify(savedImages.expected)===JSON.stringify(data)&&
      savedImages.thumbnails===JSON.stringify(thumbnails())&&desc.value===''&&!shelf.some(Boolean))
    check(!savedImages?.started||imagesVerified,'已开始填写商品图，保留原页，禁止重放')
    if(imagesOnly)check(p.inspectOnly&&previous&&!previous.started&&p.reuse&&code===p.article&&
      p.expectedTitle===title&&!shelf.some(Boolean)&&previous.description===desc.value&&
      JSON.stringify(previous.expected)===JSON.stringify(data),'仅填图必须是已核验的全下架原页')
    const resume=!!(p.reuse&&previous?.opening)
    const preserved=!!previous?.sizeChange
    if(imagesVerified){
      check(previous&&!previous.started&&!resume,'原页状态冲突')
    }else if(preserved){
      check(p.reuse&&(p.initialInspect||imagesOnly)&&p.inspectOnly&&!previous.started&&p.expectedTitle===title&&
        code===p.article&&previous.names===JSON.stringify(names),'规格已调整，保留未提交原页')
    }else if(resume){
      // Only a preflight may reconcile an interrupted reveal, before any image operation.
      check(p.recheckOpening&&!previous.group&&previous.started&&!hidden&&imageSwitch().on&&
        previous.names===JSON.stringify(names)&&JSON.stringify(previous.shelf)===JSON.stringify(shelf)&&
        previous.description===desc.value&&JSON.stringify(previous.skippedSpecs)===JSON.stringify(skipped)&&
        revealedTableMatches(previous.fixed)&&names.every(n=>previous.expected[n]===null&&data[n].length===0)&&
        ['main','detail'].every(k=>JSON.stringify(data[k])===JSON.stringify(previous.expected[k])),
        '规格图展开后未通过原页核对，请保留现场')
    }else if(p.reuse&&!previous){
      check(p.initialInspect&&p.expectedTitle===title&&code&&
        (p.article===code||p.offerCode===code),'未核验的编辑页，请按项目和千帆 ID 只读核对')
    }else if(p.reuse){
      check(previous && previous.fixed===fixed && JSON.stringify(previous.shelf)===JSON.stringify(shelf) && previous.names===JSON.stringify(names) &&
            JSON.stringify(previous.expected)===JSON.stringify(data) &&
            (!hidden||previous.thumbnails===JSON.stringify(thumbnails())) &&
            (previous.description===undefined||previous.description===desc.value),
            '当前编辑页未通过预检或内容有变化，请先核对待审内容。')
      check(!previous.started,'当前商品已开始编辑，请先审核，不能重复换图。')
    }else{
      check(p.row?.id===p.id && code && title && code===p.row.code && p.row.title.includes(title),'编辑页与搜索结果不一致')
    }
    if(imagesOnly){
      const before=window.__studioImages
      if(before)check(before.fixed===fixed&&before.names===JSON.stringify(names)&&before.thumbnails===JSON.stringify(thumbnails())&&
        before.description===desc.value&&JSON.stringify(before.expected)===JSON.stringify(data),'仅填图预检后页面已变化')
      window.__studioImages={key:p.key,fixed,names:JSON.stringify(names),expected:data,description:desc.value,
        thumbnails:JSON.stringify(thumbnails()),shelf,stamp:before?.stamp}
    }else if(!preserved&&!imagesVerified)window.__studioEdit={key:p.key,description:desc.value,fixed,shelf,names:JSON.stringify(names),expected:data,
      skippedSpecs:skipped,thumbnails:hidden?JSON.stringify(thumbnails()):null}
    const blocked=switches.filter(s=>s.locked)
    const first=blocked[0]
    const mismatchedDimensions=/尺寸|尺码/.test(header)?switches.filter(s=>{
      const size=all('td',s.row)[1]
      return size&&/^足银\s*[;；](?:\s*启用)?$/.test(text(size))
    }).map(s=>s.name):[]
    const disabledInfo={
      dimensions:all('.goods-variants .variant-info').filter(visible).map(e=>text(e).split('\n')[0]),
      disabledSpecs:blocked.map(s=>s.name),unverifiedSpecs:unverified,mismatchedDimensions,preservedChanges:preserved,imagesVerified,
      firstDisabled:first?{name:first.name,cells:all('td',first.row).slice(0,2).map(c=>text(c).slice(0,64))}:null}
    return {title,code,names,...disabledInfo,enabledSpecs:names.filter((_,i)=>shelf[i]),main:data.main.length,detail:data.detail.length,
      description:desc.value.length,needsImageSwitch:hidden,reconciledImageSwitch:resume,skuImageCounts:sizes(data),
      rowImageCounts:Object.fromEntries(thumbnails().map((images,i)=>[names[i],images.filter(Boolean).length||null]))}
  }
  const state=imagesOnly?window.__studioImages:window.__studioEdit
  const revealing=op==='imagesReady'&&state?.opening
  check(state?.key===p.key && (revealing?revealedTableMatches(state.fixed):fixed===state.fixed) && JSON.stringify(names)===state.names,'页面、规格或价格库存发生变化')
  const same=()=>JSON.stringify(snapshot())===JSON.stringify(state.expected)
  if(imagesOnly){
    check(!shelf.some(Boolean)&&state.thumbnails===JSON.stringify(thumbnails()),'商品规格或缩略图发生变化')
    if(op==='imagesPlan'){
      check(!state.started&&same()&&p.stamp&&state.description===desc.value,'仅填图核对失败')
      if(p.execute){
        check(state.stamp===p.stamp,'须先预检同一套商品图')
        state.started=true
      }else state.stamp=p.stamp
      return true
    }
    check(state.started&&!state.finished&&['begin','menu','local','reuse','chunk','upload','accept','done','clear','imagesVerify'].includes(op)&&
      (op!=='begin'||['main','detail'].includes(p.group)),'仅填图禁止规格操作')
    if(op==='imagesVerify'){
      check(same()&&desc.value===''&&field('详情页描述').innerText.includes('0/500')&&
        !all('.material-space-drawer,.material-upload-drawer,[role="dialog"],.d-modal').some(visible),'商品图或描述未核实')
      state.finished=true
      field('商品主图').scrollIntoView({block:'center'})
      return {main:read('main').length,detail:read('detail').length,description:'',enabledSpecs:[]}
    }
    check(desc.value===state.description,'详情描述出现未预期修改')
  }
  if(op==='shelfRead'){
    check(same()&&state.pendingShelf===p.index&&names[p.index]===p.name,'待确认规格变化')
    check(shelf.every((on,i)=>i===p.index||on===state.shelf[i]),'其他规格开关发生变化')
    if(shelf[p.index]!==enabled.includes(p.name))return false
    state.shelf[p.index]=shelf[p.index]
    delete state.pendingShelf
    return true
  }
  check(state.pendingShelf===undefined&&JSON.stringify(state.shelf)===JSON.stringify(shelf),'规格开关发生变化')
  if(op==='showImages'){
    check(hidden&&!state.started&&p.execute===true&&same()&&state.description===desc.value&&
      state.thumbnails===JSON.stringify(thumbnails()),'规格图开关前页面发生变化')
    const control=imageSwitch()
    check(!control.on,'规格图已开启')
    state.started=true
    state.opening=true
    control.target.scrollIntoView({block:'center'})
    control.target.click()
    return true
  }
  if(op==='imagesReady'){
    check(state.opening&&state.description===desc.value,'规格图开关状态异常')
    if(!counts.every(n=>n===1))return false
    check(imageSwitch().on,'未确认开启规格图')
    const data=snapshot()
    check(['main','detail'].every(k=>JSON.stringify(data[k])===JSON.stringify(state.expected[k])),'开启规格图时其他图片改变')
    check(names.every(n=>data[n].length<=1),'同一规格多张图片')
    state.expected=data
    state.fixed=fixed
    delete state.opening
    return sizes(data)
  }
  check((imagesOnly||!hidden)&&!state.opening,'规格图上传区域未就绪')
  if(op==='shelfOn'||op==='shelfOff'){
    check(same()&&state.started&&desc.value===''&&names[p.index]===p.name,'无法核对规格或图片')
    const item=switches[p.index]
    const desired=enabled.includes(p.name)
    check(desired===(op==='shelfOn'),'规格开关与绑定不符')
    if(item.on===desired)return desired?'enabled':'disabled'
    item.target.scrollIntoView({block:'center',inline:'center'})
    state.pendingShelf=p.index
    item.target.click()
    return 'requested'
  }
  if(op==='clear'){
    check(same(),'图片变化')
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(desc,'')
    for(const name of ['input','change','blur'])desc.dispatchEvent(new Event(name,{bubbles:true}))
    return true
  }
  if(['verify','seal','review'].includes(op)){
    check(shelf.every((on,i)=>on===enabled.includes(names[i])),'仍有未上架规格或缺图规格未关闭')
    check(same() && desc.value==='' && field('详情页描述').innerText.includes('0/500'),'图片或描述核对失败')
    check(!all('.material-space-drawer,.material-upload-drawer').some(visible),'图片面板未关闭')
    if(op!=='verify'){
      check(state.review===true&&state.started===true,'原页面已离开待审状态')
      const origin=String(performance.timeOrigin)
      check(Number.isFinite(performance.timeOrigin)&&performance.timeOrigin>0,'无法核对原页面')
      if(op==='review'){
        check(origin===p.origin&&state.sealed===origin,'待审页面标识变化')
        return enabled
      }
      // Invalidate the receipt even when manual submission does not navigate.
      const invalidate=()=>{state.review=false}
      window.addEventListener('pagehide',invalidate,{once:true})
      window.addEventListener('submit',invalidate,true)
      window.addEventListener('click',event=>{
        const button=event.target.closest?.('button,[role="button"],a,input[type="submit"]')
        if(button&&(/提交|保存|发布商品/.test(button.innerText||button.value)||button.type==='submit'))invalidate()
      },true)
      state.sealed=origin
      return origin
    }
    field('商品主图').scrollIntoView({block:'center'})
    state.review=true
    return true
  }
  if(op==='begin'){
    check(!skipped.includes(p.group),'禁止修改跳过规格的图片')
    state.started=true
    check(same(),'图片已改变')
    const img=imgs(p.group)[p.index]
    check(!img||p.operation!=='添加','图片位置已被占用')
    state.group=p.group;state.index=p.index;state.file=p.file;state.operation=p.operation
    if(img){
      const a=img.closest('.upload-image')
      a.scrollIntoView({block:'center'})
      state.anchor=a
      hover(a,true)
    }else{
      check(p.operation==='添加'&&p.index===imgs(p.group).length,'图片位置无效')
      const add=one(all('.upload-anchor',group(p.group)).filter(visible),'新增入口')
      add.scrollIntoView({block:'center'}); add.click()
    }
    return true
  }
  if(op==='menu'){
    check(same() && state.anchor.isConnected,'图片已变化')
    const b=all('.upload-trigger__operas .trigger-opera__item').filter(x=>visible(x)&&text(x)===state.operation)
    if(!b.length)return false
    check(['替换','删除'].includes(state.operation),'未知操作')
    one(b,'操作').click();hover(state.anchor,false);return true
  }
  if(op==='local'){
    const box=drawer('.material-space-drawer')
    check(same() && (state.operation!=='替换'||text(box).startsWith('替换图片')),'图片面板异常')
    const card=all('.material-image-card img',box).find(i=>i.alt===state.file)
    if(card&&visible(card)&&!card.closest('.checked')){
      card.click();return 'reuse'
    }
    button(box,'上传本地图片');return 'upload'
  }
  if(op==='reuse'){
    const box=drawer('.material-space-drawer')
    check(all('.material-image-card.checked img',box).some(i=>i.alt===state.file),'素材未选中')
    button(box,'确认');return true
  }
  if(op==='chunk'){state.bytes=(state.bytes||'')+p.bytes;return true}
  if(op==='upload'){
    const input=one(all('.upload-dragger input[type=file]',drawer('.material-upload-drawer')),'图片上传')
    const data=new DataTransfer()
    data.items.add(new File([Uint8Array.from(atob(state.bytes),c=>c.charCodeAt(0))],state.file,{type:'image/png'}))
    delete state.bytes
    input.files=data.files;input.dispatchEvent(new Event('change',{bubbles:true}));return true
  }
  if(op==='accept'){
    const box=drawer('.material-upload-drawer'), msg=text(box)
    if(!msg.includes('共上传成功 1 个，上传失败 0 个')) {
      check(!/上传失败 [1-9]/.test(msg),msg.slice(-210));return false
    }
    // The form may already show a temporary preview before the picker closes.
    const pending=snapshot(), before=state.expected[state.group]
    if(state.index===before.length)pending[state.group].splice(state.index,1)
    else pending[state.group][state.index]=before[state.index]
    check(msg.includes(state.file)&&JSON.stringify(pending)===JSON.stringify(state.expected),'上传文件核对失败')
    button(box,'确认');return true
  }
  if(op==='done'){
    if(all('.material-space-drawer,.material-upload-drawer').some(visible))return false
    const k=state.group,i=state.index,old=state.expected[k], now=read(k)
    const updated=old.slice()
    if(state.operation==='删除')updated.splice(i,1)
    else {
      if(!now[i]||now[i]===old[i])return false
      updated[i]=now[i]
    }
    if(JSON.stringify(updated)!==JSON.stringify(now))return false
    state.expected[k]=now
    check(same(),'其他图片发生变化')
    return true
  }
  throw Error('未知步骤')
})

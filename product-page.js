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
  // Only the final 上下架 cell of one exact SKU row may change.
  const tableRows=all('tr',prices)
  const liveRows=tableRows.filter(row=>visible(row)&&all('input',row).length)
  check(liveRows.length===names.length,'价格及库存行数与规格不符，请检查筛选或分页')
  const switches=names.map(name=>{
    const row=one(liveRows.filter(r=>all('td',r).some(td=>text(td)===name)),name+' 规格行')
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
    check(on||(!input?.disabled&&!target.disabled&&!target.closest('[aria-disabled="true"],.d-switch-disabled,.is-disabled,[disabled]')),name+' 规格不可启用')
    return {name,row,cell,target,on}
  })
  check(new Set(switches.map(s=>s.row)).size===names.length,'规格行重复')
  const shelf=switches.map(s=>s.on)
  const fixed=JSON.stringify([code,title,
    all('input',prices).filter(i=>!switches.some(s=>s.cell.contains(i)&&i.type==='checkbox')).map(i=>[i.value,i.checked]),
    tableRows.map(row=>switches.some(s=>s.row===row)?all('td',row).slice(0,-1).map(text):text(row))])
  const desc=one(all('textarea',field('详情页描述')),'描述')
  const group=k=>k==='main'?one(all('.material-space[class*=mainImages] .upload-list',field('商品主图')),'主图'):
    k==='detail'?one(all('.upload-list',field('详情页图片')),'详情图'):
    one(all('.upload-list',one(variants.filter(a=>a[0]===k),'规格')[1]),'规格图')
  const imgs=k=>all('.upload-image img',group(k))
  const url=e=>(e.dataset.src||e.src||'').split('?')[0]
  const read=k=>imgs(k).map(url)
  const snapshot=()=>Object.fromEntries(['main','detail',...names].map(k=>[k,read(k)]))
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
    check(!all('.material-space-drawer,.material-upload-drawer').some(visible),'已有图片面板打开')
    const data=snapshot()
    const previous=window.__studioEdit
    if(p.reuse){
      check(previous && previous.fixed===fixed && JSON.stringify(previous.shelf)===JSON.stringify(shelf) && previous.names===JSON.stringify(names) &&
            JSON.stringify(previous.expected)===JSON.stringify(data) &&
            (previous.description===undefined||previous.description===desc.value),
            '当前编辑页未通过预检或内容有变化，请先核对待审内容。')
      check(!previous.started,'当前商品已开始编辑，请先审核，不能重复换图。')
    }else{
      check(p.row?.id===p.id && code && title && code===p.row.code && p.row.title.includes(title),'编辑页与搜索结果不一致')
    }
    window.__studioEdit={key:p.key,description:desc.value,fixed,shelf,names:JSON.stringify(names),expected:data}
    return {title,code,names,enabledSpecs:names.filter((_,i)=>shelf[i]),main:data.main.length,detail:data.detail.length,description:desc.value.length}
  }
  const state=window.__studioEdit
  check(state?.key===p.key && fixed===state.fixed && JSON.stringify(names)===state.names,'页面、规格或价格库存发生变化')
  const same=()=>JSON.stringify(snapshot())===JSON.stringify(state.expected)
  if(op==='shelfRead'){
    check(same()&&state.pendingShelf===p.index&&names[p.index]===p.name,'待确认规格变化')
    check(shelf.every((on,i)=>i===p.index||on===state.shelf[i]),'其他规格开关发生变化')
    if(!shelf[p.index])return false
    state.shelf[p.index]=true
    delete state.pendingShelf
    return true
  }
  check(state.pendingShelf===undefined&&JSON.stringify(state.shelf)===JSON.stringify(shelf),'规格开关发生变化')
  if(op==='shelfOn'){
    check(same()&&state.started&&desc.value===''&&names[p.index]===p.name,'无法核对规格或图片')
    const item=switches[p.index]
    if(item.on)return 'enabled'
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
    check(shelf.every(Boolean),'仍有未上架规格')
    check(same() && desc.value==='' && field('详情页描述').innerText.includes('0/500'),'图片或描述核对失败')
    check(!all('.material-space-drawer,.material-upload-drawer').some(visible),'图片面板未关闭')
    if(op!=='verify'){
      check(state.review===true&&state.started===true,'原页面已离开待审状态')
      const origin=String(performance.timeOrigin)
      check(Number.isFinite(performance.timeOrigin)&&performance.timeOrigin>0,'无法核对原页面')
      if(op==='review'){
        check(origin===p.origin&&state.sealed===origin,'待审页面标识变化')
        return names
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
    state.started=true
    check(same(),'图片已改变')
    const img=imgs(p.group)[p.index]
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

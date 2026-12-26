ObjC.import('Foundation')
// Match an anomalous name to an exclusion only. Never use a prefix to sell
// a variant. An unrelated missing or extra name is not explained by a split.
function variantScope(lines,info){
  const colors=Array.from(new Set(lines.filter(x=>/^颜色\s*[：:]/.test(x))
    .flatMap(x=>x.replace(/^颜色\s*[：:]/,'').split(/[、,，]/)).map(x=>x.trim()).filter(Boolean)))
  const names=info.names,abnormal=[],split=[],exclude=new Set()
  const typeError=n=>/[;；]\s*足银\s*[;；]?\s*$/.test(n)
  for(const original of colors){
    const parts=original.split(/[;；]/).map(s=>s.trim())
    const shortened=parts.length>1&&parts[0]&&!names.includes(original)&&names.includes(parts[0])
    if(!shortened&&!typeError(original))continue
    abnormal.push(original)
    if(shortened){split.push(original);exclude.add(parts[0])}
    if(names.includes(original))exclude.add(original)
  }
  for(const name of names)if(typeError(name))exclude.add(name)
  const same=(a,b)=>JSON.stringify(a.slice().sort())===JSON.stringify(b.slice().sort())
  // Only expand a single explicit height when the entire platform set agrees.
  // Keep the full platform key for row identity, binding, uploads and notes.
  const heights=Array.from(new Set(lines.filter(x=>/^高度\s*[：:]/.test(x))
    .map(x=>x.replace(/^高度\s*[：:]/,'').trim())))
  const height=heights[0]
  const singleHeight=heights.length===1&&/^\d+(?:\.\d+)?\s*(?:mm|cm|m|毫米|厘米|米)(?:\s*(?:（\d+(?:\.\d+)?\s*(?:kg|g|克|千克)）|\(\d+(?:\.\d+)?\s*(?:kg|g|克|千克)\)))?$/i.test(height)
  const expanded=singleHeight&&colors.length&&!abnormal.length&&!exclude.size&&
    same(colors.map(c=>c+' '+height),names)
  const expected=expanded?names:colors.filter(n=>!abnormal.includes(n))
  const remaining=names.filter(n=>!exclude.has(n))
  const blocked=new Set([...(info.disabledSpecs||[]),...(info.unverifiedSpecs||[]),...(info.mismatchedDimensions||[])])
  const eligible=remaining.filter(n=>!blocked.has(n)&&(!colors.length||expected.includes(n)))
  return {abnormalSourceSpecs:abnormal,abnormalSpecs:names.filter(n=>exclude.has(n)),
    ...(split.length?{possibleSplitSpecs:split}:{}),
    specsMatch:colors.length>0&&(!!expanded||same(colors,names)),
    matchedHeight:expanded?height:null,
    remainingSpecsMatch:expected.length>0&&same(expected,remaining),
    eligibleSpecs:eligible,excludedSpecs:names.filter(n=>!eligible.includes(n))}
}
function run(argv){
  const [raw,path]=argv, plan=JSON.parse(raw)
  let id=plan.id
  const out={ok:false,submitted:false,id,completed:[]}
  const check=(ok,msg)=>{if(!ok)throw Error(msg)}
  const wait=(f,msg,n=50)=>{for(let i=0;i<n;i++){const x=f();if(x)return x;delay(.2)}throw Error(msg)}
  try{
    const page=ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(path,$.NSUTF8StringEncoding,null))
    const safari=Application('Safari')
    const profile=w=>w.name()==='Second Account — '+w.currentTab().name()
    const base='https://ark.xiaohongshu.com/app-item/',list=base+'list/unShelf'
    let edit=base+'good/edit/'+id
    const windows=()=>safari.windows().map(w=>safari.windows.byId(w.id())).filter(profile)
    const expiredMessage='千帆页面已过期。请先保留未提交内容，核对 Second Account 和店铺后手动恢复页面。工具不会刷新或提交。'
    const status=t=>safari.doJavaScript(`(()=>{const body=document.body?.innerText||"";return /页面过期提醒|当前页面已失效|您已在其他页面切换了账号/.test(body)?"expired":body.split("\\n").some(line=>line.trim()==="STATIQ的店")?"ready":"other"})()`,{in:t})
    const matches=url=>windows().flatMap(w=>w.tabs().filter(t=>(t.url()||'').split('?')[0]===url).map(t=>[w,t]))
    const live=url=>matches(url).filter(pair=>status(pair[1])==='ready')
    // Returning may only activate the original document. No lookup or navigation fallback.
    if(plan.action==='return'){
      const token=typeof plan.reviewToken==='string'&&plan.reviewToken.split(':')
      check(token&&token.length===4&&token[0]===id&&/^[a-f0-9]{24}$/.test(id)&&
        /^\d+$/.test(token[1])&&/^\d+(\.\d+)?$/.test(token[2])&&
        /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(token[3]),'待审标识无效')
      const original=matches(edit).filter(([w])=>String(w.id())===token[1])
      check(original.length===1,'无法唯一定位原待审页，请保留现场')
      const [owner,editor]=original[0]
      function review(tab){
        check(profile(owner)&&(tab.url()||'').split('?')[0]===edit,'待审页面或账号已变化')
        const arg=JSON.stringify({id,key:token[3],origin:token[2]})
        const script='(()=>{try{return JSON.stringify({data:'+page+'("review",'+arg+')})}catch(e){return JSON.stringify({error:e.message})}})()'
        const result=JSON.parse(safari.doJavaScript(script,{in:tab}))
        if(result.error)throw Error(result.error)
        check(result.data?.length>0,'待审规格缺失')
        return result.data
      }
      review(editor)
      if(owner.currentTab().index()!==editor.index())owner.currentTab=editor
      if(owner.index()!==1)owner.index=1
      if(!safari.frontmost())safari.activate()
      wait(()=>owner.index()===1&&safari.frontmost()&&profile(owner)&&owner.currentTab().index()===editor.index(),'未切回待审页',15)
      const enabledSpecs=review(owner.currentTab())
      return JSON.stringify(Object.assign(out,{ok:true,status:'returned',reusedEditor:true,enabledSpecs}))
    }
    if(plan.newList||plan.refreshList){
      check(!id&&(plan.article||plan.refreshList)&&!plan.execute&&!plan.folder,'新品查询条件异常')
      check(!windows().some(w=>w.tabs().some(t=>(t.url()||'').startsWith(base+'good/edit/'))),'已有编辑页，停止刷新')
      const existing=matches(list)
      check(existing.length<=1,'已下架列表不唯一')
      if(existing.length)check(status(existing[0][1])==='ready',expiredMessage)
    }
    const refresh=plan.newList||plan.refreshList
    const found=id?live(edit):[]
    check(found.length<=1,'重复编辑页，请保留一个')
    // First read of an existing editor requires an exact local source match.
    const reuse=found.length===1
    const imagesOnly=plan.imagesOnly===true
    if(imagesOnly)check(reuse&&plan.firstBinding&&plan.folder&&plan.article&&plan.source&&
      !Object.keys(plan.sku).length&&!plan.skippedSpecs.length,'仅填图须复用未绑定的同一商品原页')
    const home='https://ark.xiaohongshu.com/app-system/home'
    const sources=reuse?[]:refresh?live(list):[list,base+'list/shelf',base+'list',base+'list/all',home].flatMap(live)
    const win=reuse?found[0][0]:sources.length?sources[0][0]:windows()[0]
    check(win,'请在 Safari 打开 Second Account')
    const active=win.currentTab()
    if(refresh&&(active.url()||'').startsWith(base))check(status(active)==='ready',expiredMessage)
    if(!reuse&&(active.url()||'').startsWith(base)&&status(active)==='expired'&&!sources.length)throw Error(expiredMessage)
    function create(url){
      win.tabs.push(safari.Tab({url}))
      win.currentTab=win.tabs[win.tabs.length-1]
      return win.currentTab()
    }
    const key=ObjC.unwrap($.NSUUID.UUID.UUIDString)
    function call(tab,op,extra){
      wait(()=>profile(win),'Safari 账号变化，请检查 Second Account',15)
      const target=['list','query','search','results','refresh','fresh'].includes(op)?list:edit
      check((tab.url()||'').split('?')[0]===target,'Safari 页面变化')
      const arg=JSON.stringify(Object.assign({id,key,article:plan.article,imagesOnly},extra||{}))
      const script='(()=>{try{return JSON.stringify({data:'+page+'('+JSON.stringify(op)+','+arg+')})}catch(e){return JSON.stringify({error:e.message})}})()'
      const result=JSON.parse(safari.doJavaScript(script,{in:tab}))
      if(result.error)throw Error(result.error)
      return result.data
    }
    function ready(tab,url,condition){
      wait(()=>{
        if(!profile(win)||(tab.url()||'').split('?')[0]!==url)return false
        if(status(tab)==='expired')throw Error(expiredMessage)
        return safari.doJavaScript(
        'document.body && document.body.innerText.includes("STATIQ的店") && ('+condition+')',{in:tab})},'请检查登录、店铺及页面加载',90)
    }
    const sourceLines=(plan.source||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean)
    const prefix=/^(?:原始标题|商品标题|标题)\s*[:：]\s*/
    const titleLine=sourceLines.find(x=>prefix.test(x))||sourceLines.find(x=>!x.startsWith('https://'))||''
    const sourceTitle=titleLine.replace(prefix,'').replace(/\s*-\s*阿里巴巴$/,'').trim()
    const titleMatches=title=>!!sourceTitle&&title.trim()===sourceTitle
    const alternate=code=>/^[1-9][0-9]{0,19}$/.test(plan.offerID)&&code==='A#'+plan.offerID
    const missingArticle=sourceLines.some(x=>/^供应商货号[：:]\s*原网页未列出$/.test(x))
    if(missingArticle)check(alternate(plan.article)&&sourceTitle,'供应商未列货号，须按完整来源编号和标题核验')
    let rows,tab
    out.reusedEditor=reuse
    if(reuse){
      tab=found[0][1]
      out.searchBy='verifiedEditor'
    }else{
      const openEditors=windows().flatMap(w=>w.tabs().filter(t=>(t.url()||'').startsWith(base+'good/edit/')&&status(t)==='ready'))
      check(!openEditors.length,'请先核对当前已打开的商品编辑页，避免切换导致未提交内容失效。')
      const lt=sources.length?sources[0][1]:create(list)
      out.reusedList=!!sources.length
      win.currentTab=lt
      if(sources.length&&(lt.url()||'').split('?')[0]!==list){
        check(status(lt)==='ready',expiredMessage)
        lt.url=list
      }
      ready(lt,list,'document.querySelector("input[placeholder*=商品名称]") && document.querySelector(".d-pagination-total") && !Array.from(document.querySelectorAll(".d-table-loading")).some(x=>x.offsetWidth)')
      if(!id&&!plan.article&&!refresh)return JSON.stringify({ok:true,status:'list',items:call(lt,'list'),submitted:false})
      if(refresh){
        out.searchBy='newList'
        // Safari can update its window and tab titles on different ticks during reload.
        // Never move to a different tab or URL while waiting for the profile to agree.
        const current=()=>wait(()=>{
          check(win.currentTab().index()===lt.index()&&(lt.url()||'').split('?')[0]===list,
            '已下架页面或账号变化，停止操作')
          return profile(win)
        },'已下架页面或账号变化，停止操作',10)
        current()
        const previous=call(lt,'refresh')
        check(Number.isFinite(previous)&&previous>0,'列表刷新未确认')
        let last=''
        const fresh=wait(()=>{
          current()
          const pageStatus=status(lt)
          if(pageStatus==='expired')throw Error(expiredMessage)
          if(pageStatus!=='ready'||!safari.doJavaScript('document.body && document.readyState==="complete" && !!document.querySelector(".d-pagination-total")',{in:lt}))return false
          const value=call(lt,'fresh',{previous})
          if(!value||value.origin===previous){last='';return false}
          const stamp=JSON.stringify(value)
          if(last===stamp)return value
          last=stamp
          return false
        },'未取得完整的新列表，请检查登录、分页或筛选条件',90)
        current()
        check(fresh.items.length===fresh.total&&fresh.items.every(x=>x.id&&x.title),'已下架列表不完整')
        out.refreshed=true
        if(plan.refreshList)return JSON.stringify(Object.assign(out,{ok:true,status:'list',items:fresh.items}))
        rows=fresh.items.filter(x=>x.code===plan.article||alternate(x.code))
        out.resultCount=rows.length
        const sameTitle=x=>x.title===sourceTitle||x.title.endsWith(' '+sourceTitle)
        check(sourceTitle&&!fresh.items.some(x=>!rows.includes(x)&&sameTitle(x)),'同标题商品货号异常，停止匹配')
        check(rows.every(sameTitle),'列表商品标题与来源不符')
      }else{
        out.searchBy=id?'id':'article'
        call(lt,'query')
        delay(.25)
        call(lt,'search')
        const result=wait(()=>call(lt,'results'),'搜索结果未稳定，停止匹配',75)
        out.resultCount=result.total
        check(result.total===result.items.length,'搜索结果未完整显示，请提供唯一的千帆商品 ID')
        rows=result.items.filter(x=>id?x.id===id:x.code===plan.article)
      }
      check(rows.length>0,id?'已下架商品中未找到此 ID，不改用货号':'已下架商品中未找到此货号')
      check(rows.length===1,'同货号匹配多件商品，请指定千帆商品 ID')
      if(plan.newList)check(/^[0-9a-f]{24}$/.test(rows[0].id),'商品 ID 无效')
      id=rows[0].id
      out.id=id
      edit=base+'good/edit/'+id
      check(status(lt)==='ready'&&(lt.url()||'').split('?')[0]===list,expiredMessage)
      if(plan.newList)check(win.currentTab().index()===lt.index()&&profile(win),'列表页面已切换')
      lt.url=edit
      tab=lt
    }
    win.currentTab=tab;win.index=1;safari.activate()
    ready(tab,edit,'document.querySelectorAll(".goods-variants .variant-value-compact").length>0')
    delay(.5)
    const act=(op,x)=>call(tab,op,x)
    const skippedSpecs=plan.skippedSpecs||[]
    const info=act('start',{reuse,row:rows?rows[0]:null,skippedSpecs,requireSkuID:true,inspectOnly:imagesOnly||(!plan.folder&&!plan.execute),
      recheckOpening:!!(plan.folder&&plan.article&&!plan.execute&&!plan.firstBinding),
      initialInspect:!!(plan.firstBinding&&!plan.folder&&!plan.execute&&plan.id&&plan.article&&sourceTitle),
      expectedTitle:sourceTitle,offerCode:alternate('A#'+plan.offerID)?'A#'+plan.offerID:null})
    out.product=info
    const scope=variantScope(sourceLines,info)
    Object.assign(out,scope)
    if(missingArticle){
      check(alternate(info.code)&&titleMatches(info.title),'平台货号或标题与来源不符')
      out.supplierArticleMissing=true
    }
    if(!reuse)check(info.code && info.code===rows[0].code && rows[0].title.includes(info.title),'货号或标题与列表不符')
    const initial=plan.newList||plan.firstBinding
    if(plan.article)check(plan.article===info.code||(initial&&alternate(info.code)),'绑定货号与商品不一致')
    if(initial){
      check(titleMatches(info.title),'商品标题与来源不符')
      out.matchedBy=!missingArticle&&info.code===plan.article?'article':'offerID'
      if(!missingArticle)out.supplierArticle=plan.article
    }
    if(!plan.folder)return JSON.stringify(Object.assign(out,{ok:true,status:'inspected'}))
    const sourceCode=plan.source.match(/(?:^|\n)\s*货号\s*[:：]\s*([^\n\r]+)/)
    check(sourceCode ? sourceCode[1].trim()===(plan.firstBinding?plan.article:(plan.supplierArticle||info.code)) : plan.source.includes(info.title),'档案缺少匹配的货号或商品标题')
    const mapped=Object.keys(plan.sku)
    if(!imagesOnly)check(scope.abnormalSpecs.every(n=>skippedSpecs.includes(n)&&!mapped.includes(n)),'异常或分号截断的规格必须单独跳过')
    if(missingArticle||scope.abnormalSourceSpecs.length)
      check(scope.remainingSpecsMatch,'排除异常项后，来源和平台仍有无法解释的规格差异')
    check(mapped.every(n=>scope.eligibleSpecs.includes(n)),'入选项含无法核实的规格')
    check(imagesOnly||mapped.length&&Array.isArray(skippedSpecs)&&JSON.stringify(info.names.slice().sort())===
      JSON.stringify(mapped.concat(skippedSpecs).sort()),'规格必须逐一对应，至少保留一项有图规格')
    out.skippedSpecs=info.names.filter(n=>skippedSpecs.includes(n))
    out.plannedEnabledSpecs=info.names.filter(n=>mapped.includes(n))
    check(plan.main.length<=10,'超过千帆主图上限')
    out.sku=plan.sku
    if(imagesOnly){
      const picks=sourceLines.filter(x=>x.startsWith('本次选款：')).map(x=>x.slice(5))
      check(picks.length===1&&info.names.includes(picks[0])&&!scope.abnormalSpecs.includes(picks[0])&&
        scope.remainingSpecsMatch&&info.enabledSpecs.length===0&&info.unverifiedSpecs.includes(picks[0])&&
        info.code===plan.article&&info.title===sourceTitle,'仅填图要求选款明确、全下架且来源逐项核实')
      const stamp=JSON.stringify([plan.id,plan.folder,plan.source,...[...plan.main,...plan.detail].map(f=>plan.names[f])])
      act('imagesPlan',{stamp,execute:plan.execute})
      out.enabledSpecs=[];out.selected=picks[0];out.skippedSpecs=info.names
      if(!plan.execute)return JSON.stringify(Object.assign(out,{ok:true,status:'imagesChecked'}))
    }else if(!plan.execute)return JSON.stringify(Object.assign(out,{ok:true,status:'checked'}))
    if(!imagesOnly&&info.needsImageSwitch){
      out.current={group:'规格图',operation:'开启添加规格图'}
      act('showImages',{execute:true})
      info.skuImageCounts=wait(()=>act('imagesReady'),'未确认规格图上传区',45)
      out.completed.push(out.current);delete out.current
    }
    check(imagesOnly||info.names.every(n=>[0,1].includes(info.skuImageCounts[n])),'规格图片数量异常')
    function change(group,index,file,operation){
      out.current={group,index,file,operation}
      const name=file?plan.names[file]:''
      act('begin',{group,index,file:name,operation})
      if(operation!=='添加')wait(()=>act('menu'),'图片操作未出现',15)
      if(file){
        wait(()=>safari.doJavaScript('!!document.querySelector(".material-space-drawer button")',{in:tab}),'无法打开图片面板')
        delay(.6)
        if(act('local')==='reuse'){
          delay(.4);act('reuse')
        }else{
          const bytes=ObjC.unwrap($.NSData.dataWithContentsOfFile(plan.folder+'/'+file).base64EncodedStringWithOptions(0))
          for(let i=0;i<bytes.length;i+=360000)act('chunk',{bytes:bytes.slice(i,i+360000)})
          act('upload')
          wait(()=>act('accept'),'未收到上传成功回执',180)
        }
      }
      wait(()=>act('done'),'图片未更新，检查选择器或上传状态',45)
      out.completed.push(out.current); delete out.current
      console.log(group+' '+(index+1)+' '+operation+' '+(file||''))
      delay(.45)
    }
    for(const group of ['main','detail']){
      const files=plan[group]
      for(let i=0;i<files.length;i++)change(group,i,files[i],i<info[group]?'替换':'添加')
      for(let i=info[group]-1;i>=files.length;i--)change(group,i,null,'删除')
    }
    if(imagesOnly){
      act('clear');delay(.5)
      const result=act('imagesVerify')
      check(result.main===plan.main.length&&result.detail===plan.detail.length,'未确认商品图数量')
      return JSON.stringify(Object.assign(out,result,{ok:true,status:'imagesReview',pricesAndStockUnchanged:true}))
    }
    for(const name of out.plannedEnabledSpecs)change(name,0,plan.sku[name],info.skuImageCounts[name]?'替换':'添加')
    act('clear');delay(.6)
    out.enabledSpecs=[]
    for(const [index,name] of info.names.entries()){
      const enable=out.plannedEnabledSpecs.includes(name)
      const operation=enable?'上架':'下架'
      out.current={group:'规格开关',index,name,operation}
      const result=act(enable?'shelfOn':'shelfOff',{index,name})
      if(result==='requested'){
        wait(()=>act('shelfRead',{index,name}),name+' 规格未切换至'+operation,25)
        out.completed.push(out.current)
      }else check(result===(enable?'enabled':'disabled'),'规格回执不明确')
      if(enable)out.enabledSpecs.push(name)
      delete out.current
    }
    delay(.5);act('verify')
    const origin=act('seal')
    out.reviewToken=[id,win.id(),origin,key].join(':')
    Object.assign(out,{ok:true,status:'review',main:plan.main.length,detail:plan.detail.length,description:'',pricesAndStockUnchanged:true})
  }catch(e){out.error=String(e);out.status=/过期|已失效/.test(out.error)?'expired':'stopped'}
  return JSON.stringify(out)
}

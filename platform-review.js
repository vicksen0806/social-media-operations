// Read visible creator dashboards in a temporary tab of the selected Safari profile.
function listPage(channel, advance, inRange) {
    const all = (selector, root = document) => Array.from(root.querySelectorAll(selector))
    if (!document.body) return null
    const body = document.body.innerText, rows = []
    function numeric(raw) {
        const n = (raw || '').trim().replace(/,/g,'')
        if (!/^(?:[0-9]+(?:\.[0-9]+)?(?:[%万亿千KMBkmb])?|[-—–])$/.test(n)) throw Error('官方指标格式已改变')
        return n
    }
    function rowProps(element, name) {
        const key=Object.keys(element).find(k=>/^__react(Fiber|InternalInstance)\$/.test(k))
        let node=element[key]
        for(let level=0;node && level<20;level++,node=node.return){
            const value=node.memoizedProps?.[name]
            if(value && typeof value==='object')return node
        }
        return null
    }
    function addCount(values,label,count) {
        if(Number.isSafeInteger(count) && count>=0)values[label]=String(count)
        else if(typeof count==='string' && /^\d+$/.test(count))values[label]=count
    }
    if (channel === 'douyin') {
        const total = body.match(/作品\s*[（(](\d+)[)）]/)
        if (!total || (!Number(total[1]) && !/暂无作品|暂无内容|还没有作品/.test(body))) return null
        const cards = all('[class*="video-card-v2-"]')
        for (const card of cards) {
            const title = card.querySelector('[class*="info-title-text"]')?.innerText.trim()
            const posted = card.innerText.match(/\d{4}年\d{1,2}月\d{1,2}日 \d\d:\d\d/)?.[0]
            if (!posted) return null
            if (!inRange(posted)) {
                const cover = card.querySelector('[class*="video-card-cover-"]')?.style.backgroundImage || ''
                rows.push({id:'old|'+posted+'|'+(title||'')+'|'+cover.split('?')[0], outside:true})
                continue
            }
            const lines = card.innerText.split(/\n+/).map(s=>s.trim())
            const values = {}, labels = {播放:'播放量',点赞:'点赞量',评论:'评论量',收藏:'收藏量',分享:'分享量',吸粉量:'涨粉量',完播率:'完播率','2秒跳出率':'2秒跳出率',平均浏览图片数:'平均浏览图片数',文案展开率:'文案展开率',划走率:'划走率'}
            for (const [name,label] of Object.entries(labels)) {
                const index = lines.lastIndexOf(name)
                if (index>=0 && index+1<lines.length) values[label]=numeric(lines[index+1])
            }
            if (!Object.keys(values).length) return null
            const count = lines.find(s=>/^\d+张图$/.test(s))
            if (count) values['图片总数']=count.slice(0,-2)
            const cover=card.querySelector('[class*="video-card-cover-"]')?.style.backgroundImage || ''
            const key=cover.match(/https?:\/\/[^/]+([^?"~)]+)/)?.[1]
            const linked=posted==='2026年11月22日 19:05' && title?.startsWith('一只吐舌尖，一只眯着眼')
            const publicLink=Array.from(card.querySelectorAll('a[href]')).map(a=>a.href).find(url=>/^https:\/\/(?:creator\.douyin\.com\/creator-micro\/work-management\/work-detail|www\.douyin\.com\/(?:video|note))\/\d+/.test(url))
            let detailID=publicLink?.match(/\/(\d+)(?:[?#/]|$)/)?.[1]
            // The official card is often a button without an href. Its rendered list item owns the post ID.
            const node=rowProps(card,'data'),data=node?.memoizedProps.data
            if(data){
                const rowID=String(data.aweme_id||'')
                if(!detailID && /^\d{15,22}$/.test(rowID) && [data.item_id,data.group_id,node.key].some(k=>String(k)===rowID))detailID=rowID
                if(!detailID || rowID===detailID){
                    const labels={homepage_visit_count:'主页访问',avg_view_second:'平均观看时长（秒）',avg_view_proportion:'平均观看比例',fan_view_proportion:'粉丝播放占比',completion_rate_5s:'5秒完播率',cover_click_rate:'封面点击率',comment_entry_rate:'评论入口点击率',comment_rate:'评论率',description_completion_rate:'文案读完率',danmaku_count:'弹幕',dislike_count:'不喜欢次数',dislike_rate:'不喜欢率',download_count:'下载次数',favorite_rate:'收藏率',like_rate:'点赞率',share_rate:'分享率',subscribe_rate:'吸粉率',unsubscribe_count:'取关数',unsubscribe_rate:'取关率',
                        view_count:'播放量',like_count:'点赞量',comment_count:'评论量',share_count:'分享量',favorite_count:'收藏量',subscribe_count:'涨粉量',completion_rate:'完播率',bounce_rate_2s:'2秒跳出率',description_spread_rate:'文案展开率'}
                    for(const [field,number] of Object.entries(data.metrics||{})){
                        const numericValue=typeof number==='number' ? Number.isFinite(number) :
                            typeof number==='string' && /^-?\d+(?:\.\d+)?$/.test(number)
                        if(!numericValue)continue
                        const name=labels[field]||field
                        if(Object.hasOwn(values,name))continue
                        const unit=/(?:rate(?:_5s|_2s)?|proportion)$/.test(field)?'（原值）':''
                        values[name+unit]=String(number)
                    }
                }
            }
            rows.push({id:linked?'linked':posted+'|'+(key||title||''),title:title||'无标题作品',posted,values,detailID})
        }
        if (advance) {const scroll=document.querySelector('[class*="list-scroll-"]');if(scroll)scroll.scrollTop=scroll.scrollHeight}
        return {rows,total:Number(total[1])}
    }
    if (channel==='xianyu') {
        const total=body.match(/全部\s+(\d+)/)
        if(!total && (/请先登录|登录后查看|扫码登录|短信登录|密码登录|登录已失效/.test(body) ||
            all('iframe[src]').some(frame=>frame.getClientRects().length && /(?:passport|login)[./]/i.test(frame.src))))
            return {error:'请在 Safari 的 First Account 登录闲鱼后点「重试」'}
        if(!total || !body.includes('已发布') || (!Number(total[1]) && !/暂无内容|暂无数据|没有发布|暂无作品/.test(body))) return null
        for(const card of all('[class*="PostDetailItem--detailItem"]')) {
            const title=card.querySelector('[class*="PostDetailItem--title"]')?.innerText.trim()
            const posted=card.innerText.match(/\d\d-\d\d-\d\d \d\d:\d\d:\d\d/)?.[0]
            if(!title||!posted) return null
            if (!inRange(posted)) {rows.push({id:'old|'+posted+'|'+title,outside:true});continue}
            const values={}
            for(const [key,icon] of [['浏览','eye'],['评论','comment'],['点赞','like']]){
                const el=card.querySelector('[aria-label="'+icon+'"]')
                if(!el) return null
                values[key]=numeric((el.nextSibling?.textContent||'').trim()||el.parentElement.innerText)
            }
            const item=rowProps(card,'postItem')?.memoizedProps.postItem
            if(item?.postTitle?.trim()===title)addCount(values,'收藏',item.collectCnt)
            const linked=title==='宠物照片定制油画风实体浮雕画' && posted==='26-11-22 07:03:59' && card.innerText.includes('小猫并着前爪坐在木地板上')
            rows.push({id:linked?'linked':posted+'|'+title,title,posted,values})
        }
        return {rows,total:Number(total[1])}
    }
    const headings=['Impressions','Likes','Replies','Reposts']
    if(!headings.every(h=>body.includes(h))) return null
    for(const a of all('a[href*="/i/account_analytics/content/"]')){
        const id=a.pathname.match(/^\/i\/account_analytics\/content\/(\d+)$/)?.[1]
        if(!id || !inRange(null,id))continue
        const panel=Array.from(a.parentElement.children).find(e=>e.classList.contains('lg:flex'))
        if(!panel || panel.children.length!==2) return null
        const numbers=Array.from(panel.lastElementChild.children).map(e=>numeric(e.textContent))
        if(numbers.length!==4)throw Error('X 的指标列已改变')
        const caption=panel.firstElementChild, title=a.getAttribute('aria-label')?.trim() || '媒体帖子'
        const posted=caption.querySelector('time')?.dateTime || caption.textContent.match(/\d{4}年\d{1,2}月\d{1,2}日|[A-Z][a-z]{2} \d{1,2}, \d{4}/)?.[0] || ''
        const values=Object.fromEntries(['展示次数','喜欢','回复','转发'].map((label,i)=>[label,numbers[i]]))
        const metrics=rowProps(a,'post')?.memoizedProps.post.publicMetrics
        if(metrics){
            addCount(values,'书签',metrics.bookmarks)
            addCount(values,'引用数',metrics.quotes)
        }
        rows.push({id:id==='2124458931695280462'?'linked':id,title,posted,values})
    }
    const first=document.querySelector('a[href*="/i/account_analytics/content/"]')
    let scroll=first
    while(scroll && !(scroll.clientHeight && scroll.scrollHeight>scroll.clientHeight && /auto|scroll/.test(getComputedStyle(scroll).overflowY)))scroll=scroll.parentElement
    if(advance && scroll)scroll.scrollTop=scroll.scrollHeight
    const loading=Array.from(document.querySelectorAll('[role="progressbar"]')).some(e=>e.getClientRects().length && getComputedStyle(e).visibility!=="hidden")
    const end=!scroll || scroll.scrollTop+scroll.clientHeight>=scroll.scrollHeight-3
    if(!rows.length && !first && !/no posts|no data|没有帖子|暂无数据/i.test(body))return null
    return {rows,end,loading}
}
function run([channel, mode, item, pauseFile]) {
    // The official X calendar allows a rolling year and uses ISO dates for a custom search.
    const end=new Date(),start=new Date(end)
    start.setUTCFullYear(end.getUTCFullYear()-1)
    const iso=date=>date.toISOString().slice(0,10)
    // Include the UTC day containing Shanghai midnight. Individual post IDs enforce the exact instant.
    const firstDay=iso(start)>'2026-09-30'?iso(start):'2026-09-30'
    const todayInChina=iso(new Date(end.getTime()+8*3600000))
    const base={douyin:'https://creator.douyin.com/creator-micro/content/manage',x:'https://x.com/i/account_analytics/content?type=posts&sort=date&dir=desc&from='+firstDay+'&to='+todayInChina,xianyu:'https://author.goofish.com/#/contentManager'}[channel]
    if(!base)throw Error('未知平台')
    const s=Application('Safari'), profile='First Account'
    const w=reviewWindow(s, profile)
    if(!w)return JSON.stringify({missingProfile:true})
    if (mode === "probe") return "{}"
    if(mode==='open'){
        const url=channel==='x' && /^\d+$/.test(item||'')?'https://x.com/i/account_analytics/content/'+item:base
        let t=w.tabs().find(t=>t.url()===url);if(!t){w.tabs.push(s.Tab({url}));t=w.tabs[w.tabs.length-1]}w.currentTab=t;w.index=1;s.activate();return '{}'
    }
    const addr=base+(base.includes('?')?'&':'?')+'studio_review='+Date.now()
    function loginURL(url){
        return /^https?:\/\/(?:(?:[\w-]+\.)*goofish\.com\/(?:[^?#]*\/)?(?:#\/)?(?:login|signin)(?:[/?#.]|$)|(?:login|passport)\.(?:taobao|goofish|alipay)\.com\/)/i.test(url || '')
    }
    const priorLogins=channel==='xianyu' ? new Set(w.tabs().map(t=>t.url()).filter(loginURL)) : null
    function owned(){return w.tabs().find(t=>t.url()===addr)}
    if (reviewPaused(pauseFile)) return JSON.stringify({paused:true})
    try {
        w.tabs.push(s.Tab({url:addr}))
        const collected=new Map();let expected=null,lastChange=Date.now(),pageKey=''
        const deadline=Date.now()+85000
        while(Date.now()<deadline){
            if (reviewPaused(pauseFile)) return JSON.stringify({paused:true})
            const tab=owned()
            if(channel==='xianyu'){
                if(!tab && w.tabs().some(t=>{const url=t.url();return loginURL(url) && !priorLogins.has(url)}))
                    throw Error('请在 Safari 的 First Account 登录闲鱼后点「重试」')
                if(Date.now()-lastChange>=10000)
                    throw Error('闲鱼作品列表连续 10 秒无进展，请检查 First Account 的登录状态或网络后重试')
            }
            if(!tab){delay(.3);continue}
            const raw=s.doJavaScript('(()=>{try{return JSON.stringify(('+listPage.toString()+')('+JSON.stringify(channel)+',true,'+inReviewRange.toString()+'))}catch(e){return JSON.stringify({error:e.message})}})()',{in:tab})
            const part=raw && JSON.parse(raw)
            if(part){
                if(part.error)throw Error(part.error)
                if(expected!==null && expected!==part.total)throw Error('同步期间作品数发生变化，请重试')
                if(part.total!=null)expected=part.total
                if(new Set(part.rows.map(r=>r.id)).size!==part.rows.length)throw Error('两条作品标识相同，已保留上次结果')
                const before=collected.size
                for(const r of part.rows)collected.set(r.id,r)
                if(before!==collected.size)lastChange=Date.now()
                if((collected.size===expected && (expected>0 || Date.now()-lastChange>5000)) || (channel==='x' && part.end && !part.loading && Date.now()-lastChange>5500))
                    return JSON.stringify({rows:Array.from(collected.values()).filter(r=>!r.outside)})
                if(channel==='xianyu' && part.rows.length && pageKey!==part.rows[0].id){
                    pageKey=part.rows[0].id;s.doJavaScript("document.querySelector('.ant-pagination-next:not(.ant-pagination-disabled) button')?.click()",{in:tab})
                }
            }
            delay(.4)
        }
        throw Error('读取超时，请确认 First Account 已登录，且官方列表可以加载到末尾')
    }catch(e){return JSON.stringify({error:String(e.message||e)})}
    finally{try{const t=owned();if(t)t.close()}catch(_){}}
}

// Read only the official content-analysis table in the explicitly selected Safari profile.
function readPage(inRange) {
    const table = [...document.querySelectorAll('table')].find(el =>
        el.rows[0] && [...el.rows[0].cells].some(cell => cell.innerText.trim() === '笔记基础信息'))
    if (!table) return {waiting: true}
    const names = [...table.rows[0].cells].map(cell => cell.innerText.trim())
    const columns = {views:'观看', likes:'点赞', saves:'收藏', comments:'评论', shares:'分享',
        impressions:'曝光', coverCTR:'封面点击率', follows:'涨粉'}
    for (const name of Object.values(columns)) {
        if (names.filter(n => n === name).length !== 1) return {error:'官方表格的列已变化，请检查「内容分析」后重试'}
    }
    const totalText = document.querySelector('.d-pagination-total')?.textContent || ''
    const paging = totalText.match(/共\s*([\d,]+)\s*条[，,]\s*(\d+)\s*页/)
    if (!paging) return {waiting:true}
    const rows = []
    for (const row of [...table.rows].slice(1)) {
        const title = row.querySelector('.note-title')?.innerText.trim()
        const posted = row.querySelector('.time')?.innerText.match(/\d{4}-\d\d-\d\d \d\d:\d\d/)?.[0]
        const src = row.querySelector('.note-cover img')?.getAttribute('src')
        if (!title && !posted) continue
        if (!title || !posted) return {error:'有一行笔记的标题或发布时间无法识别'}
        const coverKey = src ? new URL(src,location.href).pathname.split('!')[0] : ''
        if (!inRange(posted)) {rows.push({posted,title,coverKey,outside:true});continue}
        const metrics = {}
        for (const [key,label] of Object.entries(columns)) {
            const value = row.cells[names.indexOf(label)]?.innerText.trim()
            if (/^[-—–]+$/.test(value || '')) {metrics[key] = null; continue}
            const valid = key === 'coverCTR' ? /^\d+(?:\.\d+)?[%％]$/ : /^(?:\d+|\d{1,3}(?:,\d{3})+)$/
            if (!value || !valid.test(value)) return {error:'无法确认「'+label+'」的数值，请检查官方表格'}
            const number = Number(value.replace(/[,%％]/g,''))
            if (!Number.isFinite(number) || (key==='coverCTR' ? number>100 : !Number.isSafeInteger(number))) return {error:'官方数值超出可读范围'}
            metrics[key] = number
        }
        const barrage = row.cells[names.indexOf('弹幕')]?.innerText.trim().replace(/,/g,'')
        if (/^\d+$/.test(barrage||'') && Number.isSafeInteger(Number(barrage))) metrics.danmaku=Number(barrage)
        const duration = names.indexOf('人均观看时长')
        const value = duration < 0 ? '' : row.cells[duration]?.innerText.trim()
        if (value && /^\d+(?:\.\d+)?(?:s|秒|分钟)$/.test(value)) metrics.watchTime = value
        rows.push({title,posted,coverKey,metrics})
    }
    return {rows,total:Number(paging[1].replace(/,/g,'')),pages:Number(paging[2])}
}

function run(args) {
    const profile=args?.[0]==='second'?'Second Account':'First Account'
    const safari = Application('Safari')
    const win = reviewWindow(safari, profile)
    if (!win) return JSON.stringify({missingProfile:true})
    if (args[1] === "probe") return "{}"
    const base = 'https://creator.xiaohongshu.com/statistics/data-analysis'
    if(args?.[1]==='open'){let t=win.tabs().find(t=>t.url()===base);if(!t){win.tabs.push(safari.Tab({url:base}));t=win.tabs[win.tabs.length-1]}win.currentTab=t;win.index=1;safari.activate();return '{}'}
    // Identify the temporary tab by a unique fragment before each subsequent operation.
    const marker = '#studio-review-'+Date.now()
    if (reviewPaused(args[3])) return JSON.stringify({paused:true})
    win.tabs.push(safari.Tab({url:base+marker}))
    const deadline = Date.now()+60000
    function current() {
        // Safari updates its window and tab titles on separate events during navigation.
        if (reviewPaused(args[3])) throw Error('STUDIO_PAUSED')
        const found = win.tabs().find(t=>t.url()===base+marker)
        if (!found) throw Error('请在 '+profile+' 登录小红书创作平台，再点同步')
        return found
    }
    function page(previous) {
        while (Date.now()<deadline) {
            const tab=current()
            if(!tab){delay(.15);continue}
            const value = safari.doJavaScript('JSON.stringify(('+readPage.toString()+')('+inReviewRange.toString()+'))',{in:tab})
            const result = value && JSON.parse(value)
            if (result?.error) throw Error(result.error)
            if (result && !result.waiting && (result.rows.length || result.total===0)) {
                const signature = JSON.stringify(result.rows.map(r=>[r.posted,r.title,r.coverKey]))
                if (signature!==previous) return {result,signature}
            }
            delay(0.25)
        }
        throw Error('官方笔记表格未加载完整，请打开创作平台后重试')
    }
    try {
        let tab
        for(let attempt=0;attempt<20 && !tab;attempt++){
            tab=win.tabs().find(t=>t.url()===base+marker)
            if(!tab) delay(.15)
        }
        if(!tab) throw Error('请确认 '+profile+' 已登录小红书创作平台')
        let previous = '', rows = [], total, pages
        for (let index=1;;index++) {
            const part = page(previous)
            previous = part.signature
            if (index===1) {total=part.result.total;pages=part.result.pages}
            if (part.result.total!==total || part.result.pages!==pages) throw Error('分页数据发生变化，请重新同步')
            rows = rows.concat(part.result.rows)
            if (index>=pages) break
            const moved = safari.doJavaScript("(()=>{const b=[...document.querySelectorAll('.d-pagination-page')].at(-1);if(!b||b.classList.contains('disabled'))return false;b.click();return true})()",{in:current()})
            if (!moved) throw Error('无法读取下一页，本次未保存')
        }
        if (rows.length!==total) throw Error('读取的笔记数与网页不一致，请重试')
        return JSON.stringify({rows:rows.filter(r=>!r.outside)})
    } catch (e) {
        if (e.message === 'STUDIO_PAUSED') return JSON.stringify({paused:true})
        return JSON.stringify({error:String(e.message || e)})
    } finally {
        try {
            const temp=win.tabs().find(t=>t.url()===base+marker)
            if(!temp)throw Error("临时页已关闭")
            temp.close()
        } catch (_) {}
    }
}

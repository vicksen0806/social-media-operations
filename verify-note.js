// The only function sent to Safari. Read the same fields as xiaohongshu-fill.js.
// Never run the interactive declaration helper in a read-only inspection.
function readNote(titleOnly) {
    if (location.origin !== 'https://creator.xiaohongshu.com' || location.pathname !== '/publish/publish' ||
        new URLSearchParams(location.search).get('target') !== 'image') return null
    const visible = e => e && e.getClientRects().length && getComputedStyle(e).visibility === 'visible' &&
        !e.closest('[hidden],[aria-hidden="true"]')
    const one = (selector, root = document) => {
        const items = Array.from(root.querySelectorAll(selector)).filter(visible)
        return items.length === 1 ? items[0] : null
    }
    const title = one(".title-container input, .d-input input[placeholder*='标题']")
    if (!title) return null
    if (titleOnly) return title.value
    const editor = one(".edit-container [contenteditable='true'], .tiptap[contenteditable='true'], .ql-editor[contenteditable='true']")
    const area = one('.img-preview-area')
    const imageCount = area ? area.querySelectorAll('.pr').length : null
    const anchors = editor ? Array.from(editor.querySelectorAll('a[data-topic]')) : []
    const topics = editor ? anchors.map(a => {
        try { return JSON.parse(a.dataset.topic).name || null } catch (_) { return null }
    }) : null
    let body = editor ? editor.innerText : null
    for (const a of anchors.reverse()) {
        const suffix = a.innerText.trim()
        body = body.trimEnd()
        if (!suffix || !body.endsWith(suffix)) { body = null; break }
        body = body.slice(0, -suffix.length)
    }
    // Only the closed select value counts. A menu entry or phone preview cannot confirm AI.
    const control = one('.declaration-control .d-select-wrapper[aria-label="内容类型声明"]')
    const value = control && one('.d-select-content', control)
    const menu = Array.from(document.querySelectorAll('.d-options .d-option .d-option-name')).some(visible)
    const aiDeclaration = value && !menu && control.getAttribute('aria-expanded') !== 'true' &&
        !control.closest('[contenteditable="true"],[role="listbox"],[role="option"],[role="menu"]') ?
        value.innerText.replace(/\s+/g, '') === '笔记含AI合成内容' : null
    return {title:title.value,body,topics,imageCount,aiDeclaration,origin:performance.timeOrigin}
}

function verifyExistingNote(safari, local) {
    const profile = w => w.name() === 'Second Account — ' + w.currentTab().name()
    const valid = url => /^https:\/\/creator\.xiaohongshu\.com\/publish\/publish\?target=image(?:#content-tools-[a-f0-9]{64})?$/.test(url)
    const read = (w,t,url,titleOnly) => {
        if (!profile(w) || t.url() !== url) throw Error('changed')
        const data = safari.doJavaScript('JSON.stringify((' + readNote.toString() + ')(' + titleOnly + '))',{in:t})
        if (!profile(w) || t.url() !== url) throw Error('changed')
        return JSON.parse(data)
    }
    const matches = []
    for (const win of safari.windows()) {
        const w = safari.windows.byId(win.id())
        if (!profile(w)) continue
        for (const t of w.tabs()) {
            const url = t.url()
            if (valid(url) && read(w,t,url,true) === local.title) matches.push([w,t,url])
        }
    }
    if (matches.length !== 1) return {reason:matches.length ? 'ambiguous' : 'missing'}
    const [w,t,url] = matches[0]
    const a = read(w,t,url,false)
    delay(0.25)
    const b = read(w,t,url,false)
    if (!a || a.title !== local.title || !Number.isFinite(a.origin) || JSON.stringify(a) !== JSON.stringify(b))
        return {reason:'unstable'}
    const normalize = s => s.replace(/\u00a0/g,' ').replace(/\n+/g,'\n').trim()
    return {checks:{title:true,body:a.body === null ? null : normalize(a.body) === normalize(local.body),
        topics:a.topics === null ? null : JSON.stringify(a.topics) === JSON.stringify(local.topics),
        imageCount:a.imageCount === null ? null : a.imageCount === local.imageCount,aiDeclaration:a.aiDeclaration},
        imageCount:a.imageCount,topicCount:a.topics === null ? null : a.topics.length}
}
function run() {
    ObjC.import('Foundation')
    const bytes = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
    const expected = JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(bytes,$.NSUTF8StringEncoding)))
    const safari = Application('com.apple.Safari')
    if (!safari.running()) return JSON.stringify({reason:'missing'})
    return JSON.stringify(verifyExistingNote(safari,expected))
}

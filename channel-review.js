function run([channel,mode,item]) {
    if (mode !== "open") throw Error("作品详情仅支持手动打开")
    const postID=item && item!=="linked" ? item : channel==="douyin" ? "7710950287346781480" : "2124458931695280462"
    if(["x","douyin"].includes(channel) && !/^\d+$/.test(postID)) throw Error("无效的帖子编号")
    const bases = {douyin:"https://creator.douyin.com/creator-micro/work-management/work-detail/"+postID,
        x:"https://x.com/i/account_analytics/content/"+postID,xianyu:"https://author.goofish.com/#/contentManager",
        xhs:"https://creator.xiaohongshu.com/statistics/data-analysis"}
    const base = bases[channel]
    if (!base) throw Error("未知渠道")
    const s = Application("Safari")
    const win = reviewWindow(s, "First Account")
    if (!win) return JSON.stringify({missingProfile:true})
    let tab = win.tabs().find(t=>t.url()===base)
    if (!tab) {
        win.tabs.push(s.Tab({url:base}))
        tab=win.tabs[win.tabs.length-1]
    }
    win.currentTab=tab
    win.index=1
    s.activate()
    return "{}"
}

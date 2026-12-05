// Shared by the three packaged Safari review readers.
function reviewWindow(safari, profile) {
    for (let attempt = 0; attempt < 6; attempt++) {
        for (const candidate of safari.windows()) {
            try {
                const win = safari.windows.byId(candidate.id())
                const tabTitle = win.currentTab.name()
                if (win.name() === profile + ' — ' + tabTitle) return win
            } catch (_) { /* A window may close while Safari enumerates it. */ }
        }
        if (attempt < 5) delay(0.2)
    }
    return null
}

function reviewPaused(path) {
    return !!path && $.NSFileManager.defaultManager.fileExistsAtPath(path)
}

// Platform wall-clock dates are shown in China time. X IDs embed a UTC instant.
function inReviewRange(posted, xID) {
    if (xID) {
        if (!/^\d{15,20}$/.test(xID)) throw Error('无法核对 X 发布时间')
        return Number(BigInt(xID) >> 22n) + 1288834974657 >= Date.parse('2026-10-01T00:00:00+08:00')
    }
    const match = /^(\d{2}|\d{4})[-年](\d{1,2})[-月](\d{1,2})/.exec(posted)
    if (!match) throw Error('无法核对作品发布日期：'+posted)
    const year = Number(match[1]) + (match[1].length === 2 ? 2000 : 0)
    return year*10000 + Number(match[2])*100 + Number(match[3]) >= 20261001
}

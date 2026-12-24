ObjC.import('Foundation')
function run(argv) {
  const [path, phase, id, token, url] = argv
  const page = ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null))
  const safari = Application('com.apple.Safari')
  const profile = w => w.name() === 'Second Account — ' + w.currentTab().name()
  const prepare = phase === 'prepare' || phase === 'opened'
  const bound = w => safari.windows.byId(w.id())
  const marker = JSON.stringify('__studioStock' + token)
  let win
  if (prepare) {
    safari.activate()
    for (let i = 0; i < (phase === 'opened' ? 40 : 1); i++) {
      win = safari.windows().map(bound).find(profile)
      if (win) break
      delay(0.2)
    }
    if (!win) return phase === 'prepare' ? 'missing' : '请打开 Safari 的 Second Account 窗口'
    win.tabs.push(safari.Tab({url}))
    win.currentTab = win.tabs[win.tabs.length - 1]
    win.index = 1
    delay(0.6)
  } else {
    win = bound(safari.windows[0])
  }
  function invoke(action) {
    const tab = win.currentTab()
    const current = tab.url() || ''
    if (prepare && (!current || current === 'about:blank' || !profile(win))) return 'wait'
    if (!profile(win) || safari.windows[0].id() !== win.id() || !new RegExp('^https://detail\\.1688\\.com/offer/' + id + '\\.html([?#]|$)').test(current))
      throw Error('Safari 已切换页面，请检查商品、登录和验证提示')
    const guard = prepare ? '' : 'if(window['+marker+']!==true)return "商品标签页已改变";'
    if (action === 'scroll' || action === 'snapshot') {
      const fn=ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(path.replace(/stock-page[.]js$/, 'stock-scroll.js'), $.NSUTF8StringEncoding, null))
      const args=[action,id,token].map(v=>JSON.stringify(v)).join(',')
      return safari.doJavaScript('(()=>{'+guard+'return '+fn+'('+args+')})()', {in:tab})
    }
    const script = '(()=>{' + guard + 'const result=' + page + '(' + JSON.stringify(action) + ',' + JSON.stringify(id) + ');if(result==="ready")window['+marker+']=true;return result})()'
    return safari.doJavaScript(script,{in:tab})
  }
  function poll(action, count, reason) {
    for (let n=0; n<count; n++) {
      const value = invoke(action)
      if (value !== 'wait') return value || '网页未响应，请检查 Safari 的 Apple 事件 JavaScript 设置'
      delay(0.35)
    }
    return reason
  }
  if (prepare) return poll('ready',110,'未找到分销代发入口，请检查登录或商品是否支持铺货')
  if (phase === 'scroll') return poll('scroll',320,'滚动加载超时，未保存归档')
  if (phase === 'snapshot') return invoke('snapshot')
  if (phase === 'select') {
    const opened = invoke('open')
    if (opened !== 'opened') return opened === 'wait' ? '铺货入口不可用' : opened
    return poll('choose',65,'无法确认店铺勾选或单店按钮，请检查店铺面板')
  }
  if (phase !== 'submit') return '未知操作'
  const status = invoke('submit')
  if (status !== 'submitted') return status === 'wait' ? '店铺状态有变化，未点击提交' : status
  return poll('result',55,'已点击单店铺货，尚未收到成功提示')
}

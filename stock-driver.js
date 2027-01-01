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
  } else {
    win = bound(safari.windows[0])
  }
  function invoke(action) {
    const tab = win.currentTab()
    const current = tab.url() || ''
    if (safari.windows[0].id() !== win.id()) throw Error('Safari 已切换窗口，操作已停止')
    if (prepare && (!current || current === 'about:blank' || !profile(win))) return 'wait'
    if (!profile(win)) throw Error('请核对 Safari Second Account，操作已停止')
    if (/^https:\/\/(?:login|passport|sec|security|verify|captcha|login\.m)\.(?:1688|taobao|alibaba)\.com(?:[\/?#]|$)/i.test(current))
      throw Error('1688 要求登录或安全验证，请保留当前页面并手动处理')
    if (!new RegExp('^https://detail\\.1688\\.com/offer/' + id + '\\.html([?#]|$)').test(current))
      throw Error('Safari 已切换页面，请检查商品、登录和验证提示')
    const guard = prepare ? '' : 'if(window['+marker+']!==true)return "商品标签页已改变";'
    if (action === 'scroll' || action === 'snapshot') {
      const fn=ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(path.replace(/stock-page[.]js$/, 'stock-scroll.js'), $.NSUTF8StringEncoding, null))
      const args=[action,id,token].map(v=>JSON.stringify(v)).join(',')
      return safari.doJavaScript('(()=>{'+guard+'return '+fn+'('+args+')})()', {in:tab})
    }
    const script = '(()=>{' + guard + 'const result=' + page + '(' + JSON.stringify(action) + ',' + JSON.stringify(id) + ');if(result==="ready")window['+marker+']=true;return result})()'
    // A newly opened tab may not have a script context on the first probe.
    const response = safari.doJavaScript(script,{in:tab})
    return prepare && response == null ? 'wait' : response
  }
  function poll(action, count, reason) {
    for (let n=0; n<count; n++) {
      const value = invoke(action)
      if (value !== 'wait') return value || '网页未响应，请检查 Safari 的 Apple 事件 JavaScript 设置'
      delay(0.35)
    }
    return reason
  }
  if (prepare) return poll('ready',110,'等待商品页就绪超时，请核对 Second Account、登录状态与分销代发入口')
  if (phase === 'scroll') return poll('scroll',320,'滚动加载超时，未保存归档')
  if (phase === 'snapshot') return invoke('snapshot')
  if (phase === 'priceCheck' || phase === 'priceColors') return invoke(phase)
  if (phase === 'prices') {
    const opened = invoke('prices')
    return opened === 'viewing' ? poll('priceCheck',30,'unavailable') : opened
  }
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

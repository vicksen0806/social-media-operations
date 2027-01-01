(function (action, id) {
  'use strict';
  // Only a fresh, read-only probe may wait for the initial blank document.
  if (action === 'ready' && location.href === 'about:blank') return 'wait';
  if (/^(?:login|passport|sec|security|verify|captcha|login\.m)\.(?:1688|taobao|alibaba)\.com$/i.test(location.hostname))
    return '1688 要求登录或安全验证，请保留当前页面并手动处理';
  if (!/^\d+$/.test(id) || location.origin !== 'https://detail.1688.com' ||
      location.pathname !== '/offer/' + id + '.html') return '当前页面与指定的 1688 商品不一致';
  const all = (root, selector) => Array.from(root?.querySelectorAll(selector) || []);
  const shown = el => !!el?.getClientRects().length && getComputedStyle(el).visibility === 'visible';
  const label = el => el?.textContent.trim();
  const authPrompt = /安全验证|滑块验证|访问验证|请先登录|登录验证|登录[ _-]*阿里巴巴/;
  if (authPrompt.test(document.title) ||
      all(document, 'iframe[src*="login.1688.com"], iframe[src*="login.taobao.com"], iframe[src*="/captcha/"], #nc_1_wrapper').some(shown) ||
      all(document, '[role="dialog"], dialog[open]').some(el => shown(el) && authPrompt.test(el.innerText)))
    return '1688 要求登录或安全验证，请保留当前页面并手动处理';
  const key = Symbol.for('studio.stock.' + id);
  const state = window[key] || (window[key] = {});
  // 1688 channel-toolbox 1.0.90 uses two nested open shadow roots.
  const hosts = ['global-od-distribute', 'channel-toolbox-simple-distribute'];
  function panels(component, selector) {
    return hosts.flatMap(host => all(document, host)
      .flatMap(el => all(el.shadowRoot, host + '-' + component)))
      .flatMap(el => all(el.shadowRoot, selector))
      .filter(el => el.open === true);
  }
  const dialogs = panels('dialog-global', '#global-dialog').concat(panels('pc-toast-global', '#global-dialog-toast'));
  if (action === 'result') {
    if (!state.submitted || dialogs.length !== 1) return 'wait';
    const title = dialogs[0].querySelector('.dialog-header-label, .dialog-toast-content');
    if (!shown(title)) return 'wait';
    if (label(title) === '铺货成功') return 'success';
    return /失败|部分铺货成功|异常/.test(label(title)) ? '1688 未确认完整铺货成功，请查看当前页面' : 'wait';
  }
  if (state.submitted) return '已点击单店铺货，请勿重复提交';
  if (dialogs.length) return '请先处理 1688 提示框';
  const drawers = panels('confirmshop', '#shop-drawer-confirmshop');
  if (action === 'priceCheck' || action === 'priceColors') {
    if (!state.priceOpened || state.opened || drawers.length) return 'changed';
    const frames = all(document,'.od-fullscreen-drawer iframe').filter(shown);
    if (!frames.length) return 'wait';
    if (frames.length !== 1) return 'changed';
    const u = new URL(frames[0].src, location.href);
    return u.origin === 'https://air.1688.com' && u.pathname === '/app/upkg-solution/od-panel/sku-panel.html'
      && u.searchParams.getAll('offerId').length === 1 && u.searchParams.get('offerId') === id
      && u.searchParams.getAll('actionType').length === 1 && u.searchParams.get('actionType') === 'dxOrder'
      ? (action === 'priceColors' ? JSON.stringify(state.axes) : 'panel') : 'changed';
  }
  if (state.priceOpened) return '已查看代发规格，禁止继续操作';
  if (action === 'prices') {
    // Only the empty detail-page chooser. Never click a control inside the frame.
    const groups = all(document,'.module-od-sku-selection .feature-item');
    const rows = all(document,'.module-od-sku-selection .expand-view-item');
    const buttons = all(document,'#consign .od-consign-action button[data-click="DX_ORDER"][type="button"]').filter(shown);
    const axes = groups.map(g => label(g.querySelector('.feature-item-label'))).join('|');
    state.axes = { head:axes, filters:[], labels:[] };
    if (axes === '颜色') {
      const names = rows.map(r => label(r.querySelector('.item-label')));
      if (names.some(n => !n || n.length > 200) || new Set(names).size !== names.length ||
          all(groups[0], 'button.sku-filter-button').length ||
          all(document,'.module-od-sku-selection input').some(el => !['', '0'].includes(el.value))) return 'unsupported';
      state.axes.labels = names;
    }
    const paired = axes === '颜色|规格' || axes === '规格|颜色';
    if (paired) {
      const colors = all(groups[0], 'button.sku-filter-button');
      const names = colors.map(b => label(b.querySelector('.label-name')));
      if (!colors.length || colors.length > 50 || names.some(n => !n) || new Set(names).size !== colors.length ||
          all(groups[0], 'button.sku-filter-button.active').length !== 1 ||
          all(document, '.module-od-sku-selection input').some(el => !['', '0'].includes(el.value))) return 'unsupported';
      state.axes.filters = names;
    }
    if (state.opened || drawers.length || (!paired && !['规格','颜色'].includes(axes))
        || rows.length < (state.axes.filters.length > 1 ? 1 : 2) || rows.length > 500 || buttons.length !== 1 || buttons[0].disabled
        || label(buttons[0]) !== '代发下单' || buttons[0].closest('form,a')
        || !all(document,'.od-consign-price-info li').some(el=>/^1[个件]包邮/.test(label(el)))
        || all(document,'.module-od-sku-selection input.ant-input-number-input').length !== rows.length
        || rows.some(r=>!['','0'].includes(r.querySelector('input.ant-input-number-input')?.value))
        || all(document,'dialog[open],[role="dialog"],.od-fullscreen-drawer iframe,.module-od-sku-selection .selected,.module-od-sku-selection [aria-selected="true"]').some(shown))
      return 'unsupported';
    state.priceOpened = true;
    buttons[0].click();
    return 'viewing';
  }
  if (action === 'ready' || action === 'open') {
    if (state.opened || drawers.length) return '店铺面板已打开，请勿重复操作';
    const buttons = all(document, '#consign button[data-click="CONSIGN_DF"]')
      .filter(el => shown(el) && label(el) === '立即铺货');
    if (buttons.length > 1) return '存在多个分销代发入口';
    if (document.readyState !== 'complete' || !buttons.length || buttons[0].disabled) return 'wait';
    if (action === 'ready') return 'ready';
    state.opened = true;
    buttons[0].click();
    return 'opened';
  }
  if (!state.opened) return '页面已刷新，请重新核对商品';
  if (drawers.length > 1) return '存在多个确认店铺面板';
  const panel = drawers[0];
  if (!panel || !shown(panel.querySelector('.dialog-header'))) return 'wait';
  const offer = panel.getRootNode().host.getRootNode().host.getAttribute('offerid');
  if (offer && offer !== String(id)) return '店铺面板与当前商品不一致';
  const rows = all(panel, '.choose-shop-list-item');
  if (!rows.length) return 'wait';
  // The channel icon is the shopLogo fallback when the shop has no custom logo.
  // Exact Xiaohongshu asset from the 1688 channel list. Unknown icons fail closed.
  const targets = rows.filter(row => {
    const icon = row.querySelector('img.channelIcon') || row.querySelector('img.shopLogo');
    return label(row.querySelector('.choose-shop-list-item-msg-shopName')) === 'STATIQ的店' &&
      icon?.src === 'https://gw.alicdn.com/imgextra/i3/O1CN01kyt5d91RcxjlJY6kP_!!6000000002133-2-tps-160-160.png';
  });
  if (targets.length !== 1) return '无法唯一确认小红书 STATIQ的店，已停止';
  const target = targets[0];
  for (const row of rows) {
    const boxes = all(row, 'sl-checkbox');
    if (boxes.length !== 1 || typeof boxes[0].checked !== 'boolean' ||
        boxes[0].checked !== row.classList.contains('item-checked') || boxes[0].indeterminate) return 'wait';
    if (row !== target && boxes[0].checked) return '同时勾选了其他店铺，已停止';
  }
  const box = target.querySelector('sl-checkbox');
  if (!shown(box) || box.disabled) return 'wait';
  if (!box.checked) {
    if (action !== 'choose') return '店铺选择已改变，已停止';
    if (!state.checkRequested) {
      state.checkRequested = true;
      box.click();
    }
    return 'wait';
  }
  const buttons = all(panel, '.footer-box sl-button').filter(el =>
    shown(el) && label(el).replace(/\s/g, '') === '立即铺货（单店）');
  if (buttons.length !== 1 || buttons[0].disabled !== false || buttons[0].loading) return 'wait';
  if (action === 'choose') {
    state.selected = target;
    return 'selected';
  }
  if (action !== 'submit' || state.selected !== target) return '请重新核对选中的店铺';
  state.submitted = true;
  buttons[0].click();
  return 'submitted';
})

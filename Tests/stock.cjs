const test = require('node:test');
const assert = require('node:assert/strict');
const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'stock-page.js'), 'utf8');
const icon = 'https://gw.alicdn.com/imgextra/i3/O1CN01kyt5d91RcxjlJY6kP_!!6000000002133-2-tps-160-160.png';
function element(textContent, children = {}) {
  return { textContent, querySelectorAll: s => children[s] || [], querySelector: s => children[s]?.[0],
    getClientRects: () => [1], disabled: false, clicks: 0, click() { this.clicks++; } };
}
function shop(checked = true, name = 'STATIQ的店', src = icon) {
  const box = { ...element(), checked };
  return { ...element('', { 'sl-checkbox':[box], 'img.shopLogo':[{src}],
    '.choose-shop-list-item-msg-shopName':[element(name)] }),
    classList: { contains: () => box.checked }, box };
}
function fixture(rows, host = 'global-od-distribute') {
  const submit = element(' 立即铺货（单店） ');
  const panel = element('', { '.dialog-header':[element('确认店铺')], '.choose-shop-list-item':rows,
    '.footer-box sl-button':[submit] });
  const title = element('铺货成功');
  const dialog = element('', { '.dialog-header-label, .dialog-toast-content':[title] });
  const open = element('立即铺货');
  open.click = () => { panel.open = true; };
  const shell = { shadowRoot:element('', {
    [host+'-confirmshop']:[{shadowRoot:element('', {'#shop-drawer-confirmshop':[panel]})}],
    [host+'-dialog-global']:[{shadowRoot:element('', {'#global-dialog':[dialog]})}]
  }), getAttribute: () => '123' };
  panel.getRootNode = () => ({host:{getRootNode: () => ({host:shell})}});
  const document = element('', { [host]:[shell], '#consign button[data-click="CONSIGN_DF"]':[open] });
  document.readyState = 'complete';
  const run = require('node:vm').runInNewContext(src, { document, window:{},
    location:{ origin:'https://detail.1688.com', pathname:'/offer/123.html' },
    getComputedStyle: () => ({visibility:'visible'}) });
  const call = action => run(action, '123');
  assert.match(run('open', '321'), /不一致/);
  assert.equal(call('ready'), 'ready');
  assert.equal(call('open'), 'opened');
  return { call, submit, title, dialog };
}
for (const host of ['global-od-distribute', 'channel-toolbox-simple-distribute']) {
  test(host + ' verifies and submits once', () => {
    const row = shop();
    const { call, submit, title, dialog } = fixture([row], host);
    assert.equal(call('choose'), 'selected');
    assert.equal(row.box.clicks, 0);
    assert.equal(call('submit'), 'submitted');
    assert.match(call('submit'), /重复/);
    assert.equal(submit.clicks, 1);
    assert.equal(call('result'), 'wait');
    dialog.open = true;
    title.textContent = '部分铺货成功';
    assert.notEqual(call('result'), 'success');
    title.textContent = '铺货成功';
    assert.equal(call('result'), 'success');
  });
}
test('waits for checkbox without toggling twice', () => {
  const row = shop(false);
  const { call } = fixture([row]);
  assert.equal(call('choose'), 'wait');
  assert.equal(call('choose'), 'wait');
  assert.equal(row.box.clicks, 1);
  row.box.checked = true;
  assert.equal(call('choose'), 'selected');
});
test('changed selection, wrong shop, duplicate, wrong channel or multi-shop never submits', () => {
  for (const rows of [[shop(true,'其他')],[shop(),shop()],[shop(true,'STATIQ的店','wrong')],[shop(),shop(true,'其他')]]) {
    const { call, submit } = fixture(rows);
    assert.notEqual(call('choose'), 'selected');
    assert.notEqual(call('submit'), 'submitted');
    assert.equal(submit.clicks, 0);
  }
  const rows = [shop(), shop(false,'其他')];
  const { call, submit } = fixture(rows);
  assert.equal(call('choose'), 'selected');
  rows[1].box.checked = true;
  assert.notEqual(call('submit'), 'submitted');
  assert.equal(submit.clicks, 0);
});

test('Safari tab URL may lead the actual document, but only blank is transient',()=>{
  const button=element('立即铺货');
  const document=element('',{'#consign button[data-click="CONSIGN_DF"]':[button]});
  const ctx={document,window:{},location:new URL('about:blank'),getComputedStyle:()=>({visibility:'visible'})};
  const run=require('node:vm').runInNewContext(src,ctx);
  assert.equal(run('ready','123'),'wait');
  for(const action of ['open','choose','submit'])assert.match(run(action,'123'),/不一致/);
  ctx.location=new URL('https://detail.1688.com/offer/456.html');
  assert.match(run('ready','123'),/不一致/);
  ctx.location=new URL('https://login.1688.com/login.htm');
  assert.match(run('ready','123'),/要求登录/);
  ctx.location=new URL('https://detail.1688.com/offer/123.html?skuId=999');
  document.readyState='loading';
  assert.equal(run('ready','123'),'wait');
  document.readyState='complete';
  document.title='安全验证';
  assert.match(run('ready','123'),/要求登录/);
  document.title='商品';
  assert.equal(run('ready','123'),'ready');
  assert.equal(button.clicks,0);
});
for(const axis of ['规格','颜色'])test('empty '+axis+' chooser opens once and cannot transition to a submission',()=>{
 const inputs=[{value:''},{value:'0'}],chooser={...element('代发下单'),closest:()=>null}
 const fields={
   '.module-od-sku-selection .feature-item':[element('',{'.feature-item-label':[element(axis)]})],
   '.module-od-sku-selection .expand-view-item':inputs.map((i,k)=>element('',{'input.ant-input-number-input':[i],'.item-label':[element('原始'+k)]})),
   '.module-od-sku-selection input.ant-input-number-input':inputs,
   '.od-consign-price-info li':[element('1件包邮¥4')],
   '#consign .od-consign-action button[data-click="DX_ORDER"][type="button"]':[chooser]
 }
 const fn=require('node:vm').runInNewContext(src,{URL,document:element('',fields),window:{},
    location:{origin:'https://detail.1688.com',pathname:'/offer/123.html'},
    getComputedStyle:()=>({visibility:'visible'})})
 inputs[0].value='1'
 assert.equal(fn('prices','123'),'unsupported')
 inputs[0].value=''
 assert.equal(fn('prices','123'),'viewing')
 assert.notEqual(fn('prices','123'),'viewing')
 assert.notEqual(fn('submit','123'),'submitted')
 assert.equal(chooser.clicks,1)
 const frame={...element(''),src:'https://air.1688.com/app/upkg-solution/od-panel/sku-panel.html?actionType=dxOrder&offerId=111'}
 fields['.od-fullscreen-drawer iframe']=[frame]
 assert.equal(fn('priceCheck','123'),'changed')
 frame.src=frame.src.replace('111','123')
 assert.equal(fn('priceCheck','123'),'panel')
 assert.deepEqual(JSON.parse(fn('priceColors','123')),{head:axis,filters:[],labels:axis==='颜色'?['原始0','原始1']:[]})
})
for (const [filter,grid,n] of [['颜色','规格',2],['颜色','规格',1],['规格','颜色',1],['规格','颜色',2]])
test('empty '+filter+'|'+grid+' chooser with '+n+' rows opens once and cannot transition to a submission',()=>{
 const inputs=[{value:''},{value:'0'}].slice(0,n),chooser={...element('代发下单'),closest:()=>null}
 const fields={
   '.module-od-sku-selection .feature-item':[
     element('',{'.feature-item-label':[element(filter)],
       'button.sku-filter-button':['蓝','绿'].map(c=>element('',{'.label-name':[element(c)]})),
       'button.sku-filter-button.active':[element('蓝')]}),
     element('',{'.feature-item-label':[element(grid)]})],
   '.module-od-sku-selection .expand-view-item':inputs.map(i=>element('',{'input.ant-input-number-input':[i]})),
   '.module-od-sku-selection input.ant-input-number-input':inputs,
   '.od-consign-price-info li':[element('1件包邮¥4')],
   '#consign .od-consign-action button[data-click="DX_ORDER"][type="button"]':[chooser]
 }
 const fn=require('node:vm').runInNewContext(src,{URL,document:element('',fields),window:{},
    location:{origin:'https://detail.1688.com',pathname:'/offer/123.html'},
    getComputedStyle:()=>({visibility:'visible'})})
 inputs[0].value='1'
 assert.equal(fn('prices','123'),'unsupported')
 inputs[0].value=''
 assert.equal(fn('prices','123'),'viewing')
 assert.notEqual(fn('prices','123'),'viewing')
 assert.notEqual(fn('submit','123'),'submitted')
 assert.equal(chooser.clicks,1)
 const frame={...element(''),src:'https://air.1688.com/app/upkg-solution/od-panel/sku-panel.html?actionType=dxOrder&offerId=111'}
 fields['.od-fullscreen-drawer iframe']=[frame]
 assert.equal(fn('priceCheck','123'),'changed')
 frame.src=frame.src.replace('111','123')
 assert.equal(fn('priceCheck','123'),'panel')
 assert.deepEqual(JSON.parse(fn('priceColors','123')),{head:filter+'|'+grid,filters:['蓝','绿'],labels:[]})
})

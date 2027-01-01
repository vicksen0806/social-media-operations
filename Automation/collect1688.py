"""STATIQ offline WebArchive intake. Python 3.9+, beautifulsoup4. No login or browser state."""
import csv
from datetime import datetime, timezone, timedelta
from decimal import Decimal
import plistlib
import argparse, hashlib, json, os, re, sys, tempfile
from pathlib import Path
from urllib.parse import urlsplit, urljoin
from concurrent.futures import ThreadPoolExecutor
from bs4 import BeautifulSoup

READ_IMAGE_LIMIT=60
ARCHIVE_IMAGE_LIMIT=256

def offer(url):
    u=urlsplit(url)
    m=re.fullmatch(r'/offer/([1-9][0-9]{0,19})\.html/?',u.path)
    if u.scheme not in ('http','https') or u.netloc not in ('detail.1688.com','m.1688.com') or not m:
        raise ValueError('需要 1688 商品详情链接')
    return m[1]

def image_url(value):
    if isinstance(value,dict):
        value=value.get('url') or value.get('imageUrl') or value.get('fullPath')
    if not isinstance(value,str) or not value.strip(): return
    url=urljoin('https://cbu01.alicdn.com/',value.strip())
    u=urlsplit(url)
    if re.fullmatch(r'[a-zA-Z0-9.-]+\.alicdn\.com',u.netloc) and u.scheme in ('http','https') and re.search(r'\.(jpg|jpeg|png|webp|avif)(?:_|$)',u.path,re.I):
        return u._replace(scheme='https',fragment='').geturl()

def package_weights(soup):
    """Join by exact color and label. Never zip two independently sorted tables."""
    weights={}
    for table in soup.select('.module-od-product-pack-info table'):
        rows=table.select('tr')
        if not rows: continue
        keys=[c.get_text(strip=True) for c in rows[0].find_all(['th','td'])]
        color_only=keys.count('颜色')==1 and '规格' not in keys
        if (not color_only and keys.count('规格')!=1) or keys.count('重量(g)')!=1 or keys.count('颜色')>1: continue
        for row in rows[1:]:
            cells=[c.get_text(strip=True) for c in row.find_all(['th','td'])]
            if len(cells)!=len(keys): continue
            label,weight=None if color_only else cells[keys.index('规格')],cells[keys.index('重量(g)')]
            key=(cells[keys.index('颜色')] if '颜色' in keys else None,label)
            weights[key]=weight if key not in weights and re.fullmatch(r'\d+(?:\.\d+)?',weight) else None
    return weights

def visible_spec(row,label,weight):
    fields=[el.get_text(strip=True) for el in row.select('.item-price-stock')]
    prices=[m[1] for f in fields if (m:=re.fullmatch(r'[¥￥]\s*(\d+(?:\.\d+)?)',f))]
    stocks=[m.groups() for f in fields if (m:=re.fullmatch(r'库存\s*(\d+)\s*([\u4e00-\u9fff]*)',f))]
    stock,unit=stocks[0] if len(stocks)==1 else (None,None)
    return dict(label=label,displayPrice=prices[0] if len(prices)==1 else None,
                displayStock=stock,unit=unit,weightGrams=weight)

def sku_key(row):
    return row.get('color'),row['label']

def keyed_rows(obj,oid):
    """Reject incomplete keys and collisions before joining any of the captured rows."""
    if not isinstance(obj,dict) or obj.get('offerId')!=oid or not isinstance(obj.get('rows'),list):
        return {}
    result={}
    for item in obj['rows']:
        if not isinstance(item,dict): return {}
        fields=('color','label') if 'color' in item else ('label',)
        for field in fields:
            value=item.get(field)
            if not isinstance(value,str) or not value.strip() or value!=value.strip(): return {}
        key=sku_key(item)
        if key in result: return {}
        result[key]=item
    return result

def dual_specs(model,oid,buttons,active,visible,weights,reverse=False):
    # Only one filter is rendered. Compare in display order, emit original axis names.
    items=keyed_rows(model,oid)
    if reverse: items={(label,color):item for (color,label),item in items.items()}
    if not items: raise ValueError('颜色和规格模型缺失或不完整，未核价')
    if (len(active)!=1 or not all(buttons) or len(set(buttons))!=len(buttons)
            or set(buttons)!={color for color,label in items}):
        raise ValueError('颜色选项与规格模型不匹配，未核价')
    units={r['unit'] for r in visible}
    grid={r['label']:r for r in visible}
    if (len(units)!=1 or not all(units) or len(grid)!=len(visible)
            or set(grid)!={label for color,label in items if color==active[0]}):
        raise ValueError('选中颜色的规格或库存单位不完整，未核价')
    unit=units.pop()
    rows=[]
    for (color,label),info in items.items():
        price,stock=info.get('gridPrice'),info.get('canBookCount')
        if (not isinstance(price,str) or not re.fullmatch(r'[0-9]{1,10}(?:\.[0-9]{1,2})?',price)
                or not isinstance(stock,str) or not re.fullmatch(r'[0-9]{1,12}',stock)):
            raise ValueError('颜色规格的模型价格或库存异常，未核价')
        if color==active[0]:
            row=grid[label]
            if (not row['displayPrice'] or Decimal(row['displayPrice'])!=Decimal(price)
                    or row['displayStock']!=stock):
                raise ValueError('选中颜色的页面价格或库存与模型不符，未核价')
            price=row['displayPrice']
        if reverse: color,label=label,color
        rows.append(dict(color=color,label=label,displayPrice=price,displayStock=stock,
                         gridPrice=info['gridPrice'],canBookCount=stock,unit=unit,
                         weightGrams=weights.get((color,label))))
    return rows

def merge_offer(data, model, supply):
    """Require an exact, one-to-one match across the DOM, offer model and visible chooser."""
    rows=data['skuRows']
    keys={sku_key(r) for r in rows}
    color_only=data.get('singleAxis')=='颜色'
    ids=keyed_rows(model,data['offer'])
    if not ids or len(keys)!=len(rows) or ids.keys()!=keys: return '规格模型缺失或不完整'
    numbers=[r.get('skuId') for r in ids.values()]
    if not all(isinstance(v,str) and re.fullmatch('[1-9][0-9]{0,19}',v) for v in numbers) or len(set(numbers))!=len(rows):
        return '规格编号异常或重复'
    for r in rows:
        info=ids[sku_key(r)]
        if (not re.fullmatch(r'\d{1,10}(?:\.\d{1,2})?',str(info.get('gridPrice')))
                or not r['displayPrice'] or Decimal(info['gridPrice'])!=Decimal(r['displayPrice'])):
            return '规格模型和页面价格不一致'
        if ('color' in r or color_only) and (not r['displayStock'] or info.get('canBookCount')!=r['displayStock']):
            return '规格模型和页面库存不一致'
    for r in rows: r['skuId']=ids[sku_key(r)]['skuId']
    offers=keyed_rows(supply,data['offer'])
    if offers.keys()!=keys or supply.get('mode')!='dxOrder':
        return '未读取到完整单件代发面板'
    threshold=color_only and supply.get('shipping')=='≥1个'
    if not threshold and supply.get('shipping') not in ('1件包邮','1个包邮'):
        return '未读取到完整单件包邮面板'
    if supply.get('singleAxis')!=data.get('singleAxis'):
        return '单组规格与代发面板维度不一致'
    try: stamp=datetime.strptime(supply['capturedAt'],'%Y-%m-%dT%H:%M:%SZ')
    except (KeyError,ValueError,TypeError): return '核价时间不明'
    stamp=stamp.replace(tzinfo=timezone.utc).astimezone(timezone(timedelta(hours=8)))
    for r in rows:
        quote=offers[sku_key(r)]
        price,stock=quote.get('price'),quote.get('stock')
        if (not isinstance(price,str) or not re.fullmatch(r'\d{1,10}(?:\.\d{1,2})?',price)
                or Decimal(price)<=0 or not isinstance(stock,str) or not re.fullmatch(r'\d{1,12}',stock)
                or quote.get('unit')!=r['unit'] or not r['unit']):
            return '报价或库存单位不匹配'
        if ('color' in r or color_only) and stock!=r['displayStock']:
            return '代发面板与颜色规格库存不一致'
    floors=re.findall(r'1[件个]包邮\s*[¥￥]\s*(\d+(?:\.\d+)?)',' '.join(data.get('consignSummary',[])))
    if len(floors)!=1 or min(Decimal(o['price']) for o in offers.values())!=Decimal(floors[0]):
        return '代发最低价与页面单件包邮起价不一致'
    source={k:supply[k] for k in ('mode','shipping','capturedAt')}
    if threshold:
        # The panel states a minimum, not shipping. Require a unique explicit single-item
        # shipping tier, and prove that every chooser row matches it, not just the minimum.
        tiers=[text for text in data.get('consignSummary',[]) if re.search('包邮|运费|≥',text)]
        match=re.fullmatch(r'1件包邮\s*¥\s*([0-9]{1,10}\.[0-9]{2})\s*≥2件\s*¥\s*[0-9]{1,10}\.[0-9]{2}'
                           r'\s*运费\s*¥\s*[0-9]{1,10}(?:\.[0-9]{1,2})?起',tiers[0]) if len(tiers)==1 else None
        if (not match or not 2<=len(rows)<=500 or any('color' in r or r['unit']!='个' for r in rows)
                or any(Decimal(q['price'])!=Decimal(match[1]) for q in offers.values())):
            return '单组颜色面板仅标起订量，无法逐行核实页面单件包邮价'
        source['shippingBasis']='商品页1件包邮 ¥'+match[1]+'，与面板逐行同价'
    data['supplySource']=source
    for r in rows:
        quote=offers[sku_key(r)]
        r.update(supplyPrice=quote['price'],supplyStock=quote['stock'],quoteDate=stamp.date().isoformat())
    return None

def write_specs(out,data):
    # These numbers belong to the order grid. A link-wide offer is not a SKU quote.
    def safe(value):
        text=str(value) if value is not None else '待核'
        return "'"+text if text.lstrip().startswith(('=', '+', '-', '@')) else text
    with (out/'sku.tsv').open('w',encoding='utf-8-sig',newline='') as f:
        writer=csv.writer(f,delimiter='\t')
        writer.writerow(['商品ID','颜色','规格','单件代发价','另付运费','运费地区','可供库存','核价日期',
                         '页面标价','页面库存','单位','包装重量(g)','规格原图','SKU ID','代发面板运费'])
        source=data.get('supplySource',{})
        shipping=source.get('shipping')
        if source.get('shippingBasis'):
            shipping='面板'+shipping+'，'+source['shippingBasis']
        for row in data['skuRows']:
            image_key=row['label'] if data.get('filterAxis')=='规格' else row.get('color',row['label'])
            files=list(dict.fromkeys(data['files'][u] for u in data['colors'][image_key]
                       if u in data['files'] and 'thumbnail' not in data['images'][u]))
            row['images']=files
            color,label=row.get('color','无独立颜色维度'),row['label']
            if data.get('singleAxis')=='颜色': color,label=label,'无独立规格维度'
            writer.writerow([data['offer'],safe(color),safe(label),safe(row.get('supplyPrice')),
                             '0' if row.get('supplyPrice') else '待核','待核',safe(row.get('supplyStock')),safe(row.get('quoteDate')),
                             safe(row['displayPrice']),safe(row['displayStock']),safe(row['unit']),
                             safe(row['weightGrams']),','.join(files) or '待核',safe(row.get('skuId')),
                             safe(shipping)])

def extract(raw,oid):
    try: html=raw.decode('utf-8-sig')
    except UnicodeDecodeError: html=raw.decode('gb18030','replace')
    soup=BeautifulSoup(html,'html.parser')
    title=soup.title.get_text(strip=True) if soup.title else ''
    if re.search('安全验证|访问验证|登录|滑动验证|验证码|商品不存在|已下架|captcha',title,re.I) or soup.select_one('#nocaptcha, #login-form'):
        raise ValueError('页面要求验证、登录或商品不可用')
    canonical=soup.select_one('link[rel=canonical][href]')
    if canonical and offer(canonical['href'])!=oid: raise ValueError('商品编号不一致')
    images={}; specs=[]; colors={}
    def add(v,kind='gallery',color=''):
        color=str(color or '').strip()
        if color: colors.setdefault(color,[])
        for val in v if isinstance(v,list) else [v]:
            url=image_url(val)
            if not url: continue
            # Both structured SKU data and the rendered rows can contain previews.
            tag=kind
            if kind=='variant' and re.search(r'_(?:sum|b)\.jpg$',urlsplit(url).path,re.I):
                preview=urlsplit(url)
                add(preview._replace(path=preview.path.rsplit('_',1)[0]).geturl(),'variant',color)
                tag='thumbnail'
            tags=images.setdefault(url,[])
            if tag not in tags: tags.append(tag)
            if color and url not in colors[color]: colors[color].append(url)
    def spec(k,v):
        if isinstance(k,str) and isinstance(v,(str,int,float)) and k.strip() and str(v).strip():
            line=k.strip()+'：'+str(v).strip()
            if line not in specs: specs.append(line)
    def walk(x,root=False):
        nonlocal title
        if isinstance(x,list):
            for item in x: walk(item)
        if not isinstance(x,dict): return
        if str(x.get('offerId',oid))!=oid:
            if root: raise ValueError('商品编号不一致')
            return
        if x.get('@type') in ('Product','ProductGroup'):
            title=title or x.get('name','')
            add(x.get('image'),'variant' if x.get('color') else 'gallery',x.get('color'))
            for k in ('material','size','pattern','model'): spec(k,x.get(k))
        for key,value in x.items():
            if re.search('recommend|related|similar|advert|guess|otherOffer|shopOffer',key,re.I): continue
            if key in ('imageList','offerImages','offerImageList','mainImages','mainImage','images'): add(value)
            if key in ('skuProps','skuProperties','skuPropList') and isinstance(value,list):
                for prop in value:
                    if not isinstance(prop,dict) or not re.search('颜色|花色|配色|color',str(prop.get('prop',prop.get('name',prop.get('propName','')))),re.I): continue
                    items=prop.get('value') or prop.get('values') or prop.get('propValueList') or []
                    for item in items if isinstance(items,list) else [items]:
                        if isinstance(item,dict):
                            add(item.get('imageUrl') or item.get('image') or item.get('imagePath'),'variant',item.get('name') or item.get('value') or item.get('propValue'))
                        elif isinstance(item,str): add(None,'variant',item)
            if key in ('additionalProperty','attributes','productAttributes','offerAttributes','attributeList','featureList'):
                for a in value if isinstance(value,list) else [value]:
                    if isinstance(a,dict): spec(a.get('name') or a.get('attributeName') or a.get('featureName'),a.get('value',a.get('attributeValue',a.get('featureValue'))))
            walk(value)
    for s in soup.find_all('script'):
        src=(s.string or '').strip()
        # Safari may save JS object literals with non-JSON keys. Decode only
        # the data arrays of the offer components, never execute the script.
        if oid in src or canonical:
            for key,pattern in (
                ('skuProps',r'"skuModel"\s*:\s*\{\s*"skuProps"'),
                ('mainImage',r'"label"\s*:\s*"商品主图"[^{}]{0,300}?"mainImage"'),
                ('productAttributes',r'"productAttributes"\s*:\s*\{\s*"fields"\s*:\s*\{\s*"data"'),
            ):
                match=re.search(pattern+r'\s*:\s*(?=\[)',src)
                if match:
                    try: items,_=json.JSONDecoder().raw_decode(src,match.end())
                    except ValueError: continue
                    walk({key:items})
        for m in re.finditer(r'(?:^|=\s*)(?=[\[{])',src):
            try: obj,_=json.JSONDecoder().raw_decode(src[m.end():])
            except ValueError: continue
            walk(obj,True)
    for tag in soup.select('meta[property="og:image"]'): add(tag.get('content'))
    # Studio snapshots preserve rendered SKU rows but strip page scripts.
    groups=soup.select('.module-od-sku-selection .feature-item')
    model=None
    tags=soup.select('meta[name="studio-offer-rows"]')
    if len(tags)==1:
        try: model=json.loads(tags[0].get('content',''))
        except ValueError: pass
    headings=[]
    for group in groups:
        heading=group.select_one('.feature-item-label')
        headings.append(heading.get_text(strip=True).rstrip('：:') if heading else '')
    dual=len(groups)>1 and '规格' in headings
    reverse=headings==['规格','颜色']
    single_color=headings==['颜色'] and not groups[0].select('button.sku-filter-button')
    sku_rows=[]; buttons=[]; active=[]; visible=[]
    weights=package_weights(soup)
    for group,key in zip(groups,headings):
        single_spec=len(groups)==1 and key=='规格' and not colors
        size_group=dual and key==('颜色' if reverse else '规格')
        if not reverse and not single_spec and not size_group and not re.search('颜色|花色|配色|color',key,re.I): continue
        labels=set()
        for row in group.select('.expand-view-item, button.sku-filter-button'):
            label=row.select_one('.label-name' if 'sku-filter-button' in row.get('class',[]) else '.item-label')
            color=(label.get_text(strip=True) or label.get('title','').strip()) if label else ''
            if size_group:
                visible.append(visible_spec(row,color,None))
                continue
            if dual and 'sku-filter-button' in row.get('class',[]):
                buttons.append(color)
                if 'active' in row.get('class',[]): active.append(color)
            if single_spec or single_color:
                if not color or color in labels: raise ValueError('规格名称缺失或重复，无法逐行匹配')
                labels.add(color)
                sku_rows.append(visible_spec(row,color,weights.get((color,None) if single_color else (None,color))))
            if not color: continue
            img=row.select_one('img')
            sources=[img.get(k) for k in ('data-origin','data-original','data-lazyload-src','data-src','src')] if img else []
            add(sources,'variant',color)
    for tag in soup.select('img'):
        path=' '.join(str(t.get('id',''))+' '+' '.join(t.get('class',[])) for t in [tag,*tag.parents])
        if re.search('recommend|related|similar|avatar|logo|icon|banner',path,re.I): continue
        if not re.search('gallery|mainImage|main-image|preview|sku|detail-desc|desc-img|description|detail-content|mod-detail-bd',path,re.I): continue
        src=next((tag.get(k) for k in ('data-origin','data-original','data-lazyload-src','data-src','src') if tag.get(k)),None)
        sku=re.search('sku',path,re.I)
        # Explicit option rows are the only source of variant image bindings.
        color='' if sku_rows or dual else (tag.get('data-color') or (tag.get('alt') if sku else ''))
        add(src,'variant' if sku else 'detail' if 'desc' in path else 'gallery',color)
    # Package dimensions have one header per column, not key/value pairs.
    package_tables={id(t) for t in soup.select('table') if t.find_parent(class_='module-od-product-pack-info')
                    or ('长(cm)' in t.get_text() and '宽(cm)' in t.get_text())}
    for row in soup.select('tr'):
        if id(row.find_parent('table')) in package_tables: continue
        if any(re.search('recommend|similar',str(a.get('class')),re.I) for a in row.parents): continue
        cells=[c.get_text(' ',strip=True) for c in row.find_all(['td','th'],recursive=False)]
        if cells and len(cells)%2==0 and re.search('材质|尺寸|风格|品牌|货号|颜色|重量|型号|容量|产地|面料|图案|规格|长度|箱包|里料|流行元素|上市|肩带|硬度|形状|结构|开盖|功能|净重|宽度|高度|厚度|工艺|适用|类别|包装|款式|成分', ' '.join(cells[::2])):
            for k,v in zip(cells[::2],cells[1::2]): spec(k,v)
    for block in soup.select('[class*="attribute-item"],[class*="attributeItem"],[class*="prop-item"]'):
        cells=list(block.stripped_strings)
        if len(cells)==2: spec(*cells)
    result=dict(offer=oid,title=title,images=images,colors=colors,specs=specs)
    if dual:
        try:
            if len(groups)!=2 or set(buttons)!=set(colors):
                raise ValueError('颜色或规格组不完整，未核价')
            sku_rows=dual_specs(model,oid,buttons,active,visible,weights,reverse)
            if reverse: result['filterAxis']='规格'
        except ValueError as error:
            result['supplyWarning']=str(error)
    elif any(color is not None for color,label in keyed_rows(model,oid)):
        result['supplyWarning']='缺少颜色或规格组，未核价'
        sku_rows=[]
    if single_color and sku_rows:
        if set(colors)!={r['label'] for r in sku_rows}:
            result['supplyWarning']='颜色选项与可见行不匹配，未核价'
            sku_rows=[]
        else: result['singleAxis']='颜色'
    if sku_rows:
        result['skuRows']=sku_rows
        result['_model']=model
        result['consignSummary']=[x.get_text(' ',strip=True) for x in soup.select('.module-od-consign .od-consign-info')]
        result['offerSummary']={}
        for field,selector in (
            ('orderGrid','.module-od-main-price .od-price-container-onhand'),
            ('salesDisplay','.module-od-main-price .slick-current'),
            ('dispatchFrom','.module-od-shipping-services .location'),
            ('consignStats','.module-od-consign .od-consign-footer'),
            ('reviews','.module-od-product-evaluation .header-label-desc'),
        ):
            node=soup.select_one(selector)
            if node: result['offerSummary'][field]=node.get_text(' ',strip=True)[:400]
    return result

def latest_archive(folder):
    files=sorted(((f.stat().st_mtime_ns,f) for f in folder.iterdir()
                  if f.suffix.lower()=='.webarchive' and not f.is_symlink() and f.is_file()),reverse=True)
    if not files: raise ValueError('下载目录没有 .webarchive 文件')
    if len(files)>1 and files[0][0]==files[1][0]: raise ValueError('最新归档时间相同，请指定文件')
    return files[0][1]

def archive_source(path,oid):
    """Use only embedded bytes. Never request a missing resource or execute HTML."""
    if path.stat().st_size>256*1024**2:
        raise ValueError('网页归档超过 256 MiB')
    with path.open('rb') as stream:
        archive=plistlib.load(stream)
    if not isinstance(archive,dict):
        raise ValueError('无效的 Safari 网页归档')
    main=archive.get('WebMainResource')
    if not isinstance(main,dict) or (oid and offer(main.get('WebResourceURL',''))!=oid):
        raise ValueError('网页归档商品编号不一致')
    raw=main.get('WebResourceData')
    if not isinstance(raw,bytes) or not raw:
        raise ValueError('归档缺少主页面')
    images={}
    def index(frame):
        for r in frame.get('WebSubresources',[]):
            if not isinstance(r,dict): continue
            url=image_url(r.get('WebResourceURL'))
            b=r.get('WebResourceData')
            if url and isinstance(b,bytes) and len(b)<=12*1024**2:
                images[url]=b
        for child in frame.get('WebSubframeArchives',[]):
            if isinstance(child,dict): index(child)
    index(archive)
    def offline(url):
        if url not in images: raise ValueError('归档未包含该图片')
        return images[url]
    offline.offer_id=offer(main.get('WebResourceURL',''))
    extra=archive.get('StudioSupply')
    if isinstance(extra,bytes) and len(extra)<=1024*1024:
        try: offline.supply=json.loads(extra)
        except ValueError: pass
    offline.previews={u[:-6]:b for u,b in images.items() if u.endswith('_b.jpg')}
    return raw,offline

def collect(url,root,source=None,read=None,originals=None):
    oid=offer(url) if url else None
    is_archive=source is not None and source.suffix.lower()=='.webarchive'
    if is_archive:
        raw,read=archive_source(source,oid)
        oid=read.offer_id
        image_limit=ARCHIVE_IMAGE_LIMIT
    else:
        if not oid or read is None: raise ValueError('请提供本次 Safari 网页归档')
        raw=source.read_bytes() if source else read('https://detail.1688.com/offer/'+oid+'.html')
        image_limit=READ_IMAGE_LIMIT
    url='https://detail.1688.com/offer/'+oid+'.html'
    print('商品',url)
    out=Path(tempfile.mkdtemp(prefix=oid+'-',dir=root))
    print('暂存',out,flush=True)
    (out/'page.html').write_bytes(raw)
    data=extract(raw,oid)
    data['url']=url
    data['files']={}; data['errors']={}
    def download(u):
        try:
            embedded=is_archive
            try: b=read(u)
            except ValueError:
                embedded=False
                name=urlsplit(u).path.rsplit('/',1)[-1]
                if not originals or not re.fullmatch(r'O1CN[\w-]+!!\d+-\d+-cib\.(?:jpg|png|webp)',name): raise
                local=originals/name
                if local.is_symlink() or not local.is_file() or local.stat().st_size>12*1024**2: raise
                b=local.read_bytes()
            ext=next((e for sig,e in [(b'\xff\xd8\xff','jpg'),(b'\x89PNG\r\n\x1a\n','png')] if b.startswith(sig)),None)
            if b[:4]==b'RIFF' and b[8:12]==b'WEBP': ext='webp'
            if b[4:12] in (b'ftypavif',b'ftypavis'): ext='avif'
            # Safari can store HEIC under the CDN's original .jpg URL.
            # Preserve embedded bytes and use the same brands as archive.extension.
            if embedded and b[4:8]==b'ftyp':
                if b[8:12] in (b'heic',b'heix',b'hevc',b'hevx'): ext='heic'
                elif b[8:12] in (b'mif1',b'msf1'): ext='heif'
            if not ext or len(b)<128: raise ValueError('未取得有效图片')
            return b,ext
        except (OSError,ValueError) as err: return None,str(err)
    queue=sorted(data['images'],key=lambda u:'variant' not in data['images'][u])
    seen={}
    with ThreadPoolExecutor(4) as pool:
        for u,(b,ext) in zip(queue,pool.map(download,queue[:image_limit])):
            if not b: data['errors'][u]=ext; continue
            key=hashlib.sha256(b).digest()
            if key not in seen:
                seen[key]=f'candidate-{len(seen)+1:03d}.'+ext
                (out/seen[key]).write_bytes(b)
            data['files'][u]=seen[key]
    data['previews']={}
    for u in data['errors']:
        b=getattr(read,'previews',{}).get(u)
        if b and b.startswith(bytes.fromhex('ffd8ff')):
            name=f"preview-{len(data['previews'])+1:03d}.jpg"
            (out/name).write_bytes(b)
            data['previews'][u]=name
    data['missing_colors']=[]
    data['thumbnail_only']=[]
    data['skipped_colors']=[]
    # Keep source names and image provenance intact. A bare material name
    # is not a malformed option. Other truncations need platform evidence.
    data['abnormal_colors']=[name for name in data['colors']
                             if re.search(r'[;；]\s*足银\s*[;；]?\s*$',name)]
    for color,urls in data['colors'].items():
        available=[u for u in urls if u in data['files']]
        if any('thumbnail' not in data['images'][u] for u in available): continue
        data['thumbnail_only' if available else 'missing_colors'].append(color)
        data['skipped_colors'].append(color)
    data['skipped']=max(0,len(queue)-image_limit)
    if data.get('skuRows'):
        data['supplyWarning']=merge_offer(data,data.pop('_model',None),getattr(read,'supply',None))
        write_specs(out,data)
    if data.get('supplyWarning'): print('供价待核',data['supplyWarning'])
    if data['specs']: (out/'specs.txt').write_text('\n'.join(data['specs']),encoding='utf8')
    (out/'manifest.json').write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding='utf8')
    options=('规格数',len(data['skuRows'])) if data.get('skuRows') else ('配色',list(data['colors']))
    print('候选图片',len(seen),'参数',len(data['specs']),*options,'缺图',data['missing_colors'])
    if data['thumbnail_only']: print('仅有规格缩略图',data['thumbnail_only'])
    if data['skipped_colors']: print('警告，以下规格缺少原图，跳过不上架',data['skipped_colors'])
    if data['abnormal_colors']: print('异常规格，单独排除',data['abnormal_colors'])
    if data['skipped']:
        raise ValueError(f'素材不全，候选图片 {len(queue)} 张超过上限 {image_limit} 张，未建档')
    if not seen or not data['specs'] or len(data['skipped_colors'])==len(data['colors']):
        raise ValueError('素材不全或页面动态加载，需要复核，未建档')
    print('候选已提取，须核对原图、款色及参数后再上新')
    return out

def run(argv=None):
    p=argparse.ArgumentParser(prog='media launch collect',allow_abbrev=False,
                              description='仅离线读取 Safari 网页归档')
    p.add_argument('url',nargs='?')
    p.add_argument('--webarchive',type=Path)
    p.add_argument('--root',type=Path,default=Path(tempfile.gettempdir()))
    p.add_argument('--originals',type=Path,default=Path.home()/'Downloads')
    args=p.parse_args(argv)
    source=args.webarchive or latest_archive(Path.home()/'Downloads')
    if source.suffix.lower()!='.webarchive' or source.is_symlink() or not source.is_file():
        raise ValueError('需要 .webarchive 文件')
    print('使用本地文件',source)
    return collect(args.url,args.root,source,originals=args.originals)


if __name__=='__main__':
    os.umask(0o077)
    try:
        run()
    except (ValueError,OSError,RecursionError) as err:
        sys.exit('未完成：'+str(err))

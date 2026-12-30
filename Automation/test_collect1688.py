import csv, io, plistlib
from contextlib import redirect_stdout
import tempfile, unittest, json, zlib, struct
from pathlib import Path
from collect1688 import collect,extract,offer,image_url,run

URL='https://detail.1688.com/offer/123456789.html?spm=test'
PAGE="""<title>测试商品</title><script>window.data={"offerId":"123456789","skuProps":[{"prop":"颜色","value":[{"name":"蓝","imageUrl":"//cbu01.alicdn.com/a.png"},{"name":"黑","imageUrl":"//cbu01.alicdn.com/b.png"}]}],"recommend":{"imageList":["//cbu01.alicdn.com/other.png"]}};</script>
<div class="gallery"><img data-src="//cbu01.alicdn.com/dup.png"></div>
<table><tr><th>材质</th><td>棉</td><th>尺寸</th><td>23.5 ± 1 cm</td></tr></table>"""

def png(value):
    def chunk(k,data):
        return struct.pack('>I',len(data))+k+data+struct.pack('>I',zlib.crc32(k+data))
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>2I5B',128,128,8,0,0,0,0))+chunk(b'IDAT',zlib.compress((b'\x00'+bytes([value])*128)*128))+chunk(b'IEND',b'')

def read(u):
    if '1688.com' in u: return PAGE.encode()
    return png(1 if u.endswith('a.png') else 2)

class Intake(unittest.TestCase):
    def spec_page(self, names=('S','M')):
        rows=''.join(f'<div class="expand-view-item"><img src="a.png_sum.jpg">'
                     f'<span class="item-label">{name}</span><span class="item-price-stock">¥10.8</span>'
                     f'<span class="item-price-stock">库存{i}个</span></div>' for i,name in enumerate(names))
        return ('<div class="module-od-sku-selection"><div class="feature-item">'
                '<div class="feature-item-label"><h3>规格</h3></div>'+rows+'</div></div>'
                '<div class="module-od-product-pack-info"><table><tr><th>规格</th><th>重量(g)</th></tr>'
                '<tr><td>M</td><td>900</td></tr><tr><td>S</td><td>800</td></tr></table></div>'
                '<div class="module-od-main-price"><div class="od-price-container-onhand">'
                '<div class="price-component">新人价</div><div class="price-component">2个起批</div></div></div>'
                '<div class="module-od-consign"><div class="od-consign-info">1件包邮 ¥5.80</div></div>'
                '<table><tr><td>材质</td><td>棉</td></tr></table>')

    def test_single_spec_archive(self):
        with tempfile.TemporaryDirectory() as root:
            source=Path(root)/'item.webarchive'
            source.write_bytes(plistlib.dumps(dict(WebMainResource=dict(WebResourceURL=URL,
                WebResourceData=self.spec_page().encode()),WebSubresources=[
                dict(WebResourceURL='https://cbu01.alicdn.com/a.png',WebResourceData=png(1))])))
            out=collect(URL,root,source)
            manifest=json.loads((out/'manifest.json').read_text())
            with (out/'sku.tsv').open(encoding='utf-8-sig') as f:
                rows=list(csv.DictReader(f,delimiter='\t'))
            self.assertEqual([r['规格'] for r in rows],['S','M'])
            self.assertEqual([r['页面库存'] for r in rows],['0','1'])
            self.assertEqual([r['包装重量(g)'] for r in rows],['800','900'])
            self.assertEqual([r['规格原图'] for r in rows],['candidate-001.png']*2)
            self.assertEqual(manifest['consignSummary'],['1件包邮 ¥5.80'])
            self.assertEqual(manifest['offerSummary']['orderGrid'],'新人价 2个起批')
            self.assertEqual(manifest['specs'],['材质：棉'])
            self.assertTrue(all(r['页面标价']=='10.8' and r['单件代发价']==r['可供库存']=='待核' for r in rows))

    def test_missing_image_not_filled_from_another_rows_alt(self):
        image='<img src="a.png_sum.jpg">'
        page=self.spec_page().replace(image,'',1).replace(image,'<img alt="S" data-color="S" src="m.png">')
        data=extract(page.encode(),'123456789')
        self.assertEqual(data['colors']['S'],[])
        self.assertEqual(data['colors']['M'],['https://cbu01.alicdn.com/m.png'])

    def test_invalid_single_spec(self):
        for names in [('M','M'),('S','')]:
            with self.assertRaisesRegex(ValueError,'规格名称'):
                extract(self.spec_page(names).encode(),'123456789')
        page=self.spec_page().replace('¥10.8','¥3-10').replace('库存1个','库存未知')
        result=extract(page.encode(),'123456789')
        self.assertIsNone(result['skuRows'][1]['displayPrice'])
        self.assertIsNone(result['skuRows'][1]['displayStock'])

    def test_spec_group_is_not_an_extra_color(self):
        page=self.spec_page().replace('<div class="feature-item">','<div class="feature-item">'
            '<div class="feature-item-label">颜色</div><div class="expand-view-item">'
            '<span class="item-label">白</span></div></div><div class="feature-item">')
        data=extract(page.encode(),'123456789')
        self.assertEqual(list(data['colors']),['白'])
        self.assertNotIn('skuRows',data)

    def test_material_suffix_keeps_raw_names_and_separates_missing_images(self):
        for sep in (';', '；'):
            raw='测试款'+sep+'足银'
            page=PAGE.replace('蓝',raw).replace('黑','足银色')
            with tempfile.TemporaryDirectory() as root:
                out=collect(URL,root,read=lambda u:page.encode() if '1688.com' in u else read(u))
                data=json.loads((out/'manifest.json').read_text())
                self.assertEqual(data['abnormal_colors'],[raw])
                self.assertEqual(data['skipped_colors'],[])
                self.assertEqual(list(data['colors']),[raw,'足银色'])
    def test_collect(self):
        with tempfile.TemporaryDirectory() as root:
            out=collect(URL,root,read=read)
            data=json.loads((out/'manifest.json').read_text())
            self.assertEqual(len(data['files']),3)
            self.assertEqual(len(list(out.glob('*.png'))),2)
            self.assertEqual(list(data['colors']),['蓝','黑'])
            self.assertEqual(data['skipped_colors'],[])
            self.assertIn('尺寸：23.5 ± 1 cm',data['specs'])
            self.assertEqual((out/'page.html').read_bytes(),PAGE.encode())
    def test_safari_offline(self):
        with tempfile.TemporaryDirectory() as root:
            path=Path(root)/'123456789.webarchive'
            archive={'WebMainResource':{'WebResourceURL':URL,'WebResourceData':PAGE.encode()},
                     'WebSubresources':[{'WebResourceURL':'https://cbu01.alicdn.com/'+name+'.png',
                                         'WebResourceData':png(n+1)} for n,name in enumerate(('a','b','dup'))]}
            path.write_bytes(plistlib.dumps(archive,fmt=plistlib.FMT_BINARY))
            out=collect(URL,root,path,read=lambda _:self.fail('unexpected network'))
            self.assertEqual(len(list(out.glob('*.png'))),3)
            with self.assertRaisesRegex(ValueError,'编号不一致'):
                collect(URL.replace('123456789','123456780'),root,path)
            archive['WebSubresources'].pop(0)
            path.write_bytes(plistlib.dumps(archive))
            with redirect_stdout(io.StringIO()) as log:
                out=run([URL,'--webarchive',str(path),'--root',root,'--originals',root])
            data=json.loads((out/'manifest.json').read_text())
            self.assertEqual(data['missing_colors'],['蓝'])
            self.assertEqual(data['skipped_colors'],['蓝'])
            self.assertIn("跳过不上架 ['蓝']",log.getvalue())
            self.assertIn(data['colors']['黑'][0],data['files'])
            self.assertIn(data['colors']['蓝'][0],data['errors'])
            archive['WebSubresources'].pop(0)  # A gallery image is not a SKU original.
            path.write_bytes(plistlib.dumps(archive))
            with self.assertRaisesRegex(ValueError,'素材不全'):
                collect(URL,root,path,read=lambda _:self.fail('unexpected network'))
            del archive['WebMainResource']['WebResourceData']
            path.write_bytes(plistlib.dumps(archive))
            with self.assertRaisesRegex(ValueError,'缺少主页面'):
                collect(URL,root,path)

    def test_embedded_heif_under_jpeg_url(self):
        base='https://img.alicdn.com/imgextra/i1/'
        images={base+brand+'.jpg':struct.pack('>I',20)+b'ftyp'+brand.encode()+bytes(128)
                for brand in ('heic','heix','hevc','hevx','mif1','msf1','isom')}
        images[base+'short.jpg']=images[base+'heic.jpg'][:127]
        page=PAGE+'<div class="detail-desc">'+''.join(f'<img src="{u}">' for u in images)+'</div>'
        archive={'WebMainResource':{'WebResourceURL':URL,'WebResourceData':page.encode()},
                 'WebSubresources':[{'WebResourceURL':u,'WebResourceData':b}
                                    for u,b in {**images,'https://cbu01.alicdn.com/a.png':png(1)}.items()]}
        with tempfile.TemporaryDirectory() as root:
            path=Path(root)/'heif.webarchive'
            path.write_bytes(plistlib.dumps(archive,fmt=plistlib.FMT_BINARY))
            out=collect(URL,root,path,read=lambda _:self.fail('unexpected network'))
            data=json.loads((out/'manifest.json').read_text())
            for url,raw in images.items():
                if url.endswith(('isom.jpg','short.jpg')):
                    self.assertIn(url,data['errors'])
                    continue
                f=out/data['files'][url]
                self.assertEqual(f.suffix,'.heif' if url.endswith(('mif1.jpg','msf1.jpg')) else '.heic')
                self.assertEqual(f.read_bytes(),raw)
            out=collect(URL,root,read=lambda u:page.encode() if u==URL.split('?')[0] else images.get(u,read(u)))
            self.assertTrue(images.keys() <= json.loads((out/'manifest.json').read_text())['errors'].keys())

    def test_archive_with_many_details(self):
        base='https://cbu01.alicdn.com/'
        variants=[f'{base}sku-{i}.png' for i in range(12)]
        details=[f'{base}detail-{i}.png' for i in range(52)]
        rows=''.join(f'<img data-color="款{i}" src="{u}">' for i,u in enumerate(variants))
        page=f'<div class="sku">{rows}</div>'+PAGE[PAGE.index('<table>'):]
        page+='<div class="detail-desc">'+''.join(f'<img src="{u}">' for u in details)+'</div>'
        archive={'WebMainResource':{'WebResourceURL':URL,'WebResourceData':page.encode()},
                 'WebSubresources':[{'WebResourceURL':u,'WebResourceData':png(i)}
                                     for i,u in enumerate(variants+details,1)]}
        with tempfile.TemporaryDirectory() as root:
            path=Path(root)/'many.webarchive'
            path.write_bytes(plistlib.dumps(archive,fmt=plistlib.FMT_BINARY))
            out=collect(URL,root,path,read=lambda _:self.fail('unexpected network'))
            data=json.loads((out/'manifest.json').read_text())
            self.assertEqual(data['skipped'],0)
            self.assertEqual(data['skipped_colors'],[])
            self.assertEqual(list(data['colors'].values()),[[u] for u in variants])
            self.assertEqual([u for u in data['files'] if 'detail' in data['images'][u]],details)
            self.assertEqual(len(list(out.glob('candidate-*.png'))),64)
            extra=''.join(f'<img src="{base}extra-{i}.png">' for i in range(193))
            archive['WebMainResource']['WebResourceData']=(page+f'<div class="detail-desc">{extra}</div>').encode()
            path.write_bytes(plistlib.dumps(archive,fmt=plistlib.FMT_BINARY))
            with self.assertRaisesRegex(ValueError,'257 张超过上限 256 张'):
                collect(URL,root,path)

    def test_missing(self):
        with tempfile.TemporaryDirectory() as root:
            out=collect(URL,root,read=lambda u:b'<html>' if u.endswith('a.png') else read(u))
            self.assertEqual(json.loads((out/'manifest.json').read_text())['skipped_colors'],['蓝'])

    def test_thumbnail_and_absent_image(self):
        page=PAGE.replace('a.png','a.png_sum.jpg').replace('{"name":"黑"', '{"name":"白"},{"name":"黑"')
        def fixture(u):
            if '1688.com' in u: return page.encode()
            if u.endswith('a.png'): raise ValueError('原图未保存')
            return read(u)
        with tempfile.TemporaryDirectory() as root:
            out=collect(URL,root,read=fixture)
            data=json.loads((out/'manifest.json').read_text())
            self.assertEqual(data['thumbnail_only'],['蓝'])
            self.assertEqual(data['missing_colors'],['白'])
            self.assertEqual(data['skipped_colors'],['蓝','白'])
            with self.assertRaisesRegex(ValueError,'素材不全'):
                collect(URL,root,read=lambda u:b'' if u.endswith('b.png') else fixture(u))

    def test_rendered_rows(self):
        page="""<div class="module-od-sku-selection"><div class="feature-item">
        <div class="feature-item-label">颜色</div>
        <div class="expand-view-item"><span class="item-label">白</span><img src="white_b.jpg"></div>
        <div class="expand-view-item"><span class="item-label">黑</span><img src="b.png_sum.jpg"></div>
        <div class="expand-view-item"><span class="item-label">灰</span></div>
        </div></div>"""+PAGE[PAGE.index('<table>'):]
        with tempfile.TemporaryDirectory() as root:
            out=collect(URL,root,read=lambda u:page.encode() if '1688.com' in u else read(u))
            data=json.loads((out/'manifest.json').read_text())
            self.assertEqual(data['skipped_colors'],['白','灰'])
            self.assertIn('https://cbu01.alicdn.com/b.png',data['files'])

    def test_incomplete_page_and_truncation(self):
        extra=''.join(f'<img src="//cbu01.alicdn.com/{i}.png">' for i in range(58))
        for page in (PAGE.split('<table>')[0],PAGE.split('<script>')[0]+PAGE.split('</script>')[1],
                     PAGE+f'<div class="gallery">{extra}</div>'):
            with self.subTest(page=page[:50]),tempfile.TemporaryDirectory() as root,self.assertRaisesRegex(ValueError,'素材不全'):
                collect(URL,root,read=lambda u:page.encode() if '1688.com' in u else read(u))
    def test_reject(self):
        for link in ['https://example.org/offer/123.html','http://localhost']:
            with self.assertRaises(ValueError): offer(link)
        self.assertIsNone(image_url('https://fakealicdn.com/image.jpg'))
        with self.assertRaises(ValueError): extract('<title>安全验证</title>'.encode(),'1')
        with self.assertRaises(ValueError): extract(PAGE.encode(),'2')
    def test_jsonld(self):
        raw='<script type="application/ld+json">{"@type":"ProductGroup","hasVariant":[{"@type":"Product","color":"蓝","image":"https://cbu01.alicdn.com/a.jpg","material":"棉"}]}</script>'
        self.assertEqual(extract(raw.encode(),'1')['colors']['蓝'],['https://cbu01.alicdn.com/a.jpg'])

if __name__=='__main__': unittest.main()


class SupplyMatch(unittest.TestCase):
    def test_read_only_price_join(self):
        from collect1688 import merge_offer
        from copy import deepcopy
        labels=['规格 A','规格 B']
        data=dict(offer='123',consignSummary=['1件包邮 ¥ 5.80 ≥2件 ¥ 2.80'],
                  skuRows=[dict(label=n,displayPrice='2.8',unit='个') for n in labels])
        model=dict(offerId='123',rows=[dict(label=n,skuId=str(i+10),gridPrice='2.80') for i,n in enumerate(labels)])
        supply=dict(offerId='123',mode='dxOrder',shipping='1个包邮',capturedAt='2026-12-29T17:00:00Z',
                    rows=[dict(label=n,price=p,stock='0',unit='个') for n,p in zip(reversed(labels),['7','5.8'])])
        result=deepcopy(data)
        self.assertIsNone(merge_offer(result,model,supply))
        self.assertEqual([r['supplyPrice'] for r in result['skuRows']],['5.8','7'])
        self.assertEqual(result['skuRows'][0]['quoteDate'],'2026-12-30')
        self.assertEqual(result['skuRows'][0]['supplyStock'],'0')
        for change in [dict(offerId='124'),dict(mode='wholesale'),dict(shipping='2件起'),
                       dict(rows=supply['rows'][:1]),dict(rows=supply['rows'][:1]*2),
                       dict(rows=[dict(r,price='3') for r in supply['rows']]),
                       dict(rows=[dict(r,unit='件') for r in supply['rows']])]:
            attempt=deepcopy(data)
            self.assertTrue(merge_offer(attempt,model,dict(supply,**change)))
            self.assertTrue(all('supplyPrice' not in r for r in attempt['skuRows']))
        self.assertTrue(merge_offer(deepcopy(data),dict(model,rows=[dict(r,skuId='1') for r in model['rows']]),supply))

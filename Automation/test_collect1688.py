import plistlib
import tempfile, unittest, json, zlib, struct
from pathlib import Path
from collect1688 import collect,extract,offer,image_url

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
    def test_collect(self):
        with tempfile.TemporaryDirectory() as root:
            out=collect(URL,root,read=read)
            data=json.loads((out/'manifest.json').read_text())
            self.assertEqual(len(data['files']),3)
            self.assertEqual(len(list(out.glob('*.png'))),2)
            self.assertEqual(list(data['colors']),['蓝','黑'])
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
            with self.assertRaisesRegex(ValueError,'素材不全'):
                collect(URL,root,path,read=lambda _:self.fail('unexpected network'))

    def test_missing(self):
        with tempfile.TemporaryDirectory() as root,self.assertRaisesRegex(ValueError,'素材不全'):
            collect(URL,root,read=lambda u:b'<html>' if u.endswith('a.png') else read(u))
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

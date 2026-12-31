"""Synthetic gallery inputs, no files or browser required."""
from pathlib import Path
import unittest

from listing_proof import render


def image(name, kind='main', label='', sku=''):
    return dict(kind=kind, path='/tmp/' + name, label=label, sku=sku, sha256='a' * 64)


class ListingProofTests(unittest.TestCase):
    def test_group_order_and_numbering(self):
        items = [image('cover.jpg'), image('detail.png', 'detail'),
                 image('two.jpg', 'sku', '加厚', '002'), image('one.jpeg', 'sku', '薄款', '001')]
        html = render(iter(items), '审阅')
        self.assertIn('共 4 张', html)
        self.assertIn('规格图 · 2', html)
        self.assertLess(html.index('id="main"'), html.index('id="detail"'))
        self.assertLess(html.index('id="detail"'), html.index('id="sku"'))
        self.assertLess(html.index('<b>01</b>加厚'), html.index('<b>02</b>薄款'))
        self.assertIn('SKU ID 002', html)
        self.assertEqual(html.count('<img '), 4)
        self.assertIn('<b>01</b>cover.jpg', html)

    def test_local_urls_and_escaped_fields(self):
        item = image('中文 #&".JPG', 'sku', '" onload="<bad>', '<bad>')
        html = render([item], '</title><script>alert(1)</script>')
        uri = Path(item['path']).as_uri()
        self.assertIn(f'href="{uri}"', html)
        self.assertIn(f'src="{uri}"', html)
        self.assertNotIn('<script', html)
        self.assertNotIn('<bad>', html)
        self.assertNotIn('" onload="', html)
        self.assertNotIn('http:', html)
        self.assertNotIn('https:', html)
        self.assertNotIn('href="#main"', html)
        self.assertIn('SKU ID &lt;bad&gt;', html)

    def test_reject_external_or_non_image_links(self):
        for path in ('https://example.org/photo.jpg', '//host/file.png', 'file.jpg', '/tmp/code.html'):
            with self.subTest(path=path), self.assertRaises(ValueError):
                render([dict(image('ok.jpg'), path=path)], '预览')

"""Synthetic images only. No user folders, web, or live storefront actions."""
import hashlib
import struct
from pathlib import Path
import tempfile
import unittest
import zlib

import listing_images as gallery


def png(w, h, gray=100):
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
    rows = (b'\0' + bytes([gray]) * w) * h
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>2I5B', w, h, 8, 0, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(rows)) + chunk(b'IEND', b''))


class ImageReview(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.folder = root / '图稿 v1'
        self.images = self.folder / 'images'
        self.images.mkdir(parents=True)
        self.table = root / 'listing.tsv'
        self.table.write_text('商品ID\tSKU ID\t规格\t报价状态\t目标库存\t终稿规格图\n'
                              '123\t009\t中号\t试算\t10\t图稿 v1/images/sku-009.png\n'
                              '123\t120\t大号\t停用\t0\t\n', encoding='utf-8-sig')
        self.args = ['--offer', '123', '--table', str(self.table), '--folder', str(self.folder)]
        portrait = png(1080, 1440)
        for slot in gallery.SLOTS:
            (self.images / (slot + '.png')).write_bytes(portrait)
        self.sku = self.images / 'sku-009.png'
        self.sku.write_bytes(png(800, 800))

    def test_proof_version_and_no_overwrite(self):
        page = self.folder / 'proof.html'
        out = gallery.run(self.args + ['--proof', str(page), '--final'])
        self.assertTrue(out['ok'], out)
        self.assertEqual(out['counts'], dict(main=5, detail=6, sku=1))
        self.assertEqual(out['items'][-1]['sku'], '009')
        self.assertEqual(len(out['warnings']), 10)
        self.assertEqual(page.read_text().count('<img '), 12)
        self.assertFalse(gallery.run(self.args + ['--proof', str(page)])['ok'])
        args = self.args + ['--expected', out['imageVersion']]
        self.assertTrue(gallery.run(args)['ok'])
        self.sku.write_bytes(png(800, 800, 150))
        self.assertFalse(gallery.run(args)['ok'])

    def test_bad_images(self):
        for data in (png(800, 801), b'fake', png(800, 800)[:-50], bytes(2 * 1024 * 1024 + 1)):
            self.sku.write_bytes(data)
            self.assertFalse(gallery.run(self.args)['ok'])
        self.sku.unlink()
        self.assertFalse(gallery.run(self.args)['ok'])

    def test_extra_files(self):
        for name in ('sku-120.png', 'sku-10.png', 'main-06.png', 'main-01.jpg', 'other.png'):
            path = self.images / name
            path.write_bytes(self.sku.read_bytes())
            self.assertFalse(gallery.run(self.args)['ok'])
            path.unlink()
        (self.images / 'sku-120.png').symlink_to(self.sku)
        self.assertFalse(gallery.run(self.args)['ok'])

    def test_listing_conflicts(self):
        text = self.table.read_text()
        for change in ('待核', '无效'):
            self.table.write_text(text.replace('试算', change))
            self.assertFalse(gallery.run(self.args)['ok'])
        self.table.write_text(text.replace('120', '009'))
        self.assertFalse(gallery.run(self.args)['ok'])
        self.table.write_text(text.replace('123', '124'))
        self.assertFalse(gallery.run(self.args)['ok'])
        self.table.write_text(text.replace('sku-009.png', 'sku-120.png'))
        self.assertFalse(gallery.run(self.args + ['--final'])['ok'])

    def test_numbered_manifest(self):
        self.sku.rename(self.images / 'sku-01.png')
        manifest = self.folder / 'manifest.tsv'
        data = '终稿\tSKU ID\tSHA256\n'
        for path in self.images.iterdir():
            key = '009' if path.stem == 'sku-01' else ''
            data += f'images/{path.name}\t{key}\t{hashlib.sha256(path.read_bytes()).hexdigest()}\n'
        manifest.write_text(data)
        self.assertTrue(gallery.run(self.args)['ok'])
        (self.images / 'sku-01.png').write_bytes(png(800, 800, 170))
        self.assertFalse(gallery.run(self.args)['ok'])

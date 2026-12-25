"""Offline CLI regressions for STATIQ archive identification and allocation."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile
from threading import Barrier
import unittest
import zlib


SCRIPT = Path(__file__).resolve().with_name('archive.py')
OFFER = '123456789012'
URL = 'https://detail.1688.com/offer/' + OFFER + '.html'
OTHER = URL.replace(OFFER, OFFER + '3')


def png(gray):
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data))

    header = struct.pack('>IIBBBBB', 1, 1, 8, 0, 0, 0, 0)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header)
            + chunk(b'IDAT', zlib.compress(bytes((0, gray)))) + chunk(b'IEND', b''))


def snapshot(folder):
    return {p.relative_to(folder): p.read_bytes() for p in folder.rglob('*') if p.is_file()}


class ArchiveCLI(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix='statiq archive ')
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.root = self.base / '临时归档'
        self.root.mkdir()
        self.stage = self.base / 'stage'
        self.stage.mkdir()
        for i, name in enumerate(('main-001', 'detail-001', 'source-product-001', 'source-model-001')):
            (self.stage / (name + '.png')).write_bytes(png(i))
        (self.stage / 'note.txt').write_text('标题\n测试商品\n正文\n原始文案\n', encoding='utf-8')
        self.specs(URL)

    def specs(self, url):
        (self.stage / 'source-specs-001.txt').write_text(
            f'测试商品\n{url}\n货号：TEST-10\n', encoding='utf-8')

    def call(self, *args, success=True):
        result = subprocess.run(
            [sys.executable, '-B', str(SCRIPT), *args, '--root', str(self.root)],
            cwd=self.base, env={**os.environ, 'HOME': str(self.base)},
            capture_output=True, encoding='utf-8', timeout=20)
        self.assertEqual(result.returncode == 0, success,
                         (args, result.returncode, result.stdout, result.stderr))
        return result.stdout

    def archive(self, *args, category='BAG', month='2612', success=True):
        return self.call(category, '--stage', str(self.stage), '--month', month,
                         '--main', '1', '--details', '1', *args, success=success)

    def folders(self):
        return sorted(p for p in self.root.iterdir() if p.is_dir() and not p.name.startswith('.'))

    def test_pending_note_never_counts_as_a_complete_project(self):
        self.archive('--pending-note',success=False)
        (self.stage/'note.txt').unlink()
        self.archive('--commit',success=False)
        self.archive('--pending-note','--commit')
        target,=self.folders()
        self.assertFalse((target/'note.txt').exists())
        self.archive('--pending-note','--verify',target.name)
        self.archive('--verify',target.name,success=False)
        for folder in (self.stage,target):
            (folder/'note.txt').write_text('标题\n按实录规格\n正文\n只介绍入选款\n')
        self.archive('--verify',target.name)
        self.archive('--verify',target.name,'--pending-note',success=False)

    def reusable(self, output, folder):
        self.assertIn('复用', output)
        self.assertIn(str(folder), output)

    def test_lookup_miss_and_exact_id_with_different_queries(self):
        self.assertIn('未找到', self.call('--lookup', URL))
        self.assertEqual(self.folders(), [])
        self.specs(URL + '?skuId=37&spm=first')
        self.archive('--commit')
        folder = self.root / '2612-BAG-001'
        self.reusable(self.call('--lookup', URL + '?spm=second&skuId=42'), folder)
        self.assertIn('未找到', self.call('--lookup', OTHER))
        self.assertEqual(self.folders(), [folder])

    def test_preview_and_commit_reuse_across_months_and_categories_without_overwrite(self):
        self.archive('--commit')
        original = self.root / '2612-BAG-001'
        before = snapshot(original)
        self.specs(URL + '?skuId=99')
        (self.stage / 'main-001.png').write_bytes(png(200))
        (self.stage / 'note.txt').write_text('标题\n新标题\n正文\n不能覆盖旧文案\n', encoding='utf-8')
        for flags in [(), ('--commit',)]:
            self.reusable(self.archive(*flags, category='ACC', month='2701'), original)
            self.assertEqual(self.folders(), [original])
            self.assertEqual(snapshot(original), before)

    def test_different_offers_with_same_article_are_distinct(self):
        self.archive('--commit', '--offer-id', OFFER)
        self.specs(OTHER)
        self.archive('--commit')
        self.assertEqual(self.folders(), [self.root / '2612-BAG-001', self.root / '2612-BAG-002'])
        self.reusable(self.call('--lookup', OTHER), self.root / '2612-BAG-002')

    def test_historical_duplicates_are_ambiguous(self):
        self.archive('--commit')
        shutil.copytree(self.root / '2612-BAG-001', self.root / '2510-ACC-017')
        before = {p: snapshot(p) for p in self.folders()}
        self.call('--lookup', URL, success=False)
        self.archive(success=False)
        self.archive('--commit', success=False)
        self.assertEqual({p: snapshot(p) for p in self.folders()}, before)

    def test_explicit_id_must_match_source(self):
        for flags in [(), ('--commit',)]:
            for invalid in [OFFER + '3', 'abc']:
                self.archive(*flags, '--offer-id', invalid, success=False)
        self.assertEqual(self.folders(), [])

    def test_competing_urls_in_one_source_do_not_allocate(self):
        self.specs(URL + '\n' + OTHER)
        self.archive(success=False)
        self.archive('--commit', success=False)
        self.assertEqual(self.folders(), [])

    def test_skip_list_must_be_unique_disjoint_and_optional(self):
        self.archive('--commit')
        folder = self.root / '2612-BAG-001'
        binding = dict(product_id=folder.name, article_number='TEST-10', qianfan_id='a'*24,
                       sku_images={'红色':'main-001.png'},
                       sha256={name: hashlib.sha256((folder/name).read_bytes()).hexdigest()
                               for name in ('main-001.png','detail-001.png')})
        binding['1688_id'] = OFFER
        def verify(success, **changes):
            (folder/'product.json').write_text(json.dumps(dict(binding,**changes)),encoding='utf-8')
            self.call('BAG','--stage',str(folder),'--verify',folder.name,'--main','1','--details','1',success=success)
        verify(True)
        verify(True,skipped_specs=['蓝色','白色'])
        verify(False,sku_images={},skipped_specs=['蓝色'])
        for value in [None,{},['红色'],['蓝色','蓝色'],[' 蓝色'],[''],[123]]:
            verify(False,skipped_specs=value)

    def test_binding_conflicts_with_original_source(self):
        self.archive('--commit')
        folder = self.root / '2612-BAG-001'
        binding = {
            'product_id': folder.name, '1688_id': OFFER + '3', 'article_number': 'TEST-10',
            'qianfan_id': 'a' * 24, 'sku_images': {'红色': 'main-001.png'},
            'sha256': {name: hashlib.sha256((folder / name).read_bytes()).hexdigest()
                       for name in ('main-001.png', 'detail-001.png')},
        }
        (folder / 'product.json').write_text(json.dumps(binding), encoding='utf-8')
        before = snapshot(folder)
        self.call('--lookup', URL, success=False)
        self.call('--lookup', OTHER, success=False)
        self.archive('--commit', success=False)
        self.assertEqual(self.folders(), [folder])
        self.assertEqual(snapshot(folder), before)

    def test_parallel_commits_of_same_offer_create_only_one_complete_archive(self):
        # Different prefixes ensure that exclusive mkdir alone cannot pass this test.
        jobs = [('BAG', '2612'), ('ACC', '2701'), ('BAG', '2702'), ('ACC', '2703')]
        gate = Barrier(len(jobs), timeout=10)

        def commit(job):
            gate.wait()
            return self.archive('--commit', category=job[0], month=job[1])

        with ThreadPoolExecutor(max_workers=len(jobs)) as pool:
            outputs = list(pool.map(commit, jobs))
        folders = self.folders()
        self.assertEqual(len(folders), 1)
        self.assertEqual(snapshot(folders[0]), snapshot(self.stage))
        self.assertEqual(sum('复用' in output for output in outputs), len(jobs) - 1)
        for output in outputs:
            self.assertIn(str(folders[0]), output)

    def test_no_offer_preserves_legacy_preview_commit_and_verify(self):
        self.specs('仅有线下商品参数')
        self.assertIn('2612-BAG-001', self.archive())
        self.assertEqual(self.folders(), [])
        self.archive('--commit')
        self.archive('--verify', '2612-BAG-001')
        self.archive('--commit')
        self.assertEqual(self.folders(), [self.root / '2612-BAG-001', self.root / '2612-BAG-002'])
        self.assertIn('未找到', self.call('--lookup', URL))


if __name__ == '__main__':
    unittest.main()

"""Exercise skill defaults with no Safari or product access."""
import io
import json
import unittest
from contextlib import redirect_stdout, redirect_stderr
from unittest.mock import patch
from types import SimpleNamespace

import media


class Defaults(unittest.TestCase):
    def cli(self, args, reply):
        out = io.StringIO()
        with patch.object(media, 'resolve', return_value=('tool','beta1','test')), \
             patch.object(media, 'invoke', return_value=(SimpleNamespace(returncode=0),reply)) as invoke, \
             patch.object(media.sys, 'argv', ['media.py','/Tool',*args]), redirect_stdout(out):
            status = media.main()
        return invoke.call_args.args[0], status, json.loads(out.getvalue())

    def test_submit_only_requires_positive_receipt_without_archive(self):
        args = ['stock','https://detail.1688.com/offer/12345.html?skuId=3','--submit-only','--execute']
        receipt = dict(ok=True, status='submitted', action='submit-only', submitted=True,
                       offerID='12345', store='STATIQ的店', profile='second', execute=True, archiveRequested=False)
        with patch('archive.find_existing', return_value=None), patch('archive.archive_lock'), patch('collect1688.collect') as collect:
            cmd, code, data = self.cli(args, receipt.copy())
            self.assertEqual(cmd, ['tool','--cli',*args])
            self.assertEqual((code, data['ok']), (0, True))
            self.assertNotIn('materials',data)
            for changed in [dict(offerID='3'),dict(profile='first'),dict(store='other'),dict(submitted=False),
                            dict(archiveRequested=True),dict(archive='/tmp/no'),dict(status='checked'),dict(action='submit')]:
                _, code, data = self.cli(args, dict(receipt,**changed))
                self.assertEqual((code, data['status'], data['retry']), (1,'unknown',False))
            _, code, data = self.cli(args[:2]+['--submit','--execute'],dict(receipt,action='submit',archiveRequested=True))
            self.assertEqual((code, data['materialError']),(1,'无归档回执'))
            collect.assert_not_called()

    def test_preflight_rejects_contradictory_receipts(self):
        with patch('archive.find_existing', return_value=None), patch('archive.archive_lock'):
            for action in ('submit-only', 'submit', 'archive'):
                args = ['stock','https://detail.1688.com/offer/12345.html']
                if action != 'archive':
                    args.append('--' + action)
                receipt = dict(ok=True, status='checked', action=action, submitted=False, offerID='12345',
                               store='STATIQ的店', profile='second', execute=False, archiveRequested=action!='submit-only')
                self.assertEqual(self.cli(args,receipt.copy())[1], 0)
                for change in [dict(submitted=True),dict(action='wrong'),dict(archive='/tmp/no'),
                               dict(archiveRequested=action=='submit-only')]:
                    _, code, data = self.cli(args,dict(receipt,**change))
                    self.assertEqual((code,data['status'],data['retry']), (1,'unknown',False))

    def test_declaration(self):
        target = 'xiaohongshu:second'
        args = ['distribute','demo','--target','douyin:first','--target',target]
        preview = dict(ok=True,aiDeclarationTargets=[target])
        cmd, code, _ = self.cli(args,preview.copy())
        self.assertEqual((cmd.count('--declare-ai'),code),(1,0))
        for verified in (True,False):
            reply = dict(preview,results=[dict(target=target,status='READY',aiDeclarationVerified=verified)])
            _,code,data = self.cli(args+['--execute'],reply)
            self.assertEqual(data['ok'],verified)
            self.assertEqual(code,0 if verified else 1)

    def test_other_target(self):
        cmd, code, _ = self.cli(['distribute','demo','--target','douyin:first'],dict(ok=True))
        self.assertNotIn('--declare-ai',cmd)
        self.assertEqual(code,0)

    def test_skip_only_on_bind(self):
        base = ['product','bind','--id','a'*24,'--project','demo']
        mapped = base + ['--sku','红=main-001.png']
        args = mapped + ['--skip-sku','蓝','--skip-sku','白']
        self.assertEqual(self.cli(args,dict(ok=True))[0][2:], args)
        inspect = ['product','inspect','--id','a'*24,'--project','demo']
        self.assertEqual(self.cli(inspect,dict(ok=True))[0][2:],inspect)
        for invalid in [base + ['--skip-sku','蓝'], mapped + ['--skip-sku','红'],
                        args + ['--skip-sku','蓝'], mapped + ['--skip-sku',' 蓝'],
                        ['product','fill','--project','demo','--skip-sku','蓝'],
                        inspect + ['--skip-sku','蓝'], inspect + ['--wait-new']]:
            with self.subTest(args=invalid), redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                self.cli(invalid,dict(ok=True))

    def test_skip_receipt(self):
        args = ['product','fill','--project','demo','--execute']
        receipt = dict(ok=True, product=dict(names=['红','蓝','白'],disabledSpecs=['蓝'],unverifiedSpecs=['蓝'],
                                             mismatchedDimensions=[]), submitted=False,
                       abnormalSpecs=['白'],eligibleSpecs=['红'],excludedSpecs=['蓝','白'],
                       plannedEnabledSpecs=['红'],sku={'红':'main-001.png'},
                       skippedSpecs=['蓝','白'], enabledSpecs=['红'], pricesAndStockUnchanged=True,
                       status='review', reviewToken='token')
        self.assertEqual(self.cli(args,receipt.copy())[1],0)
        self.assertEqual(self.cli(args,receipt.copy())[2]['noteSpecs'],['红'])
        for changed in [dict(skippedSpecs=['蓝']),dict(skippedSpecs=['白','白','蓝']),
                        dict(skippedSpecs=['蓝','黑']),dict(skippedSpecs=None),
                        dict(enabledSpecs=['红','蓝']),dict(enabledSpecs=[],skippedSpecs=['红','蓝','白']),
                        dict(plannedEnabledSpecs=['白']),dict(sku={'蓝':'main-001.png'}),
                        dict(abnormalSpecs=['红']),dict(product=dict(receipt['product'],unverifiedSpecs=['红'])),
                        dict(pricesAndStockUnchanged=False),dict(submitted=True)]:
            _,code,out=self.cli(args,dict(receipt,noteSpecs=['白'],**changed))
            self.assertEqual(code,1)
            self.assertNotIn('noteSpecs',out)

    def test_images_only(self):
        with media.tempfile.TemporaryDirectory() as tmp:
            args=['product','images','--id','a'*24,'--project',tmp]
            receipt=dict(ok=True,id='a'*24,status='imagesChecked',submitted=False,reusedEditor=True,
                         product=dict(names=['红'],enabledSpecs=[],unverifiedSpecs=['红']),
                         selected='红',remainingSpecsMatch=True,skippedSpecs=['红'],plannedEnabledSpecs=[],
                         abnormalSpecs=[],enabledSpecs=[])
            self.assertEqual(self.cli(args,receipt.copy())[1],0)
            done=dict(receipt,status='imagesReview',pricesAndStockUnchanged=True,main=5,detail=6,description='')
            self.assertEqual(self.cli(args+['--execute'],done.copy())[1],0)
            for change in [dict(main=0),dict(description='old'),dict(enabledSpecs=['红']),dict(abnormalSpecs=['红']),
                           dict(selected='蓝'),dict(reusedEditor=False),dict(submitted=True)]:
                _,code,out=self.cli(args+['--execute'],dict(done,**change))
                self.assertEqual(code,1)
                self.assertNotIn('noteSpecs',out)
            (media.Path(tmp)/'product.json').touch()
            with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                self.cli(args,receipt)

    def test_collect_returns_manifest_skips(self):
        with media.tempfile.TemporaryDirectory() as tmp:
            for present in (False,True):
                if present:
                    (media.Path(tmp)/'manifest.json').write_text(json.dumps(dict(skipped_colors=['蓝'])))
                out = io.StringIO()
                with patch.object(media,'resolve',return_value=('tool','beta1','test')), \
                     patch.object(media.sys,'argv',['media.py','/Tool','collect']), \
                     patch('collect1688.run',return_value=tmp), redirect_stdout(out):
                    self.assertEqual(media.main(),0)
                data = json.loads(out.getvalue())
                self.assertEqual(data.get('skippedColors'), ['蓝'] if present else None)

    def test_enabled_specs(self):
        for enabled in (['blue'],['blue','red']):
            reply = dict(ok=True,product=dict(names=['blue','red'],unverifiedSpecs=[],disabledSpecs=[],
                         mismatchedDimensions=[]),submitted=False,enabledSpecs=enabled,plannedEnabledSpecs=enabled,
                         abnormalSpecs=[],eligibleSpecs=enabled,excludedSpecs=[],sku={k:'main-001.png' for k in enabled},
                         pricesAndStockUnchanged=True,status='review',reviewToken='token')
            _,code,_ = self.cli(['product','fill','--project','demo','--execute'],reply)
            self.assertEqual(code,0 if len(enabled)==2 else 1)

    def test_return_is_bound_to_one_id(self):
        oid = 'a'*24
        args = ['product','return','--id',oid,'--review-token','original']
        for actual in (oid, 'b'*24):
            cmd,code,_ = self.cli(args,dict(ok=True,status='returned',submitted=False,id=actual))
            self.assertEqual(cmd[2:],args)
            self.assertEqual(code,0 if actual==oid else 1)

    def test_no_review_token_prevents_continuation(self):
        reply = dict(ok=True,product=dict(names=['blue']),submitted=False,enabledSpecs=['blue'],
                     pricesAndStockUnchanged=True,status='review')
        _,code,_ = self.cli(['product','fill','--project','demo','--execute'],reply)
        self.assertEqual(code,1)


class Launch(unittest.TestCase):
    def setUp(self):
        tmp = media.tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = media.Path(tmp.name)
        self.app = self.root / 'Studio Test.app'
        self.exe = self.app / 'Contents/MacOS/Tool'
        self.exe.parent.mkdir(parents=True)
        self.exe.touch(mode=0o700)
        self.plist = self.app / 'Contents/Info.plist'
        self.info = dict(CFBundleIdentifier='local.studio.private.media.beta.1',
                         CFBundleExecutable='Tool', StudioPrivateTool='media', StudioCLIVersion=8,
                         StudioBetaNumber='1', CFBundleShortVersionString='0.1.26')
        self.plist.write_bytes(media.plistlib.dumps(self.info))

    def test_version_gate(self):
        self.assertEqual(media.resolve(self.exe), (self.exe, 'beta1', '0.1.26'))
        for key,value in [('StudioBetaNumber','7'),('StudioCLIVersion',7),
                          ('CFBundleShortVersionString','0.1.25'),('CFBundleIdentifier','wrong')]:
            self.plist.write_bytes(media.plistlib.dumps(dict(self.info, **{key:value})))
            with self.assertRaises(ValueError):
                media.resolve(self.exe)

    def test_matching_beta_two_identity(self):
        self.info.update(StudioBetaNumber='2', CFBundleIdentifier='local.studio.private.media.beta.2')
        self.plist.write_bytes(media.plistlib.dumps(self.info))
        self.assertEqual(media.resolve(self.exe)[1], 'beta2')
        self.info.update(CFBundleIdentifier='local.studio.private.media.beta.1')
        self.plist.write_bytes(media.plistlib.dumps(self.info))
        with self.assertRaises(ValueError):
            media.resolve(self.exe)

    def test_duplicate_offer_never_invokes_safari(self):
        folder = self.root/'2612-BAG-001'
        folder.mkdir()
        url = 'https://detail.1688.com/offer/12345.html'
        (folder/'source-specs-001.txt').write_text(url)
        out=io.StringIO()
        with patch.object(media,'ROOT',self.root), patch.object(media,'invoke') as invoke, \
             patch.object(media.sys,'argv',['media.py',str(self.exe),'stock',url+'?skuId=3','--submit','--execute']), \
             redirect_stdout(out):
            self.assertEqual(media.main(),0)
        invoke.assert_not_called()
        result = json.loads(out.getvalue())
        self.assertEqual((result['status'],result['project'],result['submitted']),('reused',str(folder),False))

        out = io.StringIO()
        with patch.object(media,'ROOT',self.root), patch.object(media,'invoke') as invoke, patch.object(
                media.sys,'argv',['media.py',str(self.exe),'stock',url,'--submit-only','--execute']), redirect_stdout(out):
            self.assertEqual(media.main(),0)
        invoke.assert_not_called()
        self.assertEqual(json.loads(out.getvalue())['status'],'reused')

    def test_only_exact_miss_waits(self):
        (self.root/'source-specs-001.txt').write_text('货号：abc')
        cmd=[str(self.exe),'--cli','product','inspect','--project',str(self.root)]
        miss=dict(ok=False,status='stopped',submitted=False,completed=[],reusedEditor=False,
                  id='',searchBy='newList',refreshed=True,resultCount=0,error='Error: 已下架商品中未找到此货号')
        def reply(data):
            return SimpleNamespace(returncode=1,stdout=json.dumps(data))
        with patch.object(media.subprocess,'run',side_effect=[reply(miss),reply(dict(miss,status='expired'))]) as run, \
             patch.object(media.time,'sleep') as sleep:
            _,out=media.invoke(cmd,self.root)
            sleep.assert_called_once_with(15)
            self.assertEqual((run.call_count,out['inspectAttempts'],out['status']),(2,2,'expired'))
        with patch.object(media.subprocess,'run',return_value=reply(miss)) as run, patch.object(media.time,'sleep') as sleep:
            _,out=media.invoke(cmd,self.root)
            self.assertEqual((run.call_count,out['inspectAttempts']),(4,4))
            self.assertEqual([c.args[0] for c in sleep.call_args_list],[15,30,60])
            self.assertEqual(run.call_args.args[0][-1], '--new-list')
        with patch.object(media.subprocess,'run',return_value=reply(dict(miss,refreshed=False))) as run:
            media.invoke(cmd,self.root)
            self.assertEqual(run.call_count,1)
        (self.root/'product.json').touch()
        with patch.object(media.subprocess,'run') as run, self.assertRaises(ValueError):
            media.invoke(cmd,self.root)
        run.assert_not_called()


class SupplyMode(unittest.TestCase):
    def test_never_submit(self):
        for flag in ['--submit','--submit-only','--supply-prices']:
            with patch.object(media,'resolve',return_value=('tool','beta3','test')),patch.object(media,'invoke') as invoke, \
                 patch.object(media.sys,'argv',['media.py','/Tool','stock','https://detail.1688.com/offer/123.html',
                                                '--supply-prices',flag,'--execute']), redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit): media.main()
                invoke.assert_not_called()

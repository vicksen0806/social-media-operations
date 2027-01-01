"""Route requests to one compatible Studio build. Never retry a side effect."""
import argparse
import json
import os
from pathlib import Path
import plistlib
import re
import subprocess
import sys
import tempfile
import time

HOME = Path.home()
ROOT = HOME / 'Documents/Project/ecommerce-assets'


def resolve(tool):
    """Dispatch back to the calling bundle only. No cross-version retries."""
    exe = Path(tool)
    if not exe.is_absolute() or exe.parts[-3:] != ('Contents', 'MacOS', 'Tool'):
        raise ValueError('需要应用内 Tool 的绝对路径')
    app = exe.parents[2]
    info = plistlib.loads((app / 'Contents/Info.plist').read_bytes())
    number = info.get('StudioBetaNumber')
    trial = number is not None
    if trial and (not isinstance(number, str) or not re.fullmatch(r'[1-9][0-9]*', number)):
        raise ValueError('试用版编号异常')
    version = info.get('CFBundleShortVersionString', '')
    if (app.is_symlink() or exe.is_symlink() or not exe.is_file() or not os.access(exe, os.X_OK)
            or info.get('CFBundleExecutable') != 'Tool'
            or info.get('StudioPrivateTool') != 'media'
            or info.get('CFBundleIdentifier') != 'local.studio.private.media' + ('.beta.' + number if trial else '')
            or not isinstance(info.get('StudioCLIVersion'), int) or info['StudioCLIVersion'] < 8
            or not isinstance(version, str) or not re.fullmatch(r'\d+(?:\.\d+)+', version)
            or tuple(map(int, version.split('.'))) < (0, 1, 26)):
        raise ValueError('应用身份、版本或入口异常，停止调用')
    return exe, 'beta' + number if trial else 'release', version


def invoke(cmd, pending_project=None):
    # Only an unbound new product's exact article miss is safe to poll.
    delays = (15, 30, 60) if pending_project else ()
    if pending_project:
        if cmd[1:5] != ['--cli', 'product', 'inspect', '--project'] or len(cmd) != 6 or cmd[5] != str(pending_project):
            raise ValueError('等待仅适用于未绑定新品的精确查询')
        cmd = [*cmd, '--new-list']
        root = Path(pending_project)
        specs = root / 'source-specs-001.txt'
        original = specs.read_bytes()
    for attempt in range(len(delays) + 1):
        if pending_project and (os.path.lexists(root / 'product.json') or specs.read_bytes() != original):
            raise ValueError('已有绑定或来源发生变化，停止等待')
        run = subprocess.run(cmd, stdout=subprocess.PIPE, text=True)
        data = json.loads(run.stdout)
        if not isinstance(data, dict) or not isinstance(data.get('ok'), bool):
            raise ValueError('工具回执无效，请保留现场，不自动重试')
        if pending_project:
            data['inspectAttempts'] = attempt + 1
        if not (attempt < len(delays) and run.returncode == 1
                and data.get('ok') is False and data.get('status') == 'stopped'
                and data.get('submitted') is False and data.get('completed') == []
                and data.get('reusedEditor') is False and data.get('id') == ''
                and data.get('refreshed') is True and data.get('searchBy') == 'newList' and data.get('resultCount') == 0
                and data.get('error') == 'Error: 已下架商品中未找到此货号'):
            return run, data
        print(f'新品暂未查到，{delays[attempt]} 秒后刷新已下架列表并核对两种货号', file=sys.stderr, flush=True)
        time.sleep(delays[attempt])


def add_materials(data, directory):
    data['materials'] = str(directory)
    manifest = Path(directory) / 'manifest.json'
    if manifest.is_file():
        details = json.loads(manifest.read_text(encoding='utf-8'))
        if details.get('skuRows'):
            rows = details['skuRows']
            data.update(skuTable=str(Path(directory) / 'sku.tsv'), skuCount=len(rows),
                        skuWithIds=sum(bool(r.get('skuId')) for r in rows),
                        skuWithSupplyPrices=sum(bool(r.get('supplyPrice')) for r in rows),
                        supplyWarning=details.get('supplyWarning'),
                        skuWithImages=sum(bool(r['images']) for r in rows),
                        skuWithPrices=sum(r['displayPrice'] is not None for r in rows),
                        skuWithStock=sum(r['displayStock'] is not None for r in rows),
                        skuWithWeight=sum(r['weightGrams'] is not None for r in rows),
                        consignSummary=details['consignSummary'], supplyReviewRequired=True)
        elif details.get('supplyWarning'):
            data.update(supplyWarning=details['supplyWarning'], supplyReviewRequired=True)
        if 'skipped_colors' in details:
            data['skippedColors'] = details['skipped_colors']
        if 'abnormal_colors' in details:
            data['abnormalColors'] = details['abnormal_colors']


def main():
    if len(sys.argv) < 2:
        raise ValueError('请从应用 launch 入口调用')
    exe, channel, version = resolve(sys.argv[1])
    meta = dict(channel=channel, version=version, executable=str(exe))
    if sys.argv[2:3] == ['listing-images']:
        import listing_images
        result = listing_images.run(sys.argv[3:])
        print(json.dumps(dict(result, **meta), ensure_ascii=False))
        return 0 if result['ok'] else 3
    if sys.argv[2:3] == ['check-supply']:
        import check_supply
        result = check_supply.run(sys.argv[3:])
        print(json.dumps(dict(result, **meta), ensure_ascii=False))
        return 0 if result['ok'] else 3
    if sys.argv[2:3] == ['verify-note']:
        import verify_note
        result = verify_note.run(sys.argv[3:])
        print(json.dumps(dict(result, **meta), ensure_ascii=False))
        return 0 if result.get('ok') else 1
    if sys.argv[2:3] == ['archive']:
        import archive
        archive.run(sys.argv[3:])
        return 0
    if sys.argv[2:3] == ['collect']:
        import collect1688
        directory = collect1688.run(sys.argv[3:])
        if directory is not None:
            result = dict(meta, ok=True)
            add_materials(result, directory)
            print(json.dumps(result, ensure_ascii=False))
        return 0
    parser = argparse.ArgumentParser(prog='media launch', allow_abbrev=False,
        description='归档与离线采集参数详见 archive --help、collect --help、listing-images --help、check-supply --help')
    parser.add_argument('command', choices=['stock', 'distribute', 'product', 'info'])
    parser.add_argument('source', nargs='?')
    parser.add_argument('--wait-new', action='store_true')
    parser.add_argument('--execute', action='store_true')
    parser.add_argument('--replace', action='store_true')
    parser.add_argument('--submit', action='store_true')
    parser.add_argument('--submit-only', action='store_true')
    parser.add_argument('--supply-prices', action='store_true')
    parser.add_argument('--target', action='append', default=[])
    parser.add_argument('--id')
    parser.add_argument('--article')
    parser.add_argument('--project')
    parser.add_argument('--sku', action='append', default=[])
    parser.add_argument('--skip-sku', action='append', default=[])
    parser.add_argument('--review-token')
    args = parser.parse_args(sys.argv[2:])
    if args.supply_prices and (args.command!='stock' or args.submit or args.submit_only or sys.argv.count('--supply-prices')!=1):
        parser.error('--supply-prices 只用于单次保存，禁止提交')
    if args.submit_only and (args.command != 'stock' or args.submit):
        parser.error('--submit-only 仅限 stock，不能与 --submit 同用')
    if args.review_token is not None and (args.command, args.source) != ('product', 'return'):
        parser.error('--review-token 仅用于返回原千帆编辑页')
    if args.wait_new and not (args.command == 'product' and args.source == 'inspect' and args.project):
        parser.error('--wait-new 仅限新品 product inspect --project')
    for flag in ('--id', '--article', '--project', '--replace', '--execute', '--submit', '--submit-only', '--wait-new', '--review-token'):
        if sum(arg.split('=', 1)[0] == flag for arg in sys.argv[2:]) > 1:
            parser.error('不允许重复指定 ' + flag)
    if args.article is not None and (args.command != 'product' or args.source != 'inspect'):
        parser.error('--article 仅限 product inspect 使用')
    if args.skip_sku and (args.command, args.source) != ('product', 'bind'):
        parser.error('--skip-sku 仅限 product bind，填充时自动沿用已绑定的跳过名单')
    if args.replace and (args.command != 'product' or args.source != 'bind'):
        parser.error('--replace 仅限 product bind 更新同一千帆 ID 的绑定')
    if args.command != 'product' and (args.id is not None or args.project is not None or args.sku):
        parser.error('商品编辑参数只适用于 product')
    if args.command == 'info':
        if len(sys.argv) != 3:
            parser.error('info 不接受额外参数')
        print(json.dumps(dict(meta, ok=True, stockSubmitOnly=True, supplyPrices=True, skipMissingSku=True, verifySkuID=True,
                              isolateAbnormalSpecs=True, pendingNote=True, productImagesOnly=True, listingImages=1)))
        return 0
    if not args.source or args.source.startswith('--'):
        parser.error('缺少链接、项目路径或商品操作')
    cmd = [str(exe), '--cli', args.command, args.source]
    if args.command == 'product':
        if args.submit or args.target or args.source not in ('inspect', 'bind', 'fill', 'return', 'images'):
            parser.error('商品仅可 inspect、bind、fill、images 或 return，不支持提交及内容分发')
        if args.id is not None:
            if not re.fullmatch(r'[A-Fa-f0-9]{24}', args.id):
                parser.error('请使用千帆商品 ID')
            args.id = args.id.lower()
            cmd.extend(['--id', args.id])
        if args.source == 'return':
            if not args.id or not args.review_token or args.project is not None or args.sku or args.execute:
                parser.error('return 仅接受 --id 和 --review-token')
            cmd.extend(['--review-token', args.review_token])
        elif args.source == 'images':
            if (not args.id or not args.project or not Path(args.project).is_absolute() or args.sku
                    or os.path.lexists(Path(args.project)/'product.json')):
                parser.error('仅填商品图须指定千帆 ID 和未绑定项目，不接受规格操作')
            cmd.extend(['--project',args.project])
        elif args.source == 'inspect':
            if args.execute or args.sku:
                parser.error('inspect 仅读取商品，不支持 --execute 或 --sku')
            if args.article is not None and (args.id is not None or args.project is not None):
                parser.error('inspect 的 --article 不可和 --id 或 --project 同用')
            if args.wait_new and args.id:
                parser.error('inspect 已指定 --id，不能再使用 --wait-new')
            for flag, value in (('--article', args.article), ('--project', args.project)):
                if value is not None:
                    if not value.strip() or value.startswith('--') or any(c in value for c in '\r\n\x00'):
                        parser.error(flag + ' 参数无效')
                    cmd.extend([flag, value])
        else:
            if not args.project or args.project.startswith('--'):
                parser.error('bind 和 fill 需指定 --project')
            if args.source == 'bind' and (args.execute or not args.id or not args.sku):
                parser.error('bind 需指定 --id 和至少一个 --sku，只读网页，不接受 --execute')
            if bool(args.id) != bool(args.sku):
                parser.error('fill 默认使用 product.json，手动指定时 --id 和 --sku 须同时提供')
            cmd.extend(['--project', args.project])
            names = set()
            for pair in args.sku:
                name, _, image = pair.partition('=')
                if (not name.strip() or name != name.strip() or name.startswith('--') or name in names
                        or not re.fullmatch(r'main-(?!000)[0-9]{3}\.png', image)):
                    parser.error('规格必须唯一，格式为 规格名=main-001.png')
                names.add(name)
                cmd.extend(['--sku', pair])
            for name in args.skip_sku:
                if (not name or name != name.strip() or name.startswith('--') or not name.isprintable()
                        or name in names):
                    parser.error('跳过的规格须名称有效、唯一且未绑定规格图')
                names.add(name)
                cmd.extend(['--skip-sku', name])
            if args.replace:
                cmd.append('--replace')
    elif args.command == 'stock':
        from collect1688 import collect, offer
        if not re.fullmatch(r'https://detail\.1688\.com/offer/[1-9][0-9]{0,19}\.html(?:[?#].*)?', args.source):
            parser.error('请输入完整的 1688 HTTPS 商品详情链接')
        oid = offer(args.source)
        if args.supply_prices: cmd.append('--supply-prices')
        if args.target:
            parser.error('铺货仅支持固定店铺')
        if args.submit or args.submit_only:
            from archive import archive_lock, find_existing
            from contextlib import redirect_stdout
            with archive_lock(ROOT, False), redirect_stdout(sys.stderr):
                project = find_existing(ROOT, oid)
            if project:
                print(json.dumps(dict(meta, ok=True, status='reused', submitted=False,
                                      offerID=oid, project=str(project)), ensure_ascii=False))
                return 0
            cmd.append('--submit-only' if args.submit_only else '--submit')
    else:
        if args.submit or not args.target:
            parser.error('分发需指定 --target，不可加 --submit')
        if any(t.startswith('xiaohongshu:') for t in args.target):
            cmd.append('--declare-ai')
        for target in args.target:
            cmd.extend(['--target', target])
    if args.execute:
        cmd.append('--execute')
    run, data = invoke(cmd, args.project if args.wait_new else None)
    data.update(meta)
    data.pop('noteSpecs', None)
    if data.get('ok') and args.command == 'product' and args.source == 'images':
        product = data.get('product')
        product = product if isinstance(product, dict) else {}
        selected = data.get('selected')
        if (data.get('status') != ('imagesReview' if args.execute else 'imagesChecked')
                or data.get('submitted') is not False or data.get('id') != args.id
                or data.get('reusedEditor') is not True or data.get('enabledSpecs') != []
                or not selected or data.get('remainingSpecsMatch') is not True
                or product.get('enabledSpecs') != [] or data.get('plannedEnabledSpecs') != []
                or not isinstance(product.get('names'), list) or product['names'] != data.get('skippedSpecs')
                or selected not in product['names'] or not isinstance(product.get('unverifiedSpecs'), list)
                or selected not in product['unverifiedSpecs'] or not isinstance(data.get('abnormalSpecs'), list)
                or selected in data['abnormalSpecs']
                or (args.execute and (data.get('pricesAndStockUnchanged') is not True
                    or data.get('description') != '' or any(type(data.get(k)) is not int or data[k] < 1
                                                            for k in ('main', 'detail'))))):
            data.update(ok=False, status='stopped', error='商品图回执异常，请保留原页')
    if data.get('ok') and args.command == 'product' and args.source == 'return':
        if data.get('id') != args.id or data.get('status') != 'returned' or data.get('submitted') is not False:
            data.update(ok=False, status='stopped', error='未核实原千帆待审页')
    if data.get('ok') and args.command == 'stock':
        expected = ('submitted' if (args.submit or args.submit_only) else 'archived') if args.execute else 'checked'
        action = 'submit-only' if args.submit_only else ('submit' if args.submit else 'archive')
        wrong_mode = (data.get('action') != action or data.get('archiveRequested') is not (not args.submit_only)
                      or (args.supply_prices and data.get('supplyRequested') is not True)
                      or data.get('submitted') is not (args.execute and action != 'archive')
                      or ((args.submit_only or not args.execute) and ('archive' in data or 'materials' in data)))
        if (wrong_mode or data.get('status') != expected or data.get('offerID') != oid or data.get('store') != 'STATIQ的店'
                or data.get('profile') != 'second' or data.get('execute') is not args.execute):
            data.update(ok=False, status='unknown', retry=False, error='铺货回执异常，请勿重试')
    if data.get('ok') and args.command == 'distribute':
        requested = [t for t in args.target if t.startswith('xiaohongshu:')]
        confirmed = [r.get('target') for r in data.get('results', [])
                     if r.get('aiDeclarationVerified') is True and r.get('status') == 'READY']
        if requested and (data.get('aiDeclarationTargets') != requested or (args.execute and confirmed != requested)):
            data.update(ok=False, status='review', error='小红书 AI 声明未核实，请保留原稿，不自动重填')
    if data.get('ok') and args.command == 'product' and args.source == 'fill' and args.execute:
        product = data.get('product')
        product = product if isinstance(product, dict) else {}
        specs = product.get('names', [])
        skipped = data.get('skippedSpecs', [])
        exclusions = [product.get(k) for k in ('disabledSpecs','unverifiedSpecs','mismatchedDimensions')]
        exclusions.extend([data.get('abnormalSpecs'),data.get('excludedSpecs')])
        if (not isinstance(specs, list) or not isinstance(skipped, list)
                or not all(isinstance(name, str) and name for name in specs + skipped)
                or len(set(specs)) != len(specs) or len(set(skipped)) != len(skipped)
                or not set(skipped) < set(specs)
                or data.get('enabledSpecs') != [name for name in specs if name not in skipped]
                or data.get('plannedEnabledSpecs') != data['enabledSpecs']
                or not isinstance(data.get('sku'), dict) or set(data['sku']) != set(data['enabledSpecs'])
                or not isinstance(data.get('eligibleSpecs'), list)
                or any(n not in data['eligibleSpecs'] for n in data['enabledSpecs'])
                or any(not isinstance(group,list) or any(n not in skipped for n in group) for group in exclusions)
                or not data.get('reviewToken') or data.get('submitted') is not False
                or data.get('status') != 'review' or data.get('pricesAndStockUnchanged') is not True):
            data.update(ok=False, status='stopped', error='未确认有图规格开启、跳过规格关闭且商品未提交')
        elif run.returncode == 0:
            data['noteSpecs'] = list(data['enabledSpecs'])
    if args.command == 'stock' and args.execute and not args.submit_only and data.get('archive'):
        source = Path(data['archive'])
        try:
            if (data.get('offerID') != oid or source.parent != HOME / 'Downloads'
                    or not re.fullmatch('1688-' + oid + r'-[A-Fa-f0-9]{8}\.webarchive', source.name)
                    or source.is_symlink() or not source.is_file()):
                raise ValueError('本次归档路径或编号异常')
            from contextlib import redirect_stdout
            with redirect_stdout(sys.stderr):
                add_materials(data, collect(args.source, tempfile.gettempdir(), source, originals=source.parent))
        except (OSError, ValueError, RecursionError, plistlib.InvalidFileException) as error:
            data.update(ok=False, materialError=str(error))
    elif args.command == 'stock' and args.execute and not args.submit_only and data.get('ok'):
        data.update(ok=False, materialError='无归档回执')
    print(json.dumps(data, ensure_ascii=False))
    return run.returncode or (0 if data.get('ok') else 1)


if __name__ == '__main__':
    os.umask(0o077)
    try:
        sys.exit(main())
    except (ValueError, OSError, KeyError, ImportError, RecursionError, plistlib.InvalidFileException) as error:
        print(json.dumps(dict(ok=False, error=str(error), retry=False), ensure_ascii=False))
        sys.exit(1)

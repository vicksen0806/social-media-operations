"""Preview, create or verify one STATIQ launch. Python 3.9+, standard library."""
import argparse
import fcntl
import os
import tempfile
from contextlib import contextmanager
from datetime import datetime
import hashlib
import json
from pathlib import Path
import re
import shutil
from zoneinfo import ZoneInfo

def require(ok, why):
    if not ok:
        raise SystemExit(why)

def digest(path):
    return hashlib.sha256(path.read_bytes()).digest()

def extension(path):
    with path.open('rb') as stream:
        h = stream.read(64)
    choices = ()
    for signature, formats in [(b'\xff\xd8\xff',('jpg','jpeg','jfif')), (b'\x89PNG\r\n\x1a\n',('png',)),
            (b'GIF87a',('gif',)),(b'GIF89a',('gif',)),(b'BM',('bmp',)),
            (b'II*\0',('tif','tiff')),(b'MM\0*',('tif','tiff'))]:
        if h.startswith(signature):
            choices = formats
            break
    if h[:4]==b'RIFF' and h[8:12]==b'WEBP':
        choices=('webp',)
    if h[4:8]==b'ftyp':
        if h[8:12] in (b'avif', b'avis'):
            choices=('avif',)
        elif h[8:12] in (b'heic',b'heix',b'hevc',b'hevx',b'mif1',b'msf1'):
            choices=('heif','heic') if h[8:12] in (b'mif1',b'msf1') else ('heic','heif')
    require(choices, '未识别图片格式 '+path.name)
    suffix=path.suffix[1:].lower()
    return suffix if suffix in choices else choices[0]

def add_source(stage, role, src):
    require(role in ('product','model','specs') and src.is_file(), '请检查来源')
    ext=extension(src)
    stage.mkdir(parents=True,exist_ok=True)
    prefix='source-'+role+'-'
    ids=[int(f.stem[-3:]) for f in stage.glob(prefix+'[0-9][0-9][0-9].*')]
    n=max(ids,default=0)+1
    require(n<=999,'编号用尽')
    dest=stage/f'{prefix}{n:03d}.{ext}'
    with src.open('rb') as inp, dest.open('xb') as out:
        shutil.copyfileobj(inp,out)
    require(digest(src)==digest(dest),'复制不一致')
    print(dest)

def read_binding(folder):
    def unique(pairs):
        obj = dict(pairs)
        require(len(obj) == len(pairs), 'product.json 有重复字段或规格')
        return obj

    require((folder/'product.json').stat().st_size < 1_000_000, 'product.json 过大')
    try:
        data = json.loads((folder/'product.json').read_text(encoding='utf-8-sig'),
                          object_pairs_hook=unique)
    except (ValueError, RecursionError):
        raise SystemExit('product.json 格式无效')
    require(isinstance(data, dict), 'product.json 必须为对象')
    return data

def check_binding(folder, images):
    data = read_binding(folder)
    fields = {'product_id', '1688_id', 'qianfan_id', 'article_number'}
    if 'supplier_article' in data:
        fields.add('supplier_article')
    require(isinstance(data, dict) and set(data) - {'skipped_specs'} == fields | {'sku_images', 'sha256'},
            'product.json 字段不完整或有多余字段')
    require(all(isinstance(data[k], str) and data[k] and data[k].strip() == data[k] for k in fields),
            '商品标识和货号必须为非空字符串')
    require(data['product_id'] == folder.name and re.fullmatch('[0-9a-f]{24}', data['qianfan_id'])
            and re.fullmatch('[1-9][0-9]{0,19}', data['1688_id']), '商品编号或平台 ID 错误')
    source = folder/'source-specs-001.txt'
    require(source.is_file(), '绑定缺少 source-specs-001.txt')
    text = source.read_text(encoding='utf-8-sig')
    links = [line.strip() for line in text.splitlines() if '1688.com/offer/' in line]
    require(links == [f"https://detail.1688.com/offer/{data['1688_id']}.html"], '绑定与来源链接不符')
    if 'supplier_article' in data:
        require(data['article_number'] == 'A#' + data['1688_id']
                and data['supplier_article'] != data['article_number'], '双货号与来源商品不符')
    codes = re.findall(r'(?m)^[ \t]*货号[ \t]*[:：][ \t]*([^\r\n]+)', text)
    require({c.strip() for c in codes} == {data.get('supplier_article', data['article_number'])},
            '绑定与来源链接或货号不符')
    sku = data['sku_images']
    require(isinstance(sku, dict) and sku and all(
        name and name.strip() == name and isinstance(file, str)
        and file.startswith('main-') and file in images for name, file in sku.items()),
        '规格须映射到本商品已有主图')
    skipped = data.get('skipped_specs', [])
    require(isinstance(skipped, list) and all(
        isinstance(name, str) and name and name.strip() == name and name.isprintable()
        for name in skipped) and len(set(skipped)) == len(skipped) and set(skipped).isdisjoint(sku),
        '跳过的规格须名称有效、唯一且未绑定规格图')
    require(data['sha256'] == {name: value.hex() for name, value in images.items()},
            'product.json 与当前主图、详情图的文件名或 SHA-256 不符')

def check(stage, main, details, legacy=False, verify_binding=False, pending_note=False):
    files = {f.name:f for f in stage.iterdir() if f.name!='.DS_Store'}
    require(all(not f.is_symlink() and f.is_file() and f.stat().st_size for f in files.values()), '禁止子目录、空文件或链接')
    used=set()
    if pending_note:
        require('note.txt' not in files and 'source-specs-001.txt' in files and offer_id(stage),
                '待写稿只限有 1688 来源且尚无笔记的商品')
    else:
        require('note.txt' in files, '缺 note.txt')
        lines=[s.strip() for s in files['note.txt'].read_text(encoding='utf-8-sig').splitlines() if s.strip()]
        require(len(lines)>=4 and lines[0]=='标题' and lines[2]=='正文','缺标题或正文')
        used.add('note.txt')
    images={}
    seen=set()
    for group,count in [('main',main),('detail',details)]:
        require(1<=count<=999,'数量错误')
        for i in range(1,count+1):
            name=f'{group}-{i:03d}.png'
            require(name in files and extension(files[name])=='png','缺图或格式错误 '+name)
            key=digest(files[name])
            images[name]=key
            require(key not in seen, '重复成图 '+name)
            seen.add(key)
            used.add(name)
    for role in ('product','model','specs'):
        prefix='source-'+role+'-'
        group=sorted(name for name in files if name.startswith(prefix))
        require(group,'缺少 '+role)
        for i,name in enumerate(group,1):
            f=files[name]
            if f.suffix=='.txt':
                data=f.read_text(encoding='utf-8-sig').strip()
                require(data and (role=='specs' or (legacy and 'https://' in data)), '来源应为图片 '+name)
                ext='txt'
            else:
                ext=extension(f)
            require(name==f'{prefix}{i:03d}.{ext}', '来源编号或格式不符 '+name)
            used.add(name)
    if verify_binding and 'product.json' in files:
        check_binding(stage, images)
        files.pop('product.json')
    require(used==set(files), '未识别文件 '+str(set(files)-used))
    return {name:images[name] if name in images else digest(f) for name,f in files.items()}

OFFER_URL = re.compile(
    r'https?://(?:detail|m)\.1688\.com/offer/([1-9][0-9]{0,19})\.html(?=$|[/?#\s)\]，。；）])', re.I)

def offer_id(folder):
    ids = set()
    binding = folder/'product.json'
    require(not binding.is_symlink(), f'绑定文件不能是链接：{folder}')
    if binding.exists():
        require(binding.is_file(), f'绑定文件异常：{folder}')
        value = read_binding(folder).get('1688_id')
        require(isinstance(value, str) and re.fullmatch('[1-9][0-9]{0,19}', value),
                f'1688_id 无效：{folder}')
        ids.add(value)
    for spec in folder.glob('source-specs-*.txt'):
        require(not spec.is_symlink() and spec.is_file(), f'来源文件异常：{spec}')
        text = spec.read_text(encoding='utf-8-sig')
        ids.update(OFFER_URL.findall(text))
        if re.search(r'(?:detail|m)\.1688\.com/offer/', text, re.I):
            require(OFFER_URL.search(text), f'无法识别 1688 详情链接：{spec}')
    require(len(ids) <= 1, f'同一目录包含冲突的 1688 商品 ID：{folder}')
    return next(iter(ids), None)

@contextmanager
def archive_lock(root, write):
    # Lock the shared directory inode, including lookup and number allocation.
    fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX if write else fcntl.LOCK_SH)
        yield
    finally:
        os.close(fd)

def find_existing(root, oid):
    matches = []
    for folder in root.iterdir():
        if not folder.is_dir() or folder.name.startswith('.') or folder.name == 'shared-assets':
            continue
        if not (folder/'product.json').exists() and not any(folder.glob('source-specs-*.txt')):
            continue
        require(not folder.is_symlink(), f'商品目录不能是链接：{folder}')
        if offer_id(folder) == oid:
            matches.append(folder)
    require(len(matches) <= 1, f'1688 商品 {oid} 已有多个档案，请核对：' + '、'.join(map(str,sorted(matches))))
    if matches:
        print('复用', matches[0], flush=True)
        return matches[0]
    return None

def run(argv=None):
    p = argparse.ArgumentParser(prog='media launch archive', allow_abbrev=False, description=__doc__)
    p.add_argument('category', nargs='?')
    p.add_argument('--stage', type=Path)
    p.add_argument('--offer-id', help='核对暂存来源中的 1688 商品 ID')
    p.add_argument('--root', type=Path, default=Path.home()/'Documents/Project/ecommerce-assets')
    p.add_argument('--month', default=datetime.now(ZoneInfo('Asia/Shanghai')).strftime('%y%m'))
    p.add_argument('--main', type=int, default=5)
    p.add_argument('--details', type=int, default=6)
    modes = p.add_mutually_exclusive_group()
    modes.add_argument('--lookup', help='按 1688 详情链接或商品 ID 查找已有档案')
    modes.add_argument('--commit', action='store_true')
    modes.add_argument('--verify')
    modes.add_argument('--source',nargs=2,metavar=('ROLE','FILE'))
    p.add_argument('--legacy-links',action='store_true')
    p.add_argument('--pending-note',action='store_true',help='先核对商品素材，千帆录入后再撰写并完整核验笔记')
    a = p.parse_args(argv)
    require(not a.pending_note or (not a.legacy_links and a.lookup is None and not a.source),
            '待写稿只可用于商品预览、归档和核验')
    require(not a.legacy_links or a.verify, '仅核验旧档可用来源链接')
    if a.lookup is None:
        require(a.category and a.stage, '缺少品类或 --stage')
        if a.source:
            return add_source(a.stage.expanduser(),a.source[0],Path(a.source[1]).expanduser())
        require(re.fullmatch('[A-Z]+', a.category) and re.fullmatch('[0-9]{2}(0[1-9]|1[0-2])', a.month), '品类或月份错误')
    root = a.root.expanduser().resolve()
    require(root.is_dir(), '请核对归档根目录')
    with archive_lock(root, a.commit):
        if a.lookup is not None:
            value = a.lookup.strip()
            match = OFFER_URL.match(value)
            oid = match[1] if match else value
            require(re.fullmatch('[1-9][0-9]{0,19}', oid), '请输入有效的 1688 详情链接或商品 ID')
            if not find_existing(root, oid):
                print('未找到', oid)
            return
        stage = a.stage.expanduser().resolve()
        require(stage.is_dir(), '请核对暂存目录')
        oid = offer_id(stage)
        if a.offer_id is not None:
            require(oid and oid == a.offer_id, '暂存来源与指定的 1688 商品 ID 不一致或缺少链接')
        if oid and not a.verify and find_existing(root, oid):
            return
        files = check(stage, a.main, a.details, a.legacy_links, verify_binding=bool(a.verify), pending_note=a.pending_note)
        if a.verify:
            require(re.fullmatch(r'[0-9]{2}(?:0[1-9]|1[0-2])-'+a.category+r'-(?!000)[0-9]{3}', a.verify), '编号错误')
            target = root / a.verify
        else:
            prefix = f'{a.month}-{a.category}-'
            last = max((int(f.name[-3:]) for f in root.iterdir() if re.fullmatch(prefix+'[0-9]{3}', f.name, re.I)), default=0)
            require(last < 999, '本月该品类编号已用尽')
            target = root / f'{prefix}{last+1:03d}'
            print('目标', target, flush=True)
            if not a.commit:
                return
            # Only expose a complete, verified folder. Never copy over an old archive.
            with tempfile.TemporaryDirectory(prefix='statiq-archive-') as tmp:
                pending = Path(tmp)/target.name
                pending.mkdir()
                for rel in files:
                    shutil.copyfile(stage/rel, pending/rel)
                require(offer_id(pending) == oid and files == check(pending,a.main,a.details,pending_note=a.pending_note),
                        '暂存内容发生变化，未归档')
                require(not target.exists() and not target.is_symlink(), '目标已被占用，请重新预览')
                pending.rename(target)
        require(target.is_dir() and not target.is_symlink(), '目标无效')
        require(files == check(target, a.main, a.details, a.legacy_links, verify_binding=True,pending_note=a.pending_note), '文件校验失败')
        if a.pending_note: print('商品素材已核对，待写稿，尚不可分发')
        if (target/'product.json').is_file():
            print('已单独核对 product.json、来源、规格映射和全部成图摘要')
        print('已核对', len(files), '个文件', target)

if __name__ == '__main__':
    try:
        run()
    except (OSError, UnicodeError) as exc:
        raise SystemExit(f'归档操作失败：{exc}')

"""Offline review and version check for a portrait product gallery. Python 3.9+."""
import argparse
import csv
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

from listing_proof import render

SLOTS = [f'{kind}-{n:02}' for kind, count in [('main', 5), ('detail', 6)]
         for n in range(1, count + 1)]
NAME = re.compile(r'(main|detail|sku)-([0-9]+)\.(jpg|jpeg|png)', re.I)


def require(ok, message):
    if not ok:
        raise ValueError(message)


def table(path, required):
    with path.open(encoding='utf-8-sig', newline='') as stream:
        reader = csv.DictReader(stream, delimiter='\t', strict=True)
        fields = reader.fieldnames or []
        require(required <= set(fields) and len(set(fields)) == len(fields) and '' not in fields,
                f'{path.name} 缺少必要列或表头重复')
        for n, row in enumerate(reader, 2):
            require(None not in row and None not in row.values(), f'{path.name} 第 {n} 行列数异常')
            yield row


def selected(path, offer):
    require(re.fullmatch('[0-9]+', offer), '请指定完整商品 ID')
    seen, active = set(), {}
    for row in table(path, {'商品ID', 'SKU ID', '规格', '报价状态', '目标库存'}):
        key = row['SKU ID']
        require(row['商品ID'] == offer, '商品 ID 与本款不符')
        require(re.fullmatch('[0-9]+', key) and key not in seen, f'SKU ID 无效或重复 {key}')
        seen.add(key)
        if row['报价状态'] == '停用':
            continue
        require(row['报价状态'] == '试算' and int(row['目标库存']) > 0 and row['规格'].strip(),
                f'{key} 规格、报价或库存待核')
        active[key] = row
    require(active, '没有可用规格')
    return active


def inventory(folder):
    images = folder / 'images'
    require(images.is_dir() and not images.is_symlink(), '版本目录中缺少独立的 images 文件夹')
    files = {}
    for path in images.iterdir():
        if path.name == '.DS_Store':
            continue
        require(NAME.fullmatch(path.name) and not path.is_symlink() and path.is_file(),
                f'请检查额外文件或链接 {path.name}')
        files['images/' + path.name] = path
    manifest = folder / 'manifest.tsv'
    records = {}
    if manifest.exists() or manifest.is_symlink():
        require(not manifest.is_symlink() and manifest.is_file(), '清单必须为本地普通文件')
        for row in table(manifest, {'终稿', 'SKU ID', 'SHA256'}):
            name = row['终稿']
            require(name in files and name not in records, f'清单文件缺失或重复 {name}')
            require(re.fullmatch('[0-9a-fA-F]{64}', row['SHA256']), f'{name} 缺少有效 SHA256')
            records[name] = row
        require(files.keys() == records.keys(), '清单未覆盖 ' + ', '.join(sorted(files.keys() - records.keys())))
    return files, records


def properties(paths):
    # Read properties in batches. Match by file name, never by sips result position.
    result = {}
    for offset in range(0, len(paths), 100):
        batch = paths[offset:offset + 100]
        proc = subprocess.run(['/usr/bin/sips', '-g', 'pixelWidth', '-g', 'pixelHeight',
                               '-g', 'format', '-g', 'orientation', *[p.name for p in batch]],
                              cwd=batch[0].parent, capture_output=True, text=True, timeout=30,
                              env=dict(os.environ, LC_ALL='C'))
        require(proc.returncode == 0, '图片读取失败，请检查格式或损坏文件')
        current = None
        for line in proc.stdout.splitlines():
            if line.startswith('/'):
                current = Path(line).name
                result[current] = {}
            elif current and ':' in line:
                key, value = line.strip().split(':', 1)
                result[current][key] = value.strip()
    return result


def inspect(args):
    listing = args.table.resolve(strict=True)
    folder = args.folder.resolve(strict=True)
    active = selected(listing, args.offer)
    files, records = inventory(folder)
    slots, skus, hashes = {}, {}, {}
    errors, warnings = [], []
    for name, path in sorted(files.items()):
        record = records.get(name, {})
        kind, number, ext = NAME.fullmatch(path.name).groups()
        kind = kind.lower()
        key = record.get('SKU ID', number if kind == 'sku' else '')
        label = record.get('用途或规格', '')
        if kind == 'sku':
            require(key in active and key not in skus, f'{name} 规格未启用、缺失或重复 {key}')
            require(number not in active or number == key, f'{name} 文件名与清单 SKU 冲突')
            row = active[key]
            label = ' · '.join(filter(None, [row.get('颜色'), row['规格'], row.get('单位')]))
            binding = row.get('终稿规格图', '').strip()
            if args.final:
                require(binding, f'{key} 尚未记录终稿规格图')
                require((listing.parent / binding).resolve() == path, f'{key} 终稿规格图与清单不一致')
            target, slot = skus, key
        else:
            slot = path.stem.lower()
            require(slot in SLOTS and slot not in slots and not key, f'图序或 SKU 标注异常 {name}')
            target = slots
        size = path.stat().st_size
        require(0 < size <= 2 * 1024 * 1024, f'{name} 空文件或超过 2 MB')
        data = path.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        if record and record['SHA256'].lower() != digest:
            errors.append(f'{name} 与清单版本不符')
        if digest in hashes:
            warnings.append(f'{name} 与 {hashes[digest]} 内容相同，请复核')
        hashes[digest] = name
        is_png = ext.lower() == 'png'
        if not data.endswith(b'IEND\xaeB\x60\x82' if is_png else b'\xff\xd9'):
            errors.append(f'{name} 文件不完整或格式不符')
        target[slot] = dict(kind=kind, path=str(path), sku=key, label=label, sha256=digest)
    missing = [k for k in SLOTS if k not in slots] + [k for k in active if k not in skus]
    require(not missing, '缺图 ' + ', '.join(missing))
    dimensions = properties(list(files.values()))
    for path in files.values():
        meta = dimensions.get(path.name, {})
        expected = ('800', '800') if path.stem.lower().startswith('sku-') else ('1080', '1440')
        fmt = 'png' if path.suffix.lower() == '.png' else 'jpeg'
        if (meta.get('pixelWidth'), meta.get('pixelHeight')) != expected:
            errors.append(f'{path.name} 应为 {"×".join(expected)}')
        if meta.get('format') != fmt or meta.get('orientation') not in ('<nil>', '1'):
            errors.append(f'{path.name} 格式或方向异常')
    require(not errors, '，'.join(errors))
    items = [slots[s] for s in SLOTS] + [skus[k] for k in sorted(skus)]
    # Keep the approval stable across changes in worksheet row order or directory.
    identity = [args.offer, [[Path(i['path']).name, i['sku'], i['label'], i['sha256']] for i in items]]
    version = hashlib.sha256(json.dumps(identity, ensure_ascii=False).encode()).hexdigest()
    if args.expected is not None:
        require(args.expected == version, '图稿或规格与已确认版本不符，请重新核对')
    result = dict(ok=True, offer=args.offer, imageVersion=version, items=items, warnings=warnings,
                  counts=dict(main=5, detail=6, sku=len(skus)), finalBindingsChecked=args.final)
    if args.proof:
        require(args.proof.suffix.lower() == '.html' and args.proof.resolve().parent != folder / 'images',
                '审图页请保存为 images 目录外的新 HTML 文件')
        html = render(items, f'商品 {args.offer} · {folder.name} · {version[:12]}')
        with args.proof.open('x', encoding='utf-8') as out:
            out.write(html)
        result['proof'] = str(args.proof.resolve())
    return result


def run(argv):
    parser = argparse.ArgumentParser(prog='media launch listing-images', allow_abbrev=False,
        description='离线核对 5 张主图、6 张详情图及每个可售规格的方图。只按需新建审图页。')
    parser.add_argument('--offer', required=True, help='来源商品 ID')
    parser.add_argument('--table', required=True, type=Path, help='本款 listing.tsv')
    parser.add_argument('--folder', required=True, type=Path, help='包含 images 的当前版本目录')
    parser.add_argument('--proof', type=Path, help='新建本地审图页，不覆盖已有文件')
    parser.add_argument('--final', action='store_true', help='逐项比对工作表中的终稿规格图路径')
    parser.add_argument('--expected', help='前次确认的完整 imageVersion')
    args = parser.parse_args(argv)
    try:
        return inspect(args)
    except (ValueError, OSError, csv.Error, subprocess.TimeoutExpired, RuntimeError) as exc:
        return dict(ok=False, error=str(exc))

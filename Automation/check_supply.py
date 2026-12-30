"""Offline inventory and dropship quote audit. No browser, network or store writes."""
import argparse
import csv
from datetime import date, datetime, timezone, timedelta
from decimal import Decimal
import json
from pathlib import Path
import re
import sys

FIELDS = ('商品ID', '颜色', '规格', '单件代发价', '另付运费', '运费地区', '可供库存', '核价日期')
UNKNOWN = {'', '?', '待核', '未知', '待确认'}


def check(path, offer_id, today=None):
    if not re.fullmatch(r'[1-9][0-9]{0,19}', offer_id):
        raise ValueError('商品ID格式错误')
    if path.is_symlink() or not path.is_file() or path.suffix.lower() not in ('.csv', '.tsv'):
        raise ValueError('需要本地 CSV 或 TSV 文件')
    today = today or datetime.now(timezone(timedelta(hours=8))).date()
    seen, rows, regions = set(), [], set()
    with path.open(encoding='utf-8-sig', newline='') as src:
        reader = csv.reader(src, delimiter='\t' if path.suffix.lower() == '.tsv' else ',', strict=True)
        header = next(reader, [])
        if len(header) != len(set(header)) or not set(FIELDS).issubset(header):
            raise ValueError('表头重复或缺列，需要 ' + '、'.join(FIELDS))
        for values in reader:
            if not values:
                continue
            line = f'第{reader.line_num}行'
            if len(values) != len(header):
                raise ValueError(line + '列数不符')
            row = dict(zip(header, (v.strip() for v in values)))
            if row['商品ID'] != offer_id:
                raise ValueError(line + '商品编号不一致')
            key = (row['颜色'], row['规格'])
            if all(v in UNKNOWN for v in key) or key in seen:
                raise ValueError(line + '颜色和规格均缺失或组合重复')
            seen.add(key)
            missing = [k for k in FIELDS if row[k] in UNKNOWN]
            for k in ('单件代发价', '另付运费'):
                if k not in missing and (not re.fullmatch(r'[0-9]{1,10}(?:\.[0-9]{1,2})?', row[k])
                                         or (k == '单件代发价' and Decimal(row[k]) == 0)):
                    raise ValueError(line + k + '无效')
            if '可供库存' not in missing and not re.fullmatch(r'[0-9]{1,12}', row['可供库存']):
                raise ValueError(line + '可供库存须为非负整数')
            if '运费地区' not in missing:
                regions.add(row['运费地区'])
                if len(regions) > 1:
                    raise ValueError(line + '运费地区不一致')
            if '核价日期' not in missing:
                try:
                    stamp = date.fromisoformat(row['核价日期'])
                except ValueError:
                    raise ValueError(line + '核价日期需为 YYYY-MM-DD') from None
                if stamp > today:
                    raise ValueError(line + '核价日期晚于今天')
                if stamp < today:
                    missing.append('非当日报价，需复核')
            item = dict(color=key[0], spec=key[1], review=missing, landedCost=None)
            if not missing:
                item.update(landedCost=format(Decimal(row['单件代发价']) + Decimal(row['另付运费']), '.2f'),
                            region=row['运费地区'], supply=int(row['可供库存']))
            rows.append(item)
    if not rows:
        raise ValueError('无规格数据')
    return dict(offerID=offer_id, ok=all(not r['review'] for r in rows), rows=rows)


def run(argv):
    parser = argparse.ArgumentParser(prog='media launch check-supply', allow_abbrev=False,
                                     description='离线核对单件代发报价。所需列为 ' + '、'.join(FIELDS))
    parser.add_argument('offer_id')
    parser.add_argument('table', type=Path)
    args = parser.parse_args(argv)
    try:
        return check(args.table, args.offer_id)
    except csv.Error as err:
        raise ValueError('报价表格式错误 ' + str(err)) from err


if __name__ == '__main__':
    try:
        result = run(sys.argv[1:])
    except (ValueError, OSError) as exc:
        result = dict(ok=False, error=str(exc))
    print(json.dumps(result, ensure_ascii=False, indent=2))
    sys.exit(1 if 'error' in result else 0 if result['ok'] else 3)

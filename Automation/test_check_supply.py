import csv
from datetime import date
from pathlib import Path
import tempfile
import unittest

from check_supply import check, FIELDS


class SupplyAudit(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / 'quote.tsv'
        self.row = dict(zip(FIELDS, ('123', '灰', '60×90', '11.10', '4', '上海', '20', '2026-12-30')))

    def audit(self, *rows):
        with self.path.open('w', encoding='utf-8-sig', newline='') as f:
            w = csv.DictWriter(f, fieldnames=FIELDS + ('参考价',),
                               delimiter=',' if self.path.suffix == '.csv' else '\t')
            w.writeheader()
            w.writerows(rows)
        return check(self.path, '123', date(2026, 12, 30))

    def test_exact_cost_and_stock(self):
        self.assertEqual(self.audit(self.row)['rows'][0]['landedCost'], '15.10')
        self.path = self.path.with_suffix('.csv')
        row = self.audit(dict(self.row, 另付运费='0', 可供库存='0'))['rows'][0]
        self.assertEqual((row['landedCost'], row['supply']), ('11.10', 0))

    def test_same_day_uses_beijing_time(self):
        from datetime import datetime, timezone
        from unittest.mock import patch
        self.audit(self.row)
        instant=datetime(2026,12,29,17,tzinfo=timezone.utc)
        with patch('check_supply.datetime') as clock:
            clock.now.side_effect=lambda zone: instant.astimezone(zone)
            self.assertTrue(check(self.path,'123')['ok'])

    def test_no_estimates(self):
        for changes in [dict(核价日期='2026-12-29'), dict(单件代发价='待核', 参考价='5.5'),
                        dict(另付运费=''), dict(可供库存='?'), dict(运费地区='待确认'), dict(颜色='待核'), dict(规格='')]:
            with self.subTest(changes=changes):
                result = self.audit(dict(self.row, **changes))
                self.assertFalse(result['ok'])
                self.assertIsNone(result['rows'][0]['landedCost'])

    def test_reject_invalid(self):
        for changes in [dict(商品ID='456'), dict(单件代发价='0'), dict(另付运费='-1'),
                        dict(颜色='待核', 规格=''), dict(可供库存='1.1'), dict(核价日期='2026-12-31'),
                        dict(另付运费='4起'), dict(单件代发价='NaN')]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.audit(dict(self.row, **changes))

    def test_no_mixed_region_duplicates_or_empty_table(self):
        with self.assertRaises(ValueError):
            self.audit()
        with self.assertRaises(ValueError):
            self.audit(self.row, self.row)
        with self.assertRaises(ValueError):
            self.audit(self.row, dict(self.row, 颜色='蓝', 运费地区='深圳'))
        self.assertTrue(self.audit(self.row, dict(self.row, 颜色='蓝'))['ok'])

"""Offline color extraction from rendered SKU controls."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'Automation'))
from collect1688 import extract


def group(name, rows):
    return (f'<div class="feature-item"><div class="feature-item-label"><h3>{name}</h3></div>'
            f'<div class="transverse-filter">{rows}</div></div>')


def button(label, image=''):
    return (f'<button class="sku-filter-button v-flex">{image}'
            f'<span class="label-name">{label}</span></button>')


def parse(groups):
    page = f'<div class="module-od-sku-selection">{groups}</div>'
    return extract(page.encode(), '100')


class FilterColors(unittest.TestCase):
    def test_color_buttons_only_and_original_image_order(self):
        url = 'https://cbu01.alicdn.com/img/red.jpg'
        rows = (button('红', f'<img src="{url}_sum.jpg">') +
                button('蓝', '<img data-src="/img/blue.jpg">') + button('绿'))
        result = parse(group('颜色', rows) + group('高度', button('20cm')))
        self.assertEqual(list(result['colors']), ['红', '蓝', '绿'])
        self.assertEqual(result['colors']['红'], [url, url + '_sum.jpg'])
        self.assertEqual(result['images'][url], ['variant'])
        self.assertEqual(result['images'][url + '_sum.jpg'], ['thumbnail'])
        self.assertEqual(result['colors']['蓝'], ['https://cbu01.alicdn.com/img/blue.jpg'])
        self.assertEqual(result['colors']['绿'], [])

    def test_same_option_in_expanded_and_compact_controls(self):
        url = 'https://cbu01.alicdn.com/img/gray.jpg'
        expanded = ('<div class="expand-view-item"><span class="item-label">灰</span>'
                    f'<img src="{url}"></div>')
        result = parse(group('颜色', expanded + button('灰', f'<img src="{url}">')))
        self.assertEqual(result['colors'], {'灰': [url]})


if __name__ == '__main__':
    unittest.main()

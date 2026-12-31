"""Render a read-only local gallery from the checked listing image plan."""
from html import escape
from pathlib import Path


_GROUPS = {'main': '主图', 'detail': '详情图', 'sku': '规格图'}
_CSS = """
*{box-sizing:border-box}
body{margin:0;background:#f7f6f2;color:#173c39;font:16px/1.6 system-ui,sans-serif;
     overflow-wrap:anywhere}
main{max-width:1440px;margin:auto;padding:clamp(18px,4vw,56px)}
header{border-bottom:1px solid #ccd5cd;padding-bottom:24px}
h1,h2,p,figure{margin:0}
h1{font-size:clamp(25px,4vw,40px);line-height:1.35;margin:6px 0 12px}
p,small{color:#48635d;font-size:14px}
nav{display:flex;flex-wrap:wrap;gap:10px;margin-top:20px}
a{color:inherit;display:block}
nav a{border:1px solid #adc1b9;border-radius:24px;padding:5px 16px;text-decoration:none}
nav a:hover{background:#e4eee6}
a:focus-visible{outline:3px solid #c25b27;outline-offset:3px}
section{padding-top:32px}
h2{font-size:22px;margin-bottom:14px}
small{font-weight:400;margin-left:10px}
.grid{display:grid;gap:clamp(12px,2vw,24px);
      grid-template-columns:repeat(auto-fill,minmax(min(100%,225px),1fr))}
figure{background:white;border-radius:12px;border:1px solid #dce3de;overflow:hidden}
figure a:focus-visible{outline-offset:-4px}
img{display:block;width:100%;aspect-ratio:3/4;object-fit:contain;cursor:zoom-in}
#sku img{aspect-ratio:1}
figcaption{padding:12px 14px}
b{color:#157663;margin-right:8px;font-variant-numeric:tabular-nums}
figcaption p{margin-top:4px;font-variant-numeric:tabular-nums}
"""


def _card(item, number):
    path = Path(item['path'])
    if not path.is_absolute() or path.anchor != '/' or path.suffix.lower() not in ('.jpg', '.jpeg', '.png'):
        raise ValueError('审阅图需使用本地 JPG 或 PNG 绝对路径')
    uri = escape(path.as_uri())
    label = escape(item['label'] or path.name)
    sku = '<p>SKU ID ' + escape(item['sku']) + '</p>' if item['sku'] else ''
    checksum = escape(item['sha256'])
    return (f'<figure><a href="{uri}" target="_blank" rel="noopener noreferrer">'
            f'<img src="{uri}" alt="查看原图 {label}"></a>'
            f'<figcaption title="SHA256 {checksum}"><b>{number:02}</b>{label}{sku}'
            '</figcaption></figure>')


def render(items, title):
    """Keep the checked order within each group. Images stay in their original files."""
    groups = {kind: [] for kind in _GROUPS}
    for item in items:
        group = groups[item['kind']]
        group.append(_card(item, len(group) + 1))
    nav, sections = [], []
    for kind, cards in groups.items():
        if cards:
            name = _GROUPS[kind]
            nav.append(f'<a href="#{kind}">{name} · {len(cards)}</a>')
            sections.append(f'<section id="{kind}"><h2>{name}<small>{len(cards)} 张</small></h2>'
                            f'<div class="grid">{"".join(cards)}</div></section>')
    heading = escape(title or '商品图审阅')
    count = sum(map(len, groups.values()))
    return f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src file:; style-src 'unsafe-inline'; base-uri 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{heading}</title><style>{_CSS}</style></head>
<body><main><header><p>商品图审阅 · 共 {count} 张</p>
<h1>{heading}</h1><p>点击图片可在新标签页查看本地原图。请核对图序、文字和规格。</p>
<nav aria-label="按图片类型查看">{''.join(nav)}</nav></header>
{''.join(sections)}</main></body></html>"""

"""Read an existing Second Account image editor. Never retry a draft."""
import json
from pathlib import Path
import re
import subprocess


def expected(folder):
    note = folder / 'note.txt'
    if not folder.is_absolute() or folder.is_symlink() or note.is_symlink() or not note.is_file():
        raise ValueError('缺少本地笔记')
    lines = [x.strip() for x in note.read_text(encoding='utf-8-sig').splitlines() if x.strip()]
    if len(lines) < 4 or lines[0] != '标题' or lines[2] != '正文':
        raise ValueError('请核对标题和正文分段')
    body, topics = [], []
    in_tags = False
    for line in lines[3:]:
        if re.match(r'^话题(?:\s*[:：]|$)', line):
            in_tags = True
            line = re.sub(r'^话题(?:\s*[:：]\s*|$)', '', line)
        if in_tags or line.startswith(('#', '＃')):
            line = re.sub(r'[#＃]\s*', ' #', line)
            for word in re.split(r'[\s、，,]+', line.strip()):
                if not word:
                    continue
                name = word.lstrip('#')
                if not re.fullmatch(r'\w+', name):
                    raise ValueError('无法识别话题')
                if name not in topics:
                    topics.append(name)
        else:
            body.append(line)
    images = sorted(folder.glob('main-*'))
    if not body or not images or any(
        file.name != f'main-{i:03d}.png' or file.is_symlink() or not file.is_file() or not file.stat().st_size
        for i, file in enumerate(images, 1)
    ):
        raise ValueError('正文或主图编号异常')
    return dict(title=lines[1], body='\n'.join(body), topics=topics, imageCount=len(images))


def run(argv):
    result = dict(ok=False, status='unconfirmed', target='xiaohongshu:second', readOnly=True,
                  submitted=False, published=False, retry=False, imageCount=None, topicCount=None,
                  checks=dict.fromkeys(('title', 'body', 'topics', 'imageCount', 'aiDeclaration')))
    if len(argv) != 1 or not str(argv[0]).startswith('/'):
        return dict(result, error='仅接受一个商品项目绝对路径')
    try:
        folder = Path(argv[0])
        local = expected(folder)
        script = Path(__file__).resolve().parent.parent / 'verify-note.js'
        proc = subprocess.run(['/usr/bin/osascript', '-l', 'JavaScript', str(script)],
                              input=json.dumps(local), text=True, capture_output=True, timeout=20, check=True)
        reply = json.loads(proc.stdout)
        if not isinstance(reply, dict) or local != expected(folder):
            raise ValueError()
        if reply.get('reason') in ('missing', 'ambiguous', 'unstable'):
            return dict(result, reason=reply['reason'], error='原笔记页未找到、不唯一或已变化，保留现场，不重填')
        checks = reply.get('checks')
        if not isinstance(checks, dict) or set(checks) != set(result['checks']) or not all(
                v is None or isinstance(v, bool) for v in checks.values()):
            raise ValueError()
        for field in ('imageCount', 'topicCount'):
            value = reply.get(field)
            if value is not None and (type(value) is not int or value < 0):
                raise ValueError()
            result[field] = value
        result['checks'] = checks
        if (all(v is True for v in checks.values()) and result['imageCount'] == local['imageCount']
                and result['topicCount'] == len(local['topics'])):
            result.update(ok=True, status='verified')
        else:
            result['error'] = '原笔记页未完全核实，保留现场，不重填'
    except (OSError, ValueError, subprocess.SubprocessError):
        result['error'] = '无法核实本地笔记或 Safari 原页，不重填'
    return result

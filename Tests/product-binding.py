"""Exercise local fail-closed paths, never upload or submit."""
from pathlib import Path
import hashlib, json, sys, subprocess, tempfile
from importlib.util import spec_from_file_location, module_from_spec
spec = spec_from_file_location("fixtures", Path(__file__).with_name("cli.py"))
fixtures = module_from_spec(spec)
spec.loader.exec_module(fixtures)
with tempfile.TemporaryDirectory() as tmp:
    p = Path(tmp) / '2612-BAG-012'
    p.mkdir()
    png = fixtures.png()
    names=['main-001.png','detail-001.png']
    for f in names:
        (p/f).write_bytes(png)
    info = p/'source-specs-001.txt'
    info.write_text("https://detail.1688.com/offer/12345.html\n货号：A1")
    binding = p/'product.json'
    data = dict(product_id=p.name,qianfan_id="a"*24,article_number="A1",sku_images={"红":"main-001.png"},
                sha256={x:hashlib.sha256(png).hexdigest() for x in names})
    data["1688_id"]="12345"
    def reject(message, *args, action="fill"):
        run = subprocess.run([sys.argv[1],"product",action,"--project",str(p),*args],capture_output=True,text=True,timeout=8)
        assert run.returncode and message in json.loads(run.stdout)["error"], (run.stdout,run.stderr)
    reject("尚未绑定")
    binding.write_text("invalid")
    reject("无效")
    def write(**changes):
        binding.write_text(json.dumps(dict(data,**changes)))
    write(product_id="wrong")
    reject("目录编号")
    write(article_number="A2")
    reject("身份")
    write()
    reject("身份","--id","b"*24)
    reject("规格图","--sku","蓝=main-001.png")
    reject("已有绑定","--id","a"*24,"--sku","红=main-001.png",action="bind")
    reject("身份","--replace","--id","b"*24,"--sku","红=main-001.png",action="bind")
    reject("不支持提交","--execute","--id","a"*24,"--sku","红=main-001.png",action="bind")
    for f in names:
        (p/f).write_bytes(png+b'changed')
        reject(f)
        (p/f).write_bytes(png)
    print("PASS 11 binding guard checks")

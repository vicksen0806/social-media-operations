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
    for extra in [("--skip-sku","红"),("--skip-sku","黑","--skip-sku","黑"),("--skip-sku"," 蓝")]:
        reject("不支持提交","--id","a"*24,"--sku","红=main-001.png",*extra,action="bind")
    reject("不支持提交","--id","a"*24,"--skip-sku","蓝",action="bind")
    reject("不支持提交","--skip-sku","蓝")
    reject("不支持提交","--new-list","--id","a"*24,action="inspect")
    binding.write_text("invalid")
    reject("无效")
    def write(**changes):
        binding.write_text(json.dumps(dict(data,**changes)))
    for value in [None,{},["红"],["蓝","蓝"],[" 蓝"],[""],[123]]:
        write(skipped_specs=value)
        reject("无效")
    write(skipped_specs=["蓝","白"])
    reject("身份","--id","b"*24,action="inspect")
    reject("规格图","--sku","黑=main-001.png")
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
    reject("已有绑定","--new-list",action="inspect")
    write(article_number="A#12345",supplier_article="A1")
    reject("规格图","--sku","蓝=main-001.png")
    reject("身份","--replace","--id","b"*24,"--sku","红=main-001.png",action="bind")
    write(article_number="A#12345",supplier_article="A2")
    reject("身份")
    write(article_number="A#12345")
    reject("身份")
    write(article_number="A#123456",supplier_article="A1")
    reject("无效")
    write(article_number="A#12345",supplier_article="A1")
    original=info.read_text()
    info.write_text(original.replace(".html",".html.bak"))
    reject("标准")
    info.write_text(original+"\nhttps://detail.1688.com/offer/777.html")
    reject("标准")
    info.write_text(original.replace("货号：A1","供应商货号：A1\n货号：A#12345"))
    write(article_number="A#12345")
    reject("规格图","--sku","蓝=main-001.png")
    print("PASS 35 binding guard checks")

    spec = spec_from_file_location("archive", Path(__file__).resolve().parents[1]/'Automation/archive.py')
    archive = module_from_spec(spec)
    spec.loader.exec_module(archive)
    images = {name: bytes.fromhex(value) for name,value in data['sha256'].items()}
    archive.check_binding(p,images)  # previously separated supplier/platform lines
    info.write_text(original)
    write()
    archive.check_binding(p,images)
    write(article_number="A#12345",supplier_article="A1")
    archive.check_binding(p,images)
    for code,supplier in [('A#1234','A1'),('A#12345','A2'),('A#12345','A#12345'),('A1','A1')]:
        write(article_number=code,supplier_article=supplier)
        try:
            archive.check_binding(p,images)
        except SystemExit:
            continue
        raise AssertionError((code,supplier))
    print("PASS 7 archive binding checks")

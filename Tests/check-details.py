import sys,plistlib,re,html
with open(sys.argv[1],'rb') as f: a=plistlib.load(f)
m=a['WebMainResource']
print(m['WebResourceURL'])
s=m['WebResourceData'].decode()
d=s.split('id="description"',1)[1].split('class="price-indication"',1)[0]
urls=[html.unescape(url) for url in re.findall(r'<img\b[^>]*?\ssrc="([^"]+)"',d)]
resources={r['WebResourceURL']:r['WebResourceData'] for r in a['WebSubresources'] if r.get('WebResourceMIMEType','').startswith('image/')}
print(len(urls),'detail images,',len(resources),'image resources',sum(len(resources.get(u,b'')) for u in urls),'detail bytes')
assert urls and all(resources.get(u) for u in urls)

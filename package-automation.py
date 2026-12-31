"""Bundle the launch entry and its pure-Python dependencies, including licenses."""
from importlib.metadata import distribution
from pathlib import Path
from shutil import copy2
import sys

target = Path(sys.argv[1]) / 'Automation'
target.mkdir(exist_ok=True)
for script in ('media.py', 'archive.py', 'collect1688.py', 'check_supply.py', 'listing_images.py', 'listing_proof.py', 'verify_note.py'):
    copy2(Path(__file__).parent / 'Automation' / script, target / script)
for name, module in [('beautifulsoup4', 'bs4'), ('soupsieve', 'soupsieve'), ('typing_extensions', 'typing_extensions.py')]:
    package = distribution(name)
    copied = license_found = False
    for file in package.files:
        if file.parts[0] == module and file.suffix == '.py' and 'tests' not in file.parts:
            output = target / file
            copied = True
        elif file.name.upper().startswith('LICENSE'):
            output = target / 'licenses' / (name + '-' + package.version + '.txt')
            license_found = True
        else:
            continue
        output.parent.mkdir(exist_ok=True, parents=True)
        copy2(package.locate_file(file), output)
    if not (copied and license_found):
        raise SystemExit('Missing module or license: ' + name)

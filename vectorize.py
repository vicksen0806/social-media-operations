"""Run Lumina's own image-to-vector worker and render its SVG for compositing."""
from pathlib import Path
import os
import sys
import tempfile

lumina, artwork, svg, preview = map(Path, sys.argv[1:5])
color_count = int(sys.argv[5])
sys.path.insert(0, str(lumina))
os.chdir(lumina)

from PIL import Image, ImageOps
from api.schemas.vectorizer import VectorizeParams
from api.workers.vectorizer_workers import worker_vectorize
import resvg_py

with tempfile.TemporaryDirectory() as scratch:
    import config
    config.TEMP_DIR = scratch
    input_file = Path(scratch) / "painting.png"
    with Image.open(artwork) as source:
        pixels = ImageOps.exif_transpose(source).convert("RGB")
        pixels.save(input_file)
    result = worker_vectorize(str(input_file), VectorizeParams(num_colors=color_count).model_dump())
    generated = Path(result["svg_path"])
    try:
        raster = resvg_py.svg_to_bytes(svg_path=str(generated), width=min(1600, result["width"]))
        if sys.argv[3] != "-":
            svg.write_bytes(generated.read_bytes())
        preview.write_bytes(bytes(raster))
        print(f'{result["num_colors"]} colors, {result["num_shapes"]} shapes')
    finally:
        generated.unlink(missing_ok=True)

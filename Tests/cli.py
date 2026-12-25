#!/usr/bin/env python3
"""Offline CLI contract tests. Run with the path to the new CLI executable."""
import json
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import zlib


def png():
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))
    header = struct.pack(">IIBBBBB", 600, 800, 8, 2, 0, 0, 0)
    pixels = (b"\0" + b"\x40\x70\x90" * 600) * 800
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(pixels)) + chunk(b"IEND", b""))


def main(tool):
    count = 0
    command = [tool, "--cli"] if tool.name == "Tool" else [tool]

    def check(expected, *args):
        nonlocal count
        if "--execute" in args:
            raise ValueError("Only preflight tests are allowed")
        run = subprocess.run([*command, *args], capture_output=True, text=True, timeout=20)
        try:
            result = json.loads(run.stdout)
        except ValueError as error:
            raise AssertionError((args, run.stdout, run.stderr)) from error
        if (not isinstance(result, dict) or result.get("ok") is not expected
                or (run.returncode == 0) != expected):
            raise AssertionError((args, run.returncode, result, run.stderr))
        count += 1
        return result

    url = "https://detail.1688.com/offer/123456789.html?test=1&source=cli"
    check(True, "stock", url)
    check(True, "stock", url, "--submit")
    direct = check(True, "stock", url, "--submit-only")
    assert direct["action"] == "submit-only" and direct["archiveRequested"] is False and direct["execute"] is False and direct["submitted"] is False
    check(False, "stock", url, "--submit-only", "--submit")
    check(False, "stock", url, "--submit-only", "--submit-only")
    check(False, "stock")
    check(False, "stock", url, "--unknown")
    check(False, "stock", url.replace("https:", "http:"))
    check(False, "stock", url.replace(".com/", ".com.example.org/"))
    check(False, "stock", url.replace("123456789", "0"))
    with tempfile.TemporaryDirectory(prefix="studio cli ") as folder:
        project = Path(folder) / "电商 图文"
        project.mkdir()
        note = project / "note.txt"
        note.write_text("标题：样稿\r\n正文：第一段\r\n\r\n第二段\r\n#品牌 #测试\r\n", encoding="utf-8")
        image = png()
        (project / "main-001.png").write_bytes(image)
        base = ("distribute", project)
        xhs = ("--target", "xiaohongshu:second")
        dy = ("--target", "douyin:first")
        assert check(True, *base, *xhs)["aiDeclarationTargets"] == []
        assert check(True, *base, *xhs, *dy, "--declare-ai")["aiDeclarationTargets"] == ["xiaohongshu:second"]
        check(False, *base, *dy, "--declare-ai")
        check(False, *base, *xhs, "--declare-ai", "--declare-ai")
        check(False, "stock", url, "--declare-ai")
        check(True, *base, *xhs, *dy)
        check(False, *base)
        check(False, *base, "--target")
        check(False, *base, "--target", "xiaohongshu:third")
        check(False, *base, *xhs, "--target", "unknown:first")
        check(False, *base, "--target", "bilibili:first")
        check(False, *base, *xhs, "--publish")
        missing = project / "main-003.png"
        missing.write_bytes(image)
        check(False, *base, *dy)
        missing.unlink()
        specs = project / "source-specs-001.txt"
        note.rename(specs)
        check(False, *base, *xhs)
        specs.rename(note)
        note.write_text("正文：没有标题", encoding="utf-8")
        check(False, *base, *xhs)
        check(False, "distribute", project / "missing", *xhs)
    check(False, "product", "inspect", "--submit")
    check(False, "product", "inspect", "--id", "invalid")
    check(False, "product", "fill", "--id", "a"*24, "--project", "/tmp", "--submit")
    check(False, "product", "fill", "--id", "a"*24, "--sku", "red=main-001.png", "--sku", "red=main-002.png")
    print(f"PASS {count} offline CLI checks")


if __name__ == "__main__":
    main(Path(sys.argv[1]).absolute())

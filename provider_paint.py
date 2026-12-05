"""Receive the image-generation result from the configured Studio relay."""
import base64
import binascii
import http.client
import json
import os
from pathlib import Path
import sys
import tomllib

HOST = "newapi.pcly.org"


def receive_png(response):
    # Only the final item carries the image. An SSE stream can also send previews.
    for line in response:
        if not line.startswith(b"data: ") or line.strip() == b"data: [DONE]":
            continue
        event = json.loads(line[6:])
        if event.get("type") in ("response.failed", "response.incomplete", "error"):
            break
        if event.get("type") == "response.output_item.done":
            item = event["item"]
            if item.get("type") == "image_generation_call" and item.get("result"):
                png = base64.b64decode(item["result"], validate=True)
                if png.startswith(b"\x89PNG\r\n\x1a\n"):
                    return png
    raise ValueError("no PNG")


def paint(reference, instructions, output):
    config_path = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex") / "config.toml"
    if not config_path.is_file():
        return
    config = tomllib.loads(config_path.read_text())
    provider = config.get("model_providers", {}).get(config.get("model_provider"), {})
    if provider.get("base_url", "").rstrip("/") != f"https://{HOST}/v1":
        return
    token = provider.get("experimental_bearer_token") or os.environ.get(provider.get("env_key", ""))
    if not token:
        return
    data = base64.b64encode(reference.read_bytes()).decode("ascii")
    payload = {
        "model": config["model"], "stream": True, "store": False,
        "input": [{"role": "user", "content": [
            {"type": "input_text", "text": instructions.read_text()},
            {"type": "input_image", "image_url": "data:image/png;base64," + data}
        ]}],
        "tools": [{"type": "image_generation"}], "tool_choice": {"type": "image_generation"}
    }
    connection = http.client.HTTPSConnection(HOST, timeout=540)
    try:
        connection.request("POST", "/v1/responses", json.dumps(payload).encode(),
                           {"Content-Type": "application/json", "Authorization": "Bearer " + token})
        response = connection.getresponse()
        if response.status != 200:
            raise ValueError("HTTP " + str(response.status))
        output.write_bytes(receive_png(response))
    finally:
        connection.close()


if __name__ == "__main__":
    try:
        paint(*map(Path, sys.argv[1:]))
    except (OSError, ValueError, KeyError, http.client.HTTPException, binascii.Error):
        sys.exit(1)

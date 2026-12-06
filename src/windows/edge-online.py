"""Compatibility client: bundled edge-tts 7.4.2, kept running between requests.

Requests arrive as JSON lines on stdin:
    {"id": "...", "text": "...", "voice": "...", "rate": "+0%", "volume": "+0%", "pitch": "+0Hz"}
Each answer is one JSON line on stdout:
    {"id": "...", "ok": true, "audio": "<base64 mp3>"}  or  {"id": "...", "ok": false, "error": "HTTP 403"}
Requests are served concurrently. A line {"once": true, ...} handles one request and exits,
which keeps the 3.x single-shot behaviour available for diagnostics.
"""
import asyncio
import base64
import json
import os
import re
import sys
import threading

import edge_tts
from edge_tts.network import SSL_CTX

# Include trusted enterprise / operating system CAs as well as certifi.
SSL_CTX.load_default_certs()
# MVS_PROXY is the route the app chose ("" = direct); without it, the usual proxy variables apply.
if "MVS_PROXY" in os.environ:
    PROXY = os.environ["MVS_PROXY"] or None
else:
    PROXY = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy") or None


def apply_client_version(version):
    """Present a newer Edge version when the app has moved to one (the service may refuse old ones)."""
    from edge_tts import communicate, constants

    if not version or not re.fullmatch(r"\d{2,4}\.\d+\.\d+\.\d+", version) or version == constants.CHROMIUM_FULL_VERSION:
        return
    old, new = constants.CHROMIUM_MAJOR_VERSION, version.split(".")[0]
    communicate.SEC_MS_GEC_VERSION = f"2-{version}"
    for headers in (constants.WSS_HEADERS, constants.VOICE_HEADERS):
        for key in ("User-Agent", "Sec-CH-UA"):
            if key in headers:
                headers[key] = headers[key].replace(f"/{old}.", f"/{new}.").replace(f'v="{old}"', f'v="{new}"')


apply_client_version(os.environ.get("MVS_EDGE_VERSION", ""))


async def synthesize(options):
    speaker = edge_tts.Communicate(
        options["text"], options["voice"], rate=options.get("rate", "+0%"),
        volume=options.get("volume", "+0%"), pitch=options.get("pitch", "+0Hz"),
        proxy=PROXY, connect_timeout=15, receive_timeout=35,
    )
    audio = bytearray()
    async for message in speaker.stream():
        if message["type"] == "audio":
            audio.extend(message["data"])
    return bytes(audio)


def describe(error):
    # HTTP exception strings may contain the full signed request URL.
    status = getattr(error, "status", None)
    return f"HTTP {status}" if status else type(error).__name__


async def serve():
    loop = asyncio.get_running_loop()
    queue = asyncio.Queue()
    write_lock = asyncio.Lock()

    def reader():
        for raw in sys.stdin.buffer:
            loop.call_soon_threadsafe(queue.put_nowait, raw)
        loop.call_soon_threadsafe(queue.put_nowait, None)

    threading.Thread(target=reader, daemon=True).start()

    async def answer(payload):
        line = (json.dumps(payload, ensure_ascii=True) + "\n").encode("ascii")
        async with write_lock:
            sys.stdout.buffer.write(line)
            sys.stdout.buffer.flush()

    async def handle(options):
        try:
            audio = await synthesize(options)
            if len(audio) < 128:
                raise RuntimeError("NoAudioReceived")
            await answer({"id": options.get("id"), "ok": True, "audio": base64.b64encode(audio).decode("ascii")})
        except Exception as error:  # noqa: BLE001 - every failure is reported to the parent
            await answer({"id": options.get("id"), "ok": False, "error": describe(error)})

    await answer({"ready": True, "version": "7.4.2"})
    tasks = set()
    while True:
        raw = await queue.get()
        if raw is None:
            break
        try:
            options = json.loads(raw.decode("utf-8"))
        except ValueError:
            continue
        task = asyncio.create_task(handle(options))
        tasks.add(task)
        task.add_done_callback(tasks.discard)
        if options.get("once"):
            await task
            return
    if tasks:
        await asyncio.gather(*tasks, return_exceptions=True)


if __name__ == "__main__":
    try:
        asyncio.run(serve())
    except KeyboardInterrupt:
        pass

"""Stream the selected Microsoft voice as MP3 to the parent process."""
import asyncio
import json
import os
import sys

import edge_tts
from edge_tts.network import SSL_CTX


async def synthesize():
    options = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    # Include trusted enterprise / operating system CAs as well as certifi.
    SSL_CTX.load_default_certs()
    speaker = edge_tts.Communicate(
        options["text"], options["voice"], rate=options["rate"],
        volume=options["volume"], pitch=options["pitch"],
        proxy=os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy"),
        connect_timeout=15, receive_timeout=35,
    )
    async for message in speaker.stream():
        if message["type"] == "audio":
            sys.stdout.buffer.write(message["data"])


if __name__ == "__main__":
    try:
        asyncio.run(synthesize())
    except Exception as error:
        # HTTP exception strings may contain the full signed request URL.
        status = getattr(error, "status", None)
        print(f"HTTP {status}" if status else type(error).__name__, file=sys.stderr)
        sys.exit(1)

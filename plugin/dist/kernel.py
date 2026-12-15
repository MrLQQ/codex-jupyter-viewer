"""One helper per confirmed notebook session. Only JSON lines go to stdout."""
import asyncio
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

from jupyter_client import AsyncKernelManager
from jupyter_client.kernelspec import KernelSpec, KernelSpecManager


class LocalPython(KernelSpecManager):
    def get_kernel_spec(self, kernel_name):
        # Ignore notebook metadata, shell PATH and third-party kernelspec commands.
        return KernelSpec(language="python", display_name="Python",
                          argv=[sys.executable, "-I", "-X", "utf8", "-m", "ipykernel_launcher",
                                "-f", "{connection_file}"])


def send(job, **fields):
    print(json.dumps(dict(job=job, **fields)), flush=True)


async def execute(client, request, started):
    key = request["job"]
    begin = time.monotonic()
    msg_id = client.execute(request["code"], allow_stdin=False, stop_on_error=True)
    remaining = 2 * 1024 * 1024
    count = 0
    truncated = clear = False
    while True:
        msg = await client.get_iopub_msg()
        if msg["parent_header"].get("msg_id") != msg_id:
            continue
        kind, data = msg["msg_type"], msg["content"]
        if kind == "status":
            if data["execution_state"] == "idle":
                break
            if data["execution_state"] == "busy":
                started.set()
            continue
        if kind == "clear_output":
            clear = data.get("wait", False)
            if not clear:
                send(key, clear=True)
            continue
        if kind == "stream":
            out = dict(output_type=kind, name=data["name"], text=data["text"])
        elif kind in ("execute_result", "display_data"):
            bundle = {mime: value for mime, value in data["data"].items()
                      if mime in ("text/plain", "text/html", "image/png", "image/jpeg",
                                  "image/gif", "image/webp") and isinstance(value, str)}
            out = dict(output_type=kind, data=bundle or {"text/plain": "暂不支持此输出格式。"},
                       metadata={})
            if kind == "execute_result":
                out["execution_count"] = data["execution_count"]
        elif kind == "error":
            out = dict(output_type=kind, ename=data["ename"], evalue=data["evalue"],
                       traceback=data["traceback"])
        else:
            continue
        if clear:
            send(key, clear=True)
            clear = False
        remaining -= len(json.dumps(out))
        count += 1
        if remaining >= 0 and count <= 256:
            send(key, output=out)
        else:
            truncated = True
    while True:
        reply = await client.get_shell_msg(timeout=15)
        if reply["parent_header"].get("msg_id") == msg_id:
            break
    if truncated:
        send(key, output=dict(output_type="stream", name="stderr", text="输出已截断。"))
    return dict(duration_ms=round((time.monotonic() - begin) * 1000),
                execution_count=reply["content"].get("execution_count"),
                failed=reply["content"]["status"] != "ok")


async def serve(root):
    os.environ.update(IPYTHONDIR=str(root / "ipython"), JUPYTER_RUNTIME_DIR=str(root),
                      JUPYTER_CONFIG_DIR=str(root / "config"), JUPYTER_NO_CONFIG="1")
    manager = AsyncKernelManager(kernel_spec_manager=LocalPython(),
                                 connection_file=str(root / "kernel.json"))
    reader = asyncio.StreamReader(limit=4 * 1024 * 1024)
    loop = asyncio.get_running_loop()

    # Windows process pipes cannot always be registered with connect_read_pipe.
    # Use unbuffered reads so a timeout can exit without waiting for another line.
    def read_commands():
        try:
            while data := os.read(0, 65536):
                loop.call_soon_threadsafe(reader.feed_data, data)
        except OSError:
            pass
        if not loop.is_closed():
            loop.call_soon_threadsafe(reader.feed_eof)

    threading.Thread(target=read_commands, daemon=True).start()
    client = job = interrupt = incoming = None
    started = asyncio.Event()

    async def run(request):
        nonlocal client
        if request.get("restart"):
            client.stop_channels()
            await manager.restart_kernel(now=True, newports=True)
        elif client is None:
            await manager.start_kernel(cwd=sys.argv[1], stdout=subprocess.DEVNULL,
                                       stderr=subprocess.DEVNULL)
        if client is None or request.get("restart"):
            client = manager.client()
            client.start_channels()
            await client.wait_for_ready(timeout=20)
        if request.get("restart"):
            return {}
        return await asyncio.wait_for(execute(client, request, started), 120)

    async def stop():
        # A request can arrive while Python is still starting.
        await started.wait()
        await manager.interrupt_kernel()

    try:
        incoming = asyncio.create_task(reader.readline())
        while True:
            await asyncio.wait([incoming, job] if job else [incoming],
                               return_when=asyncio.FIRST_COMPLETED)
            if job and job.done():
                if interrupt:
                    interrupt.cancel()
                    await asyncio.gather(interrupt, return_exceptions=True)
                    interrupt = None
                try:
                    send(key, result=job.result())
                except asyncio.TimeoutError:
                    send(key, timeout=True)
                    break
                job = None
            if incoming.done():
                line = incoming.result()
                if not line:
                    break
                incoming = asyncio.create_task(reader.readline())
                request = json.loads(line)
                if request.get("interrupt"):
                    if job and request["job"] == key and not interrupt:
                        interrupt = asyncio.create_task(stop())
                elif job is None:
                    key = request["job"]
                    started.clear()
                    job = asyncio.create_task(run(request))
    finally:
        for task in (interrupt, incoming, job):
            if task:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
        if client:
            client.stop_channels()
        if manager.has_kernel:
            await manager.shutdown_kernel(now=True)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="viewer-kernel-") as runtime:
        asyncio.run(serve(Path(runtime)))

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


def protect_windows_preparation():
    import ctypes as ct

    # JOBOBJECT_EXTENDED_LIMIT_INFORMATION, including pointer-sized fields.
    class Limits(ct.Structure):
        _fields_ = [("time_limits", ct.c_int64 * 2), ("flags", ct.c_uint32),
                    ("working_set", ct.c_size_t * 2), ("active_process_limit", ct.c_uint32),
                    ("affinity", ct.c_size_t), ("priority_and_scheduling", ct.c_uint32 * 2),
                    ("io_counters", ct.c_uint64 * 6), ("memory_limits_and_peaks", ct.c_size_t * 4)]

    win = ct.WinDLL("kernel32", use_last_error=True)
    win.CreateJobObjectW.restype = win.GetCurrentProcess.restype = ct.c_void_p
    limits = Limits()
    limits.flags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, no breakaway
    job = ct.c_void_p(win.CreateJobObjectW(None, None))
    if not job:
        raise ct.WinError(ct.get_last_error())
    try:
        if not win.SetInformationJobObject(job, 9, ct.byref(limits), ct.sizeof(limits)):
            raise ct.WinError(ct.get_last_error())
        if not win.AssignProcessToJobObject(job, ct.c_void_p(win.GetCurrentProcess())):
            raise ct.WinError(ct.get_last_error())
    except Exception:
        win.CloseHandle(job)
        raise
    # Only this single-use --create worker owns the non-inheritable handle.
    # Keep it open until process exit (including a crash). Every child starts in the job.


# Preparation runs on the trusted base interpreter, which may not have Jupyter.
def prepare(target):
    import contextlib
    import signal
    import stat
    import uuid

    root = target.parent
    stopped = threading.Event()
    phase = "create"

    def emit(**info):
        print(json.dumps(info), flush=True)

    def watch():
        with contextlib.suppress(OSError):
            os.read(0, 1)
        stopped.set()

    def check_directory(path):
        if not path.is_dir() or path.is_symlink() or path.resolve() != path:
            raise ValueError("redirected directory")
        info = path.stat()
        return info.st_dev, info.st_ino

    @contextlib.contextmanager
    def exclusive():
        # A kernel-managed lock is released even when the worker crashes.
        path = root / ".prepare.lock"
        if os.path.lexists(path) and (path.is_symlink() or not path.is_file() or path.stat().st_nlink != 1):
            raise ValueError("unsafe lock")
        fd = os.open(path, os.O_RDWR | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0), 0o600)
        with os.fdopen(fd, "r+b") as lock:
            if not stat.S_ISREG(os.fstat(fd).st_mode) or not os.path.samestat(os.fstat(fd), path.lstat()):
                raise ValueError("changed lock")
            try:
                if os.name == "nt":
                    import msvcrt
                    msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except OSError as exc:
                raise BlockingIOError() from exc
            yield

    def run(stage, command, limit):
        nonlocal phase
        phase = stage
        if stopped.is_set() or check_directory(target) != owned or check_directory(root) != parent:
            raise InterruptedError()
        emit(phase=phase)
        proc = subprocess.Popen(command, env=env, cwd=work, stdin=subprocess.DEVNULL,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                start_new_session=os.name != "nt")
        deadline = time.monotonic() + limit
        try:
            while proc.poll() is None:
                if stopped.wait(0.1):
                    raise InterruptedError()
                if time.monotonic() >= deadline:
                    raise TimeoutError()
            if proc.returncode:
                raise RuntimeError(stage)
        finally:
            if proc.poll() is None:
                if os.name == "nt":
                    proc.terminate()  # Popen uses its original process handle.
                else:
                    with contextlib.suppress(ProcessLookupError):
                        os.killpg(proc.pid, signal.SIGKILL)
                proc.wait(timeout=5)

    def verify_entry():
        if check_directory(root) != parent or check_directory(target) != owned:
            raise ValueError("changed directory")
        if not executable.is_file() or executable.resolve() != executable:
            raise ValueError("redirected executable")
        cfg = target / "pyvenv.cfg"
        if not cfg.is_file() or cfg.resolve() != cfg:
            raise ValueError("invalid environment")
        return executable.stat()

    threading.Thread(target=watch, daemon=True).start()
    try:
        if (not target.is_absolute() or str(uuid.UUID(target.name)) != target.name or
                root != Path.home() / ".codex-jupyter-viewer" / "environments"):
            raise ValueError("unexpected destination")
        if os.name == "nt":
            try:
                protect_windows_preparation()
            except Exception:
                emit(error="protection")
                return
        for directory in (root.parent, root):
            directory.mkdir(mode=0o700, exist_ok=True)
            check_directory(directory)
        parent = check_directory(root)
        with exclusive():
            ready = root / "ready.json"
            if os.path.lexists(ready):
                raise FileExistsError()
            if stopped.is_set():
                raise InterruptedError()
            target.mkdir(mode=0o700)
            owned = check_directory(target)
            try:
                executable = target / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
                with tempfile.TemporaryDirectory(prefix="viewer-prepare-") as work:
                    env = {k: os.environ[k] for k in ("SystemRoot", "PATH", "LANG") if k in os.environ}
                    env.update({k: work for k in ("TMPDIR", "TMP", "TEMP", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA")})
                    env.update(PIP_CONFIG_FILE=os.devnull, NETRC=os.devnull)
                    flags = ["-I", "-B", "-X", "utf8"]
                    run("create", [sys.executable, *flags, "-m", "venv", "--copies", str(target)], 60)
                    binary = verify_entry()
                    run("install", [str(executable), *flags, "-m", "pip", "--isolated", "--disable-pip-version-check",
                                    "--require-virtualenv", "--no-input", "--no-cache-dir", "--retries", "0", "--timeout", "20", "install",
                                    "--index-url", "https://pypi.org/simple", "--only-binary=:all:",
                                    "jupyter_client", "ipykernel"], 240)
                    if not os.path.samestat(verify_entry(), binary):
                        raise ValueError("changed executable")
                    run("verify", [str(executable), *flags, str(Path(__file__).resolve()), "--verify"], 45)
                if stopped.is_set() or not os.path.samestat(verify_entry(), binary):
                    raise InterruptedError()
                # Link a completed record without overwriting anything that appeared meanwhile.
                record = target / ".viewer-ready"
                with record.open("x", encoding="utf8") as out:
                    json.dump({"id": target.name}, out)
                os.link(record, ready)
            except Exception:
                # Even standard venv subdirectories can now contain unrelated files.
                # Let the filesystem reject non-empty targets without traversing them.
                with contextlib.suppress(OSError, ValueError, RuntimeError):
                    if (not os.path.lexists(ready) and check_directory(root) == parent and
                            check_directory(target) == owned):
                        target.rmdir()
                raise
        emit(done=True)
    except BlockingIOError:
        emit(error="busy")
    except FileExistsError:
        emit(error="occupied")
    except TimeoutError:
        emit(error="timeout")
    except Exception:
        emit(error="cancel" if stopped.is_set() else phase)


if __name__ == "__main__" and sys.argv[1:2] == ["--create"]:
    prepare(Path(sys.argv[2]))
    sys.exit(0)

from jupyter_client import AsyncKernelManager
from jupyter_client.kernelspec import KernelSpec, KernelSpecManager


class LocalPython(KernelSpecManager):
    def get_kernel_spec(self, kernel_name):
        # Ignore notebook metadata, shell PATH and third-party kernelspec commands.
        return KernelSpec(language="python", display_name="Python",
                          argv=[sys.executable, "-I", "-B", "-X", "utf8", "-m", "ipykernel_launcher",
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
    if sys.argv[1] == "--verify":
        # No command reader and no execute request in this path.
        import ipykernel
        client = None
        try:
            await manager.start_kernel(cwd=str(root), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            client = manager.client()
            client.start_channels()
            await client.wait_for_ready(timeout=20)
        finally:
            if client:
                client.stop_channels()
            if manager.has_kernel:
                await manager.shutdown_kernel(now=True)
        return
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

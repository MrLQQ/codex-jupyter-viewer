"""One helper per confirmed notebook session. Only JSON lines go to stdout."""
import asyncio
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import weakref
from pathlib import Path
from queue import Empty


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


def variable_list(shell, identities):
    namespace, hidden = shell.user_ns, shell.user_ns_hidden
    if type(namespace) is not dict or type(hidden) is not dict:
        raise ValueError()
    # Never hash custom keys, inspect an instance, or ask a metaclass for its name.
    internal = {key for key in hidden if type(key) is str}
    internal.update(("In", "Out", "get_ipython", "exit", "quit", "open"))
    type_name = type.__dict__["__name__"].__get__
    numbers, string, _ = numpy_types()
    budget = 1024 * 1024

    def bind(name, value):
        nonlocal budget
        # A dead object's address can be reused before the next click. Keep
        # only weak references to tables and other weak-referenceable objects.
        size = str.__sizeof__(name)
        try:
            ref = weakref.ref(value)
        except TypeError:
            kind = type(value)
            if kind is str or kind is string:
                size += str.__sizeof__(value)
            elif kind is int:
                size += int.__sizeof__(value)
            elif value is None or kind is bool or kind is float or kind is complex or any(kind is t for t in numbers):
                size += 64
            else:
                return None  # Unsupported. Never inspect a replacement.
            ref = value
        if size > budget:
            return False  # Cannot establish identity within the retention budget.
        budget -= size
        return name, ref

    items = []
    reply = {"items": items, "truncated": False}
    # Reserve space for the envelope and up to 100 opaque UI references.
    remaining = 59 * 1024
    for name, value in namespace.items():
        if type(name) is not str or name.startswith("_") or name in internal:
            continue
        if len(items) == 100:
            reply["truncated"] = True
            break
        label = type_name(type(value))
        if type(label) is not str:
            label = "?"
        if len(name) > 200 or len(label) > 200:
            reply["truncated"] = True
        row = {"name": name[:200].encode("utf8", "replace").decode("utf8"), "type": label[:200]}
        remaining -= len(json.dumps(row)) + 2
        if remaining < 0:
            reply["truncated"] = True
            break
        items.append(row)
        identities.append(bind(name, value))
    return reply


def loaded(name):
    module = sys.modules.get(name)
    return vars(module) if type(module) is type(sys) else {}


def numpy_types():
    # Never hash or compare arbitrary classes. Both can invoke a metaclass.
    numpy = loaded("numpy")
    numeric = loaded("numpy._core.numerictypes") or loaded("numpy.core.numerictypes")

    def numpy_type(name):
        cls = numeric.get(name)
        return cls if cls is numpy.get(name) else None

    numbers = [numpy_type(name) for name in (
        "bool_", "int8", "int16", "int32", "int64", "uint8", "uint16", "uint32", "uint64",
        "float16", "float32", "float64", "complex64", "complex128")]
    return numbers, numpy_type("str_"), numpy_type("ndarray")


def variable_preview(value):
    numbers, string, ndarray = numpy_types()
    pandas = loaded("pandas")
    reply = {"truncated": False}

    # Only strings are literal text. Null means missing and false means unsupported.
    def text(item):
        kind = type(item)
        if item is None or item is pandas.get("NA") or item is pandas.get("NaT"):
            return None
        if any(kind is cls for cls in numbers):
            item = item.item()
            kind = type(item)
        if kind is str or kind is string:
            if str.__len__(item) > 200:
                reply["truncated"] = True
                item = str.__getitem__(item, slice(199)) + "…"
            return str.__getitem__(item, slice(200)).encode("utf8", "replace").decode("utf8")
        if kind is float and item != item:
            return None
        if kind is int and item.bit_length() > 660:
            reply["truncated"] = True
            return "…"
        if kind is bool or kind is int or kind is float or kind is complex:
            return str(item)
        return False

    if type(value) is not pandas.get("DataFrame") or type(value) is not loaded("pandas.core.frame").get("DataFrame"):
        reply.update(kind="scalar", value=text(value))
        return reply

    # Indexing a frame can copy user attrs or invoke custom extension arrays.
    # Allow only standard axes and storage, and read by position, not label.
    arrays = loaded("pandas.arrays")
    blocks = loaded("pandas.core.internals.blocks")

    def axis(index):
        if type(index) is pandas.get("RangeIndex") and type(index._range) is range:
            return index._range
        if type(index) is pandas.get("Index"):
            data = index._data
            if type(data) is arrays.get("StringArray"):
                data = data._ndarray
            if type(data) is ndarray:
                return data
        raise ValueError()

    def column(i):
        block = manager.blocks[manager.blknos[i]]
        if (type(block) is blocks.get("NumpyBlock") and type(block.values) is ndarray
                and block.values.dtype.kind in "biufcO"):
            return block.values[manager.blklocs[i]]
        if type(block) is blocks.get("ExtensionBlock"):
            data = block.values
            if type(data) is arrays.get("StringArray") and type(data._ndarray) is ndarray:
                return data._ndarray
            if (any(type(data) is arrays.get(name) for name in ("IntegerArray", "BooleanArray", "FloatingArray"))
                    and type(data._data) is ndarray and type(data._mask) is ndarray):
                return data
        return None

    try:
        manager = value._mgr
        if (type(manager) is not loaded("pandas.core.internals.managers").get("BlockManager")
                or type(manager.axes) is not list or type(manager.blocks) is not tuple):
            raise ValueError()
        labels, index = map(axis, manager.axes)
        rows, columns = len(index), len(labels)
        width = min(columns, 10)
        head = [text(labels[i]) for i in range(width)]
        sample = [column(i) for i in range(width)]
        data = []
        remaining = 60 * 1024 - len(json.dumps(head))
        for row in range(min(rows, 20) if width else 0):
            cells = [text(col[row]) if col is not None else False for col in sample]
            remaining -= len(json.dumps(cells)) + 2
            if remaining < 0:
                break
            data.append(cells)
        if width < columns or (width and len(data) < rows):
            reply["truncated"] = True
        return dict(reply, kind="table", rows=rows, columns=columns, head=head, data=data)
    except (AttributeError, IndexError, TypeError, ValueError, OverflowError):
        return {"kind": "scalar", "value": False, "truncated": False}


def launch_kernel():
    # Mirror ipykernel_launcher, registering the optional handler outside user_ns.
    from importlib.util import find_spec
    if sys.path[0] == "" or Path(sys.path[0]) == Path.cwd():
        del sys.path[0]
    sys.argv[:2] = [find_spec("ipykernel_launcher").origin]
    from ipykernel.kernelapp import IPKernelApp
    app = IPKernelApp.instance()
    app.initialize()

    listing, identities, expiry = None, [], None

    def release():
        nonlocal listing, expiry
        listing = None
        identities.clear()
        if expiry is not None:
            expiry.cancel()
            expiry = None

    def receive(stream, ident, message):
        nonlocal listing, expiry
        session = app.kernel.session
        try:
            args = message["content"]
            if set(args) == {"release"}:
                if args["release"] == listing:
                    release()
                return
            if getattr(session, "debug", False) or type(args.get("listing")) is not str:
                raise ValueError()
            shell = app.kernel.shell
            if set(args) == {"listing"}:
                release()
                listing = args["listing"]
                # Bound retention even if the host disappears without closing the panel.
                expiry = asyncio.get_running_loop().call_later(60, release)
                result = variable_list(shell, identities)
            elif (set(args) == {"listing", "index"} and args["listing"] == listing
                  and type(args["index"]) is int and 0 <= args["index"] < len(identities)
                  and type(shell.user_ns) is dict):
                identity = identities[args["index"]]
                if identity is False:
                    # Report the limit only on selection. Other references remain valid.
                    result = {"kind": "capacity"}
                elif identity is None:
                    result = {"kind": "scalar", "value": False, "truncated": False}
                else:
                    name, ref = identity
                    original = ref
                    if type(ref) is weakref.ReferenceType:
                        original = ref()
                        if original is None:
                            raise ValueError()
                    # Do not hash, compare or evaluate arbitrary keys. Re-read the
                    # selected object so in-place edits are visible on re-selection.
                    if not any(k is name and v is original for k, v in shell.user_ns.items()):
                        raise ValueError()
                    result = variable_preview(original)
            else:
                raise ValueError()
            reply = session.msg("viewer_list_reply", content=result, parent=message)
            if sum(map(len, session.serialize(reply, ident))) > 65536:
                raise ValueError()
        except Exception:
            release()
            reply = session.msg("viewer_list_reply", content={}, parent=message)
        session.send(stream, reply, ident=ident)

    handlers = getattr(getattr(app, "kernel", None), "shell_handlers", None)
    if type(handlers) is dict and "viewer_list_request" not in handlers:
        handlers["viewer_list_request"] = receive
    app.start()


if __name__ == "__main__" and sys.argv[1:2] == ["--viewer-kernel"]:
    launch_kernel()
    sys.exit(0)


from jupyter_client import AsyncKernelManager
from jupyter_client.kernelspec import KernelSpec, KernelSpecManager


class LocalPython(KernelSpecManager):
    def get_kernel_spec(self, kernel_name):
        # Ignore notebook metadata, shell PATH and third-party kernelspec commands.
        launcher = (["-m", "ipykernel_launcher"] if sys.argv[1] == "--verify"
                    else [str(Path(__file__).resolve()), "--viewer-kernel"])
        return KernelSpec(language="python", display_name="Python",
                          argv=[sys.executable, "-I", "-B", "-X", "utf8", *launcher,
                                "-f", "{connection_file}"])


def send(job, **fields):
    print(json.dumps(dict(job=job, **fields)), flush=True)


async def list_variables(client, key, selection):
    async def read():
        message = client.session.msg("viewer_list_request", content=selection or {"listing": key})
        msg_id = message["header"]["msg_id"]
        client.shell_channel.send(message)
        while True:
            event = await client.get_iopub_msg()
            if (event["parent_header"].get("msg_id") == msg_id and event["msg_type"] == "status"
                    and event["content"]["execution_state"] == "idle"):
                break
        while True:
            reply = await client.get_shell_msg()
            if reply["parent_header"].get("msg_id") == msg_id:
                return reply["content"] if reply["msg_type"] == "viewer_list_reply" else None

    # A missing handler or a slow reply must never enter the execution timeout path.
    try:
        result = await asyncio.wait_for(read(), 2)
        line = json.dumps({"query": key, "variables": result})
        if len(line.encode("utf8")) + len(os.linesep) > 65536:
            raise ValueError()
    except Exception:
        line = json.dumps({"query": key})
    print(line, flush=True)


async def execute(client, request, started, stopped):
    key = request["job"]
    begin = time.monotonic()
    # No await between this check and dispatch. A cancelled cell has no result or count.
    if stopped.is_set():
        return dict(cancelled=True)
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
                started.clear()
                break
            continue
        if kind == "execute_input":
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
        try:
            reply = await client.get_shell_msg(timeout=15)
        except Empty:
            if stopped.is_set():
                # Matching idle was observed but the interrupted reply is missing.
                return dict(unconfirmed=True)
            raise
        if reply["parent_header"].get("msg_id") == msg_id:
            break
    if truncated:
        send(key, output=dict(output_type="stream", name="stderr", text="输出已截断。"))
    return dict(duration_ms=round((time.monotonic() - begin) * 1000),
                execution_count=reply["content"].get("execution_count"),
                interrupted=stopped.is_set() and reply["content"].get("ename") == "KeyboardInterrupt",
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
    client = job = interrupt = incoming = query = None
    started = asyncio.Event()
    stopped = asyncio.Event()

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
        return await asyncio.wait_for(execute(client, request, started, stopped), 120)

    async def stop():
        # Busy precedes execute_input. Don't signal the kernel while it sets up
        # the request, or after an idle event has already ended this execution.
        await started.wait()
        if started.is_set():
            await manager.interrupt_kernel()

    async def read_command():
        nonlocal interrupt
        while line := await reader.readline():
            request = json.loads(line)
            if not request.get("interrupt"):
                return request
            if job and request["job"] == key and not interrupt:
                stopped.set()
                interrupt = asyncio.create_task(stop())
        stopped.set()

    try:
        incoming = asyncio.create_task(read_command())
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
                request = incoming.result()
                if request is None:
                    break
                # Register the next reader only once the job can be assigned
                # without yielding, so a queued stop cannot miss its target.
                if job is None and query:
                    query.cancel()
                    await asyncio.gather(query, return_exceptions=True)
                    query = None
                incoming = asyncio.create_task(read_command())
                if job is None:
                    if "release" in request:
                        if client is not None:
                            try:
                                client.shell_channel.send(client.session.msg(
                                    "viewer_list_request", content={"release": request["release"]}))
                            except Exception:
                                pass  # The kernel's expiry still applies. Never block execution.
                        continue
                    if "query" in request:
                        if client is not None:
                            query = asyncio.create_task(list_variables(client, request["query"], request.get("selection")))
                        continue
                    key = request["job"]
                    started.clear()
                    stopped.clear()
                    job = asyncio.create_task(run(request))
    finally:
        for task in (interrupt, incoming, job, query):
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

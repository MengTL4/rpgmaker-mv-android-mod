"""Short Perfetto recording around the timed part of suite525, on this tablet only."""
from contextlib import contextmanager
from pathlib import Path
import secrets
import subprocess
import time


@contextmanager
def capture(serial, out):
    def adb(*args, data=None, timeout=40):
        return subprocess.check_output(['adb', '-s', serial, *args], input=data, timeout=timeout).decode().strip()

    def shell(cmd):
        return adb('shell', cmd)

    cfg = Path(__file__).with_suffix('.pbtxt').read_bytes()
    # The duration bounds the lifetime even if the workstation disconnects.
    cfg += b'\nduration_ms: 90000\n'
    remote = '/data/misc/perfetto-traces/pa525-' + secrets.token_hex(8)
    pid = int(adb('shell', 'perfetto -D --txt -c - -o ' + remote, data=cfg))
    if pid <= 1:
        raise RuntimeError('Perfetto did not start')
    try:
        yield
    finally:
        # Never stop any other recording, even if this PID has been reused.
        shell(f'if grep -aqF {remote} /proc/{pid}/cmdline 2>/dev/null; then kill -INT {pid}; fi')
        for _ in range(40):
            if shell(f'if [ -e /proc/{pid} ]; then echo running; fi') != 'running':
                break
            time.sleep(.2)
        else:
            raise RuntimeError('Recording has not flushed yet: ' + remote)
        path = out.with_suffix('.pftrace')
        expected = int(shell('stat -c %s ' + remote))
        adb('pull', remote, str(path), timeout=180)
        if not expected or path.stat().st_size != expected:
            raise RuntimeError('Incomplete trace: ' + remote)
        shell('rm -f ' + remote)

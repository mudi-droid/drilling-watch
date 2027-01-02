# Copyright 2026 DataRobot, Inc.
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#   http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.
"""Run a command with a private SESSION_SECRET_KEY.

The app and the agent sign who the user is with this key. ``.env.template`` is public, so
a copied ``.env`` starts with a key anyone can read. The first local start or deploy
replaces it with a random one, and everything after that uses the same key. A key that is
already private is never changed, and the key is never printed.

This wraps the command instead of running before it, because Task has already read
``.env`` by then and would pass on the old key.

Usage: python with_private_key.py COMMAND [ARGUMENT...]
"""

import os
import re
import secrets
import subprocess
import sys
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

NAME = "SESSION_SECRET_KEY"
ROOT = Path(__file__).resolve().parents[1]
_LINE = re.compile(rf"^(?:export[ \t]+)?{NAME}[ \t]*=(.*)$", re.MULTILINE)


def _key_in(text: str) -> str:
    """The key in the text of a .env file, or "" if it has none. The last one wins."""
    values: list[str] = _LINE.findall(text)
    return values[-1].strip().strip("\"'") if values else ""


@contextmanager
def _one_at_a_time(path: Path) -> Iterator[None]:
    """``dr run dev`` starts every service at once, and they have to agree on one key."""
    try:
        import fcntl
    except ImportError:  # Windows
        yield
        return
    with path.open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def _replace(path: Path, text: str) -> None:
    """Swap the file in one go, so nothing reads half of it."""
    handle, temporary = tempfile.mkstemp(dir=path.parent, prefix=".env.")
    try:
        with os.fdopen(handle, "w") as file:
            file.write(text)
        os.chmod(temporary, path.stat().st_mode)
        os.replace(temporary, path)
    except BaseException:
        os.unlink(temporary)
        raise


def private_key(current: str, root: Path = ROOT) -> str:
    """``current`` if it's private. Otherwise the key in .env, made private first."""
    public = {"", _key_in((root / ".env.template").read_text())}
    env_file = root / ".env"
    if current not in public or not env_file.exists():
        return current
    with _one_at_a_time(root / ".env.lock"):
        text = env_file.read_text()
        key = _key_in(text)
        if key not in public:
            return key
        key = secrets.token_hex(64)
        line = f"{NAME}={key}"
        if _LINE.search(text):
            text = _LINE.sub(line, text)
        else:
            text = f"{text.rstrip()}\n{line}\n"
        _replace(env_file, text)
        print(f"Made a private {NAME} and saved it in .env", file=sys.stderr)
        return key


def main(command: list[str]) -> int:
    if not command:
        print("Usage: with_private_key.py COMMAND [ARGUMENT...]", file=sys.stderr)
        return 2
    if key := private_key(os.environ.get(NAME, "")):
        os.environ[NAME] = key
    if os.name == "nt":
        return subprocess.call(command)
    os.execvp(command[0], command)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

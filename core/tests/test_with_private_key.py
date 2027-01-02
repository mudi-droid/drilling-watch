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
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).parents[1] / "with_private_key.py"
REPO = SCRIPT.parents[1]
PUBLIC = "public-key-from-the-template"
PRIVATE = re.compile(r"[0-9a-f]{128}")
SHOW = [sys.executable, "-c", "import os; print(os.environ['SESSION_SECRET_KEY'])"]


@pytest.fixture
def project(tmp_path: Path) -> Path:
    (tmp_path / "core").mkdir()
    (tmp_path / "core" / SCRIPT.name).write_text(SCRIPT.read_text())
    settings = f"A=1\nSESSION_SECRET_KEY={PUBLIC}\nB='two'\n"
    (tmp_path / ".env.template").write_text(settings)
    (tmp_path / ".env").write_text(settings)
    return tmp_path


def start(project: Path, key: str = PUBLIC) -> subprocess.Popen[str]:
    return subprocess.Popen(
        [sys.executable, str(project / "core" / SCRIPT.name), *SHOW],
        env={**os.environ, "SESSION_SECRET_KEY": key},
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )


def test_the_public_key_is_replaced_once_and_never_printed(project: Path) -> None:
    (project / ".env").chmod(0o600)
    out, messages = start(project).communicate()
    key = out.strip()

    assert PRIVATE.fullmatch(key)
    assert key not in messages
    saved = (project / ".env").read_text()
    assert saved == f"A=1\nSESSION_SECRET_KEY={key}\nB='two'\n"
    assert (project / ".env").stat().st_mode & 0o777 == 0o600
    # Even when Task still passes the old key.
    assert start(project).communicate()[0].strip() == key


def test_services_that_start_together_share_one_key(project: Path) -> None:
    running = [start(project) for _ in range(8)]
    keys = {process.communicate()[0].strip() for process in running}

    assert len(keys) == 1
    assert PRIVATE.fullmatch(keys.pop())


@pytest.mark.parametrize(
    "line", ["SESSION_SECRET_KEY=mine", 'SESSION_SECRET_KEY="mine"']
)
def test_a_private_key_is_kept(project: Path, line: str) -> None:
    (project / ".env").write_text(line + "\n")

    assert start(project, key="mine").communicate()[0].strip() == "mine"
    assert start(project).communicate()[0].strip() == "mine"
    assert (project / ".env").read_text() == line + "\n"


@pytest.mark.parametrize("settings", ["A=1", "A=1\nSESSION_SECRET_KEY=\n"])
def test_a_missing_key_is_added(project: Path, settings: str) -> None:
    (project / ".env").write_text(settings)
    key = start(project, key="").communicate()[0].strip()

    assert PRIVATE.fullmatch(key)
    assert (project / ".env").read_text() == f"A=1\nSESSION_SECRET_KEY={key}\n"


def test_the_exit_code_is_passed_on(project: Path) -> None:
    script = str(project / "core" / SCRIPT.name)
    command = [sys.executable, script, sys.executable, "-c", "raise SystemExit(3)"]

    assert subprocess.run(command).returncode == 3


@pytest.mark.parametrize(
    ("taskfile", "command"),
    [
        ("agent/Taskfile.yml", "nat dragent serve"),
        ("fastapi_server/Taskfile.yaml", "uvicorn app.main:app"),
        ("mcp_server/Taskfile.yaml", "app/main.py"),
        ("infra/Taskfile.yaml", "pulumi up"),
    ],
)
def test_every_start_and_deploy_uses_it(taskfile: str, command: str) -> None:
    lines = [
        line
        for line in (REPO / taskfile).read_text().splitlines()
        if command in line and "{{.UV_CMD}} run" in line
    ]

    assert lines
    assert all(SCRIPT.name in line for line in lines)

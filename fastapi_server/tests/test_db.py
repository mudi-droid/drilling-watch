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
"""The SQLite file and its copy in DataRobot storage."""

import asyncio
import shutil
import sqlite3
import time
from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from sqlalchemy import text

from app import db as db_module
from app.db import DBCtx, create_db_ctx


class FakeStorage:
    """Slow storage on a disk folder, counting what it's asked to do."""

    def __init__(self, remote: Path) -> None:
        self.remote = remote
        self.calls: list[str] = []
        self.failures = 0

    def exists(self, path: str) -> bool:
        return self.remote.exists()

    def get(self, source: str, target: str) -> None:
        self.calls.append("get")
        time.sleep(0.05)
        shutil.copyfile(self.remote, target)

    def put(self, source: str, target: str) -> None:
        self.calls.append("put")
        time.sleep(0.05)
        if self.failures:
            self.failures -= 1
            raise OSError("storage is down")
        shutil.copyfile(source, self.remote)

    def rows(self) -> int:
        connection = sqlite3.connect(self.remote)
        try:
            return int(connection.execute("select count(*) from note").fetchone()[0])
        finally:
            connection.close()


@pytest.fixture
def storage(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> FakeStorage:
    fake = FakeStorage(tmp_path / "remote.db")
    connection = sqlite3.connect(fake.remote)
    connection.execute("create table note (id integer primary key)")
    connection.commit()
    connection.close()
    monkeypatch.setattr(db_module, "all_env_variables_present", lambda: True)
    monkeypatch.setattr(db_module, "DRFileSystem", lambda: fake)
    monkeypatch.setattr(DBCtx, "_RETRY_SECONDS", 0.01)
    return fake


@pytest.fixture
async def ctx(storage: FakeStorage, tmp_path: Path) -> AsyncIterator[DBCtx]:
    ctx = await create_db_ctx(f"sqlite+aiosqlite:///{tmp_path / 'local.db'}")
    yield ctx
    await ctx.shutdown()


async def _add(ctx: DBCtx) -> None:
    async with ctx.session(writable=True) as session:
        await session.execute(text("insert into note default values"))
        await session.commit()


async def _count(ctx: DBCtx) -> int:
    async with ctx.session() as session:
        return int((await session.execute(text("select count(*) from note"))).scalar())  # type: ignore[arg-type]


async def test_many_people_at_once_lose_nothing(
    ctx: DBCtx, storage: FakeStorage
) -> None:
    async def person() -> None:
        for _ in range(10):
            await _add(ctx)
            await _count(ctx)

    await asyncio.gather(*[person() for _ in range(8)])
    assert await _count(ctx) == 80
    await ctx.shutdown()
    assert storage.rows() == 80
    assert storage.calls.count("get") == 1
    assert storage.calls.count("put") < 20


async def test_saved_notes_come_back_after_a_restart(
    ctx: DBCtx, storage: FakeStorage, tmp_path: Path
) -> None:
    await _add(ctx)
    await ctx.shutdown()
    again = await create_db_ctx(f"sqlite+aiosqlite:///{tmp_path / 'fresh.db'}")
    assert await _count(again) == 1
    await again.shutdown()


async def test_a_failed_save_is_tried_again(ctx: DBCtx, storage: FakeStorage) -> None:
    storage.failures = 2
    await _add(ctx)
    await ctx.shutdown()
    assert storage.rows() == 1

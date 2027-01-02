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

import logging
import sqlite3
from asyncio import Lock, Task, create_task, sleep, to_thread, wait_for
from contextlib import asynccontextmanager, closing, nullcontext
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import AsyncGenerator, cast

from core.persistent_fs.dr_file_system import (
    DRFileSystem,
    all_env_variables_present,
)
from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker, create_async_engine
from sqlalchemy.orm import UOWTransaction
from sqlmodel.ext.asyncio.session import AsyncSession

logger = logging.getLogger()

_SHUTDOWN_SAVE_SECONDS = 20.0


def _prepare_persistence_storage(
    engine: AsyncEngine,
) -> tuple[DRFileSystem, str] | tuple[None, None]:
    if not all_env_variables_present():
        return None, None

    if "sqlite" not in engine.url.drivername:
        return None, None
    if not engine.url.database or ":memory:" == engine.url.database:
        return None, None

    file_path = engine.url.database
    persistent_fs = DRFileSystem()
    return persistent_fs, file_path


class DBCtx:
    """Database sessions, with a SQLite file saved to DataRobot storage.

    The local file is the one in use. It is fetched from storage once, before the first
    session, and a copy is saved back in the background after changes. Fetching it around
    each session made every chat turn wait on dozens of transfers, and could replace the
    file while another session was writing to it.

    This relies on one running copy of the app, which is the default. Use a database
    server for more than one.
    """

    _RETRY_SECONDS = 5.0

    def __init__(self, engine: AsyncEngine):
        self.engine = engine

        self._session = async_sessionmaker(
            autoflush=False,
            class_=AsyncSession,
            bind=engine,
            expire_on_commit=False,
        )

        self._persistence_fs: DRFileSystem | None
        self._db_path: str | None
        self._persistence_fs, self._db_path = _prepare_persistence_storage(engine)

        self._lock: Lock | nullcontext = nullcontext()  # type: ignore[type-arg]
        if self._persistence_fs:
            self._lock = Lock()

        self._fetched = self._persistence_fs is None
        self._fetch_lock = Lock()
        self._unsaved = False
        self._save_task: Task[None] | None = None

    async def _fetch_once(self) -> None:
        if self._fetched:
            return
        async with self._fetch_lock:
            if not self._fetched:
                await to_thread(self._fetch)
                self._fetched = True

    def _fetch(self) -> None:
        fs, db_path = cast(DRFileSystem, self._persistence_fs), cast(str, self._db_path)
        if fs.exists(db_path):
            fs.get(db_path, db_path)

    def _save(self) -> None:
        """Save a consistent copy, even while the app is writing."""
        fs, db_path = cast(DRFileSystem, self._persistence_fs), cast(str, self._db_path)
        with TemporaryDirectory() as folder:
            copy_path = str(Path(folder) / "copy.db")
            with (
                closing(sqlite3.connect(db_path)) as source,
                closing(sqlite3.connect(copy_path)) as copy,
            ):
                source.backup(copy)
            fs.put(copy_path, db_path)

    async def _save_until_done(self) -> None:
        """One save at a time. Changes made during a save are covered by the next."""
        while self._unsaved:
            self._unsaved = False
            try:
                await to_thread(self._save)
            except Exception:
                logger.exception("Could not save the database; trying again")
                self._unsaved = True
                await sleep(self._RETRY_SECONDS)

    def _save_soon(self) -> None:
        if not self._persistence_fs:
            return
        self._unsaved = True
        if self._save_task is None or self._save_task.done():
            self._save_task = create_task(self._save_until_done())

    @asynccontextmanager
    async def _read_session(self) -> AsyncGenerator[AsyncSession, None]:
        def prevent_writes(
            session_: AsyncSession, flush_context: UOWTransaction, instances: None
        ) -> None:
            if session_.dirty or session_.new or session_.deleted:
                raise RuntimeError(
                    "This session is read-only and cannot perform writes."
                )

        await self._fetch_once()
        async with self._session() as session:
            event.listen(session.sync_session, "before_flush", prevent_writes)
            yield session

    @asynccontextmanager
    async def _write_session(self) -> AsyncGenerator[AsyncSession, None]:
        await self._fetch_once()
        async with self._lock:
            try:
                async with self._session() as session:
                    yield session
            finally:
                # Also after an error: the session may have committed before it.
                self._save_soon()

    @asynccontextmanager
    async def session(
        self, writable: bool = False
    ) -> AsyncGenerator[AsyncSession, None]:
        session_context = self._write_session if writable else self._read_session
        async with session_context() as session:
            yield session

    async def shutdown(self) -> None:
        """
        Save the last changes, then close all pooled connections.
        Call this on application shutdown.
        """
        if self._save_task and not self._save_task.done():
            try:
                await wait_for(self._save_task, timeout=_SHUTDOWN_SAVE_SECONDS)
            except TimeoutError:
                logger.error("The app stopped before the last changes were saved")
        await self.engine.dispose()


async def create_db_ctx(db_url: str, log_sql_stmts: bool = False) -> DBCtx:
    async_engine = create_async_engine(
        db_url,
        echo=log_sql_stmts,
    )

    async with async_engine.begin() as conn:
        # testing DB credentials...
        await conn.execute(text("select '1'"))

    return DBCtx(async_engine)

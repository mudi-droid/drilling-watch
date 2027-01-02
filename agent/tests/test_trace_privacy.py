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
"""Request headers must not reach exported spans or the log."""

import asyncio
import logging

import pytest
from nat.builder.context import ContextState
from nat.data_models.intermediate_step import (
    IntermediateStep,
    IntermediateStepPayload,
    IntermediateStepType,
)
from nat.data_models.invocation_node import InvocationNode
from nat.data_models.span import Span
from nat.observability.exporter.span_exporter import SpanExporter
from nat.runtime.user_metadata import RequestAttributes
from starlette.datastructures import Headers

import agent.register  # noqa: F401  (applies the change, as the server does)

SECRET = "not-a-real-key"
NAMES = (
    "authorization",
    "x-datarobot-api-key",
    "x-datarobot-identity-token",
    "cookie",
    "x-any-other-header",
)


class _Exporter(SpanExporter[Span, Span]):
    def __init__(self, context_state: ContextState) -> None:
        super().__init__(context_state=context_state)
        self.exported: list[Span] = []

    async def export_processed(self, item: Span | list[Span]) -> None:
        self.exported.extend(item if isinstance(item, list) else [item])


def _step(kind: IntermediateStepType, uuid: str, parent: str) -> IntermediateStep:
    return IntermediateStep(
        parent_id=parent,
        function_ancestry=InvocationNode(function_id="f", function_name="f"),
        payload=IntermediateStepPayload(event_type=kind, UUID=uuid, name="w"),
    )


def test_headers_stay_out_of_spans_and_logs(caplog: pytest.LogCaptureFixture) -> None:
    request = RequestAttributes()
    request._request.method = "POST"
    request._request.headers = Headers({name: SECRET for name in NAMES})
    request._request.cookies = {"session": SECRET}

    async def run() -> list[Span]:
        state = ContextState()
        state.metadata.set(request)
        exporter = _Exporter(state)
        start, end = (
            IntermediateStepType.WORKFLOW_START,
            IntermediateStepType.WORKFLOW_END,
        )
        async with exporter.start():
            exporter.export(_step(start, "parent", "root"))
            exporter.export(_step(start, "child", "parent"))
            exporter.export(_step(end, "parent", "root"))
            await asyncio.sleep(0.2)
        return exporter.exported

    with caplog.at_level(logging.DEBUG):
        spans = asyncio.run(run())

    assert len(spans) == 1
    assert "POST" in str(spans[0].attributes["nat.metadata"])
    assert SECRET not in str(spans)
    assert "Not all spans were closed" in caplog.text
    assert SECRET not in caplog.text
    for name in NAMES:
        assert name not in str(spans)
        assert name not in caplog.text
    # The agent itself still reads them.
    assert request.headers is not None
    assert request.headers["authorization"] == SECRET

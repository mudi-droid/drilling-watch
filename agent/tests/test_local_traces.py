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
"""A local run's traces need the Use Case's id. A deployment's must be left alone."""

import os

import pytest

from agent.local_traces import name_local_traces

HEADERS = "OTEL_EXPORTER_OTLP_HEADERS"


@pytest.fixture(autouse=True)
def setup_done(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("MLOPS_DEPLOYMENT_ID", "WORKLOAD_ID"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv(HEADERS, "")
    monkeypatch.setenv("OTEL_ENTITY_ID", "experiment_container-abc")
    monkeypatch.setenv("DATAROBOT_API_TOKEN", "not-a-real-key")


def test_a_local_run_names_its_use_case():
    name_local_traces()
    assert os.environ[HEADERS] == (
        "x-datarobot-entity-id=experiment_container-abc,"
        "x-datarobot-api-key=not-a-real-key"
    )


def test_headers_already_set_are_kept(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv(HEADERS, "mine=1")
    name_local_traces()
    assert os.environ[HEADERS] == "mine=1"


def test_a_deployment_is_left_alone(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("MLOPS_DEPLOYMENT_ID", "123")
    name_local_traces()
    assert os.environ[HEADERS] == ""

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
"""Send traces from a local run to the project's Use Case."""

import os

from agent.config import Config


def name_local_traces() -> None:
    """Deployed, the trace exporter names itself from the deployment's id. A local run has
    none, so DataRobot refuses its traces with a 401. Setup saves the Use Case's id as
    OTEL_ENTITY_ID in pulumi_config.json, and ``Config`` builds the headers from it.
    Anything already set in the environment wins.
    """
    if os.environ.get("MLOPS_DEPLOYMENT_ID") or os.environ.get("WORKLOAD_ID"):
        return
    if os.environ.get("OTEL_EXPORTER_OTLP_HEADERS"):
        return
    if headers := Config().otel_exporter_otlp_headers:
        os.environ["OTEL_EXPORTER_OTLP_HEADERS"] = headers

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
"""Pulumi prints its outputs, so a secret has to be marked as one."""

import re
from pathlib import Path

import pytest

INFRA = Path(__file__).parents[2] / "infra"
SECRETS = ("SESSION_SECRET_KEY", "DATABASE_URI")


@pytest.mark.parametrize("name", SECRETS)
def test_secrets_are_exported_as_secrets(name: str) -> None:
    pattern = rf"pulumi\.export\(\s*\"?{name}\"?,\s*(\S+)"
    values = [
        value
        for path in INFRA.glob("*.py")
        for value in re.findall(pattern, path.read_text())
    ]

    assert values
    assert all(value.startswith("pulumi.Output.secret(") for value in values)

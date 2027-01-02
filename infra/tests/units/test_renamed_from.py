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
import pulumi

from infra import renamed_from


def test_an_existing_stack_keeps_a_renamed_resource():
    """Without the old name as an alias, Pulumi would delete the resource and make a new one."""
    options = renamed_from("Old name [stack]", delete_before_replace=True)
    (alias,) = options.aliases
    assert isinstance(alias, pulumi.Alias)
    assert alias.name == "Old name [stack]"
    assert options.delete_before_replace is True

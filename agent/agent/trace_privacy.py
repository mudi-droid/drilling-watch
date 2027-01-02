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
"""Keep request headers out of traces and logs."""

from typing import Any

from nat.runtime.user_metadata import RequestAttributes

_PRIVATE = ("headers", "cookies")
_to_dict = RequestAttributes.to_dict


def _to_dict_without_headers(self: RequestAttributes) -> dict[str, Any]:
    return {k: v for k, v in _to_dict(self).items() if k not in _PRIVATE}


def keep_headers_out_of_traces() -> None:
    """NAT copies ``RequestAttributes.to_dict()`` into every span, and logs it when a
    span is left open. Only tracing calls ``to_dict``. The agent reads headers from the
    ``headers`` property, which is unchanged.
    """
    RequestAttributes.to_dict = _to_dict_without_headers  # type: ignore[method-assign]

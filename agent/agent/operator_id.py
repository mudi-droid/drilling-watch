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
"""Who is using the app, so each person gets their own clock and decisions.

The app's server sends every agent request with a signed header saying who is signed in.
Only that header is trusted: it is signed with SESSION_SECRET_KEY, which the app and the
agent share. A plain user id header, or one with a bad signature, is ignored.
"""

import hashlib
import logging

from datarobot_genai.dragent.context import extract_authorization_from_context

logger = logging.getLogger(__name__)

# The identities DataRobot itself vouches for, best first. Keep in step with
# ProviderType in fastapi_server/app/users/identity.py.
_TRUSTED_PROVIDERS = ("datarobot_user", "datarobot_ext_email")


def current_operator() -> str | None:
    """A stable, unreadable id for the signed-in person. None when the request names
    nobody, as in tests and direct calls to the agent: those share one clock.

    It is a hash because it ends up in a file name, and the identity can be an email.
    The app's own user number is not used: it starts again with a new database, so it
    could hand one person's decisions to another.
    """
    context = extract_authorization_from_context()
    if not context:
        return None
    identities = {i["provider_type"]: i for i in context.get("identities") or []}
    for provider in _TRUSTED_PROVIDERS:
        if identity := identities.get(provider):
            name = f"{provider}:{identity['provider_user_id']}"
            return hashlib.sha256(name.encode()).hexdigest()[:32]
    logger.warning(
        "The signed-in user has no DataRobot identity; using the shared clock"
    )
    return None

"""Shared session fixture for the Python harnesses (the Node suites use session-fixture.mjs).

Members are real rows with real sessions. Two ways in, both producing a session cookie that the Worker
checks exactly as it checks a production one:
  * preview.mjs --local-admin-fixture: send header x-preview-member: <member id>; the preview turns it into
    a local session. Members are seeded with MT_PREVIEW_MEMBERS. Only the preview reads that header.
  * a Node test host that mints sessions itself prints each member's cookie; send it with cookie_headers().
"""
import json
import uuid

# Must equal previewAdminId in scripts/preview.mjs: the local fixture's seeded Admin.
OWNER_ID = '00000000-0000-4000-8000-000000000001'
_NAMESPACE = uuid.UUID('7a1f3c52-9d2e-4b6a-8f01-5c3e2d9a4b10')


def member_id(key):
    """The member id for a fixture key. 'owner' is the preview's own Admin; other keys get a stable uuid."""
    return OWNER_ID if key == 'owner' else str(uuid.uuid5(_NAMESPACE, key))


def fixture(key):
    """Request headers for a fixture person. A falsy key is nobody: the preview sends no session at all."""
    return {'x-preview-member': member_id(key) if key else ''}


def cookie_headers(cookie):
    """Request headers carrying a session cookie that a Node test host handed out."""
    return {'Cookie': cookie}


def member(key, role, status='active', position_id=None):
    """One seed row for MT_PREVIEW_MEMBERS. Status pending or revoked has no role."""
    row = {'id': member_id(key), 'subject': 'fixture-' + key, 'name': 'Example ' + key,
           'email': key + '@example.invalid', 'role': role, 'status': status}
    if position_id:
        row['positionId'] = position_id
    return row


def members_env(rows):
    """Environment entry that seeds the preview with these members."""
    return {'MT_PREVIEW_MEMBERS': json.dumps(list(rows))}

from test_chat_flow import account
from test_peer_classwork import client  # noqa: F401


def test_update_profile_uses_the_authenticated_account_and_valid_timezone(client):
    auth, _, _ = account(client, "settings-profile")
    other, _, _ = account(client, "settings-other")
    url = "/api/v1/auth/me"
    response = client.patch(url, headers=auth, json={"full_name": "Otra cuenta", "timezone": "Invalid/Zone"})
    assert response.status_code == 422
    response = client.patch(url, headers=auth, json={"full_name": "Nombre actualizado", "timezone": "Europe/Madrid"})
    assert response.status_code == 200
    assert client.get(url, headers=auth).json()["full_name"] == "Nombre actualizado"
    assert client.get(url, headers=auth).json()["timezone"] == "Europe/Madrid"
    assert client.get(url, headers=other).json()["full_name"] == "settings-other"


def test_password_change_requires_previous_password_and_rotates_access_token(client):
    auth, data, _ = account(client, "settings-password")
    route = "/api/v1/auth/password"
    new = "AnotherSettingTestPass123"
    failed = client.put(route, headers=auth, json={"current_password": "IncorrectFixture", "new_password": new})
    assert failed.status_code == 400
    assert new not in failed.text
    assert client.get("/api/v1/auth/me", headers=auth).status_code == 200
    updated = client.put(route, headers=auth, json={"current_password": "ChatPassword123", "new_password": new})
    assert updated.status_code == 200
    assert new not in updated.text
    assert client.get("/api/v1/auth/me", headers=auth).status_code == 401
    assert client.get("/api/v1/auth/me", headers={
        "Authorization": "Bearer " + updated.json()["access_token"],
    }).status_code == 200
    assert client.post("/api/v1/auth/login", json={"email": data["email"], "password": new}).status_code == 200

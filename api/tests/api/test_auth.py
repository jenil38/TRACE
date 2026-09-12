"""Authentication, tokens and role permissions."""

from __future__ import annotations

import pytest

from tests.conftest import PASSWORD, auth


class TestRegistration:
    def test_first_user_becomes_admin(self, client):
        response = client.post(
            "/api/v1/auth/register",
            json={"email": "first@acme.test", "password": PASSWORD,
                  "displayName": "First User", "organisation": "Acme"},
        )
        assert response.status_code == 201
        assert response.json()["user"]["role"] == "ADMIN"

    def test_cannot_join_an_existing_organisation(self, client, admin):
        """The organisation was resolved from an attacker-controlled string, so
        naming an existing tenant attached the account to it."""
        response = client.post(
            "/api/v1/auth/register",
            json={"email": "sneaky@test.example", "password": PASSWORD,
                  "displayName": "Sneaky", "organisation": "Test Org", "role": "ADMIN"},
        )
        assert response.status_code == 403

    @pytest.mark.parametrize("requested", ["ADMIN", "REVIEWER", "ANALYST"])
    def test_registration_ignores_the_requested_role(self, client, requested):
        """Creating a *new* organisation makes you its admin because there is
        nobody else to grant it. The requested role is never consulted - asking
        for REVIEWER previously granted `review:act` and `case:decide`."""
        response = client.post(
            "/api/v1/auth/register",
            json={"email": f"founder-{requested.lower()}@brandnew-{requested.lower()}.test",
                  "password": PASSWORD, "displayName": "Founder",
                  "organisation": f"Brand New {requested}", "role": requested},
        )
        assert response.status_code == 201
        assert response.json()["user"]["role"] == "ADMIN"

    def test_duplicate_email_conflicts(self, client, admin):
        response = client.post(
            "/api/v1/auth/register",
            json={"email": "admin@test.example", "password": PASSWORD,
                  "displayName": "Copy", "organisation": "Test Org"},
        )
        assert response.status_code in (403, 409)

    def test_email_is_globally_unique_across_organisations(self, client, admin):
        """Login resolves an account by email alone. Two rows sharing an address
        made that lookup non-deterministic - you could be authenticated against
        the wrong tenant, or refused with the correct password."""
        response = client.post(
            "/api/v1/auth/register",
            json={"email": "admin@test.example", "password": PASSWORD,
                  "displayName": "Twin", "organisation": "A Different Company"},
        )
        assert response.status_code == 409

    def test_weak_password_rejected(self, client):
        response = client.post(
            "/api/v1/auth/register",
            json={"email": "weak@acme2.test", "password": "short", "displayName": "W"},
        )
        assert response.status_code == 422

    def test_password_without_digits_rejected(self, client):
        response = client.post(
            "/api/v1/auth/register",
            json={"email": "nodigits@acme3.test", "password": "alphabetsonly",
                  "displayName": "N"},
        )
        assert response.status_code == 422

    def test_invalid_email_rejected(self, client):
        response = client.post(
            "/api/v1/auth/register",
            json={"email": "not-an-email", "password": PASSWORD, "displayName": "X"},
        )
        assert response.status_code == 422

    def test_initials_are_derived(self, client):
        response = client.post(
            "/api/v1/auth/register",
            json={"email": "init@acme4.test", "password": PASSWORD,
                  "displayName": "Priya Raghavan"},
        )
        assert response.json()["user"]["initials"] == "PR"


class TestLogin:
    def test_valid_login_issues_tokens(self, client, admin):
        response = client.post(
            "/api/v1/auth/login",
            json={"email": "admin@test.example", "password": PASSWORD},
        )
        assert response.status_code == 200
        body = response.json()
        assert body["accessToken"] and body["refreshToken"]
        assert body["tokenType"] == "bearer"
        assert "case:read" in body["permissions"]

    def test_wrong_password_rejected(self, client, admin):
        response = client.post(
            "/api/v1/auth/login",
            json={"email": "admin@test.example", "password": "WrongPassword1"},
        )
        assert response.status_code == 401

    def test_unknown_email_gives_identical_error(self, client, admin):
        """Must not reveal whether an address exists."""
        unknown = client.post(
            "/api/v1/auth/login",
            json={"email": "nobody@test.example", "password": PASSWORD},
        )
        wrong = client.post(
            "/api/v1/auth/login",
            json={"email": "admin@test.example", "password": "WrongPassword1"},
        )
        assert unknown.status_code == wrong.status_code == 401
        assert unknown.json()["detail"] == wrong.json()["detail"]

    def test_email_is_case_insensitive(self, client, admin):
        response = client.post(
            "/api/v1/auth/login",
            json={"email": "ADMIN@TEST.EXAMPLE", "password": PASSWORD},
        )
        assert response.status_code == 200


class TestTokens:
    def test_me_returns_principal_and_permissions(self, client, analyst):
        response = client.get("/api/v1/auth/me", headers=auth(analyst))
        assert response.status_code == 200
        body = response.json()
        assert body["user"]["role"] == "ANALYST"
        assert "document:upload" in body["permissions"]

    def test_missing_token_is_401(self, client):
        assert client.get("/api/v1/auth/me").status_code == 401

    def test_garbage_token_is_401(self, client):
        response = client.get(
            "/api/v1/auth/me", headers={"Authorization": "Bearer not.a.token"}
        )
        assert response.status_code == 401

    def test_refresh_rotates_the_token(self, client, analyst):
        response = client.post(
            "/api/v1/auth/refresh", json={"refreshToken": analyst["refreshToken"]}
        )
        assert response.status_code == 200
        assert response.json()["refreshToken"] != analyst["refreshToken"]

    def test_refresh_reuse_is_detected_and_revokes(self, client, analyst):
        """Replaying a rotated refresh token must revoke the whole family."""
        first = client.post(
            "/api/v1/auth/refresh", json={"refreshToken": analyst["refreshToken"]}
        )
        assert first.status_code == 200

        replay = client.post(
            "/api/v1/auth/refresh", json={"refreshToken": analyst["refreshToken"]}
        )
        assert replay.status_code == 401
        assert "reuse" in replay.json()["detail"].lower()

    def test_access_token_is_not_accepted_as_refresh(self, client, analyst):
        response = client.post(
            "/api/v1/auth/refresh", json={"refreshToken": analyst["accessToken"]}
        )
        assert response.status_code == 401

    def test_refresh_after_logout_is_rejected(self, client, analyst):
        """This previously asserted 200.

        Logout set `refresh_family = None`, and the reuse check read
        `if user.refresh_family and ...` - a NULL family made that condition
        falsy and skipped verification entirely, so a refresh token presented
        after logout minted a brand new session. The revocation re-enabled
        exactly the tokens it was meant to kill.
        """
        assert client.post("/api/v1/auth/logout", headers=auth(analyst)).status_code == 204
        replay = client.post(
            "/api/v1/auth/refresh", json={"refreshToken": analyst["refreshToken"]}
        )
        assert replay.status_code == 401

    def test_logout_revokes_every_outstanding_token(self, client, analyst):
        """Rotate once so two tokens exist, then log out. Neither may work."""
        rotated = client.post(
            "/api/v1/auth/refresh", json={"refreshToken": analyst["refreshToken"]}
        )
        assert rotated.status_code == 200
        fresh = rotated.json()["refreshToken"]

        assert client.post(
            "/api/v1/auth/logout",
            headers={"Authorization": f"Bearer {rotated.json()['accessToken']}"},
        ).status_code == 204

        for token in (analyst["refreshToken"], fresh):
            assert client.post(
                "/api/v1/auth/refresh", json={"refreshToken": token}
            ).status_code == 401

    def test_replaying_a_rotated_token_revokes_the_family(self, client, analyst):
        first = client.post(
            "/api/v1/auth/refresh", json={"refreshToken": analyst["refreshToken"]}
        )
        assert first.status_code == 200
        current = first.json()["refreshToken"]

        # Replay the token that was already exchanged.
        assert client.post(
            "/api/v1/auth/refresh", json={"refreshToken": analyst["refreshToken"]}
        ).status_code == 401

        # Detection revokes the family, so the legitimate token dies too - the
        # safe direction when a token has demonstrably leaked.
        assert client.post(
            "/api/v1/auth/refresh", json={"refreshToken": current}
        ).status_code == 401


class TestRolePermissions:
    def test_role_permission_matrix(self, client, admin, analyst, reviewer, viewer):
        expectations = {
            "READ_ONLY": {"has": ["case:read"], "lacks": ["case:create", "document:upload"]},
            "ANALYST": {"has": ["case:create", "ai:invoke"], "lacks": ["case:decide", "review:act"]},
            "REVIEWER": {"has": ["case:decide", "review:act"], "lacks": ["org:manage_users"]},
            "ADMIN": {"has": ["org:manage_users", "case:delete"], "lacks": []},
        }
        for token in (viewer, analyst, reviewer, admin):
            role = token["user"]["role"]
            perms = set(token["permissions"])
            for p in expectations[role]["has"]:
                assert p in perms, f"{role} should have {p}"
            for p in expectations[role]["lacks"]:
                assert p not in perms, f"{role} should not have {p}"

    def test_permissions_derive_from_role_not_token_claim(self, client, viewer):
        """The token's perms claim is a UI hint; the server re-derives."""
        response = client.get("/api/v1/auth/me", headers=auth(viewer))
        assert "case:create" not in response.json()["permissions"]

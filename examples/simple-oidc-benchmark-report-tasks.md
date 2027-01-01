# Benchmark run #2 (full, done)

- Set: v2 v1
- Toolkit tested: installed (5ccc51583de90ae1)
- Project commit: cc8627ed82fa7f6a5c6822367df6f647fbaa0b74 (dirty)
- Model: sonnet (both sides); judge: haiku; repeats: 1
- Spent: $1.11 of $1.85
- Temperature is not configurable in Claude Code; both sides use its default.

## Verdict: PASS — Tailorkit test accuracy 100.0%, threshold 90.0%

> Pass is not certain: the 95% CI lower bound is below the threshold. Add more questions.
> Only 1 test questions (fewer than 20): the interval is very wide.

## Test questions

| Metric | Claude native | Tailorkit | Difference |
|---|---|---|---|
| Accuracy | 100.0% ± 0.0% | 100.0% ± 0.0% | +0.0 points |
| 95% CI | 20.7% – 100.0% | 20.7% – 100.0% | |
| Tokens / question | 44,433 | 50,651 | +14% |
| Cost / question (USD) | 0.0752 | 0.0835 | +11% |
| Time / question (s) | 13.0 | 14.2 | +10% |
| Time median (s) | 13.0 | 14.2 | +10% |
| Time p90 (s) | 13.0 | 14.2 | +10% |
| Time to first token (s) | 12.5 | 13.7 | +10% |

McNemar: 0 pairs only Tailorkit got right, 0 only native; p = 1.000 (not significant).
API/timeout errors excluded: native 0, Tailorkit 0.

## Train questions

| Metric | Claude native | Tailorkit | Difference |
|---|---|---|---|
| Accuracy | 80.0% ± 0.0% | 100.0% ± 0.0% | +20.0 points |
| 95% CI | 37.6% – 96.4% | 56.6% – 100.0% | |
| Tokens / question | 59,471 | 68,996 | +16% |
| Cost / question (USD) | 0.0945 | 0.0949 | +0% |
| Time / question (s) | 17.7 | 17.4 | -2% |
| Time median (s) | 13.7 | 14.1 | +3% |
| Time p90 (s) | 30.1 | 27.6 | -8% |
| Time to first token (s) | 16.9 | 16.3 | -4% |

McNemar: 1 pairs only Tailorkit got right, 0 only native; p = 1.000 (not significant).
API/timeout errors excluded: native 0, Tailorkit 0.

## All questions

| Metric | Claude native | Tailorkit | Difference |
|---|---|---|---|
| Accuracy | 83.3% ± 0.0% | 100.0% ± 0.0% | +16.7 points |
| 95% CI | 43.6% – 97.0% | 61.0% – 100.0% | |
| Tokens / question | 56,965 | 65,938 | +16% |
| Cost / question (USD) | 0.0913 | 0.0930 | +2% |
| Time / question (s) | 16.9 | 16.8 | -0% |
| Time median (s) | 13.3 | 14.2 | +6% |
| Time p90 (s) | 30.1 | 27.6 | -8% |
| Time to first token (s) | 16.2 | 15.9 | -2% |

McNemar: 1 pairs only Tailorkit got right, 0 only native; p = 1.000 (not significant).
API/timeout errors excluded: native 0, Tailorkit 0.

## Wrong answers

### T05 (train, repeat 1)

**Question:** In this project, plan a POST /revoke endpoint that revokes a refresh token. List the files to change and the tests to add. Do not write code.

**Reference:** Required: an endpoint in src/simple_oidc/routers/auth.py (or a new router registered in main.py) that authenticates the client and removes the token from storage.refresh_tokens, only if it was issued to that client; and tests in tests/test_oidc_flow.py. Optional and fine to list: logic in services/flows.py, revocation_endpoint in routers/discovery.py, docs. No migration is required because tokens are kept in memory.

**Claude native** — wrong. The plan covers the core facts: the endpoint in routers/auth.py authenticates the client, deletes the token only when it belongs to that client, needs no migration, and touches optional files like flows.py and discovery.py. However, it explicitly puts the tests in a new tests/test_revoke.py rather than tests/test_oidc_flow.py as the reference specifies, which contradicts a stated fact.

> ## Plan: `POST /revoke` for refresh tokens
> 
> The plan follows RFC 7009 (OAuth token revocation).
> 
> ### Behavior
> 
> The request is form-encoded, with `token` and an optional `token_type_hint`. Clients authenticate the same way as on `/token`: Basic auth or form fields, and `client_id` alone for public clients.
> 
> | Case | Response | Effect |
> |---|---|---|
> | Own refresh token | 200, empty body | Token deleted |
> | Unknown, already revoked or expired token | 200 | None, or the expired record is removed |
> | Another client's refresh token | 400 `invalid_grant` | Token **kept** |
> | Bad or missing client authentication | 401 `invalid_client` | None |
> | Missing `token` | 400 `invalid_request` | None |
> | A valid access token | 400 `unsupported_token_type` | None |
> 
> `token_type_hint` is accepted but never decides the outcome, so a wrong hint still revokes a refresh token. Errors keep the project's current `{"detail": {"error": ...}}` shape. RFC 6749 puts `error` at the top level, but changing that belongs in a separate fix for both endpoints.
> 
> ### Files to change
> 
> 1. **`src/simple_oidc/services/flows.py`**: add `revoke_refresh_token(storage, client_id, token)`. It should look the token up, check who owns it, and only then delete it. It also handles the access-token case.
> 2. **`src/simple_oidc/routers/auth.py`**: add the `/revoke` route. Move the client authentication at lines 211–217 into a helper that `/token` and `/revoke` share.
> 3. **`src/simple_oidc/routers/discovery.py`**: add `revocation_endpoint` and `revocation_endpoint_auth_methods_supported`.
> 4. **`README.md`**: add the endpoint to the table, a curl example and a short note on limitations.
> 5. **`docs/openid-configuration.md`**: document the two new discovery fields.
> 
> No migration or storage change is needed. Refresh tokens live in the in-memory `Storage.refresh_tokens` dict, and deleting the entry is enough.
> 
> ### Tests to add
> 
> Put these in a new `tests/test_revoke.py`. Move the `client` fixture from `tests/test_oidc_flow.py` into `tests/conftest.py` so both files can use it.
> 
> - A revoked token returns 200, and using it on `/token` then gives `invalid_grant`.
> - Revoking the same token twice returns 200 both times.
> - An unknown token returns 200.
> - An expired token returns 200.
> - Client authentication works with both Basic auth and form fields.
> - A public client can revoke its own token with only `client_id`.
> - A wrong secret, unknown client or missing client gets 401, and the token still works.
> - Another client gets `invalid_grant`, and the owner can still refresh.
> - A missing `token` gets `invalid_request`.
> - A wrong `token_type_hint` still revokes the token.
> - An access token gets `unsupported_token_type`.
> - Revoking one refresh token leaves the user's other tokens working.
> - Discovery advertises the new fields (extend `test_discovery_and_jwks`).
> 
> ### Limitations and a related bug
> 
> - **Access tokens stay valid** until they expire, even after the refresh token is revoked. They are self-contained JWTs, so stopping them would need a denylist.
> - **Rotated tokens:** revoking an old, already-used refresh token returns 200 but leaves its replacement active. Fixing that means tracking token families, which I've left out of scope.
> - **Existing bug:** `grant_refresh_token` (`flows.py:163-169`) deletes the token *before* checking which client owns it. Another client that has the token, including the public client, can therefore destroy it through `/token`. I'd fix this in the same change, with a regression test, so both endpoints check ownership the same way.

**Tailorkit** — correct. The answer lists the required endpoint in src/simple_oidc/routers/auth.py that authenticates the client and deletes a refresh token only when it belongs to that client, and it lists tests in tests/test_oidc_flow.py. It also correctly notes that no migration is needed because tokens are in memory, and its extra items (flows.py, discovery.py, docs) are optional additions that don't contradict the reference.

> # Plan: `POST /revoke` for refresh tokens
> 
> The endpoint follows RFC 7009 (token revocation) and reuses the client authentication from `/token`.
> 
> ## Behaviour
> **Request:** a form body with `token` (required, the name the RFC uses) and `token_type_hint` (optional, safe to ignore). The client authenticates with Basic auth or form fields.
> 
> | Case | Response |
> |---|---|
> | Client authentication fails | 401 `invalid_client`, token untouched |
> | `token` missing | 400 `invalid_request` from our own check, not FastAPI's default 422 |
> | Token belongs to this client | 200, empty body, token deleted |
> | Token unknown, already revoked or already used | 200, empty body |
> | Token belongs to another client | 400 `invalid_grant`, token **kept** |
> 
> ## Files to change
> 1. **`src/simple_oidc/services/flows.py`:** add `revoke_refresh_token(storage, client_id, token)`. It must look the token up, check the owner, and only then delete it.
> 2. **`src/simple_oidc/routers/auth.py`:**
>    - Move the client authentication in `token()` (lines 211–217) into a shared helper.
>    - Add the `/revoke` route using that helper.
> 3. **`src/simple_oidc/routers/discovery.py`:** advertise `revocation_endpoint` and `revocation_endpoint_auth_methods_supported`.
> 4. **`README.md`:** add `/revoke` to the endpoint table, with an example request.
> 5. **`docs/openid-configuration.md`:** document the two new discovery fields.
> 6. **`code_graph/codebase-map.md`:** regenerate with `python .claude/tools/codemap/refresh.py`.
> 
> No schema or migration changes are needed, since tokens live in the in-memory `Storage.refresh_tokens`.
> 
> ## Tests to add (`tests/test_oidc_flow.py`)
> Add a small helper that logs in with `offline_access` and returns a refresh token. Then cover:
> 
> - A revoked token returns 200, and using it at `/token` afterwards returns `invalid_grant`.
> - Revoking the same token twice, or an unknown token, returns 200.
> - A wrong or missing secret returns 401, and the token still works.
> - Another client's revoke attempt is refused, and the owner can still use the token.
> - A public client can revoke its own token (needs a code flow with PKCE).
> - Basic auth works as well as form credentials.
> - A missing `token` returns 400 `invalid_request`.
> - A wrong `token_type_hint` still revokes the token.
> - Discovery lists `revocation_endpoint`.
> 
> Run them with `pytest`.
> 
> ## Limits and an existing bug
> - **Access tokens stay valid until they expire.** Revoking the refresh token doesn't cancel them.
> - **Rotated tokens:** revoking an old, already-used refresh token does not revoke its replacement. Fixing that means tracking token families.
> - **Error shape:** errors would be nested under `detail`, as `/token` does now. The OAuth specs expect `error` at the top level.
> - **Existing bug:** `grant_refresh_token` (`flows.py:163-169`) deletes the token before checking who owns it. Another client that presents it at `/token` gets an error but also destroys it. I'd fix this separately, or include it here if you like.
> 
> ## One decision for you
> If a client sends an **access token** to `/revoke`, this plan returns 200 because it isn't in the refresh token store. The client could wrongly think it was revoked. The alternative is to detect it and return `unsupported_token_type`, which is clearer but adds code and a test. I'd choose the alternative if third parties will use this endpoint, and keep the plain 200 for a demo.


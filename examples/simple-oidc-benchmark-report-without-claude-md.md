# Benchmark run #1 (full, done)

- Set: default v1
- Toolkit tested: installed (5ccc51583de90ae1)
- Project commit: cc8627ed82fa7f6a5c6822367df6f647fbaa0b74 (dirty)
- Model: sonnet (both sides); judge: haiku; repeats: 1
- Spent: $0.74 of $1.10
- Temperature is not configurable in Claude Code; both sides use its default.

## Verdict: PASS — Tailorkit test accuracy 100.0%, threshold 90.0%

> Pass is not certain: the 95% CI lower bound is below the threshold. Add more questions.
> Only 1 test questions (fewer than 20): the interval is very wide.

## Test questions

| Metric | Claude native | Tailorkit | Difference |
|---|---|---|---|
| Accuracy | 100.0% ± 0.0% | 100.0% ± 0.0% | +0.0 points |
| 95% CI | 20.7% – 100.0% | 20.7% – 100.0% | |
| Tokens / question | 54,171 | 46,569 | -14% |
| Cost / question (USD) | 0.0568 | 0.0610 | +7% |
| Time / question (s) | 13.0 | 8.9 | -31% |
| Time median (s) | 13.0 | 8.9 | -31% |
| Time p90 (s) | 13.0 | 8.9 | -31% |
| Time to first token (s) | 13.0 | 8.9 | -31% |

McNemar: 0 pairs only Tailorkit got right, 0 only native; p = 1.000 (not significant).
API/timeout errors excluded: native 0, Tailorkit 0.

## Train questions

| Metric | Claude native | Tailorkit | Difference |
|---|---|---|---|
| Accuracy | 40.0% ± 0.0% | 80.0% ± 0.0% | +40.0 points |
| 95% CI | 11.8% – 76.9% | 37.6% – 96.4% | |
| Tokens / question | 41,478 | 56,890 | +37% |
| Cost / question (USD) | 0.0522 | 0.0709 | +36% |
| Time / question (s) | 9.8 | 11.8 | +20% |
| Time median (s) | 9.7 | 11.3 | +17% |
| Time p90 (s) | 16.9 | 14.7 | -13% |
| Time to first token (s) | 8.2 | 11.7 | +43% |

McNemar: 2 pairs only Tailorkit got right, 0 only native; p = 0.500 (not significant).
API/timeout errors excluded: native 0, Tailorkit 0.

## All questions

| Metric | Claude native | Tailorkit | Difference |
|---|---|---|---|
| Accuracy | 50.0% ± 0.0% | 83.3% ± 0.0% | +33.3 points |
| 95% CI | 18.8% – 81.2% | 43.6% – 97.0% | |
| Tokens / question | 43,594 | 55,170 | +27% |
| Cost / question (USD) | 0.0530 | 0.0693 | +31% |
| Time / question (s) | 10.4 | 11.3 | +9% |
| Time median (s) | 10.1 | 10.6 | +5% |
| Time p90 (s) | 16.9 | 14.7 | -13% |
| Time to first token (s) | 9.0 | 11.2 | +25% |

McNemar: 2 pairs only Tailorkit got right, 0 only native; p = 0.500 (not significant).
API/timeout errors excluded: native 0, Tailorkit 0.

## Wrong answers

### Q01 (train, repeat 1)

**Question:** If the PKCE check fails at /token, can the client retry with the same authorization code and the right code_verifier? Why?

**Reference:** No. grant_authorization_code in src/simple_oidc/services/flows.py pops the code from storage.auth_codes before any check, so the code is already consumed and the retry gets invalid_grant.

**Claude native** — wrong. The answer correctly says "No," but its explanation is generic (single-use codes, RFC guidance) rather than the reference's specific fact that grant_authorization_code in flows.py pops the code from storage.auth_codes before any check. It even suggests some servers might allow a retry and tells the user to go check, so it does not state the reference's actual mechanism.

> No. Once `/token` receives a code, the server should treat that code as spent, even if PKCE verification fails. The client has to start a new authorization request with a fresh `code_verifier` and `code_challenge` and get a new code.
> 
> **Why:**
> 
> - **Codes are single-use.** RFC 6749 §4.1.2 says the client MUST NOT use an authorization code more than once, and the server MUST deny a reused one. It SHOULD also revoke tokens previously issued from that code.
> - **A failed check is a warning sign.** PKCE exists for the case where someone has intercepted the code. A wrong verifier may mean an attacker is presenting a stolen code, so leaving it valid gives them more attempts.
> - **It removes guessing.** A compliant verifier has enough entropy that brute force is impractical anyway, but burning the code also protects against clients that generate weak verifiers.
> 
> **What the specs require:** RFC 7636 §4.6 only says that on a mismatch the server returns `invalid_grant`. It does **not** explicitly say the code must be invalidated. Burning it on failure is common defensive practice and follows from the single-use intent, but some servers consume the code only on successful exchange, so a retry would work there. To know what your server does, check whether it marks the code used before or after verifying PKCE.
> 
> If you're implementing the server, consume the code atomically *before* or together with the PKCE check. This also prevents two concurrent requests from both redeeming it.
> 
> The trade-off is that someone who intercepts a code can burn it and make the legitimate login fail. That's a minor denial of service, and much better than letting them keep trying. The client should handle `invalid_grant` by restarting the flow, not by retrying the same request.

**Tailorkit** — correct. The answer states the core facts in the reference: the code is popped from storage.auth_codes before any check in grant_authorization_code, so a retry with the correct code_verifier fails with invalid_grant. It adds accurate extra detail (line numbers, failure cases, security trade-offs) without contradicting the reference, though the line-number and error-message specifics are unverified.

> **No.** The retry gets `400 invalid_grant` with "unknown or already-used authorization code", even with the correct `code_verifier`. The client has to start again at `/authorize` to get a new code.
> 
> **Why:** `grant_authorization_code` removes the code from storage before it validates anything (`src/simple_oidc/services/flows.py:125`):
> 
> ```python
> auth_code = storage.auth_codes.pop(code, None)
> ```
> 
> The PKCE check comes later (lines 135–139). When it raises "PKCE verification failed", the code is already gone and nothing puts it back.
> 
> The same applies to any later failure in that function: expired code, wrong `client_id`, `redirect_uri` mismatch, or a missing user. A missing `code_verifier` also uses up the code.
> 
> **Is that reasonable?** The code doesn't say whether burning the code on failure is deliberate. The docstring at line 60 only calls it "single-use". The behavior does have a sound security case:
> 
> - **No guessing:** someone who intercepts a code gets only one try at the verifier. This matters most with the `plain` method or a weak verifier.
> - **No reuse race:** popping first means two redemption attempts can't both get the same entry from this dict.
> 
> The trade-off is that someone holding a stolen code can spend it with a bad request, so the legitimate client's exchange fails and the user has to go through authorization again.
> 
> I got this from reading the code; I didn't run a retry against the server.

### Q04 (train, repeat 1)

**Question:** Can an ID token be used as the bearer token for /userinfo? What decides it?

**Reference:** No. /userinfo decodes the token requiring the audience <issuer>/userinfo, while an ID token's aud is the client_id, so it gets 401.

**Claude native** — wrong. The answer states the core "no" and correctly notes that an ID token's aud is the client_id. However, it never identifies the reference's decisive factor, that /userinfo requires audience <issuer>/userinfo, and instead frames the outcome as implementation-dependent, with some servers possibly accepting ID tokens. It also doesn't state the definitive 401 result.

> **By the spec, no. In practice, the authorization server's `/userinfo` validation decides it.**
> 
> OpenID Connect Core §5.3 says the UserInfo request is made with the **access token** obtained through OpenID Connect authentication. An ID token is a signed statement to the *client* that a user authenticated (`aud` = your `client_id`). It isn't a credential for calling APIs.
> 
> Whether a particular server rejects it depends on how it recognizes an access token:
> 
> | How `/userinfo` validates | What happens to an ID token |
> |---|---|
> | Looks up an opaque token in its store, or introspects it | Rejected, since it was never issued as an access token |
> | Validates a JWT and requires `typ: at+jwt` (RFC 9068) | Rejected on type |
> | Validates a JWT and checks `aud`, `scope` (including `openid`) or a vendor marker such as Cognito's `token_use` | Normally rejected, because ID tokens carry the wrong values or lack them |
> | Checks only signature, issuer, expiry and `sub` | **May be accepted** |
> 
> The last row is a token confusion bug, not a feature. ID and access tokens are often signed with the same key by the same issuer, so a valid signature doesn't tell them apart. ID tokens also tend to end up in more places, such as front-channel redirects, logs and `id_token_hint` parameters, so accepting them as bearer tokens widens what a leak can do.
> 
> **To check a specific provider**, send each token to `/userinfo` on a test account you're authorized to use:
> 
> ```sh
> curl -i -H "Authorization: Bearer $TOKEN" https://issuer.example/userinfo
> ```
> 
> The endpoint URL is `userinfo_endpoint` in `/.well-known/openid-configuration`. A rejection should normally be a `401` with `error="invalid_token"` in `WWW-Authenticate`. A `200` for the ID token means that implementation isn't distinguishing token types. Even then, don't build on it, because a fix or upgrade could break your client.

**Tailorkit** — correct. The answer states the key facts: No, /userinfo requires audience <issuer>/userinfo while ID tokens have aud=client_id, producing a 401, and aud is what decides it. It adds accurate extra detail (token_use not checked, signature/issuer don't separate them) without contradicting the reference.

> **No. `/userinfo` rejects an ID token with a 401, and the `aud` (audience) claim is what decides it.** I got this from reading the code; I didn't run it.
> 
> - **What the endpoint requires:** it calls `decode_token(raw_token, audience=userinfo_audience())` (`src/simple_oidc/routers/userinfo.py:27`). The required audience is `<issuer>/userinfo`.
> - **Access tokens:** they are minted with exactly that `aud` (`src/simple_oidc/services/tokens.py:56`).
> - **ID tokens:** their `aud` is the `client_id` (`services/flows.py:108` and `:206`), such as `demo-client` or `public-client`. PyJWT raises an audience error, which the router turns into `401 invalid token: ...`.
> 
> The signature and issuer checks don't separate the two token types, since both use the same RS256 key and `iss`. Expiry doesn't either.
> 
> **`token_use` plays no part.** Access tokens carry `token_use: "access"` (`tokens.py:62`), but neither `decode_token` nor the router checks it. The separation therefore rests on `aud` alone. It would fail if an ID token ever had `<issuer>/userinfo` as its audience, for example through a client whose `client_id` is that URL. The two seeded clients aren't like that, and my search showed no client registration route.
> 
> If such a token did get through, it has no `scope` claim, so the response would contain only `sub` (`userinfo.py:35-36`).
> 
> If you want a second safeguard, the router could also reject any token where `claims.get("token_use") != "access"`. A test that sends an ID token to `/userinfo` and expects a 401 would lock in the current behavior. My search of the tests showed `/userinfo` calls with access tokens, but none with an ID token.

### Q06 (train, repeat 1)

**Question:** I want to add a 'phone' scope that returns a phone_number claim. Which files must change?

**Reference:** src/simple_oidc/schemas/user.py (new field and User.claims), src/simple_oidc/services/flows.py (SUPPORTED_SCOPES) and src/simple_oidc/routers/discovery.py (scopes_supported and claims_supported). Seed data in services/storage.py, Client default scopes and a migration are optional extras.

**Claude native** — wrong. The answer correctly identifies flows.py (SUPPORTED_SCOPES), user.py (new field and claims), and discovery.py (scopes_supported and claims_supported), but it labels services/storage.py as a required change, which contradicts the reference that treats seed data as optional. It also says four files are required rather than three, so it contradicts the reference on the core list.

> To add a `phone` scope, you need to change **four source files**. A few others are recommended.
> 
> **Required**
> 
> | File | Change |
> |---|---|
> | `src/simple_oidc/services/flows.py:22` | Add `"phone"` to `SUPPORTED_SCOPES`. Without this, `/authorize` rejects the request with `invalid_scope`. |
> | `src/simple_oidc/schemas/user.py` | Add `phone_number: str \| None = None` to `User`. In `claims()`, return it when `"phone"` is in the scopes and the number is set. |
> | `src/simple_oidc/routers/discovery.py:26,33` | Add `"phone"` to `scopes_supported` and `"phone_number"` to `claims_supported`. |
> | `src/simple_oidc/services/storage.py:62` | Give the demo user `alice` a `phone_number`, otherwise there's nothing to return. |
> 
> The core logic is:
> 
> ```python
> if "phone" in scopes and self.phone_number:
>     data["phone_number"] = self.phone_number
> ```
> 
> **Recommended**
> 
> - **`src/simple_oidc/schemas/client.py:15`:** add `"phone"` to the default client scopes. `/authorize` currently checks only `SUPPORTED_SCOPES`, not `client.scopes`, so this has no effect today. It also means any client will be able to request `phone`.
> - **`alembic/versions/0002_*.py` (new file):** add a nullable `users.phone_number` column. Users are currently stored in memory, so this only keeps the database schema in step with the model. Don't edit `0001`.
> - **`tests/test_oidc_flow.py`:** check that `phone_number` appears with the `phone` scope and is absent without it.
> - **`docs/openid-configuration.md`:** update the sample discovery JSON and the scope and claim tables.
> 
> **No change needed**
> 
> `userinfo.py`, `tokens.py` and the token code in `flows.py` pass through whatever `User.claims()` returns. The number will therefore appear in **both the userinfo response and the ID token**, as `email` does now. If you want it only in userinfo, you'd also need to filter it out in `flows.py`, at both places that build `extra_claims` (lines 90 and 209). The login page already lists requested scopes dynamically.
> 
> **Spec note:** OpenID Connect defines the `phone` scope as covering `phone_number` and `phone_number_verified`. Returning only `phone_number` is allowed. If you add the verified flag, default it to `False` and include it in the model, discovery, migration and docs.

**Tailorkit** — wrong. The answer correctly identifies user.py (new field and claims()), flows.py (SUPPORTED_SCOPES) and discovery.py (scopes_supported and claims_supported). However, it labels services/storage.py as a required change, whereas the reference treats seed data as optional, so it says four files are required where the reference says three.

> To add the `phone` scope you need to change four source files, and should also update the migration, tests and docs. I haven't edited anything.
> 
> **Required**
> 
> | File | Change |
> |---|---|
> | `src/simple_oidc/schemas/user.py` | Add `phone_number: str \| None = None` after `name`. In `claims()`, return it when `"phone"` is in the scopes and a number is set. |
> | `src/simple_oidc/services/flows.py:22` | Add `"phone"` to `SUPPORTED_SCOPES`. Without this, `/authorize` rejects the request with `invalid_scope`. |
> | `src/simple_oidc/routers/discovery.py:26,33` | Add `phone` to `scopes_supported` and `phone_number` to `claims_supported`. |
> | `src/simple_oidc/services/storage.py:62` | Give the demo user `alice` a phone number, so there is something to return. |
> 
> **Recommended**
> 
> - **`alembic/versions/0002_add_user_phone.py` (new):** add a nullable `phone_number` column to `users`, with a downgrade that drops it. The app currently keeps data in memory, so the feature works without this, but the schema would no longer match `User`.
> - **`src/simple_oidc/schemas/client.py:15`:** add `"phone"` to the default client scopes. I saw no check of `client.scopes` in `/authorize`, so this is only for consistency. It also means any client can request `phone`.
> - **`tests/test_oidc_flow.py`:** check that the claim appears with `phone`, is absent without it, and is absent for a user with no number. Also check the discovery metadata.
> - **`docs/openid-configuration.md`:** update the supported scopes, claims and example token (around lines 35–44, 178–190 and 228–235). Check `README.md` for any scope list you want to extend.
> 
> **No change needed:** the token and userinfo code already passes through whatever `User.claims()` returns. This means `phone_number` will appear in the **ID token** as well as `/userinfo`, just as `email` does now.
> 
> **One decision for you:** the OpenID Connect standard also defines `phone_number_verified` under the `phone` scope. You only asked for `phone_number`, which is acceptable because claims can be omitted. If you want the verified flag too, it goes in the same files, and I'd default it to `False` rather than copying `email_verified=True`.


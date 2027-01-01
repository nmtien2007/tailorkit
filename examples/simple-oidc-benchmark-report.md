# Benchmark run #1 (full, done)

- Set: default v1
- Toolkit tested: preview (e80a02d9f87b9ed9)
- Project commit: cc8627ed82fa7f6a5c6822367df6f647fbaa0b74 (dirty)
- Model: sonnet (both sides); judge: haiku; repeats: 1
- Spent: $0.86 of $1.90
- Temperature is not configurable in Claude Code; both sides use its default.

## Verdict: PASS — Tailorkit test accuracy 100.0%, threshold 90.0%

> Pass is not certain: the 95% CI lower bound is below the threshold. Add more questions.
> Only 1 test questions (fewer than 20): the interval is very wide.

## Test questions

| Metric | Claude native | Tailorkit | Difference |
|---|---|---|---|
| Accuracy | 100.0% ± 0.0% | 100.0% ± 0.0% | +0.0 points |
| 95% CI | 20.7% – 100.0% | 20.7% – 100.0% | |
| Tokens / question | 33,704 | 50,224 | +49% |
| Cost / question (USD) | 0.0885 | 0.0617 | -30% |
| Time / question (s) | 7.6 | 9.8 | +29% |
| Time median (s) | 7.6 | 9.8 | +29% |
| Time p90 (s) | 7.6 | 9.8 | +29% |
| Time to first token (s) | 7.6 | 9.8 | +29% |

McNemar: 0 pairs only Tailorkit got right, 0 only native; p = 1.000 (not significant).
API/timeout errors excluded: native 0, Tailorkit 0.

## Train questions

| Metric | Claude native | Tailorkit | Difference |
|---|---|---|---|
| Accuracy | 100.0% ± 0.0% | 80.0% ± 0.0% | -20.0 points |
| 95% CI | 56.6% – 100.0% | 37.6% – 96.4% | |
| Tokens / question | 44,311 | 60,717 | +37% |
| Cost / question (USD) | 0.0636 | 0.0771 | +21% |
| Time / question (s) | 9.6 | 10.7 | +11% |
| Time median (s) | 8.2 | 10.0 | +21% |
| Time p90 (s) | 16.3 | 16.5 | +1% |
| Time to first token (s) | 9.5 | 10.7 | +13% |

McNemar: 0 pairs only Tailorkit got right, 1 only native; p = 1.000 (not significant).
API/timeout errors excluded: native 0, Tailorkit 0.

## All questions

| Metric | Claude native | Tailorkit | Difference |
|---|---|---|---|
| Accuracy | 100.0% ± 0.0% | 83.3% ± 0.0% | -16.7 points |
| 95% CI | 61.0% – 100.0% | 43.6% – 97.0% | |
| Tokens / question | 42,543 | 58,968 | +39% |
| Cost / question (USD) | 0.0677 | 0.0745 | +10% |
| Time / question (s) | 9.3 | 10.6 | +14% |
| Time median (s) | 7.9 | 9.9 | +25% |
| Time p90 (s) | 16.3 | 16.5 | +1% |
| Time to first token (s) | 9.2 | 10.6 | +15% |

McNemar: 0 pairs only Tailorkit got right, 1 only native; p = 1.000 (not significant).
API/timeout errors excluded: native 0, Tailorkit 0.

## Wrong answers

### Q06 (train, repeat 1)

**Question:** I want to add a 'phone' scope that returns a phone_number claim. Which files must change?

**Reference:** src/simple_oidc/schemas/user.py (new field and User.claims), src/simple_oidc/services/flows.py (SUPPORTED_SCOPES) and src/simple_oidc/routers/discovery.py (scopes_supported and claims_supported). Seed data in services/storage.py, Client default scopes and a migration are optional extras.

**Claude native** — correct. The answer names the three required files the reference lists: schemas/user.py (new field and User.claims), services/flows.py (SUPPORTED_SCOPES), and routers/discovery.py (scopes_supported and claims_supported). It treats seed data, client default scopes, and the migration as optional, matching the reference, and it contradicts none of the reference facts.

> To make `phone` work, you need to change three source files, plus a fourth for consistency.
> 
> **Required**
> 
> 1. `src/simple_oidc/schemas/user.py`: add a `phone_number: str | None = None` field, after the non-default fields. Then map the scope in `claims()`:
>    ```python
>    if "phone" in scopes and self.phone_number:
>        data["phone_number"] = self.phone_number
>    ```
>    This leaves the claim out for users with no number, rather than returning `null`.
> 2. `src/simple_oidc/services/flows.py:22`: add `"phone"` to `SUPPORTED_SCOPES`. Without this, `/authorize` rejects the request with `invalid_scope`.
> 3. `src/simple_oidc/routers/discovery.py`: add `"phone"` to `scopes_supported` (line 26) and `"phone_number"` to `claims_supported` (line 33). This list is hardcoded separately from `SUPPORTED_SCOPES`.
> 
> **Recommended**
> 
> 4. `src/simple_oidc/schemas/client.py:15`: add `"phone"` to the default `Client.scopes`. My search found nothing that enforces this field, so every client will be able to request `phone` whether or not it's listed.
> 
> **Depending on your needs**
> 
> - **Demo data:** in `services/storage.py`, give `alice` a `phone_number`, or the demo will never return the claim.
> - **Database:** add `alembic/versions/0002_add_user_phone_number.py` with a nullable `users.phone_number` column. The app reads users from in-memory dicts, so the claim works without it, but the `users` table would no longer match the model. Don't edit `0001`, since databases already on that revision wouldn't pick up the change.
> - **Tests:** in `tests/test_oidc_flow.py`, check that `phone_number` appears in the ID token and `/userinfo` with the scope, and is absent without it.
> - **Docs:** update `docs/openid-configuration.md` (scope and claim lists and tables) and the scope set in `CLAUDE.md`. `CLAUDE.md` also says everything is in-memory without mentioning the database and migrations that `main.py` can run.
> 
> **No change needed:** `auth.py`, `userinfo.py`, `tokens.py` and `login.html` already handle scopes generically, so ID tokens, `/userinfo`, refresh and the implicit flow pick up the new claim through `User.claims()`.
> 
> If you also want `phone_number_verified`, which is the other standard claim under the `phone` scope, add it in the same places.

**Tailorkit** — wrong. The answer correctly identifies the three required files (schemas/user.py, services/flows.py SUPPORTED_SCOPES, routers/discovery.py scopes_supported and claims_supported). However, it marks services/storage.py as a file that "must change", while the reference treats seed data there as optional, so it contradicts the reference on which changes are required.

> To return `phone_number` from a new `phone` scope, these files **must** change:
> 
> | File | Change |
> |---|---|
> | `src/simple_oidc/schemas/user.py` | Add `phone_number: str \| None = None` after the required fields. In `claims()`, add the claim when `"phone"` is in `scopes` and the number is set. |
> | `src/simple_oidc/services/flows.py:22` | Add `"phone"` to `SUPPORTED_SCOPES`. Without it, `/authorize` rejects the request with `invalid_scope`. |
> | `src/simple_oidc/routers/discovery.py:26,33` | Add `phone` to `scopes_supported` and `phone_number` to `claims_supported`. This list is hardcoded separately from `SUPPORTED_SCOPES`. |
> | `src/simple_oidc/services/storage.py:62` | Give `alice` a phone number, or the demo user will never return the claim. |
> 
> **Should also change**
> - `tests/test_oidc_flow.py`: check that `phone_number` appears with the scope and is absent without it.
> - `src/simple_oidc/schemas/client.py:15`: add `phone` to the default `Client.scopes`. I saw no check against this field in `/authorize`, so it is only for consistency.
> - `docs/openid-configuration.md` (scope and claim lists), `CLAUDE.md` (the "Scopes" paragraph) and `README.md` if you want an example.
> 
> **Depends on your plans**
> - **Database migration:** `alembic/versions/0001_initial_schema.py` defines a `users` table, but users are currently read from the in-memory `Storage`. The feature works without a migration. To keep the schema in step with `User`, add `alembic/versions/0002_add_user_phone_number.py` with a nullable column, and leave `0001` unedited.
> - **`phone_number_verified`:** the standard OIDC `phone` scope covers this claim too. It is optional to return, but adding it now means one more field in `user.py`, `discovery.py` and any migration.
> 
> **No change needed:** `userinfo.py`, `tokens.py`, `routers/auth.py` and `login.html` handle scopes and claims generically. The number will therefore appear in the ID token as well as in `/userinfo`, just as `email` does.


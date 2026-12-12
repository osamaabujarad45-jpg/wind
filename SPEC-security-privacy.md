# Spec: security-privacy

## Objective

Prove that identity, authorization, public tracking, personal data, secrets,
dependencies and operational controls protect customers, drivers, recipients
and administrators.

## Fit with Wind

Restrict existing responses by role so a recipient can track a parcel without a new account or additional disclosure.

## Tech stack

TypeScript auth and authorization, secure storage, HTTP security headers,
dependency audit scripts, audit events and redaction tests.

## Commands

```text
npm run test:dependency-security
npm run check:audit
npm run test:contracts
npm test -- --filter=auth
```

## Project structure

Auth and scope rules live in `server/`, public tracking in `server/domain/`
and `src/app/track/`, secrets in configuration, and security fixtures in
`tests/`.

## Code style

Authorization is derived from the server session and a narrow resource scope.
Public payloads are built from an allowlist. Tokens are random, hashed at rest,
rotatable, revocable and rate-limited.

## Testing strategy

Run role-by-resource matrices, malformed input, enumeration, replay, rate
limit, token expiry, revocation, redirect and dependency vulnerability tests.

## Boundaries

- Always use HTTPS, server-derived roles, input limits, audit events and safe
  defaults.
- Ask first before changing authentication providers, retention or legal data
  policy.
- Never commit secrets, expose private order fields, weaken lockouts or disable
  security checks to make tests pass.

## Success criteria

- No open critical or high security or privacy finding exists for enabled scope.
- Every endpoint has an authorization test for owner, assigned party, admin and
  unrelated user where applicable.
- Public links reveal only the documented fields and support revocation.
- Dependency and secret scans pass with documented exceptions.

## Open questions

- Final retention periods for location, message, audit and public-link data.
- Telecom, email and identity-provider contracts for the public launch.

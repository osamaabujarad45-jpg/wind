# Spec: rea-synthesis

## Objective

Turn Uber, HAAT and Shiply observations into Wind-specific adopt, adapt, defer
or skip decisions. Preserve the `[O]`, `[I]` and `[U]` evidence distinction.

## Fit with Wind

Keep only patterns that solve a local problem in an existing flow. Exclude new modes, pressure prompts and extra navigation.

## Tech stack

Markdown decision records, the REA claims ledger, distilled JSON summaries and
current Wind specs and source anchors.

## Commands

```text
node tests/rea-harness.test.mjs
node scripts/check-contracts.mjs
```

## Project structure

The [decision table](docs/quality/rea-synthesis.md) links the evidence in
`docs/REA/` to verification tasks. No competitor source or asset is stored.

## Code style

Use a table with pattern, evidence tag, Wind decision, reason, risk, and
verification. A listing claim is labelled as a listing observation.

## Testing strategy

Check that every observation points to a summary or dated evidence file and
that every adopted pattern points to a Wind contract or test.

## Boundaries

- Always record unknown server behavior and native-split limits.
- Ask first before widening the target set or approving a provider or payment.
- Never translate an inference into a product fact.

## Success criteria

- Uber, HAAT and Shiply each have a complete adopt/skip matrix.
- Every adopted pattern has a Wind owner module and acceptance test.
- Every deferred pattern has a reason and a follow-up decision.

## Scope

Preserve the frozen fare. The pilot excludes in-flight price edits, HAAT
web services and UK Shiply.

# Spec: test-release-operations

## Objective

Provide a truthful release gate from source revision through Docker checks,
physical-device acceptance, artifact identity, staged rollout, monitoring and
rollback.

## Fit with Wind

Verify existing journeys on the release artifact without exposing test controls to customers.

## Tech stack

Docker cloud sandbox over SSH, npm scripts, Expo/EAS artifacts, physical OPPO CPH2127,
GitHub checks, deployment runbook and support diagnostics.

## Commands

From PowerShell 7.4+ on the control PC, run one command at a time. The runner uses
the configured SSH workers and prepared Linux dependencies matching the lockfile.

```powershell
./test.ps1
./test.ps1 -Suite contracts
./test.ps1 -Suite parity
./test.ps1 -Suite platform
./test.ps1 -Suite browser
./test.ps1 -Suite native
```

The default runs both typechecks, lint, unit, persistence and production web export.
Each database suite gets a new loopback port and disposable PostgreSQL 18 / PostGIS
3.6 container with matching clients. Only parity uses PostgreSQL 16 / PostGIS 3.4.
Keep the shared databases untouched. The runner prints the revision, remote workspace
and log path. A nonzero exit or a missing suite blocks that check.

Use `-WorkingTree` for development only. It includes tracked changes and staged new
files. Add named untracked source files with `-Include`. Only a clean committed
archive counts toward release. `-VerifyOnly` runs unit on a fresh archive.
The old WSL/shared-workspace runner and Windows dependency uploads are retired.

In the remote sandbox, run `npm run test:scenarios` before `npm run test:readiness`
in the same private workspace. They exercise Chromium role journeys separately.

For the expanded phone check, select the USB OPPO with `WIND_PHONE_SERIAL`.
Forward Chrome's `localabstract:chrome_devtools_remote` on port 9228 and reverse
the fixture port 4188. Tunnel both over SSH on loopback. Open one dedicated
`http://127.0.0.1:4188/?expandedPhone=qa` tab on the phone. Run
`node scripts/check-phone-tests.mjs expanded-target` on the USB host. Pass its
JSON as `WIND_EXPANDED_TARGET` to the worker with
`WIND_PHYSICAL_CDP=http://127.0.0.1:9228`. The worker runs `npm run test:expanded-phone`
against isolated fixtures and checks the exact Chrome target before using the tab.
This covers Android Chrome. It does not certify a native app or field GPS.

## Project structure

CI and runners are under `.github/`, `scripts/`, `infra/` and `test.ps1`.
Release and rollback procedures live in `docs/operations/deploy.md`.

## Code style

Each gate names the exact revision, host, artifact, command, result and
limitation. A platform status is reported separately when a required device or
provider is unavailable.

## Testing strategy

| Check | What it proves | What still needs hardware |
| --- | --- | --- |
| Platform suite | Native runtime fingerprint, phone evidence checks, navigation guards, image inputs and PWA contracts | No device is driven by this suite. |
| Browser suite | Bilingual install guide, RTL/LTR, language persistence, manifest and icon in Chromium, Firefox and WebKit | Test Safari Add to Home Screen, launch and permissions on an iPhone. |
| Expo export | Android, iOS and web bundles in CI | Bundles cannot establish binary installation or startup. |
| Native projects | Generate both consumer projects in a fresh archive, then compile and hash an arm64 Android debug APK on the Android worker (`./test.ps1 -Suite native`). | A debug APK cannot establish release signing or installation. iOS compilation still requires a signed build workflow. |
| Android | Inspect the compiled APK and verify installed package, signer, version and digest against one candidate | Use the physical OPPO CPH2127. Record OS and API level. API 24–25 need separate physical evidence. |
| Native iOS | Keep the generated project, signed build and device evidence separate | Follow [iPhone access](docs/IOS-ACCESS.md) for a signed build and real iPhone checks. |

Verify the physical serial before each phone run. Select one transport explicitly
with `WIND_PHONE_SERIAL` when USB and wireless ADB show the same phone. Use the
SSH loopback tunnel and ADB reverse for the isolated backend. Run `npm run phone:check`
against the candidate QA packages. On an explicitly selected additional phone, run
`node scripts/check-phone-tests.mjs api24` or `api25` for that API. These write
separate results under `.expo/phone-qa/device/api24/` or `api25/`. The main
smoke check still requires the OPPO. Record install, update, Arabic/English, maps,
tracking, permissions, notifications, cash, recovery and rollback cases. A QA
smoke pass does not establish signed release acceptance. Keep historical Samsung
results attached to their original device and build.

## Boundaries

- Always review the exact diff, use independent reviewers and preserve rollback.
- Ask first for credentials, new spending, a new production target, destructive
  migration or store submission. Record unavailable hardware as untested.
- Never bypass checks, force-push shared history, use an emulator, or call a
  release ready from a partial gate.

## Success criteria

- All required automated, persistence, design, security and readiness gates are
  green for the exact candidate.
- The physical Android matrix passes for the enabled parcel pilot.
- The artifact, configuration, deployment revision, monitoring, backup and
  rollback evidence are linked in the release record.
- Independent reviewers approve the final diff and every finding is resolved.

## Open questions

- Which EAS signing, FCM/APNs, support and store credentials are available?
- Which additional physical devices are available for the iPhone and API 24–25 checks?

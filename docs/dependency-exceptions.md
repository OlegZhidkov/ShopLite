# ShopLite – Dependency Policy and Install-Script Exceptions

## Policy

1. **Lifecycle scripts are disabled by default.** `.npmrc` sets `ignore-scripts=true`.
2. **Exact versions only.** `.npmrc` sets `save-exact=true`; every `package.json` entry is an exact version.
3. **14-day cooldown.** Select the newest stable version that was published at least 14 days before selection and is compatible with the rest of the dependency set. Pre-release versions are not used.
4. **Cooldown applies to the whole tree.** Installs that resolve new versions use `npm install --before=<cutoff>` so transitive dependencies also respect the cooldown. Reproducible installs use `npm ci` from the committed lockfile.
5. **Install-script review.** After every dependency change, list all packages that declare `preinstall`, `install` or `postinstall` scripts, or ship a `binding.gyp` (which npm would build implicitly). For each, record its purpose and whether ShopLite works without running it.
6. **Exceptions require explicit approval.** An approved exception is recorded below and run explicitly with `npm rebuild <package>`. `ignore-scripts` is never disabled globally.
7. **No automatic audit fixes.** `npm audit fix` is never run automatically; findings are reported for review.

## Approved exceptions

None.

## Accepted audit risks

### GHSA-g3hv-75wg-m249 – minimatch denial of service (development only)

| Item | Detail |
|---|---|
| Advisory | [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249): "minimatch has potential denial of service via globparts amplification" (CWE-405) |
| Severity | Moderate |
| Affected range | `minimatch >=7.0.0 <11.0.1` |
| Installed | `minimatch@10.2.6` (single deduplicated copy) |
| Dependency paths | `eslint@10.13.0` → `minimatch`; `eslint@10.13.0` → `@eslint/config-array@0.23.5` → `minimatch`; `typescript-eslint@8.72.0` → `@typescript-eslint/typescript-estree@8.72.0` → `minimatch` |
| Used by | ESLint and typescript-eslint only (development linting) |
| `npm audit` (all dependencies) | 10 moderate findings, all from this single advisory propagated through the ESLint and typescript-eslint packages |
| `npm audit --omit=dev` (production/runtime) | **0 vulnerabilities** |
| Accepted | 2026-11-07, Phase 1 |

**Exposure.** `minimatch` runs only inside the lint tooling and only evaluates glob patterns from the repository's own ESLint configuration. It is not part of the server runtime, the production frontend build or the candidate release, and it never processes candidate or network input.

**Why minimatch 11.0.1 is not forced now.**

1. No patched 10.x release exists; the first fixed version is `11.0.1`, a new major version outside the range declared by `eslint@10.13.0` and `typescript-eslint@8.72.0`. Forcing it with an npm override would run the linters on an untested major version of a core dependency.
2. `minimatch@11.0.1` was published on 2026-10-27, so it does not meet the 14-day cooldown policy until 2026-11-10.
3. The only automated fix offered (`npm audit fix --force`) downgrades ESLint to 9.39.5, a breaking change to the approved toolchain.

No npm override, ESLint downgrade or `npm audit fix` is applied.

**Condition for revisiting.** Re-evaluate when an upstream ESLint and/or typescript-eslint release that is compatible with the approved toolchain depends on a fixed minimatch version (`>=11.0.1`), and that release (and the minimatch version it resolves) satisfies the 14-day cooldown policy. Upgrading then follows the normal dependency process: exact versions, install with scripts disabled, install-script review and a fresh audit. Also check this advisory at every phase gate's dependency audit.

## Install-script reviews

### Phase 1 (initial install)

Cutoff: `2026-10-24T23:59:59Z` (installed 2026-11-07).

Command: `npm install --ignore-scripts --before=2026-10-24T23:59:59Z` (with `ignore-scripts=true` in `.npmrc`).

Result: 339 packages installed; lockfile contains 360 registry packages plus 3 workspace links. Every locked registry package was published on or before the cutoff (latest: `@asamuzakjp/css-color@7.1.8`, 2026-10-24). All registry packages resolve to `https://registry.npmjs.org/` with integrity hashes; `npm audit signatures`: 336 verified registry signatures, 104 verified attestations.

| Check | Result |
|---|---|
| Packages declaring `preinstall` / `install` / `postinstall` (`npm query`) | None |
| Packages shipping `binding.gyp` | None |
| Workspace packages with lifecycle scripts | None |
| Prebuilt native binaries (work without scripts) | `@rolldown/binding-darwin-arm64`, `lightningcss-darwin-arm64`, `fsevents@2.3.3` (optional, macOS file watching) |
| Playwright browsers downloaded | No |

Note on `fsevents@2.3.3`: the registry metadata lists an implicit `install: node-gyp rebuild`, but the installed package ships a prebuilt `fsevents.node`, contains no `binding.gyp` and declares no install script. No build is needed.

Exceptions requested: **none**.

### 2026-11-11: Playwright removed

The `e2e` workspace and `@playwright/test@1.64.1` (with `playwright` and `playwright-core`) were removed; browser tests move to a separate project. `npm install --ignore-scripts --prefer-offline` only removed lockfile entries: nothing was added or upgraded.

# Q2 Robust Calibration v0.2.0 — Freeze record

## Registration decision

- **Snapshot status:** `FROZEN` as of the UTC timestamp below; this is a record of the exact three-file snapshot identified here, not a modification of that snapshot.
- **Repository registration status:** this record is proposed in a pull request and is not in `main` until that pull request is merged. The original `preregistration.json` at the referenced commit still literally says `PROPOSED_AWAITING_FREEZE`: that is its pre-freeze historical value, not an assertion that its bytes have been rewritten. Consumers must check this separate record and its merge/review status; do not claim that the original JSON itself contains `FROZEN`.
- **Protocol reference in `main`:** `537eb07ee570cd080ac5d8a1a9c638a49ee28409`, merge commit of [PR #32](https://github.com/Kineston33/the-oracle/pull/32). Its first parent is `a868019de9a60f37139932da8ac75978695a8529`; its second parent is `44c5ad01f2ba88877a71df22d1899d1bc4feee47`.
- **PR #32 merged:** `2026-12-01T16:24:08Z`, as reported by GitHub's PR API, not the freeze timestamp.
- **Freeze timestamp (UTC):** `2026-12-01T16:36:59Z`, obtained after the snapshot verification from the independent GitHub API HTTPS response `Date` header shown below. It is strictly later than the PR #32 merge. The timestamp was not taken from the local system clock or backdated to the merge.

## Exact frozen bytes

SHA-256 of the bytes in the reference commit, also compared byte-for-byte with the working files before writing this record:

```text
dc6a94e903d5b3d2ddb1a27abaaf88f265385511145d887cff46a18cf033375a  research/quini6/q2-calibration-v0.2.0/PROTOCOL.md
6cc3ff4240dff7fe041fe1c137924d03f16454ca0c67da2ed0a9f2b128bb4fd3  research/quini6/q2-calibration-v0.2.0/TECHNICAL-SPECIFICATION.md
44ffdf3d9a7ad735f1a491a43436b987b15b2c0b85452639458185ba7194609e  research/quini6/q2-calibration-v0.2.0/preregistration.json
```

These are hashes of the original documents, not of altered status metadata. A separate record avoids the circularity of placing the hash of a JSON file inside that same file. The original scientific documents and every scientific parameter remain untouched.

## Independent UTC observation

The HTTPS request used GitHub's API, `GET https://api.github.com/repos/Kineston33/the-oracle?freeze_audit=0f075a6e001343fba2f3cc90dc1047c6`, via `gh api --include`, with request headers `Cache-Control: no-cache` and `Pragma: no-cache`; the unique query value prevents reuse of an earlier identical URL. The observed response was:

```text
HTTP/2.0 200 OK
Date: Tue, 01 Dec 2026 16:36:59 GMT
X-GitHub-Request-Id: EDFA:1A16FB:AA84F:10BD94:6B0EF7AA
```

`Date` uses GMT, equivalent to UTC, at one-second resolution. This is an authenticated-transport observation of a GitHub server's clock, independent of the sandbox system clock; it is not a signed trusted timestamp token or a certification of GitHub's clock accuracy. The recorded response cannot be reconstructed later by repeating the request: a fresh request returns a later `Date`. The request ID is provenance, not independently retrievable timestamp proof. The pull request publishing this record supplies additional public GitHub event metadata; review and merger remain separate actions. External signed timestamping, if required by a later authority, is not claimed.

## Reproducible checks

From the repository root, with the referenced commit fetched:

```sh
REF=537eb07ee570cd080ac5d8a1a9c638a49ee28409
git show -s --format='%H%n%P%n%cI%n%s' "$REF"
gh pr view 32 --json state,mergedAt,mergeCommit,baseRefName
for f in PROTOCOL.md TECHNICAL-SPECIFICATION.md preregistration.json; do
  git show "$REF:research/quini6/q2-calibration-v0.2.0/$f" | sha256sum
  sha256sum "research/quini6/q2-calibration-v0.2.0/$f"
  git diff --exit-code "$REF" -- "research/quini6/q2-calibration-v0.2.0/$f"
done
# A fresh independent server-time observation, not a reproduction of the earlier header:
gh api --include -H 'Cache-Control: no-cache' -H 'Pragma: no-cache' \
  "repos/Kineston33/the-oracle?freeze_audit=$(cat /proc/sys/kernel/random/uuid)" \
  | sed -n -e '/^HTTP\//p' -e '/^[Dd]ate: /p' -e '/^[Xx]-[Gg]ithub-[Rr]equest-[Ii]d: /p'
```

The verification compares the three listed digests to bytes from the fixed Git tree; the working-tree comparison additionally fails if the local versions differ. The UTC observation is after the GitHub-reported merge; it is not a representation of an earlier freeze.

## Audit scope and limitations

The preregistration index and the documents were checked for consistent scenario and method counts, replication counts, gates and computational budget. The review remains a synthetic-only falsification benchmark, not an implementation or evidence of calibration. No v0.2.0 simulation, pilot or benchmark, and no Q0/Q1/Q2 historical analysis, was executed in this task; no historical data or reports were modified. Local historical Q2 reports remain untracked and are not part of this change.

This record does not authorize a pilot or primary experiment. Resource authorization, the scientific assumptions and feasibility requirements in the frozen documents remain unresolved. No conclusion is made about work outside the accessible repository or about an external registration service.

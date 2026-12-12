#!/usr/bin/env bash
# Architecture check for learn-mcp-step-17. It enforces the rules in
# ARCHITECTURE.md by searching src/ for code outside the one file each rule allows.
#
#   npm run check:architecture        (runs this script)
#
# What it CANNOT catch:
#   - a boundary crossed through a re-export, or a helper that hides the name;
#   - a name built at run time, such as env[name] or a string joined from parts;
#   - code outside src/ (tests and widgets are not scanned);
#   - a rule that is wrong. Deciding the rules is still your job.
# It ignores comment lines, so a comment cannot fail it, and it skips nothing else.
# It exits 2 when src/ or an allowed file is missing, or when a search itself
# errors, so it never passes by accident. Exit 1 means a rule is broken.

set -u
cd "$(dirname "$0")/.." || exit 2

[ -d src ] || { echo "ERROR: src/ is missing, so the check cannot run."; exit 2; }

fails=0
checked=0

# rule <id> <what the rule says> <regex to search for> <file(s) allowed to match>
rule() {
  local id="$1" what="$2" pattern="$3" allowed="$4" out rc bad f
  IFS='|' read -ra files <<< "$allowed"
  for f in "${files[@]}"; do
    [ -f "src/$f" ] || { echo "ERROR [$id] src/$f is missing, so the rule cannot be checked."; exit 2; }
  done
  out=$(grep -rnE --include='*.ts' -e "$pattern" src); rc=$?
  if [ "$rc" -gt 1 ]; then echo "ERROR [$id] the search itself failed (grep exit $rc). Fix the check, not the code."; exit 2; fi
  bad=$(printf '%s\n' "$out" | grep -v '^$' | grep -v -E '^[^:]+:[0-9]+:[[:space:]]*(//|\*|/\*)' | grep -v -E "^src/($allowed):" || true)
  checked=$((checked + 1))
  if [ -n "$bad" ]; then
    echo "FAIL [$id] $what"
    printf '%s\n' "$bad" | sed 's/^/    /'
    fails=$((fails + 1))
  fi
}

rule R1 "Only src/tenant-data.ts opens a transaction or sets the company." \
  '"BEGIN"|set_config.{0,3}app[.]tenant_id' "tenant-data.ts"

rule R2 "Only src/tenant-data.ts imports the pg driver as a value; other files import types only." \
  '^import [{][^}]*[}] from "pg"' "tenant-data.ts"

rule R3 "Only src/company-settings.ts reads or writes the SETTINGS_CACHE KV namespace." \
  'SETTINGS_CACHE' "company-settings.ts"

rule R4 "Only src/draft-tools.ts names a UserState object, and it uses tenantObjectName." \
  'idFromName|getByName' "draft-tools.ts"

rule R5 "Only src/auth.ts reads BETTER_AUTH_SECRET (the sign-in secret)." \
  'BETTER_AUTH_SECRET' "auth.ts"

rule R6 "Only src/confirm.ts and src/retrieval-tools.ts read CONFIRM_KEY (the confirmation key)." \
  'CONFIRM_KEY' "confirm.ts|retrieval-tools.ts"

# R7 looks at the schema text of tools, so it searches only the tool files and server.ts.
out=$(grep -nE '(^|[{,])[[:space:]]*(orgId|userId|org_id|user_id)[[:space:]]*:[[:space:]]*z[.]' src/*-tools.ts src/server.ts); rc=$?
if [ "$rc" -gt 1 ]; then echo "ERROR [R7] the search itself failed (grep exit $rc). Fix the check, not the code."; exit 2; fi
checked=$((checked + 1))
if [ -n "$out" ]; then
  echo "FAIL [R7] No tool input schema may name the company or the user; the company comes from the token."
  printf '%s\n' "$out" | sed 's/^/    /'
  fails=$((fails + 1))
fi

if [ "$fails" -gt 0 ]; then
  echo "Architecture check FAILED: $fails rule(s) broken, out of $checked checked. See ARCHITECTURE.md."
  exit 1
fi
echo "Architecture check passed: $checked rules checked."

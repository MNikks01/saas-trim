#!/usr/bin/env bash
# Smoke test a deployed stack: health, readiness, and (with an API key) the main flow: upload a PDF invoice, wait until it is
# read, find its GST in the report, correct it, and delete it again.
# The key's settings are replaced, so use a key made for this test.
# Usage: scripts/smoke.sh <base-url> [api-key]
set -euo pipefail
BASE="${1:?usage: smoke.sh <base-url> [api-key]}"
KEY="${2:-}"
fail() { echo "SMOKE FAIL: $*" >&2; exit 1; }
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

[ "$(status "$BASE/healthz")" = 200 ] || fail "healthz"
[ "$(status "$BASE/readyz")" = 200 ] || fail "readyz"
[ "$(status "$BASE/v1/report")" = 401 ] || fail "a report was served without a key"

if [ -n "$KEY" ]; then
  AUTH=(-H "authorization: Bearer $KEY" -H "content-type: application/json")
  send() { curl -sf -X "$1" "$BASE$2" "${AUTH[@]}" -d "$3"; }
  get() { curl -sf "$BASE$1" "${AUTH[@]}"; }
  id_of() { grep -o '"id":[0-9]*' | head -1 | grep -o '[0-9]*'; }
  DAY="$(TZ=Asia/Kolkata date +%F)"
  NUMBER="SMOKE-$RANDOM$RANDOM"

  # A small PDF written by hand, so this needs nothing but curl.
  TEXT="BT /F1 12 Tf 50 700 Td 20 TL"
  for LINE in "Keka" "Invoice number $NUMBER" "Invoice date $DAY" "5 users" "Taxable value INR 1,000.00" "IGST 18% INR 180.00" "Total INR 1,180.00"; do TEXT="$TEXT ($LINE) Tj T*"; done
  TEXT="$TEXT ET"
  PDF="$(printf '%%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n4 0 obj<</Length %d>>stream\n%s\nendstream endobj\n5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%%%EOF' "${#TEXT}" "$TEXT" | base64 | tr -d '\n')"

  send PUT /v1/settings '{"gstin":"27AAAAA0000A1Z2","rates":{"USD":90}}' >/dev/null || fail "save settings"
  ID=$(send POST /v1/invoices "{\"fileName\":\"smoke.pdf\",\"pdf\":\"$PDF\"}" | id_of) || fail "upload an invoice"
  send POST /v1/invoices "{\"fileName\":\"again.pdf\",\"pdf\":\"$PDF\"}" | grep -q "\"id\":$ID,\"alreadyUploaded\":true" || fail "the same file made a second invoice"
  for _ in $(seq 1 60); do INVOICE=$(get "/v1/invoices/$ID"); echo "$INVOICE" | grep -q '"status":"queued"' || break; sleep 1; done
  echo "$INVOICE" | grep -q '"status":"ready".*"net":100000,"tax":18000,"total":118000,"seats":5' || fail "the invoice was not read: $INVOICE"
  get /v1/report | grep -q 'from Keka without your GSTIN' || fail "the GST at risk is not in the report"

  FIX="{\"toolId\":\"keka\",\"vendor\":null,\"number\":\"$NUMBER\",\"issuedOn\":\"$DAY\",\"periodStart\":null,\"periodEnd\":null,\"currency\":\"INR\",\"net\":100000,\"tax\":0,\"total\":100000,\"seats\":6}"
  send PUT "/v1/invoices/$ID" "$FIX" | grep -q '"readBy":"person"' || fail "correct the invoice"
  [ "$(status -X DELETE "$BASE/v1/invoices/$ID" "${AUTH[@]}")" = 204 ] || fail "delete the invoice"
  [ "$(status "$BASE/v1/invoices/$ID" "${AUTH[@]}")" = 404 ] || fail "a deleted invoice is still there"
fi
echo "smoke ok: $BASE"

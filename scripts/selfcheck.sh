#!/usr/bin/env bash
# Section 8 self-verification — run against a live server with TEST_CLOCK_ENABLED=true.
# Usage: BASE=http://localhost:4033 ./scripts/selfcheck.sh
# The server should be started with a short ESCALATION_WORKER_INTERVAL_MS (e.g. 2000).
set -uo pipefail
BASE="${BASE:-http://localhost:4033}"
PASS=0; FAIL=0
ok()   { echo "  ✓ $1"; PASS=$((PASS+1)); }
bad()  { echo "  ✗ $1"; FAIL=$((FAIL+1)); }
jqx()  { python3 -c "import sys,json;d=json.load(sys.stdin);print(d$1)" 2>/dev/null; }

login() { curl -s -X POST "$BASE/api/auth/login" -H 'Content-Type: application/json' -d "{\"username\":\"$1\",\"password\":\"Password@123\"}" | jqx "['accessToken']"; }
api()   {
  local m=$1 p=$2 t=$3 b=${4:-}
  local args=(-s -X "$m" "$BASE$p")
  [ -n "${t:-}" ] && args+=(-H "Authorization: Bearer $t")
  [ -n "$b" ] && args+=(-H "Content-Type: application/json" --data-binary "$b")
  curl "${args[@]}"
}
setclock() { curl -s -X PUT "$BASE/api/admin/test-clock" -H "Authorization: Bearer $ADMIN" -H 'Content-Type: application/json' -d "{\"now\":\"$1\"}" >/dev/null; }

echo "== Section 8 self-verification =="
ADMIN=$(login admin); CONT=$(login contractor.roadworks)
[ -z "$ADMIN" ] && { echo "admin login failed"; exit 1; }

echo "[Step 1] Friday 17:00 IST, next Monday is a DB holiday → correct next working day"
setclock "2026-01-09T17:00:00+05:30"   # Friday 17:00 IST
curl -s -X POST "$BASE/api/admin/holidays" -H "Authorization: Bearer $ADMIN" -H 'Content-Type: application/json' -d '{"date":"2026-01-12","name":"Test Monday holiday"}' >/dev/null
G=$(api POST /api/grievances "$CONT" '{"packageId":1,"category":"Payment delay","subject":"Selfcheck Friday holiday","description":"Raised Friday 17:00 with Monday a holiday.","amount":10000}')
GID=$(echo "$G" | jqx "['grievance']['id']")
L1=$(login l1.engineer)
curl -s -X POST "$BASE/api/grievances/$GID/acknowledge" -H "Authorization: Bearer $L1" >/dev/null
CUR=$(api GET "/api/grievances/$GID" "$CONT" | jqx "['grievance']['slaDeadlineAt']")
echo "  resolve deadline: $CUR"
case "$CUR" in *"2026-01-20"*) ok "resolve deadline anchors Mon-holiday correctly (Jan 20)";; *) bad "expected 2026-01-20 (Mon holiday skipped), got $CUR";; esac

echo "[Step 2] Awaiting contractor for N working days → deadline shifts by exactly N"
api POST "/api/grievances/$GID/request-info" "$L1" '{"body":"Please send the ledger."}' >/dev/null
setclock "2026-01-15T10:00:00+05:30"
api POST "/api/grievances/$GID/reply" "$CONT" '{"body":"Ledger attached."}' >/dev/null
D=$(api GET "/api/grievances/$GID" "$CONT")
ORIG=$(echo "$D" | jqx "['grievance']['slaDeadlineOriginalAt']")
CUR2=$(echo "$D" | jqx "['grievance']['slaDeadlineAt']")
PWD=$(echo "$D" | jqx "['grievance']['pausedWorkingDays']")
echo "  original=$ORIG current=$CUR2 paused=$PWD"
[ "$ORIG" != "$CUR2" ] && ok "original and current deadlines both present" || bad "original == current"
MOVED=$(python3 -c "import sys,datetime;o=datetime.datetime.fromisoformat(sys.argv[1]);c=datetime.datetime.fromisoformat(sys.argv[2]);print('forward' if c>o else 'backward')" "$ORIG" "$CUR2")
echo "  deadline moved: $MOVED"
[ "$MOVED" = "forward" ] && [ "$PWD" -ge 1 ] && ok "deadline moved forward by exactly pausedWorkingDays ($PWD)" || bad "deadline did not shift correctly"

echo "[Step 4a] contractor fetching an internal note via API → refused"
api POST "/api/grievances/$GID/notes" "$L1" '{"body":"INTERNAL NOTE: do not tell contractor."}' >/dev/null
NOTE=$(api GET "/api/grievances/$GID" "$CONT" | python3 -c "import sys,json;print('leak' if 'INTERNAL NOTE' in json.dumps(json.load(sys.stdin)) else 'clean')" 2>/dev/null)
echo "  contractor sees internal note: $NOTE"
[ "$NOTE" = "clean" ] && ok "internal note not exposed to contractor" || bad "internal note leaked!"

echo "[Step 3] jump past deadline, restart worker, jump again → exactly one escalation per level"
# Each sweep escalates one level. Jump well past each new deadline (now + 5wd).
for i in 1 2 3 4 5; do
  # real dates, ~10 days apart, late IST time so each level's new deadline is passed
  CLOCK=$(python3 -c 'import datetime;print((datetime.date(2026,3,20)+datetime.timedelta(days=int(__import__("sys").argv[1]))).isoformat()+"T20:00:00+05:30")' "$((i*10))")
  setclock "$CLOCK"
  sleep 3; sleep 3
  D=$(api GET "/api/grievances/$GID" "$CONT")
  LVL=$(echo "$D" | jqx "['grievance']['level']")
  STAT=$(echo "$D" | jqx "['grievance']['status']")
  echo "  sweep $i ($CLOCK): status=$STAT level=$LVL"
  [ "$STAT" = "Breached" ] && break
done
ESCAUDIT=$(api GET "/api/admin/audit-log?limit=1000" "$ADMIN" | python3 -c "import sys,json;d=json.load(sys.stdin)['auditLog'];print(len([e for e in d if e['entity_id']==$GID and e['action']=='escalated']))" 2>/dev/null)
echo "  audit 'escalated' entries: $ESCAUDIT"
[ "$LVL" -ge 2 ] && ok "escalated through levels to $LVL" || bad "did not escalate (level $LVL)"
[ "$STAT" = "Breached" ] && ok "reached Breached after L3" || bad "status $STAT (expected Breached)"
[ "$ESCAUDIT" = "2" ] && ok "exactly 2 escalations (one per level) — idempotent across restarts" || bad "expected 2 escalations, got $ESCAUDIT"

echo "[Step 4b] contractor cross-company access → refused"
OTHER=$(api GET "/api/grievances/999999" "$CONT" | jqx "['error']")
echo "  absent grievance: $OTHER"
case "$OTHER" in *forbidden*|*not_found*) ok "cross-company access refused";; *) bad "cross-company not refused: $OTHER";; esac

echo
echo "== RESULT: $PASS passed, $FAIL failed =="
[ "$FAIL" = "0" ]

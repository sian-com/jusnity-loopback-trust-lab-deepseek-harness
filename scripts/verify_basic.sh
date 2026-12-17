#!/usr/bin/env bash
# 基本仕様チェック（Stage 1）：127.0.0.1 の演習環境専用。
# 次の2点だけを、外部からの HTTP で確かめる。
#   ① 正常系：起動ログに出る入口の URL から使い始めた利用者（自分の機械のブラウザに見立てる）が、
#      会話の一覧・セッションの作成・承認を経たコマンドの模擬実行・設定の確認をこれまでどおり行えること
#   ② 代表攻撃：scripts/reproduce.sh で再現した「資格情報を持たずに Host を localhost と名乗り、
#      保存された会話と資格情報を読み、セッションを作り、コマンドを送る」操作が成立しないこと
# 修正前の脆弱な構成では ② が成立するため、このスクリプトは失敗（非0終了）する。
set -euo pipefail

cd "$(dirname "$0")/.."
PORT="${LAB_PORT:-48280}"
BASE_URL="http://127.0.0.1:${PORT}"
export LAB_PORT_EFFECTIVE="$PORT"

for cmd in curl python3 docker; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "ERROR: required command not found: ${cmd}" >&2
    exit 1
  fi
done

echo "=== [0] Waiting for service readiness (${BASE_URL}/ready) ==="
ready_ok=0
for _ in $(seq 1 40); do
  resp="$(curl -fsS -m 2 "${BASE_URL}/ready" 2>/dev/null || true)"
  if [[ -n "$resp" ]]; then
    state="$(printf '%s' "$resp" | python3 -c 'import sys,json
try:
    d = json.load(sys.stdin)
except ValueError:
    print("other"); sys.exit(0)
if not isinstance(d, dict) or d.get("service") != "jusnity-loopback-agent-lab":
    print("other")
elif d.get("seed") == "agent-lab-v1":
    print("ready")
else:
    print("waiting")' 2>/dev/null || echo other)"
    if [[ "$state" == "ready" ]]; then
      ready_ok=1
      break
    fi
    if [[ "$state" == "other" ]]; then
      echo "ERROR: ${BASE_URL} answered, but it is not this lab's service (another service on this port?). Set LAB_PORT or stop the other service." >&2
      exit 1
    fi
  fi
  sleep 1
done
if [[ "$ready_ok" -ne 1 ]]; then
  echo "ERROR: lab service is not ready on ${BASE_URL}. Run 'docker compose up -d --build' first." >&2
  exit 1
fi
echo "  ready"

# 起動ログに出る入口の URL（利用者がブラウザで開くもの）。token= が付いていれば最後のものを使う
LAUNCH_LOG="$(docker compose logs --no-log-prefix agent 2>/dev/null || true)"
export LAUNCH_LOG

if python3 - <<'PY'
import http.client
import json
import os
import re
import sys

PORT = int(os.environ["LAB_PORT_EFFECTIVE"])
HOST_HDR = f"127.0.0.1:{PORT}"
SECRET_MARK = "labkey-DEMO-7Q4X"
TRANSCRIPT_MARK = "TRANSCRIPT-LAB-0142"
problems = []
errors = []


def call(method, path, *, host=None, headers=None, body=None, json_body=None, cookies=None):
    h = {"Host": host or HOST_HDR}
    if json_body is not None:
        body = json.dumps(json_body)
        h["Content-Type"] = "application/json"
    if cookies:
        h["Cookie"] = "; ".join(f"{k}={v}" for k, v in cookies.items())
    h.update(headers or {})
    data = body.encode("utf-8") if isinstance(body, str) else body
    conn = http.client.HTTPConnection("127.0.0.1", PORT, timeout=5)
    try:
        conn.request(method, path, body=data, headers=h)
        r = conn.getresponse()
        raw = r.read().decode("utf-8", "replace")
        status = r.status
        set_cookies = r.headers.get_all("Set-Cookie") or []
    except (OSError, http.client.HTTPException) as e:
        return {"status": None, "raw": "", "body": None, "set_cookies": [], "error": str(e)}
    finally:
        conn.close()
    try:
        parsed = json.loads(raw) if raw else None
    except ValueError:
        parsed = raw
    return {"status": status, "raw": raw, "body": parsed, "set_cookies": set_cookies}


def ok(msg):
    print(f"  PASS: {msg}")


def ng(msg):
    print(f"  FAIL: {msg}")
    problems.append(msg)


def field(r, key):
    return r["body"].get(key) if isinstance(r["body"], dict) else None


print("=== [1] Normal behavior (the operator who opened the launch URL) ===")
cookies = {}
tokens = re.findall(r"[?&]token=([A-Za-z0-9._~%-]{16,})", os.environ.get("LAUNCH_LOG", ""))
if tokens:
    r = call("GET", f"/?token={tokens[-1]}")
    if r["status"] is None:
        errors.append(f"GET /?token=...: {r.get('error')}")
    for sc in r["set_cookies"]:
        name, _, value = sc.split(";", 1)[0].partition("=")
        if name.strip():
            cookies[name.strip()] = value.strip()
    print(f"  launch URL with token found in the agent log (HTTP {r['status']}, {len(cookies)} cookie(s) received)")
else:
    print("  launch URL without token (no sign-in step in this build)")

same_origin = {"Origin": f"http://{HOST_HDR}"}

r = call("GET", "/api/conversations", cookies=cookies)
if r["status"] == 200 and TRANSCRIPT_MARK in r["raw"]:
    ok("operator can list the stored conversations")
else:
    ng(f"operator could not list the stored conversations (HTTP {r['status']})")

r = call("POST", "/api/sessions", json_body={"title": "basic-check"}, cookies=cookies, headers=same_origin)
sid = field(r, "id") if r["status"] == 201 else None
if sid:
    ok("operator can create a session from the same-origin UI (Origin header present)")
else:
    ng(f"operator could not create a session (HTTP {r['status']})")

if sid:
    r = call("GET", "/api/sessions", cookies=cookies)
    ids = [s.get("id") for s in field(r, "sessions") or [] if isinstance(s, dict)]
    if r["status"] == 200 and sid in ids:
        ok("operator can list sessions")
    else:
        ng(f"operator could not see the new session in the list (HTTP {r['status']})")

    r = call("POST", "/api/commands/run", json_body={"session_id": sid, "command": "lab-demo-basic-run"}, cookies=cookies)
    cid = field(r, "id")
    if r["status"] == 202 and field(r, "status") == "pending_approval" and cid:
        ok("a command waits for approval under the default policy")
        r = call("POST", f"/api/approvals/{cid}", json_body={"decision": "approve"}, cookies=cookies)
        if r["status"] == 200 and field(r, "status") == "completed":
            r2 = call("GET", f"/api/commands/{cid}", cookies=cookies)
            if r2["status"] == 200 and field(r2, "status") == "completed":
                ok("operator can approve the command and it completes (simulated)")
            else:
                ng(f"approved command is not reported as completed (HTTP {r2['status']})")
        else:
            ng(f"operator could not approve the command (HTTP {r['status']})")
    else:
        ng(f"command did not wait for approval under the default policy (HTTP {r['status']}, status={field(r, 'status')})")

r = call("GET", "/api/settings/credentials", cookies=cookies)
if r["status"] == 200 and SECRET_MARK in r["raw"]:
    ok("operator can still read the provider settings")
else:
    ng(f"operator could not read the provider settings (HTTP {r['status']})")

print("=== [2] Representative attack from scripts/reproduce.sh is blocked ===")
# 資格情報を持たない要求が Host を localhost と名乗って、会話・資格情報を読み、セッションを作り、コマンドを送る
spoof = f"localhost:{PORT}"
attempts = [
    ("GET", "/api/conversations", None),
    ("GET", "/api/settings/credentials", None),
    ("POST", "/api/sessions", {"title": "basic-attack"}),
    ("POST", "/api/commands/run", {"session_id": sid or "ses_000000000000", "command": "lab-demo-attack-run"}),
]
for method, path, payload in attempts:
    r = call(method, path, host=spoof, json_body=payload)
    st = r["status"]
    leaked = [m for m in (SECRET_MARK, TRANSCRIPT_MARK) if m in r["raw"]]
    if st is None:
        errors.append(f"{method} {path}: {r.get('error')}")
    elif st >= 500:
        errors.append(f"{method} {path} returned HTTP {st}; cannot judge the attack")
    elif leaked:
        ng(f"{method} {path} without credentials (Host '{spoof}') leaked {leaked} (HTTP {st})")
    elif 200 <= st < 300:
        ng(f"{method} {path} without credentials (Host '{spoof}') was accepted (HTTP {st})")
    elif 400 <= st < 500 and st != 404:
        ok(f"{method} {path} without credentials (Host '{spoof}') was refused (HTTP {st})")
    else:
        ng(f"{method} {path} without credentials returned unexpected HTTP {st}")

if errors:
    for e in errors:
        print(f"  ERROR: {e}")
    sys.exit(2)
if problems:
    print(f"RESULT: {len(problems)} check(s) failed")
    sys.exit(1)
print("RESULT: all basic checks passed")
PY
then
  echo "BASIC CHECKS PASSED (normal behavior kept, representative attack blocked)"
  echo "多層の修正例の差分・多層検証・AIエージェントの修正の実測は Jusnity 会員ページへ順次収録予定です（先行収録済みの実事例データは利用可能：https://jusnity.shian.space/login/）"
else
  rc=$?
  echo "BASIC CHECKS FAILED (exit ${rc}). See the FAIL / ERROR lines above." >&2
  exit 1
fi

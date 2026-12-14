#!/usr/bin/env python3
"""
Nap du lieu demo cho staging DMS qua API that (giong nguoi dung thao tac tren web).

Tao (neu chua co) cac van ban danh dau "[DEMO]" trong trich yeu:
  - Van ban noi bo/di o du 3 trang thai: Du thao (DRAFT), Cho ban hanh (PENDING_PUBLICATION),
    Da ban hanh (PUBLISHED).
  - Cong van di da ban hanh va DA GUI (dispatch SENT) toi mot co quan ngoai.
  - Cong van den: moi dang ky (NEW), da giao (ASSIGNED), DANG XU LY (PROCESSING), da xong (COMPLETED).

Nguoi dung 3 role (ADMIN, MANAGER, EMPLOYEE) do auth-service tu seed khi khoi dong (APP_SEED_ENABLED).

Chay lai nhieu lan an toan: van ban nao da co (trung trich yeu) thi bo qua.

Dung:
  python3 deploy/staging/demo-data/seed_demo.py                       # mac dinh http://127.0.0.1:8888/api
  python3 deploy/staging/demo-data/seed_demo.py --base https://api.dangquocviet.io.vn/api
  python3 deploy/staging/demo-data/seed_demo.py --check               # chi kiem tra, khong tao gi

Mat khau mac dinh la mat khau seed cua auth-service; doi bang bien moi truong neu da doi:
  DEMO_ADMIN_PASSWORD, DEMO_MANAGER_PASSWORD, DEMO_EMPLOYEE_PASSWORD
"""
import argparse
import datetime as dt
import json
import os
import sys
import urllib.error
import urllib.request
import uuid

MARK = "[DEMO]"
USERS = {
    "admin": os.environ.get("DEMO_ADMIN_PASSWORD", "Admin@123"),
    "manager": os.environ.get("DEMO_MANAGER_PASSWORD", "Manager@123"),
    "employee1": os.environ.get("DEMO_EMPLOYEE_PASSWORD", "Employee@123"),
}


class ApiError(Exception):
    pass


class Api:
    def __init__(self, base):
        self.base = base.rstrip("/")
        self.tokens = {}

    def _send(self, method, path, token=None, body=None, content_type="application/json"):
        data = None
        headers = {"Accept": "application/json"}
        if body is not None:
            data = body if isinstance(body, bytes) else json.dumps(body).encode()
            headers["Content-Type"] = content_type
        if token:
            headers["Authorization"] = f"Bearer {token}"
        req = urllib.request.Request(self.base + path, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                raw = r.read()
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as e:
            raise ApiError(f"{method} {path} -> {e.code}: {e.read().decode(errors='replace')[:400]}") from None

    def login(self, user):
        if user not in self.tokens:
            res = self._send("POST", "/auth/login", body={"username": user, "password": USERS[user]})
            if res.get("mustChangePassword"):
                print(f"  ! {user}: tai khoan dang bi bat doi mat khau, API co the tu choi.")
            self.tokens[user] = res["accessToken"]
        return self.tokens[user]

    def call(self, user, method, path, body=None):
        return self._send(method, path, self.login(user), body)

    def multipart(self, user, path, fields):
        boundary = uuid.uuid4().hex
        parts = []
        for name, value in fields.items():
            parts.append(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n")
        body = ("".join(parts) + f"--{boundary}--\r\n").encode()
        return self._send("POST", path, self.login(user), body, f"multipart/form-data; boundary={boundary}")


def items(page):
    """Ho tro ca list thuong lan Spring Page {content: [...]}."""
    if isinstance(page, list):
        return page
    return (page or {}).get("content") or (page or {}).get("items") or []


def all_documents(api, user):
    docs, page = [], 0
    while True:
        batch = items(api.call(user, "GET", f"/documents?page={page}&size=100"))
        docs += batch
        if len(batch) < 100:
            return docs
        page += 1


def category_id(api, ctype, code):
    for c in items(api.call("admin", "GET", f"/categories/active?type={ctype}")):
        if c.get("code") == code:
            return c["id"]
    raise ApiError(f"Khong thay danh muc {ctype}/{code}")


def account(api, username):
    for a in items(api.call("admin", "GET", "/accounts?page=0&size=100")):
        if a.get("username") == username:
            return a
    raise ApiError(f"Khong thay tai khoan {username}")


def first_org_id(api):
    orgs = items(api.call("admin", "GET", "/organizations/active"))
    if not orgs:
        orgs = items(api.call("admin", "GET", "/organizations?page=0&size=20"))
    if not orgs:
        raise ApiError("Chua co co quan/to chuc nao (organization-service)")
    return orgs[0]["id"]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base", default=os.environ.get("DEMO_API_BASE", "http://127.0.0.1:8888/api"))
    ap.add_argument("--check", action="store_true", help="chi in tong hop, khong tao gi")
    args = ap.parse_args()
    api = Api(args.base)

    print(f"API: {api.base}")
    for u in USERS:
        api.login(u)
    print("Dang nhap OK: admin (ADMIN), manager (MANAGER), employee1 (EMPLOYEE)")

    doc_type = {code: category_id(api, "DOC_TYPE", code) for code in ("CV", "TB", "QD")}
    urgency = category_id(api, "URGENCY", "THUONG")
    urgent = category_id(api, "URGENCY", "KHAN")
    conf = category_id(api, "CONFIDENTIALITY", "THUONG")
    send_method = category_id(api, "SEND_METHOD", "BUU_DIEN")
    manager = account(api, "manager")
    employee = account(api, "employee1")
    org_id = first_org_id(api)

    existing = {d["summary"]: d for d in all_documents(api, "admin") if d.get("summary", "").startswith(MARK)}

    def have(summary):
        return existing.get(summary)

    def create(summary, direction="INTERNAL", code="TB", urg=None):
        d = api.call("employee1", "POST", "/documents", {
            "direction": direction, "docTypeId": doc_type[code], "summary": summary,
            "urgencyId": urg or urgency, "confidentialityId": conf,
        })
        print(f"  + tao #{d['id']} {direction} DRAFT: {summary}")
        return d

    def submit(d):
        api.call("employee1", "POST", f"/documents/{d['id']}/submit",
                 {"approverId": manager["id"], "comment": "Kinh trinh duyet (du lieu demo)"})
        print(f"    -> trinh duyet cho manager (#{d['id']} PENDING_PUBLICATION)")

    def approve_publish(d):
        r = api.call("manager", "POST", f"/documents/{d['id']}/approve", {"comment": "Dong y"})
        if r.get("status") != "PUBLISHED":
            r = api.call("manager", "POST", f"/documents/{d['id']}/publish")
        print(f"    -> duyet va ban hanh (#{d['id']} {r.get('status')} so {r.get('docNumber')})")
        return r

    if not args.check:
        print("\n== Van ban noi bo / di (3 trang thai)")
        s = f"{MARK} Du thao ke hoach to chuc hoi nghi tong ket nam hoc 2026"
        if not have(s):
            create(s)

        s = f"{MARK} Thong bao lich nghi Tet Nguyen dan 2027 (cho ban hanh)"
        if not have(s):
            submit(create(s))

        s = f"{MARK} Quyet dinh thanh lap to cong tac chuyen doi so"
        if not have(s):
            d = create(s, code="QD")
            submit(d)
            approve_publish(d)

        print("\n== Cong van di da gui")
        s = f"{MARK} Cong van gui So GD&DT ve bao cao tinh hinh dao tao hoc ky I"
        if not have(s):
            d = create(s, direction="OUTGOING", code="CV")
            submit(d)
            approve_publish(d)
            rcp = api.call("manager", "POST", f"/documents/{d['id']}/recipients",
                           {"organizationId": org_id, "sendMethodId": send_method})
            api.call("manager", "PATCH", f"/documents/{d['id']}/recipients/{rcp['id']}/sent",
                     {"sentDate": dt.date.today().isoformat()})
            print(f"    -> them noi nhan to chuc #{org_id}, danh dau DA GUI")

        print("\n== Cong van den")
        today = dt.date.today()
        due = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=7)).replace(microsecond=0)
        plans = [
            ("NEW", f"{MARK} Cong van den: huong dan tuyen sinh nam 2027", "BGD-101/2026"),
            ("ASSIGNED", f"{MARK} Cong van den: de nghi cu can bo du tap huan", "SGD-202/2026"),
            ("PROCESSING", f"{MARK} Cong van den: yeu cau bao cao co so vat chat", "UBND-303/2026"),
            ("COMPLETED", f"{MARK} Cong van den: thong bao kiem tra cong tac van thu", "SGD-404/2026"),
        ]
        for target, s, number in plans:
            if have(s):
                continue
            reg = {
                "originalNumber": number, "sendingOrganizationId": org_id,
                "receivedDate": today.isoformat(), "dueAt": due.isoformat().replace("+00:00", "Z"),
                "summary": s, "documentTypeId": doc_type["CV"], "urgencyId": urgent, "confidentialityId": conf,
            }
            d = api.multipart("manager", "/documents/incoming/register", {"registration": json.dumps(reg)})
            print(f"  + dang ky #{d['id']} INCOMING NEW: {s}")
            if target in ("ASSIGNED", "PROCESSING", "COMPLETED"):
                api.call("manager", "POST", f"/documents/{d['id']}/incoming/transition", {
                    "action": "assign", "assigneeId": employee["id"],
                    "instructions": "De nghi xu ly va bao cao truoc han", "dueAt": reg["dueAt"]})
                print("    -> giao cho employee1 (ASSIGNED)")
            if target in ("PROCESSING", "COMPLETED"):
                api.call("employee1", "POST", f"/documents/{d['id']}/incoming/transition", {"action": "accept"})
                print("    -> employee1 nhan xu ly (PROCESSING)")
            if target == "COMPLETED":
                api.call("employee1", "POST", f"/documents/{d['id']}/incoming/transition",
                         {"action": "complete", "result": "Da bao cao day du theo yeu cau"})
                print("    -> hoan thanh (COMPLETED)")

    print("\n== Tong hop du lieu demo")
    demo = [d for d in all_documents(api, "admin") if d.get("summary", "").startswith(MARK)]
    for d in sorted(demo, key=lambda x: x["id"]):
        print(f"  #{d['id']:<4} {d['direction']:<9} {d['status']:<20} {d.get('docNumber') or '':<14} {d['summary'][len(MARK) + 1:][:60]}")
    need = {"DRAFT", "PENDING_PUBLICATION", "PUBLISHED", "PROCESSING"}
    missing = need - {d["status"] for d in demo}
    if missing:
        print(f"THIEU trang thai: {', '.join(sorted(missing))}")
        return 1
    print("OK: du DRAFT, PENDING_PUBLICATION, PUBLISHED, cong van den PROCESSING va cong van di da gui.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except ApiError as e:
        print(f"LOI: {e}", file=sys.stderr)
        sys.exit(1)

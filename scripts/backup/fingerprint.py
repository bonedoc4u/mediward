"""Small helper for the backup scripts. Prints table names and counts only, never contents.

  read               stdin: `supabase db query --output-format json` → stdout: the fingerprint
  files FILE         how many uploaded files (X-rays) the database lists
  compare A B        exit 1 if two fingerprints differ; prints each difference
"""
import json, sys


def read():
    text = sys.stdin.read()
    # The CLI may print notes before the JSON.
    data = json.loads(text[text.index("{\n"):text.rindex("}") + 1])
    value = data["rows"][0]["fingerprint"]
    json.dump(json.loads(value) if isinstance(value, str) else value, sys.stdout, indent=1, sort_keys=True)


def flat(path):
    f = json.load(open(path))
    return {**f["tables"], "access rules": f["access_rules"]}


def compare(a, b):
    a, b = flat(a), flat(b)
    bad = 0
    for name in sorted(set(a) | set(b)):
        x, y = a.get(name), b.get(name)
        if x == y:
            continue
        bad += 1
        nx, ny = (x or {}).get("rows", "missing"), (y or {}).get("rows", "missing")
        print(f"  DIFFERENT  {name}: {nx} and {ny} rows" + (" (same number, other contents)" if str(nx) == str(ny) else ""))
    if not bad:
        rows = sum(int(v["rows"]) for k, v in a.items() if k != "access rules")
        print(f"  Identical: {len(a) - 1} tables, {rows} rows, {a['access rules']['rows']} access rules.")
        for name in ("public.hospitals", "public.patients", "auth.users", "storage.objects"):
            print(f"    {name}: {a[name]['rows']}")
    return 1 if bad else 0


if __name__ == "__main__":
    if sys.argv[1] == "read":
        read()
    elif sys.argv[1] == "files":
        print(json.load(open(sys.argv[2]))["tables"]["storage.objects"]["rows"])
    else:
        sys.exit(compare(sys.argv[2], sys.argv[3]))

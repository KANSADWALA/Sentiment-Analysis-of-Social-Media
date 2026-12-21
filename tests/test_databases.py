"""Checks of saving to and reading from databases. Run: python tests/test_databases.py
SQLite is always tested. For a server, set TEST_DATABASES to a JSON list of settings of TEST servers
(a new database is created there on each run): [{"type": "mysql", "host": "...", "port": 0, "user": "...", "password": "..."}]"""
import json
import os
import sqlite3
import sys
import tempfile
import time
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend.databases import TABLE, Connection, DatabaseError, clean_settings, describe, plain_value


def fails(settings, *parts, code=None, read_only=True):
    started = time.time()
    try:
        Connection(settings, read_only).close()
    except DatabaseError as error:
        message = str(error)
        assert any(part in message for part in parts), message
        assert error.code == code, (error.code, message)
        assert not settings.get("password") or len(settings["password"]) < 3 or settings["password"] not in message
        assert time.time() - started < 30
        return message
    raise AssertionError(f"should have failed: {parts}")


def post(number, **changes):
    return {"id": number, "platform": "twitter", "username": "amy", "text": "Nice 😀", "sentiment": "Positive",
            "sentiment_score": 0.9, "timestamp": "2025-04-03 10:00:00", "hashtags": ["sun", "sea"], **changes}


POSTS = [post("aB"), post("ab"), post("1", platform="Reddit"), post(1), post(None, text="no id"),
         post("x" * 300), post("zero", text="a\0b \ud83d 'quote\" % {x} \\ नमस्ते", username="ü" * 400, timestamp="last week"),
         post("long", text="long 😀 " * 9000, timestamp=None, username=None, hashtags=[])]


def check(settings):
    kind = settings["type"]
    if kind not in ("sqlite", "mongodb"):
        fails({**settings, "database": "sentiment_missing"}, "does not exist", code="no_database")
        Connection(settings, read_only=False, create=True).close()
    db = Connection(settings, read_only=False)
    assert settings.get("password") is None or settings["password"] not in db.description
    assert db.save(POSTS) == len(POSTS)
    assert db.save([post("aB", sentiment="Negative"), post("new"), post("new", text="last one wins")]) == 2
    assert db.save([]) == 0

    reader = Connection(settings, read_only=True)
    assert TABLE in reader.tables()
    rows, columns, more = reader.read(TABLE, 1000)
    assert len(rows) == len(POSTS) + 1 and not more, len(rows)
    by_id = {(row["platform"], row.get("id", row.get("_id"))): row for row in rows}
    assert by_id["twitter", "aB"]["sentiment"] == "Negative" and by_id["twitter", "ab"]["sentiment"] == "Positive"
    assert by_id["twitter", "new"]["text"] == "last one wins"
    assert by_id["twitter", "ab"]["text"] == "Nice 😀" and by_id["twitter", "ab"]["timestamp"].startswith("2025-04-03T10:00:00") or kind == "sqlite"
    assert by_id["twitter", "zero"]["text"] == "ab ? 'quote\" % {x} \\ नमस्ते" and by_id["twitter", "zero"]["timestamp"] is None
    assert by_id["twitter", "long"]["text"] == "long 😀 " * 9000
    assert ("reddit", "1") in by_id and ("twitter", "1") in by_id
    json.dumps(rows, allow_nan=False)
    rows, _, more = reader.read(TABLE, 2)
    assert len(rows) == 2 and more
    try:
        reader.read("x; DROP TABLE " + TABLE, 5)
        raise AssertionError("unknown table was read")
    except DatabaseError as error:
        assert "not found" in str(error)

    started = time.time()
    many = [post(f"m{i}", text=f"text {i}") for i in range(5000)]
    for i in range(0, 5000, 500):
        assert db.save(many[i:i + 500]) == 500
    print(f"  5,000 posts saved in {time.time() - started:.1f}s")
    db.close()
    reader.close()


def check_server(settings):
    kind = settings["type"]
    print(kind)
    check(settings)
    if settings.get("user"):
        print("  ", fails({**settings, "password": "wrong-pass"}, "user name or password"))
        print("  ", fails({**settings, "user": "nobody"}, "user name or password"))
    if settings.get("port"):
        print("  ", fails({**settings, "port": 1}, "No answer"))
        print("  ", fails({**settings, "host": "no-such-host.invalid"}, "not found", "No answer"))
        assert Connection({**settings, "host": f"{settings['host']}:{settings['port']}", "port": ""}, True).tables()


for wrong, part in [({"type": "oracle"}, "Choose the type"), ({"type": "sqlite"}, "Choose the SQLite file"),
                    ({"type": "mysql"}, "Enter the host"), ({"type": "mysql", "host": "h", "port": "abc"}, "port must be"),
                    ({"type": "mysql", "host": "h", "port": "70000"}, "port must be"), ({"type": "mysql", "host": "h"}, "user name"),
                    ({"type": "postgresql", "host": "h", "user": "u"}, "database name"),
                    ({"type": "postgresql", "link": "mysql://u:p@h/d"}, "not for PostgreSQL"),
                    ({"type": "mysql", "link": "nonsense"}, "not complete"), ({"type": "mongodb", "link": "http://x"}, "starts with")]:
    fails(wrong, part)
link = clean_settings({"type": "postgresql", "link": "postgresql://me:p%40ss@db.example.com/posts?sslmode=require"})
assert (link["host"], link["port"], link["user"], link["password"], link["database"], link["ssl"]) == ("db.example.com", 5432, "me", "p@ss", "posts", True)
assert "secret" not in describe({"type": "mongodb", "link": "mongodb+srv://me:secret@cluster.example.net/x"})
assert clean_settings({"type": "sqlserver", "host": r"PC\SQLEXPRESS", "database": "d"})["port"] == 0
assert plain_value(2**60) == str(2**60) and plain_value(Decimal("5.0")) == 5 and plain_value(float("nan")) is None
assert plain_value(b"\xff\xfe\x00") is None and plain_value('{"text": "hi", "n": [1]}') == {"text": "hi", "n": [1]}

print("sqlite")
with tempfile.TemporaryDirectory() as folder:
    folder = Path(folder)
    check({"type": "sqlite", "file": str(folder / "my posts #1 %20.db")})
    fails({"type": "sqlite", "file": str(folder / "missing.db")}, "does not exist")
    assert not (folder / "missing.db").exists()
    fails({"type": "sqlite", "file": str(folder / "no" / "folder.db")}, "folder", read_only=False)
    (folder / "photo.db").write_bytes(b"\x89PNG not a database" * 100)
    fails({"type": "sqlite", "file": str(folder / "photo.db")}, "not a SQLite database")

    other = sqlite3.connect(folder / "other.db")  # somebody else's tables
    other.execute(f"CREATE TABLE {TABLE} (a TEXT)")
    other.execute('CREATE TABLE "odd ""name; --" (id INTEGER PRIMARY KEY, body TEXT, raw BLOB)')
    other.execute('INSERT INTO "odd ""name; --" VALUES (1, CAST(x\'ff41\' AS TEXT), x\'ff00\')')
    other.execute("CREATE VIEW some_view AS SELECT body FROM \"odd \"\"name; --\"")
    other.commit()
    fails({"type": "sqlite", "file": str(folder / "other.db")}, "already has a different table", read_only=False)
    reader = Connection({"type": "sqlite", "file": str(folder / "other.db")}, True)
    assert set(reader.tables()) == {TABLE, 'odd "name; --', "some_view"}
    assert reader.read('odd "name; --', 5)[0] == [{"id": 1, "body": "\ufffdA", "raw": None}]
    assert reader.read(TABLE, 5) == ([], ["a"], False)
    reader.close()
    other.close()

for server in json.loads(os.getenv("TEST_DATABASES") or "[]"):
    check_server({**server, "database": f"sentiment_test_{int(time.time())}"})  # a new one each run
print("All database checks passed")

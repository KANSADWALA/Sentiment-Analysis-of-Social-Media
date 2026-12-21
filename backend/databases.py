"""Save results to, and read posts from, the person's own database:
MySQL or MariaDB, PostgreSQL, SQL Server, SQLite and MongoDB.

Reading only ever runs SELECT or find. Saving touches one table (or collection), sentiment_analysis.
"""
import hashlib
import json
import math
import sqlite3
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

import sqlalchemy as sa
from sqlalchemy.dialects import mssql, mysql

from backend import config as env

TABLE = "sentiment_analysis"
NAMES = {"mysql": "MySQL", "postgresql": "PostgreSQL", "sqlserver": "SQL Server", "sqlite": "SQLite", "mongodb": "MongoDB"}
PORTS = {"mysql": 3306, "postgresql": 5432, "sqlserver": 1433, "mongodb": 27017}
TIMEOUT = 8  # seconds to wait for a server that does not answer
MAX_ROWS = 100_000


class DatabaseError(Exception):
    """A problem in words for the person. code 'no_database': the server works, only the database is missing."""

    def __init__(self, message, code=None):
        super().__init__(message)
        self.code = code


# ---- settings

def env_settings():
    """The connection from .env, or None when no password is set there."""
    if not env.DB_PASSWORD:
        return None
    return {"type": "mysql", "host": env.DB_HOST, "port": env.DB_PORT, "user": env.DB_USER,
            "password": env.DB_PASSWORD, "database": env.DB_NAME}


def clean_settings(raw):
    """Check what was typed and return it in one form. Raises DatabaseError for anything missing or wrong."""
    text = {key: str(raw.get(key) or "").strip() for key in ("type", "host", "port", "user", "database", "file", "link")}
    settings = {**text, "password": str(raw.get("password") or ""), "ssl": bool(raw.get("ssl"))}
    kind = settings["type"]
    if kind not in NAMES:
        raise DatabaseError("Choose the type of your database.")
    if kind == "sqlite":
        if not settings["file"]:
            raise DatabaseError("Choose the SQLite file.")
        return settings

    if settings["link"] and kind == "mongodb":
        if not settings["link"].startswith(("mongodb://", "mongodb+srv://")):
            raise DatabaseError("A MongoDB link starts with mongodb:// or mongodb+srv://")
        return settings
    if settings["link"]:
        expected = {"mysql": ("mysql", "mariadb"), "postgresql": ("postgres", "postgresql")}.get(kind, ())
        try:
            url = sa.engine.make_url(settings["link"])
        except (sa.exc.ArgumentError, ValueError):
            raise DatabaseError("This connection link is not complete. It should look like "
                                f"{(expected or ['type'])[-1]}://user:password@host/database") from None
        if url.drivername.split("+")[0] not in expected:
            raise DatabaseError(f"This link is not for {NAMES[kind]}. Choose the right type first.")
        security = str(url.query.get("sslmode") or url.query.get("ssl-mode") or "").lower()
        settings.update(host=url.host or "", port=str(url.port or ""), user=url.username or "", password=url.password or "",
                        database=url.database or "", ssl=settings["ssl"] or security.startswith(("require", "verify")))

    host = settings["host"].split("://")[-1].rstrip("/")
    if host.count(":") == 1:  # typed as host:port (an IPv6 address has more colons)
        host, port = host.split(":")
        settings["port"] = settings["port"] or port
    if not host:
        raise DatabaseError("Enter the host, for example localhost.")
    named_instance = kind == "sqlserver" and "\\" in host  # (localdb)\MSSQLLocalDB or PC\SQLEXPRESS: has no fixed port
    try:
        port = int(settings["port"] or (0 if named_instance else PORTS[kind]))
    except ValueError:
        port = -1
    if not (0 if named_instance else 1) <= port <= 65535:
        raise DatabaseError("The port must be a number from 1 to 65535.")
    if not settings["user"] and kind in ("mysql", "postgresql"):
        raise DatabaseError("Enter the user name.")
    if not settings["database"]:
        raise DatabaseError("Enter the database name.")
    return {**settings, "host": host, "port": port}


def describe(settings):
    kind = settings["type"]
    if kind == "sqlite":
        return f"SQLite file {settings['file']}"
    if kind == "mongodb" and settings["link"]:
        place = settings["link"].split("://", 1)[1].split("@")[-1].split("/")[0]  # never show the user name and password
        return f"MongoDB on {place}"
    port = f":{settings['port']}" if settings["port"] else ""
    return f"{NAMES[kind]} database {settings['database']} on {settings['host']}{port}"


def explain(error, settings):
    """Turn a driver's error into a DatabaseError with advice, without the password in it."""
    if isinstance(error, DatabaseError):
        return error
    cause = getattr(error, "orig", None) or error
    detail = " ".join(str(cause).split())
    for secret in (settings["password"], settings.get("link")):
        if secret and len(secret) > 2:
            detail = detail.replace(secret, "***")
    low, kind = detail.lower(), settings["type"]
    number = getattr(cause, "errno", None) or getattr(cause, "code", None)
    where = f"{settings.get('host')}:{settings.get('port')}" if settings.get("port") else settings.get("host") or "the server"

    def has(*parts):
        return any(part in low for part in parts)

    if isinstance(cause, UnicodeError) and kind == "postgresql":
        message = "The server refused the connection. Check the user name, password and database name."
    elif kind == "sqlite":
        message = ("This file is not a SQLite database, or it is encrypted." if has("not a database", "malformed")
                   else "The SQLite file is in use by another program. Close it there and try again." if has("locked", "busy")
                   else "The SQLite file cannot be changed. Check that it is not read-only." if has("readonly", "read-only")
                   else "The SQLite file could not be opened. Check the folder and your permission." if has("unable to open")
                   else "SQLite reported a problem.")
    elif has("im002", "no default driver"):
        message = "Windows has no driver for SQL Server. Install 'ODBC Driver 18 for SQL Server' from Microsoft."
    elif kind == "sqlserver" and has("(4060)"):
        return DatabaseError(f"The database {settings['database']} does not exist on this server, or you may not open it.", "no_database")
    elif number == 1049 or (kind == "postgresql" and has("database \"") and has("does not exist")):
        return DatabaseError(f"The database {settings['database']} does not exist on this server.", "no_database")
    elif number in (1045, 1698, 18) or has("password authentication failed", "authentication failed", "login failed",
                                           "access denied for user", "no password supplied", "bad auth"):
        message = "The user name or password is wrong, or this user may not open this database."
        if kind == "mongodb" and settings["link"] and "authsource" not in settings["link"].lower():
            message += " If the user was made in the admin database, add ?authSource=admin to the end of the link."
    elif has("must be escaped"):
        message = "The user name or password in the link has special characters. Leave the link empty and fill in the separate fields."
    elif number in (1044, 1142, 1227, 13) or has("permission denied", "permission was denied", "not authorized", "command denied"):
        message = "This user does not have permission for that. Ask for the right to read, or to create and change tables."
    elif has("certificate", "ssl", "tls", "encrypt", "no pg_hba.conf"):
        message = "The secure connection (SSL) did not work. Try the other SSL setting."
    elif has("getaddrinfo", "translate host", "name or service", "unknown mysql server host", "dns", "nodename"):
        message = "This host was not found. Check the spelling and your internet connection."
    elif number in (2002, 2003, 2005) or has("refused", "timed out", "timeout", "can't connect", "could not connect",
                                               "server is not found", "08001", "error locating server", "connection to server"):
        message = f"No answer from {where}. Check that the server is running, the host and port, and the firewall."
    elif number in (2006, 2013, 2055) or has("lost connection", "gone away", "connection not available", "closed the connection", "connection reset", "08s01"):
        message = "The connection to the database was lost. Try again."
    elif has("incorrect string value"):
        message = "The table cannot store emojis. Change its character set to utf8mb4, or use a new database."
    elif has("disk", "no space", "full"):
        message = "The database could not store the data. Its disk may be full."
    else:
        message = f"{NAMES[kind]} reported a problem."
    return DatabaseError(f"{message} (Details: {detail[:300]})")


# ---- values

def plain_value(value):
    """A database value as something JSON can hold, without losing digits of long ids."""
    if value is None or isinstance(value, (bool, str)):
        if isinstance(value, str) and value[:1] in "{" and value.rstrip()[-1:] == "}" and value:
            try:
                return plain_value(json.loads(value))  # a whole post kept as JSON in one column
            except ValueError:
                pass
        return value
    if isinstance(value, int):
        return value if abs(value) < 2**53 else str(value)  # JavaScript would round it
    if isinstance(value, (float, Decimal)):
        number = float(value)
        return None if not math.isfinite(number) else int(number) if number.is_integer() and abs(number) < 2**53 else number
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, (bytes, bytearray, memoryview)):
        try:
            return bytes(value).decode("utf-8")
        except UnicodeDecodeError:
            return None  # a picture or other binary data
    if isinstance(value, dict):
        return {str(key): plain_value(item) for key, item in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [plain_value(item) for item in value]
    return str(value)  # ObjectId, UUID, time, ...


def result_row(item):
    """One analysed post as a row. Every row has a post_id, so saving it again updates it."""
    def clean(value):  # some databases refuse zero characters, all refuse half emojis
        return str(value or "").replace("\0", "").encode("utf-8", "replace").decode("utf-8")

    text = clean(item.get("text"))
    platform = clean(item.get("platform") or "other").strip().lower()[:50]
    username = clean(item.get("username"))[:255] or None
    timestamp = item.get("timestamp")
    try:
        timestamp = datetime.fromisoformat(str(timestamp)).replace(tzinfo=None, microsecond=0) if timestamp else None
        if timestamp and timestamp.year < 1000:
            timestamp = None
    except ValueError:
        timestamp = None
    post_id = clean(item.get("id")).strip()
    if not post_id or len(post_id) > 191:  # too long to compare safely: use a fingerprint
        post_id = "sha1:" + hashlib.sha1((post_id or f"{username}|{timestamp}|{text}").encode("utf-8")).hexdigest()
    return {"platform": platform, "post_id": post_id, "username": username, "sentiment": item.get("sentiment"),
            "sentiment_score": float(item.get("sentiment_score") or 0), "timestamp": timestamp,
            "hashtags": clean(",".join(map(str, item.get("hashtags") or []))), "text": text}


# ---- databases

class SqlDatabase:
    def __init__(self, settings, read_only):
        self.settings = settings
        self.read_only = read_only
        self.engine = self._engine()
        self.text_limit = None
        self.prepared = False
        exact = {"mysql": "utf8mb4_bin", "sqlserver": "Latin1_General_100_BIN2"}.get(settings["type"])  # aB and ab are two posts
        long_text = sa.UnicodeText().with_variant(mysql.MEDIUMTEXT(), "mysql", "mariadb")
        options = {"mysql_charset": "utf8mb4"}
        self.table = sa.Table(
            TABLE, sa.MetaData(),
            sa.Column("id", sa.Integer, primary_key=True, autoincrement=True),
            sa.Column("username", sa.Unicode(255)),
            sa.Column("sentiment", sa.Unicode(20)),
            sa.Column("sentiment_score", sa.Float),
            sa.Column("timestamp", sa.DateTime().with_variant(mssql.DATETIME2(0), "mssql")),
            sa.Column("hashtags", long_text),
            sa.Column("text", long_text),
            sa.Column("platform", sa.Unicode(50)),
            sa.Column("post_id", sa.Unicode(191, collation=exact)),
            sa.UniqueConstraint("platform", "post_id", name="uq_platform_post"), **options)

    def _engine(self, database=None):
        s, kind = self.settings, self.settings["type"]
        database = database or s["database"]
        options = {"pool_pre_ping": True, "pool_recycle": 1800, "pool_size": 2}  # a connection that died while idle is replaced
        if kind == "sqlite":
            path = Path(s["file"]).expanduser()
            if self.read_only and not path.is_file():
                raise DatabaseError(f"The file {path} does not exist.")
            if not path.parent.is_dir():
                raise DatabaseError(f"The folder {path.parent} does not exist.")

            def connect():
                target = path.resolve()
                if str(target).startswith("\\\\"):  # a network folder has no file: address that SQLite accepts
                    connection = sqlite3.connect(target, timeout=TIMEOUT, check_same_thread=False)
                else:
                    mode = "ro" if self.read_only else "rwc"
                    connection = sqlite3.connect(f"{target.as_uri()}?mode={mode}", uri=True, timeout=TIMEOUT, check_same_thread=False)
                connection.text_factory = lambda value: value.decode("utf-8", "replace")
                return connection
            return sa.create_engine("sqlite://", creator=connect, poolclass=sa.pool.NullPool)
        if kind == "sqlserver":
            import pyodbc
            installed = pyodbc.drivers()
            driver = next((d for d in ("ODBC Driver 18 for SQL Server", "ODBC Driver 17 for SQL Server", "SQL Server") if d in installed), None)
            if not driver:
                raise DatabaseError("Windows has no driver for SQL Server. Install 'ODBC Driver 18 for SQL Server' from Microsoft.")

            def quoted(value):
                return "{" + value.replace("}", "}}") + "}"
            server = s["host"] + (f",{s['port']}" if s["port"] else "")
            login = f"UID={quoted(s['user'])};PWD={quoted(s['password'])}" if s["user"] else "Trusted_Connection=yes"
            link = f"DRIVER={{{driver}}};SERVER={server};DATABASE={quoted(database)};{login};Encrypt={'yes' if s['ssl'] else 'no'}"
            url = sa.engine.URL.create("mssql+pyodbc", query={"odbc_connect": link})
            return sa.create_engine(url, connect_args={"timeout": TIMEOUT}, **options)
        driver, arguments = {
            # this collation exists in MySQL and in MariaDB
            "mysql": ("mysql+mysqlconnector", {"connection_timeout": TIMEOUT, "charset": "utf8mb4", "collation": "utf8mb4_general_ci"}),
            "postgresql": ("postgresql+psycopg2", {"connect_timeout": TIMEOUT, "client_encoding": "utf8",
                                                   "sslmode": "require" if s["ssl"] else "prefer"}),
        }[kind]
        url = sa.engine.URL.create(driver, s["user"], s["password"], s["host"], s["port"], database)
        return sa.create_engine(url, connect_args=arguments, **options)

    def close(self):
        self.engine.dispose()

    def test(self):
        with self.engine.connect() as connection:
            if self.settings["type"] == "sqlite":
                connection.exec_driver_sql("SELECT count(*) FROM sqlite_master")  # SELECT 1 works even on a photo
            else:
                connection.exec_driver_sql("SELECT 1")
            if self.settings["type"] == "mysql" and self.settings["ssl"]:
                if not (connection.exec_driver_sql("SHOW STATUS LIKE 'Ssl_cipher'").fetchone() or ("", ""))[1]:
                    raise DatabaseError("The server did not offer a secure connection (SSL). Untick SSL to connect without it.")

    def create_database(self):
        kind, name = self.settings["type"], self.settings["database"]
        engine = self._engine({"mysql": "information_schema", "postgresql": "postgres", "sqlserver": "master"}[kind])
        try:
            with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as connection:
                quoted = connection.dialect.identifier_preparer.quote_identifier(name)
                connection.exec_driver_sql(f"CREATE DATABASE {quoted.replace('%', '%%')}" + (" CHARACTER SET utf8mb4" if kind == "mysql" else ""))
        finally:
            engine.dispose()

    # reading

    def _list(self):
        inspector = sa.inspect(self.engine)
        kind = self.settings["type"]
        default = inspector.default_schema_name
        schemas = [None]
        if kind in ("postgresql", "sqlserver"):
            system = ("information_schema", "sys", "guest", "INFORMATION_SCHEMA")
            schemas += [s for s in inspector.get_schema_names()
                        if s not in system and s != default and not s.startswith(("pg_", "db_"))]
        found = {}
        for schema in schemas:
            for name in sorted(inspector.get_table_names(schema=schema)) + sorted(inspector.get_view_names(schema=schema)):
                found[f"{schema}.{name}" if schema else name] = (schema, name)
        return found

    def tables(self):
        return list(self._list())

    def read(self, label, limit):
        """The newest rows of a table. Returns (rows, columns, more): more is True when the table has more rows."""
        found = self._list()
        if label not in found:  # also keeps anything that is not a real table name out of the query
            raise DatabaseError(f"The table {label} was not found. Connect again to refresh the list.")
        schema, name = found[label]
        inspector = sa.inspect(self.engine)
        columns = [column["name"] for column in inspector.get_columns(name, schema=schema)]
        table = sa.table(name, *map(sa.column, columns), schema=schema)
        query = sa.select(*[table.c[column] for column in columns]).limit(limit + 1)
        key = (inspector.get_pk_constraint(name, schema=schema) or {}).get("constrained_columns") or []
        if len(key) == 1:
            query = query.order_by(table.c[key[0]].desc())
        with self.engine.connect() as connection:
            rows = [dict(zip(columns, map(plain_value, row))) for row in connection.execute(query)]
        if name == TABLE and "post_id" in columns:  # our own results: the post's id, not the row number
            for row in rows:
                row["id"] = row.pop("post_id") or row["id"]
        return rows[:limit], columns, len(rows) > limit

    # saving

    def prepare(self):
        """Create the table, or bring one from an earlier version up to date. Existing rows are kept."""
        inspector = sa.inspect(self.engine)
        if not inspector.has_table(TABLE):
            self.table.create(self.engine, checkfirst=True)
        else:
            columns = {column["name"].lower(): column for column in inspector.get_columns(TABLE)}
            missing = [c.name for c in self.table.columns if c.name not in columns and c.name != "post_id"]
            if missing:
                raise DatabaseError(f"This database already has a different table named {TABLE} "
                                    f"(without {', '.join(missing)}). Use another database, so that nothing gets mixed up.")
            if self.settings["type"] == "mysql":
                with self.engine.begin() as connection:
                    if "post_id" not in columns:
                        connection.exec_driver_sql(f"ALTER TABLE {TABLE} ADD COLUMN post_id VARCHAR(191) CHARACTER SET utf8mb4 "
                                                   "COLLATE utf8mb4_bin, ADD UNIQUE KEY uq_platform_post (platform, post_id)")
                    elif getattr(columns["post_id"]["type"], "collation", None) != "utf8mb4_bin":
                        connection.exec_driver_sql(f"ALTER TABLE {TABLE} MODIFY post_id VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin")
                if type(columns["text"]["type"]).__name__.upper() == "TEXT":
                    self.text_limit = 16_000  # the older column holds 64 KB, and a character can take 4 bytes
            elif "post_id" not in columns:
                raise DatabaseError(f"The table {TABLE} in this database has no post_id column. Use another database.")
        self.prepared = True

    def save(self, items):
        if not self.prepared:
            self.prepare()
        rows = {(row["platform"], row["post_id"]): row for row in map(result_row, items)}  # the last one wins
        rows = list(rows.values())
        for row in rows:
            if self.text_limit:
                row.update(text=row["text"][:self.text_limit], hashtags=row["hashtags"][:self.text_limit])
        for start in range(0, len(rows), 400):
            part = rows[start:start + 400]
            try:
                self._write(part)
            except sa.exc.IntegrityError:  # another program saved one of these posts at the same moment
                self._write(part)
        return len(rows)

    def _write(self, rows):
        c = self.table.c
        with self.engine.begin() as connection:  # all of them or none
            known = {(platform, post_id): number for number, platform, post_id in connection.execute(
                sa.select(c.id, c.platform, c.post_id).where(
                    c.platform.in_(sorted({row["platform"] for row in rows})), c.post_id.in_([row["post_id"] for row in rows])))}
            known = {(platform.lower(), post_id): number for (platform, post_id), number in known.items()}
            new = [row for row in rows if (row["platform"], row["post_id"]) not in known]
            old = [{**row, "row_id": known[row["platform"], row["post_id"]]} for row in rows if (row["platform"], row["post_id"]) in known]
            if new:
                connection.execute(self.table.insert(), new)
            if old:
                changed = {name: sa.bindparam(name) for name in ("username", "sentiment", "sentiment_score", "timestamp", "hashtags", "text")}
                connection.execute(self.table.update().where(c.id == sa.bindparam("row_id")).values(
                    {c[name]: value for name, value in changed.items()}),
                    [{key: value for key, value in row.items() if key not in ("platform", "post_id")} for row in old])


class MongoDatabase:
    def __init__(self, settings, read_only):
        import pymongo
        self.settings = settings
        self.prepared = False
        options = {"serverSelectionTimeoutMS": TIMEOUT * 1000, "connectTimeoutMS": TIMEOUT * 1000}
        if settings["ssl"]:
            options["tls"] = True
        if settings["link"]:
            self.client = pymongo.MongoClient(settings["link"], **options)
            default = self.client.get_default_database(default="test").name
            name = settings["database"] or (default if "/" in settings["link"].split("://", 1)[1] and default != "test" else "")
            if not name:
                self.client.close()
                raise DatabaseError("Enter the database name; the link does not contain one.")
        else:
            if settings["user"]:
                options.update(username=settings["user"], password=settings["password"])
            self.client = pymongo.MongoClient(settings["host"], settings["port"], **options)
            name = settings["database"]
        self.database = self.client[name]

    def close(self):
        self.client.close()

    def test(self):
        self.client.admin.command("ping")
        self.database.list_collection_names()  # ping also answers without a valid login

    def tables(self):
        return sorted(name for name in self.database.list_collection_names() if not name.startswith("system."))

    def read(self, label, limit):
        if label not in self.tables():
            raise DatabaseError(f"The collection {label} was not found. Connect again to refresh the list.")
        rows = [plain_value(row) for row in self.database[label].find().sort("_id", -1).limit(limit + 1)]
        if label == TABLE:
            for row in rows:
                row["_id"] = row.pop("post_id", None) or row["_id"]
        columns = list(dict.fromkeys(key for row in rows[:200] for key in row))
        return rows[:limit], columns, len(rows) > limit

    def prepare(self):
        import pymongo
        self.database[TABLE].create_index([("platform", 1), ("post_id", 1)], unique=True)
        self.prepared = bool(pymongo)

    def save(self, items):
        import pymongo
        if not self.prepared:
            self.prepare()
        rows = {(row["platform"], row["post_id"]): row for row in map(result_row, items)}
        if rows:
            self.database[TABLE].bulk_write([
                pymongo.UpdateOne({"platform": platform, "post_id": post_id}, {"$set": row}, upsert=True)
                for (platform, post_id), row in rows.items()], ordered=False)
        return len(rows)


class Connection:
    """One open database for one purpose. Every method raises DatabaseError with a clear message."""

    def __init__(self, raw_settings, read_only, create=False):
        self.settings = clean_settings(raw_settings)
        self.description = describe(self.settings)
        self.database = None
        kind = MongoDatabase if self.settings["type"] == "mongodb" else SqlDatabase
        try:
            self.database = self._run(lambda: kind(self.settings, read_only))
            if create and kind is SqlDatabase and self.settings["type"] != "sqlite":
                self._run(self.database.create_database)
            self._run(self.database.test)
            if not read_only:
                self._run(self.database.prepare)
        except DatabaseError:
            self.close()
            raise

    def _run(self, action, *args):
        try:
            return action(*args)
        except Exception as error:
            raise explain(error, self.settings) from error

    def tables(self):
        return self._run(self.database.tables)

    def read(self, table, limit):
        return self._run(self.database.read, table, max(1, min(int(limit), MAX_ROWS)))

    def save(self, items):
        return self._run(self.database.save, items)

    def close(self):
        if self.database:
            try:
                self.database.close()
            except Exception:
                pass

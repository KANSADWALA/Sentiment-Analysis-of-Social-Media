"""Settings, read from environment variables or a local .env file (see .env.example)."""
import os
from dotenv import load_dotenv

load_dotenv()

INSTAGRAM_SESSION_ID = os.getenv("INSTAGRAM_SESSION_ID")
INSTAGRAM_DS_USER_ID = os.getenv("INSTAGRAM_DS_USER_ID")
INSTAGRAM_CSRF_TOKEN = os.getenv("INSTAGRAM_CSRF_TOKEN")

DB_HOST = os.getenv("DB_HOST", "localhost")
DB_PORT = int(os.getenv("DB_PORT") or 3306)
DB_USER = os.getenv("DB_USER", "root")
DB_PASSWORD = os.getenv("DB_PASSWORD")
DB_NAME = os.getenv("DB_NAME", "sentiment_db")

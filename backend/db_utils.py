# backend/db_utils.py

import mysql.connector
from datetime import datetime

from backend.config import DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME

def format_mysql_datetime(ts: str) -> str:
    """
    Converts ISO 8601 or UTC timestamp string to MySQL-compatible DATETIME format.
    Handles various timestamp formats including milliseconds.
    """
    if not ts:
        return None
    
    try:
        # Remove timezone info if present (e.g., '+00:00')
        if '+' in ts:
            ts = ts.split('+')[0]
        elif 'Z' in ts:
            ts = ts.replace('Z', '')
        
        # Replace 'T' with space if needed
        ts = ts.replace('T', ' ')
        
        # Strip any extra whitespace
        ts = ts.strip()
        
        # Handle different timestamp formats
        formats_to_try = [
            '%Y-%m-%d %H:%M:%S.%f',     # With microseconds: 2025-04-23 07:24:18.000000
            '%Y-%m-%d %H:%M:%S',        # Without microseconds: 2025-04-23 07:24:18
            '%Y-%m-%d %H:%M',           # Without seconds: 2025-04-23 07:24
            '%Y-%m-%d',                 # Date only: 2025-04-23
        ]
        
        # Try to parse with different formats
        dt = None
        for fmt in formats_to_try:
            try:
                dt = datetime.strptime(ts, fmt)
                break
            except ValueError:
                continue
        
        # If standard formats fail, try handling milliseconds manually
        if dt is None:
            # Handle milliseconds (3 digits) by converting to microseconds (6 digits)
            if '.' in ts and len(ts.split('.')[-1]) == 3:
                # Convert .000 to .000000 for strptime
                ts = ts + '000'
                dt = datetime.strptime(ts, '%Y-%m-%d %H:%M:%S.%f')
            else:
                raise ValueError(f"Unable to parse timestamp format: {ts}")
        
        return dt.strftime('%Y-%m-%d %H:%M:%S')
        
    except Exception as e:
        print(f"[WARNING] Failed to format timestamp: {ts}, error: {e}")
        return None


def save_analysis_to_mysql(data):
    """
    Save analysis results to MySQL. A post that is analysed again updates its row.
    Returns None on success, or a message saying why nothing was saved.
    """
    if not DB_PASSWORD:
        return "Not saved to MySQL: DB_PASSWORD is not set (see .env.example)"

    conn = None
    try:
        conn = mysql.connector.connect(host=DB_HOST, port=DB_PORT, user=DB_USER, password=DB_PASSWORD, database=DB_NAME)
        cursor = conn.cursor()
        cursor.execute("""
        CREATE TABLE IF NOT EXISTS sentiment_analysis (
            id INT AUTO_INCREMENT PRIMARY KEY,
            username VARCHAR(255),
            sentiment VARCHAR(20),
            sentiment_score FLOAT,
            timestamp DATETIME,
            hashtags TEXT,
            text TEXT,
            platform VARCHAR(50),
            post_id VARCHAR(191),
            UNIQUE KEY uq_platform_post (platform, post_id)
        )
        """)
        # Tables made by earlier versions have no post_id. Their rows are kept as they are.
        cursor.execute("SHOW COLUMNS FROM sentiment_analysis LIKE 'post_id'")
        if not cursor.fetchall():
            cursor.execute("ALTER TABLE sentiment_analysis ADD COLUMN post_id VARCHAR(191), "
                           "ADD UNIQUE KEY uq_platform_post (platform, post_id)")

        cursor.executemany("""
        INSERT INTO sentiment_analysis
            (username, sentiment, sentiment_score, timestamp, hashtags, text, platform, post_id)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
        ON DUPLICATE KEY UPDATE
            username = VALUES(username), sentiment = VALUES(sentiment),
            sentiment_score = VALUES(sentiment_score), timestamp = VALUES(timestamp),
            hashtags = VALUES(hashtags), text = VALUES(text)
        """, [(
            item['username'],
            item['sentiment'],
            item['sentiment_score'],
            format_mysql_datetime(item['timestamp']),
            ','.join(item['hashtags']),
            item['text'],
            item['platform'],
            None if item['id'] is None else str(item['id'])[:191]
        ) for item in data])
        conn.commit()
        return None
    except mysql.connector.Error as e:
        print(f"[ERROR] MySQL error: {e}")
        return f"Not saved to MySQL: {e}"
    finally:
        if conn:
            conn.close()

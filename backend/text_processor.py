import re
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import Any, Dict, List, Optional


def first(item: Dict[str, Any], *keys, default=None):
    """Value of the first key that is present and not None."""
    for key in keys:
        if item.get(key) is not None:
            return item[key]
    return default


class TextPreprocessor:
    def clean_text(self, text: str) -> str:
        """Prepare text the way cardiffnlp/twitter-xlm-roberta-base-sentiment was trained.

        Case, punctuation, emojis and stopwords are kept on purpose: they carry
        sentiment. Removing stopwords turned "not good" into "good".
        """
        text = re.sub(r'https?://\S+|www\.\S+', 'http', text or '')
        text = re.sub(r'@\w+', '@user', text)
        return re.sub(r'\s+', ' ', text).strip()

    def extract_hashtags(self, text: str) -> List[str]:
        """Extract lower-cased hashtags, ignoring numeric-only ones."""
        tags = re.findall(r'#([\w\u0080-\uFFFF]+)', text or '')
        return [tag.lower() for tag in tags if not tag.isdigit()]

    def normalize_timestamp(self, value: Any) -> Optional[str]:
        """Convert Unix, ISO or Twitter timestamps to one format: ISO, UTC, no offset."""
        try:
            if isinstance(value, (int, float)):
                dt = datetime.fromtimestamp(value / 1000 if value > 1e12 else value, timezone.utc)
            elif value.strip()[:1].isalpha():  # Twitter: 'Mon May 11 03:17:40 UTC 2009'
                dt = parsedate_to_datetime(value)
            else:
                iso = re.sub(r'([+-]\d\d)(\d\d)$', r'\1:\2', value.strip().replace('Z', '+00:00'))  # Facebook: +0000
                dt = datetime.fromisoformat(iso)
        except (AttributeError, TypeError, ValueError, OverflowError, OSError):
            return value if isinstance(value, str) else None
        if dt.tzinfo:
            dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
        return dt.isoformat(sep=' ', timespec='seconds')

    def preprocess_social_media_data(self, data) -> List[Dict[str, Any]]:
        """Map API results and imported (Apify) files onto one set of field names."""
        if isinstance(data, dict):
            data = [data]
        results = []
        for item in data or []:
            if not isinstance(item, dict):
                continue
            text = str(first(item, 'tweet_text', 'caption', 'text', 'full_text', default=''))
            is_instagram = any(k in item for k in ('caption', 'ownerUsername', 'shortCode'))
            tags = item.get('hashtags')
            tags = [t.lstrip('#').lower() for t in tags if isinstance(t, str)] if isinstance(tags, list) else []
            row = {
                'id': first(item, 'id', 'tweet_id', 'shortCode'),
                'type': 'post',
                'platform': item.get('platform') or ('instagram' if is_instagram else 'twitter'),
                'username': first(item, 'username', 'ownerUsername'),
                'original_text': text,
                'cleaned_text': self.clean_text(text),
                'hashtags': list(dict.fromkeys(tags + self.extract_hashtags(text))),
                'timestamp': self.normalize_timestamp(first(item, 'date_time', 'timestamp', 'created_at')),
                'like_count': first(item, 'like_count', 'tweet_like_count', 'likes_count', 'likesCount', default=0),
                'retweet_count': first(item, 'retweet_count', 'tweet_retweet_count', 'shares', default=0),
                'reply_count': first(item, 'reply_count', 'tweet_reply_count', 'comment_count', 'commentsCount', default=0),
            }
            results.append(row)

            # Each comment is scored as an item of its own ('latestComments' is Apify's name)
            comments = first(item, 'comments', 'latestComments', default=[])
            for n, comment in enumerate(comments if isinstance(comments, list) else []):
                if not isinstance(comment, dict) or not comment.get('text'):
                    continue
                for reply in self.preprocess_social_media_data({**comment, 'platform': row['platform']}):
                    reply['id'] = f"{row['id']}_comment_{first(comment, 'id', default=n)}"
                    reply['type'] = 'comment'
                    results.append(reply)
        return results

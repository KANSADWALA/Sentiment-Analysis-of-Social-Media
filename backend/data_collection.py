import re
import tweepy
import instaloader
import json
import time
from typing import List, Dict, Any, Optional
import requests
from backend.config import INSTAGRAM_CSRF_TOKEN, INSTAGRAM_DS_USER_ID, INSTAGRAM_SESSION_ID

class TwitterCollector:
    def __init__(self, bearer_token: str):
        """Initialize Twitter API client with bearer token."""
        if not bearer_token:
            raise ValueError("Twitter bearer token is required")
        self.client = tweepy.Client(bearer_token=bearer_token)
        
    def verify(self):
        """Raise if the token is rejected."""
        try:
            self.client.get_user(username='X')
        except (tweepy.TooManyRequests, tweepy.Forbidden):
            # The token was recognised; this API plan or rate limit just blocks the lookup.
            pass

    def _collect(self, method, limit: int, min_page: int, **kwargs) -> List[Dict[str, Any]]:
        """Page through a tweepy endpoint (100 tweets per request at most)."""
        tweets = []
        pages = tweepy.Paginator(
            method,
            max_results=max(min_page, min(limit, 100)),
            tweet_fields=['created_at', 'public_metrics'],
            expansions=['author_id'],
            user_fields=['username'],
            **kwargs
        )
        try:
            for page in pages:
                users = {u.id: u.username for u in (page.includes or {}).get('users', [])}
                for tweet in page.data or []:
                    tweets.append({
                        'id': str(tweet.id),  # tweet ids are too big for JavaScript numbers
                        'text': tweet.text,
                        'username': users.get(tweet.author_id),
                        'created_at': tweet.created_at.isoformat(),
                        'like_count': tweet.public_metrics['like_count'],
                        'retweet_count': tweet.public_metrics['retweet_count'],
                        'reply_count': tweet.public_metrics['reply_count'],
                        'platform': 'twitter'
                    })
                if len(tweets) >= limit:
                    break
        except tweepy.TooManyRequests:
            if not tweets:
                raise
            print(f"Rate limit reached, keeping the {len(tweets)} tweets already fetched")
        return tweets[:limit]

    def fetch_tweets_by_hashtag(self, hashtag: str, max_results: int = 50) -> List[Dict[str, Any]]:
        """Fetch recent tweets containing a specific hashtag."""
        try:
            hashtag = hashtag.replace('#', '')
            return self._collect(self.client.search_recent_tweets, max_results, 10,
                                 query=f"#{hashtag} -is:retweet")
        except Exception as e:
            raise RuntimeError(f"Failed to fetch tweets: {e}") from e

    def fetch_tweets_by_user(self, username: str, max_results: int = 50) -> List[Dict[str, Any]]:
        """Fetch tweets from a specific user."""
        try:
            username = username.replace('@', '')
            user = self.client.get_user(username=username)
            if not user.data:
                raise ValueError(f"User {username} not found")
            return self._collect(self.client.get_users_tweets, max_results, 5, id=user.data.id)
        except Exception as e:
            raise RuntimeError(f"Failed to fetch user tweets: {e}") from e

class InstagramCollector:
    def __init__(self, session_id: str = None, ds_user_id: str = None, csrf_token: str = None):
        """Initialize Instagram data collector with optional credentials."""
        self.loader = instaloader.Instaloader()
        self.session_id = session_id or INSTAGRAM_SESSION_ID
        self.ds_user_id = ds_user_id or INSTAGRAM_DS_USER_ID
        self.csrf_token = csrf_token or INSTAGRAM_CSRF_TOKEN
        self._validate_credentials()
        self.loader.load_session(self.ds_user_id, {
            "sessionid": self.session_id,
            "ds_user_id": self.ds_user_id,
            "csrftoken": self.csrf_token
        })

    def verify(self):
        """Raise if Instagram does not accept the session cookies."""
        if not self.loader.test_login():
            raise ValueError("Instagram rejected these session cookies")

    def _validate_credentials(self):
        """Validate that all required credentials are present."""
        if not all([self.session_id, self.ds_user_id, self.csrf_token]):
            raise ValueError("Instagram credentials (session_id, ds_user_id, csrf_token) are required")

    def _get_headers_and_cookies(self):
        """Get headers and cookies for Instagram API requests."""
        self._validate_credentials()
        
        cookies = {
            "sessionid": self.session_id,
            "ds_user_id": self.ds_user_id,
            "csrftoken": self.csrf_token
        }

        headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
            'Accept': '*/*',
            'Accept-Language': 'en-US,en;q=0.9',
            'Accept-Encoding': 'gzip, deflate',  # requests cannot decode brotli on its own
            'X-CSRFToken': self.csrf_token,
            'X-Requested-With': 'XMLHttpRequest',
            'Referer': 'https://www.instagram.com/explore/tags/',
            'Cookie': "; ".join([f"{k}={v}" for k, v in cookies.items()]),
            'Connection': 'keep-alive',
            'Sec-Fetch-Site': 'same-origin',
            'Sec-Fetch-Mode': 'cors',
            'Sec-Fetch-Dest': 'empty'
        }
        
        return headers, cookies
        
    def fetch_post_data(self, post_url: str) -> Optional[Dict[str, Any]]:
        """Fetch data for a single Instagram post."""
        try:
            self._validate_credentials()
            match = re.search(r'/(?:p|reel|reels|tv)/([\w-]+)', post_url)
            shortcode = match.group(1) if match else post_url.strip('/')

            headers, cookies = self._get_headers_and_cookies()
            post = instaloader.Post.from_shortcode(self.loader.context, shortcode)

            post_data = {
                'id': post.shortcode,
                'caption': post.caption if post.caption else "",
                'like_count': post.likes,
                'comment_count': post.comments,
                'created_at': post.date_utc.isoformat(),
                'hashtags': list(post.caption_hashtags),
                'username': post.owner_username,
                'comments': [],
                'platform': 'instagram'
            }

            # Try fetching comments using GraphQL endpoint
            try:
                graphql_url = f"https://www.instagram.com/api/v1/media/{post.mediaid}/comments/?can_support_threading=true&permalink_enabled=false"
                response = requests.get(graphql_url, headers=headers, timeout=30)
                
                if response.status_code == 200:
                    json_data = response.json()
                    for c in json_data.get('comments', [])[:20]:
                        post_data['comments'].append({
                            'id': c.get('pk'),
                            'text': c.get('text'),
                            'username': (c.get('user') or {}).get('username'),
                            'created_at': c.get('created_at')
                        })
                else:
                    print(f"Failed to fetch comments: {response.status_code} - {response.text}")
            except Exception as comment_error:
                print(f"Warning: Failed to fetch comments - {comment_error}")

            return post_data
        except Exception as e:
            print(f"Error fetching Instagram post: {e}")
            raise RuntimeError(f"Failed to fetch Instagram post: {str(e)}")

    def fetch_hashtag_posts(self, hashtag: str, max_posts: int = 10) -> List[Dict[str, Any]]:
        """Fetch Instagram posts using hashtag via direct API with cookies."""
        try:
            self._validate_credentials()
            posts = []
            hashtag = hashtag.replace('#', '')
            
            headers, _ = self._get_headers_and_cookies()
            url = f"https://www.instagram.com/api/v1/tags/web_info/?__a=1&__d=dis&tag_name={hashtag}"
            
            response = requests.get(url, headers=headers, timeout=30)
            if response.status_code != 200:
                raise RuntimeError(f"Instagram API error: {response.status_code} - {response.text}")

            data = response.json()
            edges = data.get("data", {}).get("recent", {}).get("sections", [])
            
            count = 0
            for section in edges:
                for media in section.get("layout_content", {}).get("medias", []):
                    node = media.get("media")
                    post_data = {
                        "id": node.get("code"),
                        "caption": (node.get("caption") or {}).get("text", ""),
                        "like_count": node.get("like_count"),
                        "comment_count": node.get("comment_count"),
                        "created_at": node.get("taken_at"),
                        "hashtags": [hashtag],
                        "username": (node.get("user") or {}).get("username"),
                        "platform": "instagram"
                    }
                    posts.append(post_data)
                    count += 1
                    if count >= max_posts:
                        break
                if count >= max_posts:
                    break

            print(f"Fetched {len(posts)} posts for #{hashtag}")
            return posts
            
        except Exception as e:
            print(f"Error fetching Instagram hashtag posts: {e}")
            raise RuntimeError(f"Failed to fetch Instagram hashtag posts: {str(e)}")
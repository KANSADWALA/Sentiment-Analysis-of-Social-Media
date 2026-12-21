import logging
from typing import List, Dict, Any, Optional, Callable
from datetime import datetime
import math
import re
import pandas as pd

# Set up logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

class TrendAnalyzer:
    def __init__(self, batch_size: int = 1000):
        """Initialize with enhanced validation"""
        if not isinstance(batch_size, int) or batch_size <= 0:
            logger.error(f"Invalid batch_size: {batch_size}. Must be positive integer")
            raise ValueError("batch_size must be a positive integer")
        self.batch_size = batch_size
    
    def _validate_input_data(self, data: List[Dict[str, Any]]) -> bool:
        """Validate input data structure"""
        if not isinstance(data, list):
            logger.error("Input data must be a list")
            return False
        
        for i, item in enumerate(data):
            if not isinstance(item, dict):
                logger.error(f"Item at index {i} is not a dictionary")
                return False
                
            # Basic validation for required fields
            if not any(key in item for key in ['content', 'hashtags', 'comments']):
                logger.warning(f"Item at index {i} missing expected fields")
                
        return True
    
    def _parse_timestamp(self, timestamp: Any) -> Optional[datetime]:
        """Robust timestamp parsing with multiple format support"""
        if timestamp is None:
            return None
            
        try:
            # Handle string timestamps
            if isinstance(timestamp, str):
                # Remove timezone info if present
                timestamp = re.sub(r'[+-]\d{2}:?\d{2}$', '', timestamp).strip()
                
                # Try ISO format first
                try:
                    return datetime.fromisoformat(timestamp)
                except ValueError:
                    pass
                
                # Try common social media formats
                formats = [
                    '%Y-%m-%d %H:%M:%S',  # Twitter format
                    '%a %b %d %H:%M:%S %Y',  # Twitter created_at
                    '%Y-%m-%dT%H:%M:%S',  # ISO without timezone
                    '%Y-%m-%d',  # Date only
                    '%m/%d/%Y %H:%M:%S',  # Alternative format
                ]
                
                for fmt in formats:
                    try:
                        return datetime.strptime(timestamp, fmt)
                    except ValueError:
                        continue
                        
                logger.warning(f"Unrecognized timestamp format: {timestamp}")
                return None
                
            # Handle numeric timestamps (Unix time)
            elif isinstance(timestamp, (int, float)):
                if timestamp > 1e12:  # Possibly milliseconds
                    timestamp = timestamp / 1000
                return datetime.fromtimestamp(timestamp)
                
            # Handle datetime objects directly
            elif isinstance(timestamp, datetime):
                return timestamp
                
            else:
                logger.warning(f"Unsupported timestamp type: {type(timestamp)}")
                return None
                
        except Exception as e:
            logger.error(f"Error parsing timestamp {timestamp}: {str(e)}")
            return None
    
    def _process_in_batches(self, data: List[Dict[str, Any]], 
                          process_func: Callable, 
                          combine_func: Callable,
                          progress_callback: Optional[Callable] = None) -> Any:
        """Batch processing with enhanced validation"""
        if not self._validate_input_data(data):
            logger.error("Invalid input data structure")
            return combine_func([])  # Return empty result of appropriate type
            
        try:
            results = []
            total_items = len(data)
            num_batches = math.ceil(total_items / self.batch_size)
            
            logger.info(f"Processing {total_items} items in {num_batches} batches")
            
            for i in range(0, total_items, self.batch_size):
                try:
                    batch = data[i:i+self.batch_size]
                    if not batch:
                        continue
                        
                    batch_result = process_func(batch)
                    results.append(batch_result)
                    
                    if progress_callback:
                        progress = min(100, (i + len(batch)) / total_items * 100)
                        progress_callback(progress, i + len(batch))
                        
                except Exception as batch_error:
                    logger.error(f"Error processing batch {i//self.batch_size}: {str(batch_error)}")
                    continue
                    
            return combine_func(results)
            
        except Exception as e:
            logger.error(f"Batch processing failed: {str(e)}")
            return combine_func([])
    
    def _categorize_sentiment(self, score: float) -> str:
        """Categorize sentiment score into Positive, Neutral, or Negative"""
        if score > 0.2:
            return "Positive"
        elif score < -0.2:
            return "Negative"
        else:
            return "Neutral"
    
    def analyze_hashtags(self, data: List[Dict[str, Any]], top_n: int = 5, progress_callback: Optional[Callable] = None) -> Dict[str, Any]:
        """Enhanced hashtag analysis with validation"""
        # Input validation
        if not isinstance(top_n, int) or top_n <= 0:
            logger.error(f"Invalid top_n value: {top_n}")
            top_n = 5
            
        if not self._validate_input_data(data):
            return {
                'top_hashtags': [],
                'total_hashtags': 0,
                'unique_hashtags': 0,
                'hashtag_durations': {},
                'error': 'Invalid input data'
            }
        
        try:
            hashtag_data = []
            hashtag_first_use = {}
            hashtag_last_use = {}
            
            def process_batch(batch):
                batch_hashtags = []
                
                for item in batch:
                    timestamp = self._parse_timestamp(item.get('timestamp') or item.get('created_at'))
                    sentiment_score = item.get('sentiment_score', 0)
                    likes = item.get('like_count', 0)
                    retweets = item.get('retweet_count', 0)
                    replies = item.get('reply_count', 0)
                    
                    # Process item hashtags
                    if 'hashtags' in item and isinstance(item['hashtags'], list):
                        for tag in item['hashtags']:
                            tag = tag.lower()
                            batch_hashtags.append({
                                'hashtag': tag,
                                'sentiment_score': sentiment_score,
                                'likes': likes,
                                'retweets': retweets,
                                'replies': replies,
                                'comments': 0,
                                'timestamp': timestamp
                            })
                            
                            # Track first/last use
                            if timestamp:
                                if tag not in hashtag_first_use or timestamp < hashtag_first_use[tag]:
                                    hashtag_first_use[tag] = timestamp
                                if tag not in hashtag_last_use or timestamp > hashtag_last_use[tag]:
                                    hashtag_last_use[tag] = timestamp
                    
                    # Process comments
                    if 'comments' in item and isinstance(item['comments'], list):
                        for comment in item['comments']:
                            comment_sentiment = comment.get('sentiment_score', 0)
                            comment_timestamp = self._parse_timestamp(comment.get('timestamp'))
                            
                            if 'hashtags' in comment and isinstance(comment['hashtags'], list):
                                for tag in comment['hashtags']:
                                    tag = tag.lower()
                                    batch_hashtags.append({
                                        'hashtag': tag,
                                        'sentiment_score': comment_sentiment,
                                        'likes': 0,
                                        'retweets': 0,
                                        'replies': 0,
                                        'comments': 1,
                                        'timestamp': comment_timestamp
                                    })
                                    
                                    # Track first/last use for comment hashtags
                                    if comment_timestamp:
                                        if tag not in hashtag_first_use or comment_timestamp < hashtag_first_use[tag]:
                                            hashtag_first_use[tag] = comment_timestamp
                                        if tag not in hashtag_last_use or comment_timestamp > hashtag_last_use[tag]:
                                            hashtag_last_use[tag] = comment_timestamp
                
                return batch_hashtags
            
            def combine_batches(batch_results):
                combined = []
                for batch in batch_results:
                    combined.extend(batch)
                return combined
            
            # Process all data in batches
            hashtag_data = self._process_in_batches(
                data, 
                process_batch, 
                combine_batches, 
                progress_callback
            )
            
            if not hashtag_data:
                return {
                    'top_hashtags': [],
                    'total_hashtags': 0,
                    'unique_hashtags': 0,
                    'hashtag_durations': {}
                }
            
            # Convert to DataFrame for efficient analysis
            df = pd.DataFrame(hashtag_data)
            
            # Get hashtag frequency
            hashtag_counts = df['hashtag'].value_counts()
            top_hashtags = hashtag_counts.head(top_n).to_dict()
            
            # Get sentiment and engagement metrics per hashtag
            hashtag_metrics = df.groupby('hashtag').agg({
                'sentiment_score': 'mean',
                'likes': 'sum',
                'retweets': 'sum',
                'replies': 'sum',
                'comments': 'sum'
            })
            
            # Calculate hashtag durations
            hashtag_durations = {}
            for tag, first_use in hashtag_first_use.items():
                last_use = hashtag_last_use.get(tag)
                if first_use and last_use:
                    duration = (last_use - first_use).days
                    hashtag_durations[tag] = duration
            
            # Prepare results for top hashtags
            trend_results = {
                'top_hashtags': [
                    {
                        'hashtag': hashtag,
                        'count': count,
                        'avg_sentiment': float(hashtag_metrics.loc[hashtag, 'sentiment_score']) if hashtag in hashtag_metrics.index else 0,
                        'sentiment_category': self._categorize_sentiment(
                            float(hashtag_metrics.loc[hashtag, 'sentiment_score']) if hashtag in hashtag_metrics.index else 0
                        ),
                        'engagement': {
                            'avg_likes': float(hashtag_metrics.loc[hashtag, 'likes'] / count) if hashtag in hashtag_metrics.index else 0,
                            'avg_retweets': float(hashtag_metrics.loc[hashtag, 'retweets'] / count) if hashtag in hashtag_metrics.index else 0,
                            'avg_replies': float(hashtag_metrics.loc[hashtag, 'replies'] / count) if hashtag in hashtag_metrics.index else 0,
                            'avg_comments': float(hashtag_metrics.loc[hashtag, 'comments'] / count) if hashtag in hashtag_metrics.index else 0,
                            'total_engagement': float(
                                hashtag_metrics.loc[hashtag, 'likes'] + 
                                hashtag_metrics.loc[hashtag, 'retweets'] + 
                                hashtag_metrics.loc[hashtag, 'replies'] + 
                                hashtag_metrics.loc[hashtag, 'comments']
                            ) if hashtag in hashtag_metrics.index else 0
                        }
                    }
                    for hashtag, count in top_hashtags.items()
                ],
                'total_hashtags': len(hashtag_data),
                'unique_hashtags': len(hashtag_counts),
                'hashtag_durations': hashtag_durations
            }
            
            return trend_results
            
        except Exception as e:
            logger.error(f"Hashtag analysis failed: {str(e)}", exc_info=True)
            return {
                'top_hashtags': [],
                'total_hashtags': 0,
                'unique_hashtags': 0,
                'hashtag_durations': {},
                'error': str(e)
            }

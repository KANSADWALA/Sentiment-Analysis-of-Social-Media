from transformers import AutoModelForSequenceClassification, AutoTokenizer
import torch

class RobertaSentimentAnalyzer:
    """Sentiment analyzer for posts in many languages (XLM-RoBERTa trained on tweets)."""

    def __init__(self, model_name="cardiffnlp/twitter-xlm-roberta-base-sentiment", device=None):
        """Initialize RoBERTa sentiment analyzer."""
        try:
            self.tokenizer = AutoTokenizer.from_pretrained(model_name)
            self.model = AutoModelForSequenceClassification.from_pretrained(
                model_name, use_safetensors=False)  # the only format it is published in; stops a second 1.1 GB download

            # Force CPU usage
            # self.device = torch.device("cpu")

            # self.model = self.model.to(self.device)
            # self.model.eval()
            
            self.device = torch.device(device) if device else (
                torch.device("cuda") if torch.cuda.is_available() else torch.device("cpu")
            )

            if self.device.type == "cuda":
                print("[INFO] Using GPU (CUDA)")
                torch.cuda.empty_cache()
            else:
                print("[INFO] Using CPU")
            
            # Clear CUDA cache
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
                
            self.model = self.model.to(self.device)
            if self.device.type == "cuda":
                self.model.half()  # 16-bit: over twice as fast on a GPU
            self.model.eval()

            print(f"Initialized RobertaSentimentAnalyzer using {model_name} on {self.device}")
            
            # Define sentiment labels
            self.labels = ['Negative', 'Neutral', 'Positive']
            
        except Exception as e:
            print(f"Error initializing RoBERTa: {e}")
            raise
    
    def _predict_batch(self, texts):
        """Return (label, score, confidence) for each text.

        score is P(positive) - P(negative), from -1 to 1. confidence is the
        probability of the winning label and says nothing about its direction.
        """
        inputs = self.tokenizer(texts, return_tensors="pt", truncation=True, max_length=512, padding=True).to(self.device)
        with torch.no_grad():
            probs = torch.nn.functional.softmax(self.model(**inputs).logits.float(), dim=1).tolist()
        return [(self.labels[p.index(max(p))], p[2] - p[0], max(p)) for p in probs]

    def analyze_social_media_data(self, data, batch_size=64):
        predictions = [("Neutral", 0.0, 0.0)] * len(data)  # items without text stay neutral
        # Similar lengths go together so short texts are not padded to the longest one
        order = sorted((i for i, item in enumerate(data) if item["cleaned_text"]),
                       key=lambda i: len(data[i]["cleaned_text"]))
        for start in range(0, len(order), batch_size):
            chunk = order[start:start + batch_size]
            for i, prediction in zip(chunk, self._predict_batch([data[i]["cleaned_text"] for i in chunk])):
                predictions[i] = prediction

        return [{
            "id": item["id"],
            "type": item["type"],
            "platform": item["platform"],
            "text": item["original_text"],
            "username": item["username"],
            "timestamp": item["timestamp"],
            "sentiment": label,
            "sentiment_score": score,
            "confidence": confidence,
            "hashtags": item["hashtags"],
            "like_count": item["like_count"],
            "retweet_count": item["retweet_count"],
            "reply_count": item["reply_count"]
        } for item, (label, score, confidence) in zip(data, predictions)]

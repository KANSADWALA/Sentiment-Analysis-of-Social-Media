# Flask_REST_API

import functools
import hmac
import os
import re
import sys
import threading
os.environ['TF_CPP_MIN_LOG_LEVEL'] = '2'  # Suppress TensorFlow warnings

# Electron reads our output through a pipe, where Windows defaults to cp1252
# and printing an emoji would crash the server.
for stream in (sys.stdout, sys.stderr):
    stream.reconfigure(encoding='utf-8', errors='replace')

from flask import Flask, request, jsonify
import traceback
import logging
import requests

from backend.data_collection import TwitterCollector, InstagramCollector
from backend.text_processor import TextPreprocessor
from backend.gpu import GpuSwitch
from backend.sentiment_analysis import MODEL_NAME, RobertaSentimentAnalyzer
from backend.trend_analysis import TrendAnalyzer

from backend.databases import Connection, DatabaseError, describe, env_settings

# Set up logging
logging.basicConfig(level=logging.INFO, 
                   format='%(asctime)s - %(name)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)

app = Flask(__name__)

# Initialize core components
preprocessor = TextPreprocessor()
sentiment_analyzer = RobertaSentimentAnalyzer(device="cpu")  # a GPU is used only after the person agrees
gpu_switch = GpuSwitch(sentiment_analyzer, MODEL_NAME)
gpu_switch.restore()
trend_analyzer = TrendAnalyzer()

@app.route('/', methods=['GET'])
def home():
    logger.info("Home endpoint accessed")
    return 'Flask server is running!'

@app.route('/verify-credentials', methods=['POST'])
def verify_credentials():
    try:
        logger.info("Verifying credentials")
        data = request.json
        source = data.get('source')
        
        logger.info(f"Verifying {source} credentials")
        
        if source == 'twitter':
            bearer_token = data.get('twitter_bearer_token')
            if not bearer_token:
                logger.warning("Twitter bearer token missing")
                return jsonify({'error': 'Twitter bearer token is required'}), 400
                
            # Create a test client to verify the token
            try:
                logger.info("Testing Twitter bearer token")
                collector = TwitterCollector(bearer_token)
                collector.verify()
                logger.info("Twitter bearer token validated successfully")
                return jsonify({'status': 'success', 'message': 'Twitter credentials verified'})
            except Exception as e:
                logger.error(f"Invalid Twitter bearer token: {str(e)}")
                return jsonify({'error': f'Invalid Twitter bearer token: {str(e)}'}), 401
                
        elif source == 'instagram':
            session_id = data.get('instagram_session_id')
            ds_user_id = data.get('instagram_ds_user_id')
            csrf_token = data.get('instagram_csrf_token')
            
            if not all([session_id, ds_user_id, csrf_token]):
                missing = [
                    param for param, value in {
                        'session_id': session_id,
                        'ds_user_id': ds_user_id,
                        'csrf_token': csrf_token
                    }.items() if not value
                ]
                logger.warning(f"Instagram credentials missing: {missing}")
                return jsonify({
                    'error': 'Instagram authentication requires session_id, ds_user_id, and csrf_token',
                    'missing': missing
                }), 400
            
            try:
                logger.info("Testing Instagram credentials")
                collector = InstagramCollector(
                    session_id=session_id,
                    ds_user_id=ds_user_id,
                    csrf_token=csrf_token
                )
                
                collector.verify()
                logger.info("Instagram credentials validated")
                return jsonify({'status': 'success', 'message': 'Instagram credentials validated'})
            except Exception as e:
                logger.error(f"Invalid Instagram credentials: {str(e)}")
                return jsonify({'error': f'Invalid Instagram credentials: {str(e)}'}), 401
        else:
            logger.warning(f"Invalid source: {source}")
            return jsonify({'error': 'Invalid source'}), 400
            
    except Exception as e:
        error_trace = traceback.format_exc()
        logger.error(f"Error in verify_credentials: {error_trace}")
        return jsonify({
            'error': str(e),
            'trace': error_trace,
            'type': type(e).__name__
        }), 500

@app.route('/collect', methods=['POST'])
def collect_data():
    try:
        data = request.get_json()
        if not data:
            logger.error("No JSON data received in request")
            return jsonify({'error': 'No data provided'}), 400
        
        source = data.get('source')
        query = data.get('query')
        max_results = max(1, min(int(data.get('max_results', 50)), 1000))
        
        # Validate required parameters
        if not source:
            logger.error("Missing 'source' parameter")
            return jsonify({'error': 'Source parameter is required'}), 400
        
        if not query:
            logger.error("Missing 'query' parameter")
            return jsonify({'error': 'Query parameter is required'}), 400
        
        # Sanitize query to avoid path-related issues
        query = query.strip()
        
        logger.info(f"Collecting data from {source} for '{query}', max results: {max_results}")

        if source == 'twitter':
            bearer_token = data.get('twitter_bearer_token')
            if not bearer_token:
                logger.warning("Twitter bearer token missing")
                return jsonify({'error': 'Twitter bearer token is required'}), 400
                
            # Validate search_type
            search_type = data.get('search_type')
            if search_type not in ['hashtag', 'username']:
                logger.error(f"Invalid search_type: {search_type}")
                return jsonify({'error': f"Invalid search_type: {search_type}. Must be 'hashtag' or 'username'"}), 400
            
            try:
                collector = TwitterCollector(bearer_token)
                
                if search_type == 'hashtag':
                    logger.info(f"Fetching tweets for hashtag: {query}")
                    if query.startswith('#'):
                        query = query[1:]  # Remove # if present
                    results = collector.fetch_tweets_by_hashtag(query, max_results)
                elif search_type == 'username':
                    logger.info(f"Fetching tweets for username: {query}")
                    if query.startswith('@'):
                        query = query[1:]  # Remove @ if present
                    results = collector.fetch_tweets_by_user(query, max_results)
                else:
                    logger.warning(f"Invalid Twitter search type: {search_type}")
                    return jsonify({'error': 'Invalid Twitter search type'}), 400
            except Exception as e:
                logger.error(f"Twitter API error: {str(e)}", exc_info=True)
                return jsonify({'error': f"Error fetching Twitter data: {str(e)}"}), 500

        elif source == 'instagram':
            # Get Instagram authentication parameters from request
            session_id = data.get('instagram_session_id')
            ds_user_id = data.get('instagram_ds_user_id')
            csrf_token = data.get('instagram_csrf_token')
            
            # Validate all required Instagram credentials are present
            if not all([session_id, ds_user_id, csrf_token]):
                missing = [
                    param for param, value in {
                        'session_id': session_id,
                        'ds_user_id': ds_user_id,
                        'csrf_token': csrf_token
                    }.items() if not value
                ]
                logger.warning(f"Instagram credentials missing: {missing}")
                return jsonify({
                    'error': 'Instagram authentication requires session_id, ds_user_id, and csrf_token',
                    'missing': missing
                }), 400
            
            # Initialize Instagram collector with credentials from request
            try:
                collector = InstagramCollector(
                    session_id=session_id,
                    ds_user_id=ds_user_id,
                    csrf_token=csrf_token
                )
                
                # Determine Instagram search type and fetch data
                search_type = data.get('search_type')
                if search_type == 'post':
                    logger.info(f"Fetching Instagram post: {query}")
                    results = collector.fetch_post_data(query)
                    if not results:
                        logger.warning(f"No Instagram post found for {query}")
                        return jsonify({'error': 'Failed to fetch Instagram post data'}), 404
                elif search_type == 'hashtag':
                    logger.info(f"Fetching Instagram hashtag posts: {query}")
                    # Remove # if present
                    if query.startswith('#'):
                        query = query[1:]
                    results = collector.fetch_hashtag_posts(query, max_results)
                    if not results:
                        logger.warning(f"No posts found for hashtag #{query}")
                        return jsonify({'error': f'No posts found for hashtag #{query}'}), 404
                else:
                    logger.warning(f"Invalid Instagram search type: {search_type}")
                    return jsonify({'error': f"Invalid Instagram search type: {search_type}"}), 400
            except ValueError as ve:
                logger.error(f"Value error: {str(ve)}")
                return jsonify({'error': str(ve)}), 400
            except Exception as e:
                logger.error(f"Instagram API error: {str(e)}", exc_info=True)
                return jsonify({'error': f"Error fetching Instagram data: {str(e)}"}), 500

        else:
            logger.warning(f"Invalid source: {source}")
            return jsonify({'error': f"Invalid source: {source}. Must be 'twitter' or 'instagram'"}), 400

        logger.info(f"Successfully collected {len(results) if isinstance(results, list) else 1} items from {source}")
        if not isinstance(results, list):
            results = [results]

        # Wrap successful response
        return jsonify({
            'status': 'success', 
            'data': results,
            'count': len(results)
        })
        
    except Exception as e:
        error_trace = traceback.format_exc()
        logger.error(f"Error in collect_data: {error_trace}")
        return jsonify({
            'error': str(e),
            'trace': error_trace,
            'type': type(e).__name__
        }), 500
    
@app.route('/analyze', methods=['POST'])
def analyze_data():
    try:
        json_payload = request.get_json(silent=True)

        if not json_payload or not isinstance(json_payload, dict) or "data" not in json_payload:
            logger.error("[ERROR] Invalid JSON payload received at /analyze")
            return jsonify({"error": "Invalid request. JSON body must contain a 'data' field."}), 400

        raw_data = json_payload["data"]

        if not isinstance(raw_data, list):
            logger.error("[ERROR] 'data' field is not a list.")
            return jsonify({"error": "'data' must be a list."}), 400

        logger.info(f"Received {len(raw_data)} items for analysis.")

        processed_data = preprocessor.preprocess_social_media_data(raw_data)
        results = sentiment_analyzer.analyze_social_media_data(processed_data)
        distribution = {
            label.lower(): sum(1 for x in results if x['sentiment'] == label)
            for label in ("Positive", "Neutral", "Negative")
        }

        return jsonify({
            "data": results,
            "stats": {
                "total_analyzed": len(results),
                "sentiment_distribution": distribution,
                "average_sentiment": round(sum(x['sentiment_score'] for x in results) / max(len(results), 1), 3)
            },
            "sentiment_distribution": distribution,
            "hashtag_analysis": trend_analyzer.analyze_hashtags(results, top_n=10),
            "device_notice": gpu_switch.take_notice()
        })

    except Exception as e:
        logger.error(f"Analysis error: {str(e)}", exc_info=True)
        return jsonify({'error': f'Analysis failed: {str(e)}'}), 500


@app.route('/gpu', methods=['GET'])
def gpu_status():
    return jsonify(gpu_switch.status())


@app.route('/gpu/check', methods=['POST'])
def gpu_check():
    """Find the best graphics card and test it. Does not switch to it."""
    return jsonify(gpu_switch.check())


@app.route('/gpu/use', methods=['POST'])
def gpu_use():
    device = (request.get_json(silent=True) or {}).get('device')
    if device not in ('cpu', 'gpu'):
        return jsonify({'error': "'device' must be 'cpu' or 'gpu'"}), 400
    try:
        gpu_switch.use(device)
        return jsonify(gpu_switch.status())
    except Exception as e:
        logger.error("Could not switch the device", exc_info=True)
        return jsonify({'error': str(e)}), 500


@app.route('/trends', methods=['POST'])
def analyze_trends():
    try:
        data = request.json.get('data', [])
        if not data:
            logger.warning("No data provided for trend analysis")
            return jsonify({'error': 'No data provided for trend analysis'}), 400
        
        logger.info(f"Analyzing trends for {len(data)} items")
        trends = trend_analyzer.analyze_hashtags(data, top_n=10)
        logger.info("Trend analysis completed successfully")
        return jsonify({'status': 'success', 'trends': trends})
    except Exception as e:
        error_trace = traceback.format_exc()
        logger.error(f"Error in analyze_trends: {error_trace}")
        return jsonify({
            'error': str(e),
            'trace': error_trace,
            'type': type(e).__name__
        }), 500


POWERBI_NAMES = ("TENANT_ID", "CLIENT_ID", "CLIENT_SECRET", "WORKSPACE_ID", "REPORT_ID")


@app.route('/get-powerbi-token', methods=['POST'])
def get_powerbi_token():
    """Sign in with the IDs typed in the app, or else with those in .env."""
    try:
        typed = (request.get_json(silent=True) or {}).get('config')
        source = typed if isinstance(typed, dict) else os.environ
        ids = {name: str(source.get(name) or '').strip() for name in POWERBI_NAMES}
        missing = [name for name in POWERBI_NAMES if not ids[name]]
        if missing:
            return jsonify({"error": "Power BI is not set up yet." if len(missing) == len(POWERBI_NAMES)
                            else f"Still missing for Power BI: {', '.join(missing)}", "code": "not_set_up"}), 400
        for name in ("TENANT_ID", "CLIENT_ID", "WORKSPACE_ID", "REPORT_ID"):
            is_id = re.fullmatch(r'[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}', ids[name])
            is_domain = name == "TENANT_ID" and re.fullmatch(r'[\w-]+(\.[\w-]+)+', ids[name])
            if not is_id and not is_domain:
                return jsonify({"error": f"{name} is not valid. It looks like 12345678-abcd-1234-abcd-1234567890ab."}), 400

        answer = requests.post(
            f"https://login.microsoftonline.com/{ids['TENANT_ID']}/oauth2/v2.0/token",
            data={
                'grant_type': 'client_credentials',
                'client_id': ids['CLIENT_ID'],
                'client_secret': ids['CLIENT_SECRET'],
                'scope': 'https://analysis.windows.net/powerbi/api/.default'
            }, timeout=30)
        token = answer.json() if 'json' in answer.headers.get('Content-Type', '') else {}
        if 'access_token' not in token:
            detail = str(token.get('error_description') or f"HTTP {answer.status_code}").splitlines()[0]
            hints = {'AADSTS7000215': 'The client secret is wrong. Copy its Value, not its Secret ID.',
                     'AADSTS7000222': 'The client secret has expired. Create a new one in Azure.',
                     'AADSTS700016': 'The CLIENT_ID was not found in this tenant.',
                     'AADSTS90002': 'The TENANT_ID was not found.', 'AADSTS900023': 'The TENANT_ID is not valid.'}
            hint = next((text for code, text in hints.items() if f'{code}:' in detail), 'Power BI sign-in failed.')
            return jsonify({"error": f"{hint} (Details: {detail[:300]})"}), 502

        report = (f"https://api.powerbi.com/v1.0/myorg/groups/{ids['WORKSPACE_ID']}"
                  f"/reports/{ids['REPORT_ID']}")
        headers = {"Authorization": f"Bearer {token['access_token']}"}
        details = requests.get(report, headers=headers, timeout=30)  # its own address, which differs by country
        embed = requests.post(f"{report}/GenerateToken", headers=headers, json={"accessLevel": "view"}, timeout=30)
        if not embed.ok:
            hint = {401: 'Power BI did not accept this app. Allow service principals in the Power BI admin settings.',
                    403: 'This app may not open the report. Add it to the workspace as a member.',
                    404: 'The report was not found in this workspace. Check WORKSPACE_ID and REPORT_ID.'}.get(
                embed.status_code, 'Power BI refused the report.')
            return jsonify({"error": f"{hint} (HTTP {embed.status_code} {embed.text[:200]})"}), 502

        return jsonify({
            "embedUrl": (details.json().get('embedUrl') if details.ok else None)
            or f"https://app.powerbi.com/reportEmbed?reportId={ids['REPORT_ID']}&groupId={ids['WORKSPACE_ID']}",
            "embedToken": embed.json()['token'],
            "reportId": ids['REPORT_ID']
        })

    except requests.RequestException as e:
        logger.error("Power BI is not reachable: %s", type(e).__name__)
        return jsonify({"error": "Power BI could not be reached. Check your internet connection."}), 502
    except Exception as e:
        logger.error("Power BI embed token error", exc_info=True)
        return jsonify({"error": str(e)}), 500


# ---- The person's own databases: 'results' is where analyses are saved, 'import' is where posts are read from

connections = {'results': None, 'import': None}
connections_lock = threading.Lock()


def database_route(action):
    """Answer with a clear message when a database step fails."""
    @functools.wraps(action)
    def run():
        body = request.get_json(silent=True)
        if not isinstance(body, dict):
            return jsonify({'error': 'A JSON body is needed'}), 400
        try:
            return jsonify(action())
        except DatabaseError as e:
            logger.warning("Database: %s", e)
            return jsonify({'error': str(e), 'code': e.code}), 400
        except Exception as e:
            logger.error("Database step failed", exc_info=True)
            return jsonify({'error': f'Unexpected problem: {e}'}), 500
    return run


@app.route('/db/env', methods=['GET'])
def db_env():
    """What .env offers. Never the password."""
    settings = env_settings()
    return jsonify({'database': describe(settings) if settings else None,
                    'powerbi': all(os.getenv(name) for name in POWERBI_NAMES)})


@app.route('/db/connect', methods=['POST'])
@database_route
def db_connect():
    body = request.get_json()
    role, settings = body.get('role'), body.get('settings') or {}
    if role not in connections:
        raise DatabaseError("'role' must be 'results' or 'import'")
    if settings.get('type') == 'env':
        settings = env_settings()
        if not settings:
            raise DatabaseError('There is no DB_PASSWORD in the .env file.')
    elif settings.get('type') == 'results':
        if not connections['results']:
            raise DatabaseError('Connect the results database first.')
        settings = connections['results'].settings
    new = Connection(settings, read_only=role == 'import', create=bool(body.get('create')) and role == 'results')
    try:
        answer = {'description': new.description, 'tables': new.tables() if role == 'import' else None}
    except DatabaseError:
        new.close()
        raise
    with connections_lock:
        old, connections[role] = connections[role], new
    if old:
        old.close()
    return answer


@app.route('/db/disconnect', methods=['POST'])
@database_route
def db_disconnect():
    role = request.get_json().get('role')
    with connections_lock:
        old = connections.get(role)
        if role in connections:
            connections[role] = None
    if old:
        old.close()
    return {}


@app.route('/db/read', methods=['POST'])
@database_route
def db_read():
    body = request.get_json()
    if not connections['import']:
        raise DatabaseError('Connect to a database first.')
    try:
        limit = int(body.get('limit') or 1000)
    except (TypeError, ValueError):
        raise DatabaseError('The number of posts must be a whole number.') from None
    rows, columns, more = connections['import'].read(str(body.get('table')), limit)
    return {'rows': rows, 'columns': columns, 'more': more}


@app.route('/db/save', methods=['POST'])
@database_route
def db_save():
    if not connections['results']:
        raise DatabaseError('No results database is connected.', 'not_connected')
    data = request.get_json().get('data')
    if not isinstance(data, list) or not all(isinstance(item, dict) for item in data):
        raise DatabaseError("'data' must be a list of results")
    return {'saved': connections['results'].save(data)}


@app.before_request
def only_the_app():
    # Websites open in a browser can reach 127.0.0.1 too, and must not get to the databases.
    # The app makes a new key at every start. Without one (server started by hand) only the host is checked.
    if request.method == 'OPTIONS':
        return None
    key = os.getenv('SENTIMENT_APP_KEY')
    if (request.host.rsplit(':', 1)[0] not in ('127.0.0.1', 'localhost')
            or key and not hmac.compare_digest(request.headers.get('X-App-Key', '').encode(), key.encode())):
        return jsonify({'error': 'Not allowed'}), 403


@app.after_request
def after_request(response):
    # Only the desktop app (a file:// page) may call this API, not websites open in a browser
    origin = request.headers.get('Origin')
    if origin in ('null', 'file://'):
        response.headers['Access-Control-Allow-Origin'] = origin
        response.headers['Access-Control-Allow-Headers'] = 'Content-Type, X-App-Key'
    return response

@app.route('/ping', methods=['GET'])
def ping():
    return jsonify({'status': 'ok'}), 200

if __name__ == '__main__':
    logger.info("Starting Flask server")
    app.run(host='127.0.0.1', port=5000)


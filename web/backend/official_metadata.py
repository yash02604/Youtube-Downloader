"""Read-only public YouTube metadata via the documented Data API v3."""
import os
import re
from urllib.parse import parse_qs, urlsplit

import requests


class MetadataError(Exception):
    def __init__(self, code, status):
        super().__init__(code)
        self.code = code
        self.status = status


def _duration(value):
    match = re.fullmatch(r'P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?', value or '')
    if not match or not any(match.groups()):
        return None
    days, hours, minutes, seconds = (int(part or 0) for part in match.groups())
    return days * 86400 + hours * 3600 + minutes * 60 + seconds


def read_public_metadata(url):
    key = os.environ.get('YOUTUBE_DATA_API_KEY', '').strip()
    if not key:
        raise MetadataError('METADATA_NOT_CONFIGURED', 503)
    # Input is already canonicalized by AnalyzeRequest. Never fetch its host.
    video_id = parse_qs(urlsplit(url).query).get('v', [''])[0]
    if not re.fullmatch(r'[A-Za-z0-9_-]{11}', video_id):
        raise MetadataError('ANALYSIS_FAILED', 400)
    try:
        response = requests.get('https://youtube.googleapis.com/youtube/v3/videos',
            params={'part': 'snippet,contentDetails', 'id': video_id,
                    'fields': 'items(id,snippet(title,channelTitle,thumbnails),contentDetails(duration))'},
            headers={'X-Goog-Api-Key': key}, timeout=(3, 10), allow_redirects=False)
        if response.status_code == 429:
            raise MetadataError('METADATA_QUOTA', 429)
        if response.status_code == 403:
            errors = response.json().get('error', {}).get('errors', [])
            if any(e.get('reason') in {'quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded'} for e in errors):
                raise MetadataError('METADATA_QUOTA', 429)
            raise MetadataError('METADATA_DENIED', 403)
        if response.status_code != 200:
            raise MetadataError('METADATA_UNAVAILABLE', 502)
        items = response.json()['items']
        if not items:
            raise MetadataError('METADATA_NOT_FOUND', 404)
        item = items[0]
        if item['id'] != video_id:
            raise MetadataError('METADATA_UNAVAILABLE', 502)
        snippet = item['snippet']
        thumbnails = snippet.get('thumbnails', {})
        thumbnail = next((thumbnails[size]['url'] for size in ('maxres', 'standard', 'high', 'medium', 'default')
                          if size in thumbnails), None)
        return {'title': snippet['title'], 'channel': snippet.get('channelTitle'),
                'duration': _duration(item.get('contentDetails', {}).get('duration')),
                'thumbnail': thumbnail, 'metadata_only': True, 'formats': []}
    except MetadataError:
        raise
    except (requests.RequestException, ValueError, TypeError, KeyError, AttributeError, IndexError):
        # Neither the key, request details nor raw upstream errors leave this boundary.
        raise MetadataError('METADATA_UNAVAILABLE', 502) from None
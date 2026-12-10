import unittest
from unittest.mock import Mock, patch

from web.backend.official_metadata import read_public_metadata, MetadataError
from web.backend.settings import Settings

URL = 'https://www.youtube.com/watch?v=tRoYSagYP7U'


class OfficialMetadataTests(unittest.TestCase):
    @patch.dict('os.environ', {'YOUTUBE_DATA_API_KEY': 'test-key'})
    @patch('web.backend.official_metadata.requests.get')
    def test_public_projection(self, get):
        get.return_value.status_code = 200
        get.return_value.json.return_value = {'items': [{'id': 'tRoYSagYP7U',
            'snippet': {'title': 'Example', 'channelTitle': 'Channel'},
            'contentDetails': {'duration': 'PT1M2S'}}]}
        result = read_public_metadata(URL)
        self.assertEqual(result['duration'], 62)
        self.assertTrue(result['metadata_only'])
        self.assertEqual(result['formats'], [])
        self.assertNotIn('key', get.call_args.kwargs['params'])
        self.assertFalse(get.call_args.kwargs['allow_redirects'])

    @patch.dict('os.environ', {'YOUTUBE_DATA_API_KEY': ''})
    @patch('web.backend.official_metadata.requests.get')
    def test_no_key_no_request(self, get):
        with self.assertRaises(MetadataError) as ctx:
            read_public_metadata(URL)
        self.assertEqual(ctx.exception.code, 'METADATA_NOT_CONFIGURED')
        get.assert_not_called()

    @patch.dict('os.environ', {'YOUTUBE_DATA_API_KEY': 'test-key'})
    @patch('web.backend.official_metadata.requests.get')
    def test_quota_and_missing(self, get):
        get.return_value.status_code = 403
        get.return_value.json.return_value = {'error': {'errors': [{'reason': 'quotaExceeded'}]}}
        with self.assertRaises(MetadataError) as ctx:
            read_public_metadata(URL)
        self.assertEqual(ctx.exception.status, 429)
        get.return_value.status_code = 200
        get.return_value.json.return_value = {'items': []}
        with self.assertRaises(MetadataError) as ctx:
            read_public_metadata(URL)
        self.assertEqual(ctx.exception.status, 404)

    def test_metadata_mode_never_starts_workers(self):
        from fastapi.testclient import TestClient
        from web.backend.app import create_app
        analyzer = Mock()
        with patch('web.backend.app.DownloadService') as factory, patch('web.backend.app.read_public_metadata', return_value={'title': 'Example', 'metadata_only': True}):
            with TestClient(create_app(Settings(metadata_only=True), analyzer=analyzer), base_url='http://localhost') as client:
                self.assertEqual(client.get('/api/health').json()['scope'], 'metadata-only')
                response = client.post('/api/analyze', json={'url': URL})
                self.assertEqual(response.status_code, 200)
                self.assertTrue(response.json()['metadata_only'])
                self.assertEqual(client.post('/api/downloads', json={'url': URL}).status_code, 403)
                self.assertEqual(client.get('/api/downloads').json(), [])
                self.assertEqual(client.get('/api/events').status_code, 403)
                self.assertEqual(client.post('/api/downloads/id/resume').status_code, 404)
            factory.assert_not_called()
            analyzer.assert_not_called()
import json
from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest
from unittest.mock import patch
import verify_note


class VerifyNote(unittest.TestCase):
    @patch('verify_note.subprocess.run')
    def test_verify(self, run):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'note.txt').write_text('标题\n例子\n\n正文\n内容\n\n#测试 #衣服', encoding='utf8')
            (root / 'main-001.png').write_bytes(b'x')
            checks = dict.fromkeys(['title', 'body', 'topics', 'imageCount', 'aiDeclaration'], True)
            data = dict(checks=checks, topicCount=2, imageCount=1)
            run.return_value = SimpleNamespace(stdout=json.dumps(data))
            result = verify_note.run([tmp])
            self.assertEqual(result['status'], 'verified')
            self.assertTrue(result['readOnly'])
            self.assertFalse(result['retry'])
            self.assertNotIn('内容', str(run.call_args.args))
            self.assertEqual(json.loads(run.call_args.kwargs['input'])['topics'], ['测试', '衣服'])
            checks['aiDeclaration'] = None
            run.return_value = SimpleNamespace(stdout=json.dumps(data))
            self.assertFalse(verify_note.run([tmp])['ok'])
            run.reset_mock()
            self.assertFalse(verify_note.run([tmp, '--execute'])['ok'])
            run.assert_not_called()

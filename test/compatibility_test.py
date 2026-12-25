import base64
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch


PLUGIN = Path(__file__).resolve().parents[1]
MODULES = ('sg_source', 'inference_env', 'tuner', 'datasets', 'l3_site', 'l3_smoke', 'l3_job', 'release', 'compatibility')
validator = {}
for module in MODULES:
    path = PLUGIN / 'src' / (module + '.py')
    exec(compile(path.read_bytes(), str(path), 'exec'), validator)


def sha(data):
    return hashlib.sha256(data).hexdigest()


@unittest.skipUnless(sys.version_info[:2] == (3, 12), 'Remote releases require Python 3.12')
class OldReleaseTest(unittest.TestCase):
    def test_previous_checkout_is_only_trusted_for_the_original_sealed_release(self):
        home = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(patch.dict(os.environ, HOME=str(home)))
        tree = home / 'engine'
        tree.mkdir()
        with tarfile.open(PLUGIN / 'dist/engine.tar.gz') as archive:
            archive.extractall(tree, filter='data')

        def git(cwd, *args, data=None):
            return subprocess.check_output(['git', '-C', cwd, *args], input=data)

        # Model an earlier release of the same audited files without distributing
        # a second copy of the engine or upstream authors' Git metadata.
        body = git(tree, 'cat-file', 'commit', 'HEAD') + b'previous package\n'
        revision = git(tree, 'hash-object', '-w', '-t', 'commit', '--stdin', data=body).decode().strip()
        for ref in ('HEAD', 'shallow'):
            (tree / '.git' / ref).write_text(revision + '\n')
        previous = (revision, validator['CHECKOUT'][1])
        paths = sorted(git(tree, 'ls-files', '-z').decode().rstrip('\0').split('\0'))
        active = sha((PLUGIN / 'dist/engine.tar.gz').read_bytes())
        marker = home / 'executed'
        runner = f'from pathlib import Path\nPath({str(marker)!r}).touch()\n'

        def deploy(release):
            data = io.BytesIO()
            with tarfile.open(fileobj=data, mode='w:gz', compresslevel=1) as archive:
                archive.add(tree, arcname='.')
            image = data.getvalue()
            ids = dict(owner='1' * 32, release=release, engineHash=sha(image), runnerHash=sha(runner.encode()))
            install = dict(ids, action='install', engine=base64.b64encode(image).decode(), runner=runner)
            # Emulate a prior installer, including a valid manifest for an unapproved build.
            records = ''.join(f'{sha((tree / path).read_bytes())}  {path}\n' for path in paths)
            with patch.dict(validator, CHECKOUT=(revision, sha(records.encode()))):
                installed = validator['_release_status'](install)
            self.assertFalse(validator['_release_status'](dict(ids, action='status'))['ready'])
            with self.assertRaisesRegex(ValueError, '引擎包'):
                validator['_release_status'](install)
            req = dict(ids, manifestHash=installed['manifestHash'], engineHash=active)
            return req, Path(installed['workspace']), Path(installed['driver'])

        req, workspace, driver = deploy('2' * 64)
        verify = validator['_original_release']
        original = driver.read_bytes()
        with self.assertRaisesRegex(ValueError, '引擎版本'):
            verify(req, workspace)
        self.enterContext(patch.dict(validator, _S0_CHECKOUTS=(*validator['_S0_CHECKOUTS'], previous)))
        verify(req, workspace)
        self.assertEqual(driver.read_bytes(), original)
        driver.write_bytes(original + b'# modified\n')
        with self.assertRaisesRegex(ValueError, '完整性'):
            verify(req, workspace)
        self.assertEqual(driver.read_bytes(), original + b'# modified\n')

        # The same detached HEAD and a genuine saved manifest are insufficient for other bytes.
        with (tree / 'api/dev_s4.py').open('ab') as stream:
            stream.write(b'# unapproved engine\n')
        unknown, _, _ = deploy('3' * 64)
        with self.assertRaisesRegex(ValueError, '引擎版本'):
            verify(unknown, workspace)
        self.assertFalse(marker.exists())

    def test_pinned_legacy_manifest_and_engine_are_both_required_without_running_old_code(self):
        home = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(patch.dict(os.environ, HOME=str(home)))
        image = (PLUGIN / 'dist/engine.tar.gz').read_bytes()
        marker = home / 'executed'
        runner = f'from pathlib import Path\nPath({str(marker)!r}).touch()\n'
        req = dict(owner='1' * 32, release='2' * 64, engineHash=sha(image))
        installed = validator['_release_status'](dict(req, action='install', engine=base64.b64encode(image).decode(),
                                                      runner=runner, runnerHash=sha(runner.encode())))
        workspace = Path(installed['workspace'])
        req.update(manifestHash=installed['manifestHash'], workspace=str(workspace), runs=installed['runs'],
                   action='verify', activeRelease='3' * 64, id='4' * 32, seal='5' * 64,
                   driver=installed['driver'], binding='6' * 64)
        job = workspace / 'bootstrap' / req['release'] / req['id']
        for folder in (job.parent.parent, job.parent, job):
            folder.mkdir(mode=0o700)
        run = job / '20261201-reference'
        run.mkdir()
        req.update(site=str(job / 'site.json'), reference=str(run))
        record = {key: req[key] for key in ('id', 'seal', 'binding', 'site', 'reference')}
        validator['_save'](job, dict(record, status='sealed'))
        # A valid deployment and a 'sealed' job are not proof of registered evidence.
        for release in (req['release'], req['activeRelease']):
            with self.subTest(active=release), self.assertRaisesRegex(ValueError, 'state.json'):
                validator['handle'](dict(req, activeRelease=release))
        with self.assertRaisesRegex(ValueError, '引擎版本'):
            validator['handle'](dict(req, engineHash='7' * 64))
        script = Path(installed['runner'])
        changed = script.read_bytes() + b'# changed\n'
        script.write_bytes(changed)
        with self.assertRaisesRegex(ValueError, '完整性'):
            validator['handle'](req)
        # Rewriting the remote manifest to describe that runner must not restore trust.
        manifest = script.with_name('manifest.json')
        forged = json.loads(manifest.read_bytes())
        forged['runnerHash'] = sha(changed)
        forged['files']['runner.py'] = [0o600, len(changed), sha(changed)]
        manifest.write_text(json.dumps(forged, sort_keys=True, separators=(',', ':')))
        with self.assertRaisesRegex(ValueError, '摘要'):
            validator['handle'](req)
        self.assertEqual(script.read_bytes(), changed)
        self.assertFalse(marker.exists())


class EnvironmentTest(unittest.TestCase):
    def test_replaced_model_inputs_and_redirected_runs_are_not_reused(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        model = root / 'model'
        model.mkdir()
        tokenizer = model / 'tokenizer.json'
        tokenizer.write_text('{}')
        (model / 'chat_template.jinja').write_text('{{ messages }}')
        stack = dict(model=dict(path=str(model), input_identity_sha256=validator['_site_model_identity'](model)))
        req = dict(workspace=str(root / 'workspace'), python='/venv/bin/python')
        site = root / 'site.json'
        site.write_text(json.dumps(dict(remote_root=req['workspace'], python=req['python'], gpus='0', port=30001,
                                        stack=stack)))
        state = dict(site=str(site), model=str(model), gpus='0', port=30001)
        replacement = model / 'new'
        replacement.write_text('{}')
        replacement.replace(tokenizer)
        with self.assertRaisesRegex(ValueError, '分词器'):
            validator['_check_environment'](req, state, root / 'run.py')
        (root / 'custom').symlink_to(model, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, '符号链接'):
            validator['_check_runs'](str(root / 'custom/owner/release'))

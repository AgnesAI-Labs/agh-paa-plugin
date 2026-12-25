"""Private AGH entrypoint for the isolated host engine."""
import asyncio
import hmac
import json
import os
import re
import secrets
import socket
import sys
import threading
from pathlib import Path

# Reserve stdout for one private response before importing anything that might log.
ready_fd = os.dup(1)
os.set_inheritable(ready_fd, False)
os.dup2(2, 1)

import uvicorn
from fastapi import HTTPException
from fastapi.responses import JSONResponse, Response

root = Path.cwd()
archive = os.getenv('PAA_ARCHIVE') == '1'
sys.path.insert(0, str(root))
if not archive and os.name != 'nt' and os.getenv('PAA_SITE_CONFIG') and not os.getenv('PAA_SSH_TARGET'):
    os.environ.setdefault('PAA_DRIVER', str(root / 'drivers/source-override-code/bin/run.py'))

from api import main, paa, store
app = main.app

if not archive and os.name == 'nt' and not os.getenv('PAA_SSH_TARGET'):
    paa.DELETE_RUN = __WINDOWS_DELETE__

if not archive and os.getenv('PAA_AGH_PORT'):
    from api import agh_runs
    from api.opencode_stage import StageReviewError
    from api.task_execution import is_active

    @app.get('/internal/attempt/{run_id}/{number}')
    def attempt(run_id: str, number: int):
        return agh_runs.attempt_drafts(run_id, number)

    @app.post('/internal/decision')
    def decide(body: dict):
        rid = body['runId']
        if not is_active('paa:' + rid):
            raise HTTPException(409, '推进器不在运行，请先刷新实验。')
        try:
            return agh_runs.decision(rid, body['hash'], body['decision'])
        except StageReviewError as error:
            raise HTTPException(409, str(error)) from error


@app.get('/internal/task/{task_id}')
async def linked_task(task_id: str):
    row = store.get(task_id)
    if row is None:
        raise HTTPException(404, '任务不存在')
    task = main._to_state(row)
    payload = row['payload']
    result = {**task.model_dump(), 'run_id': payload.get('run_id'), 'auto_capture': payload.get('auto_capture') is True}
    if result['auto_capture'] and payload.get('capture_policy') == 'on_demand':
        from api.capture_history import local_history
        result.update(capture_policy='on_demand', capture_history=await asyncio.to_thread(local_history, result['run_id'], task_id))
    return result


@app.get('/internal/busy')
def busy():
    return {'busy': host_busy(store.DB_PATH, store._conn())}

token = secrets.token_hex(32)


def stage_allowed(rid, action):
    if os.getenv('PAA_AGH_PORT'):
        return agh_runs.allow_stage(rid, action)
    # An explicit engine switch must not resume a paused AGH run with OpenCode.
    path = root / 'data' / 'agh-automation.db'
    if action not in ('resume', 's3', 's3/review') or not path.is_file():
        return True
    import sqlite3
    from contextlib import closing
    with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)) as db:
        return db.execute('SELECT 1 FROM automation WHERE run=?', (rid,)).fetchone() is None


async def endpoint(scope, receive, send):
    if scope['type'] == 'http':
        credential = dict(scope['headers']).get(b'authorization', b'')
        if not hmac.compare_digest(credential, b'Bearer ' + token.encode('ascii')):
            return await Response(status_code=403)(scope, receive, send)
        if archive and scope['method'] != 'GET':
            return await JSONResponse({'detail': '历史实验只可查看。'}, status_code=405)(scope, receive, send)
        if archive or (scope['method'] == 'GET' and scope['path'] in ('/v1/paa/runs', '/v1/tasks')):
            return await pages(scope, receive, send)
        if scope['method'] == 'POST':
            stage = re.fullmatch(r'/v1/paa/runs/(\d{8}-api-[a-f0-9]{24})/(.+)', scope['path'])
            if stage and not stage_allowed(*stage.groups()):
                return await JSONResponse({'detail': '请使用原 AGH 配置继续实验；自主开发的 S3 只能通过候选审批推进。'},
                                          status_code=409)(scope, receive, send)
    await app(scope, receive, send)


class Server(uvicorn.Server):
    async def startup(self, sockets=None):
        await super().startup(sockets)
        if self.started:
            with os.fdopen(ready_fd, 'w', encoding='ascii') as ready:
                json.dump({'port': listener.getsockname()[1], 'token': token}, ready)

    def watch_parent(self):
        # ProactorEventLoop cannot add_reader() on the Windows stdin pipe.
        try:
            while os.read(0, 1):
                pass
        finally:
            self.should_exit = True


async def serve():
    server = Server(uvicorn.Config(endpoint, log_level='warning', access_log=False, ws='none',
                                   lifespan='off' if archive else 'auto',
                                   proxy_headers=False, timeout_graceful_shutdown=4))
    # stdin closes even when the host exits without running plugin disposers.
    threading.Thread(target=server.watch_parent, daemon=True).start()
    await server.serve(sockets=[listener])


with ExitStack() as readers, socket.socket() as listener:
    pages = _read_routes(archive, readers)
    listener.bind(('127.0.0.1', 0))
    asyncio.run(serve())

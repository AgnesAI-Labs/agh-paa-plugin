"""新提交的任务在 S0 拿到执行锁前也要计入选卡。以下代码在实验主机执行。"""

# 新增：预留只覆盖提交到首次冒烟的交接，正式测量仍由原 GPU 锁互斥。
GPU_RESERVATIONS = r"""
def reserve_gpus(run, indices, port, *, s0_locked=False):
    import json
    marker = run/'.api-gpu-reservation.json'
    tmp = marker.with_suffix('.tmp')
    tmp.write_text(json.dumps(dict(indices=indices, port=port, s0_locked=s0_locked)), encoding='utf-8')
    tmp.replace(marker)

def pending_gpus(root, own_run=None):
    import json, os, time
    from pathlib import Path
    indices, ports = set(), set()
    if not root:
        return indices, ports
    for marker in Path(root).resolve().glob('????????-api-*/.api-gpu-reservation.json'):
        folder = marker.parent
        if (folder == own_run or folder.is_symlink() or marker.is_symlink()
                or (folder/'.api-deleted').exists() or (folder/'.api-pause.json').exists()):
            continue
        try:
            data = json.loads(marker.read_bytes())
            s0 = folder/'S0'
            # 新增：已有锁就立即交接，覆盖进程在写状态前异常退出的情况。
            if data.get('s0_locked') or (s0/'api-status.json').exists():
                # worker 继承 S0 目录锁。进程退出后旧状态文件不能继续占卡。
                import fcntl
                fd = os.open(s0, os.O_RDONLY)
                try:
                    try:
                        fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
                    except BlockingIOError:
                        pass
                    else:
                        continue
                finally:
                    os.close(fd)
            elif time.time() - marker.stat().st_mtime >= 120:
                # 未进入 S0 时只短暂保留，断电或启动器失联也能回收。
                continue
        except FileNotFoundError:
            continue
        indices.update(data['indices'])
        ports.add(data['port'])
    return indices, ports

def reservation_conflict(root, run, indices, port):
    cards, ports = pending_gpus(root, run)
    return bool(cards.intersection(indices) or port in ports)
"""

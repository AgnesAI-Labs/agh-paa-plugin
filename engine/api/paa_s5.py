"""Read S5 progress from the PAA run and the host's live lock ownership."""

S5_PROGRESS = r"""
import os


def flock_owner(path, locks):
    try:
        info = path.stat()
    except OSError:
        return None
    key = (os.major(info.st_dev), os.minor(info.st_dev), info.st_ino)
    return locks.get(key)


def write_lock_owners():
    try:
        lines = Path('/proc/locks').read_text(encoding='ascii').splitlines()
    except OSError:
        return {}
    owners = {}
    for line in lines:
        fields = line.split()
        if len(fields) < 6 or fields[1:4] != ['FLOCK', 'ADVISORY', 'WRITE']:
            continue
        major, minor, inode = fields[5].split(':')
        owners[(int(major, 16), int(minor, 16), int(inode))] = int(fields[4])
    return owners


def s5_progress(run, read, site, candidate_id):
    relative = f'cand/{candidate_id}/S5'
    directory = run / relative

    def evidence(filename):
        try:
            return read(f'{relative}/{filename}')
        except (FileNotFoundError, json.JSONDecodeError):
            return None

    contract = evidence('ab-frozen.json') or {}
    labels = [label for label, _ in contract.get('sessions', []) if re.fullmatch(r'[OQ]\d+', label)]
    completed = [label for label in labels if (directory / label / 'done.json').is_file()]
    current = next((label for label in labels
                    if label not in completed and (directory / label).is_dir()), None)

    locks = write_lock_owners()
    lock_dir = Path(os.environ.get('SCHEME_A_LOCK_DIR', '/var/tmp/scheme-a-locks'))
    port_lock = lock_dir / f"port{site.get('port')}.lock"
    active = None
    owner = flock_owner(port_lock, locks)
    if owner is not None:
        try:
            holder = json.loads(port_lock.with_suffix('.json').read_text(encoding='utf-8'))
        except (OSError, ValueError):
            holder = {}
        if (holder.get('pid') == owner and holder.get('run') == str(run)
                and holder.get('stage') in ('ab', 'mechanism')):
            active = holder['stage']

    statistics = evidence('statistics.json') or {}
    analysis = evidence('analysis.json')
    try:
        outcome = (directory.parent / 's5-worker.exit').read_text(encoding='ascii').strip()
    except OSError:
        outcome = None
    action = step = None
    if active:
        status, step = 'running', active
    elif statistics.get('overall') == '性能未通过' or outcome not in (None, '0'):
        status = 'failed'
    elif analysis is not None:
        status, action = 'needs_human', 'register_s5'
    elif statistics.get('overall') == '性能通过':
        status, action = 'needs_human', 'verify_s5_mechanism'
    elif contract and flock_owner(run / '.drive.lock', locks) is not None:
        status, step = 'queued', 'ab'
    elif current or completed:
        status, action = 'needs_human', 'review_s5_interruption'
    else:
        status = 'pending'

    return dict(status=status, required_action=action, worker_step=step,
                planned_sessions=len(labels), completed_sessions=len(completed),
                current_session=current)


"""

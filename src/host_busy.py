def host_busy(database, connection):
    # Detached drivers can still hold the claim after cancellation or a host restart.
    import os
    if connection.execute("SELECT 1 FROM tasks WHERE status IN ('queued','running') LIMIT 1").fetchone():
        return True
    directory = database.with_name(database.stem + '-drivers')
    try:
        entries = os.scandir(directory)
    except FileNotFoundError:
        return False
    with entries:
        for entry in entries:
            if not entry.name.endswith('.lock'):
                continue
            with open(entry.path, 'r+b' if os.name == 'nt' else 'rb') as lock:
                try:
                    if os.name == 'nt':
                        import msvcrt
                        msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                        msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
                    else:
                        import fcntl
                        fcntl.flock(lock, fcntl.LOCK_SH | fcntl.LOCK_NB)
                except (BlockingIOError, PermissionError):
                    return True
    return False

# Snapshot and resume share the GPU host's clock. This is display time only;
# never add interrupted samples to the benchmark or alter frozen inputs.
def round_clock(run, stage, candidate, previous, until):
    import json, math, os, re
    try:
        if stage == 'S1':
            candidate = None
            folder = run / stage
            labels = ['AA0', 'AA1', 'AA2', 'AA3']
        elif stage in ('S5', 'S6') and re.fullmatch('[A-Z][A-Z0-9_]{1,63}', candidate or ''):
            folder = run / 'cand' / candidate / stage
            name, pattern = ('ab', '[OQ][0-9]+') if stage == 'S5' else ('quality', 'q[OQ][0-9]+')
            contract = folder / (name + '-frozen.json')
            if contract.resolve() != contract:
                return
            labels = [label for label, _ in json.loads(contract.read_bytes())['sessions'] if re.fullmatch(pattern, label)]
        else:
            return
        for number, label in enumerate(labels, 1):
            session = folder / label
            if (session / 'done.json').is_file():
                continue
            key = [stage, candidate, label, number]
            carried = previous.get('seconds', 0) if previous and previous.get('key') == key else 0
            launch = session / 'launch.json'
            if launch.resolve() != launch:
                return
            # A second pause can arrive before the replacement server was ready.
            seconds = carried
            if launch.is_file():
                with launch.open('rb') as stream:
                    started = os.fstat(stream.fileno()).st_mtime
                    startup = json.load(stream).get('startup_s', 0)
                seconds += max(0, until - started + startup)
            elif not carried:
                return
            if math.isfinite(seconds) and seconds >= 0:
                return dict(key=key, seconds=seconds)
            return
    except (OSError, ValueError, KeyError, TypeError, AttributeError, OverflowError):
        return  # A missing or incomplete launch record is not timing evidence.


def display_round(run, item, record, until):
    stage = item.get('next_stage')
    if stage not in ('S1', 'S5', 'S6') or stage != record.get('stage'):
        return
    info = item.get(stage.lower())
    if not info:
        return
    clock = round_clock(run, stage, item.get('candidate'), record.get('clock'), until)
    if not clock:
        info.pop('round_elapsed_minutes', None)
        return
    _, _, label, number = clock['key']
    info.update(current_round=number, round_elapsed_minutes=int(clock['seconds'] // 60))
    if stage != 'S1':
        info.update(current_session=label)

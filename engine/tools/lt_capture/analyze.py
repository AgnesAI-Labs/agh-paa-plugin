"""新增：只读分析独立 Nsight 追踪。按真实设备流配对边界，未配对的耗时不计入。"""
from collections import Counter, defaultdict
import json
import sqlite3


def analyze(folder, signatures, attribute):
    database = folder / 'trace.sqlite'
    codes = {}
    for file in folder.glob('layers-*.jsonl'):
        pid = int(file.stem.split('-')[1])
        for line in file.read_text().splitlines():
            code, layer, name, m, n, k, graph = json.loads(line)
            if (pid, code) in codes or type(graph) is not bool:
                raise ValueError('补采标记编号冲突')
            codes[pid, code] = (layer, name, m, n, k, graph)
    if not codes:
        raise ValueError('未捕获投影层，检查模型模块路径和进程入口')
    db = sqlite3.connect(database.resolve().as_uri() + '?mode=ro', uri=True)
    try:
        return aggregate(db, codes, signatures, attribute)
    finally:
        db.close()


def aggregate(db, codes, signatures, attribute):
    strings = dict(db.execute('SELECT id,value FROM StringIds'))
    ranges, _ = attribute.load_ranges(db, strings)
    # 与原分析器使用同一批次标签。重复的进程内关联编号不作推断。
    batches = {}
    for start, cid, tid in db.execute('SELECT start,correlationId,globalTid FROM CUPTI_ACTIVITY_KIND_RUNTIME'):
        if tid is None or cid is None or start is None:
            continue
        key = (tid >> 24, cid)
        if key in batches or tid not in ranges:
            batches[key] = None
        else:
            tag, _ = ranges[tid].at(start)
            batches[key] = tag if tag and tag[0].startswith('DECODE') else None

    cols = attribute.columns(db, 'CUPTI_ACTIVITY_KIND_KERNEL',
                             attribute.KERNEL_COLUMNS + ['streamId', 'contextId'])
    full = 'demangledName' if 'demangledName' in cols else 'NULL'
    graph_col = 'graphId' if 'graphId' in cols else 'graphNodeId'
    if graph_col not in cols:
        raise ValueError('缺少 CUDA Graph 节点信息，无法区分回放')
    query = f"""SELECT start,end,globalPid,contextId,streamId,correlationId,shortName,{full},
                       {graph_col},gridX,gridY,gridZ,blockX,blockY,blockZ
                FROM CUPTI_ACTIVITY_KIND_KERNEL WHERE deviceId=0 ORDER BY start,end"""
    active = {}
    total = unmatched = matched = markers = 0
    records = defaultdict(Counter)
    hits = Counter()
    for start, end, gp, context, stream, cid, short, demangled, graph, *dims in db.execute(query):
        if end < start or gp is None or stream is None or context is None:
            raise ValueError('内核时间或设备流标识无效')
        pid = gp >> 24
        os_pid = pid & 0xFFFFFF
        name = strings.get(demangled) or strings.get(short)
        label = (strings.get(short) or name or '').split('(')[0]
        key = (gp, context, stream)
        batch = batches.get((pid, cid))
        # 图中每个节点的 graphNodeId 可以不同，必须属于同一次 launch。
        launch = (cid, graph if graph_col == 'graphId' else True) if graph else None
        if label in ('paa_lt_begin','paa_lt_end'):
            markers += 1
            code = (dims[0] - 1) * 32 + dims[3] - 1
            info = codes[os_pid, code]
            if bool(graph) != info[-1] or (graph and not cid):
                raise ValueError('图回放标记与采集模式不一致')
            if label == 'paa_lt_begin':
                if key in active:
                    raise ValueError('同一设备流出现重叠的投影标记')
                active[key] = (info, launch, batch, end, [])
            else:
                if key not in active:
                    raise ValueError('缺少投影开始标记')
                first, owner, tag, begin, pending = active.pop(key)
                if (first, owner, tag) != (info, launch, batch) or begin > start:
                    raise ValueError('投影边界、批次或图回放不匹配')
                for index, duration, finish in pending:
                    # Blackwell/SM120 硬件 globaltimer 粒度为 32ns，图内相邻节点偶发 32–96ns 尾重叠；
                    # 仍严格要求不得越过结束标记的 end 且重叠不超过 256ns。
                    if finish > end or finish - start > 256:
                        raise ValueError('计算越过投影边界')
                    layer, kind, m, n, k, captured = info
                    if (n != 4096 or m not in (1,2,4,8,12,16)
                            or k != (12288 if kind == 'mlp.down_proj' else 4096)
                            or (k == 12288 and m == 1)):
                        unmatched += duration
                        continue
                    records[info, index]['ns'] += duration
                    records[info, index]['count'] += 1
                    hits[index] += duration
            continue
        duration = end - start
        total += duration
        signature = (name, *dims)
        if not batch or signature not in signatures:
            continue
        matched += duration
        if key not in active:
            unmatched += duration
            continue
        _, owner, tag, begin, pending = active[key]
        if owner != launch or tag != batch or start < begin:
            raise ValueError('投影内部出现跨批次或跨图的计算')
        pending.append((signatures[signature], duration, end))
    confirmed = sum(hits.values())
    if active or not markers or total <= 0 or confirmed <= 0 or confirmed + unmatched != matched:
        raise ValueError('补采边界不完整或没有可归属的解码签名')
    rows = [dict(layer=layer, projection=kind, m=m, n=n, k=k, graph=graph,
                 signature=index, **stats)
            for ((layer, kind, m, n, k, graph), index), stats in sorted(records.items())]
    return dict(total_ns=total, matched_ns=matched, confirmed_ns=confirmed,
                unmatched_ns=unmatched, marker_count=markers, rows=rows)

"""LT_SMALL_DENSE 的 S5 机制核验。在实验主机只读核对原始测量。"""

LT_CHECK = r"""
import sqlite3


def lt_require(ok, reason):
    if not ok:
        raise ValueError(reason)


def lt_hits(data):
    # 新增：用图实际回放次数加权，排除只建立过、从未执行的图。
    hits = calls = 0
    lt_require(data['candidate'] == 'LT_SMALL_DENSE', '命中记录候选不符')
    for graph in data['graphs'].values():
        for row in graph['calls_per_replay']:
            shape = row['shape']
            n = row['calls'] * graph['replays']
            lt_require(type(n) is int and n >= 0, '图回放次数无效')
            calls += n
            if row['hit'] is True and n:
                lt_require(shape['N'] == 4096 and shape['K'] in (4096, 12288)
                           and shape['M'] in (1, 2, 4, 8, 12, 16)
                           and (shape['M'], shape['K']) != (1, 12288), '命中形状超出补丁范围')
                hits += n
    return hits, calls


def lt_trace(file, signatures):
    # 新增：核函数名和网格、线程块必须同时匹配。计入分块后合并结果的开销。
    original = {tuple(s) for s in signatures if s[0].startswith('void cutlass::Kernel2<')
                or (s[1:7] == [1024,1,1,16,4,1] and 'gemvx' in s[0])}
    lt_require(len(original) == 3, '无法识别已审核的原版算子签名')
    template = 'void cutlass::Kernel2<cutlass_80_wmma_tensorop_s161616gemm_bf16_16x16_128x{}_tn_align8>(T1::Params)'
    replacement = {(template.format(x),8,32,z,32,1,1) for x,z in ((1,4),(2,7))}
    groups = dict(original=[0,0], replacement=[0,0], reduction=[0,0])
    query = '''SELECT s.value,k.gridX,k.gridY,k.gridZ,k.blockX,k.blockY,k.blockZ,
                      COUNT(*),SUM(k.end-k.start)
               FROM CUPTI_ACTIVITY_KIND_KERNEL k JOIN StringIds s ON k.demangledName=s.id
               WHERE k.deviceId=0 AND k.gridX IN (8,1024,128)
               GROUP BY k.demangledName,k.gridX,k.gridY,k.gridZ,k.blockX,k.blockY,k.blockZ'''
    with sqlite3.connect(file.as_uri()+'?mode=ro',uri=True) as db:
        for row in db.execute(query):
            if row[:7] in original:
                key = 'original'
            elif row[:7] in replacement:
                key = 'replacement'
            elif row[1:7] == (128,1,1,32,16,1) and row[0].startswith('void cublasLt::splitKreduce_kernel<'):
                key = 'reduction'
            else:
                continue
            groups[key][0] += row[7]
            groups[key][1] += row[8]
    return groups


def lt_compare(arms):
    # 新增：两个等长窗口可能完成不同数量的工作，按每次目标计算比较，不能只看调用总数。
    old, new = arms['TRACE_O'], arms['TRACE_Q']
    lt_require(old['original'][0] > 0 and old['replacement'][0] == 0
               and new['replacement'][0] > 0 and new['original'][0] == 0,
               '未确认原版目标算子被补丁替换')
    lt_require(new['reduction'][0] == new['replacement'][0], '无法配对补丁计算与合并开销')
    def mean_us(group, name):
        return (group[name][1]+group['reduction'][1])/group[name][0]/1000
    before, after = mean_us(old,'original'), mean_us(new,'replacement')
    lt_require(0 < after < before, '计入合并后未观察到目标计算加速，需复核')
    return dict(original_us=before, patched_us=after, reduction_pct=100*(1-after/before))


def lt_proof(run, stage, work, driver, summary):
    import sys
    sys.path.insert(0,str(driver.parent))
    from common import sglang_source_state, effective_gates
    from run import check_integrity

    cid = 'LT_SMALL_DENSE'
    candidate = stage.parent
    state = read_json(run/'state.json')
    check_integrity(run,state)
    source = read_json(run/'sglang-source.json')['state']
    patch = read_json(candidate/'sglang-source.json')
    site = read_json(run/'site.json')
    lt_require(state['current_cand'] == cid and candidate == run/'cand'/cid
               and digest(run/'site.json') == state['site_sha256']
               and source['clean'] and sglang_source_state(site) == source
               and patch['state']['commit'] == source['commit']
               and sglang_source_state(patch) == patch['state'], '候选、基线源码或配置已改变')
    manifest = read_json(run/'S3/candidates'/cid/'manifest.json')
    mapping = run/manifest['signature_map']
    lt_require(mapping == run/'S3/candidates'/cid/'signature-map.json'
               and digest(mapping) == manifest['pins'][manifest['signature_map']], '目标算子签名不符')
    signatures = read_json(mapping)['down|linear_out|o|lt_small_dense']
    smoke = read_json(candidate/'S4-smoke/hit-share.json')
    lt_require(smoke['passed'] is True and smoke['op_speedup'] > 1, '微基准或命中验收缺失')
    stats = read_json(stage/'statistics.json')
    receipt = read_json(work/'ab-completion.json')
    plan = read_json(work/'plan.json')
    ab = read_json(stage/'ab-frozen.json')
    trace = stage/'mechanism'
    frozen = read_json(trace/'mechanism-frozen.json')
    lt_require(receipt['candidate'] == cid and receipt['verdict'] == stats['overall'] == '性能通过'
               and receipt['statistics_sha256'] == digest(stage/'statistics.json')
               and receipt['contract_sha256'] == digest(stage/'ab-frozen.json')
               and not stats['invalid_pairs'], '性能结论或配对数据与完成记录不符')
    gates = effective_gates(run, site['gates'], ab)
    lt_require(gates == plan['gates'] and all(stats['gates_used'].get(k) == gates.get(k)
               for k in ('primary','ni','ni_policy','long_input')), '验收条件变化')
    for contract in (ab,frozen):
        lt_require(contract['site_sha256'] == state['site_sha256'] and contract['candidate'] == cid
                   and contract['sglang_source'] == source, '两组实验的冻结配置不一致')
        for path in (candidate/'patch.py',run/'S0/freeze.json'):
            lt_require(contract['files'][str(path)] == digest(path), '补丁或冻结输入已改变')
    lt_require(frozen['sessions'] == [['TRACE_O','O'],['TRACE_Q','Q']]
               and frozen['nsys_window_s'] == summary['window_s'] == plan['trace_window_s'],
               '追踪角色或采样窗口不符')

    def session(folder, arm, files):
        hashes = read_json(folder/'done.json')['files']
        def checked(name):
            path = folder/name
            lt_require(path.name == name and digest(path) == hashes[name], folder.name+' 测量文件已改变')
            return path
        for name in files:
            checked(name)
        launch = read_json(checked('launch.json'))
        enabled = arm == 'Q'
        expected = [[str(candidate),{'CAND_LT_SMALL_DENSE':'1'}]] if enabled else []
        lt_require(launch['cand'] == expected and launch['sglang_source'] == source
                   and launch['candidate_sglang_source'] == (patch['state'] if enabled else None),
                   folder.name+' 启动版本不符')
        counts = [lt_hits(read_json(checked(k))) for k in hashes if k.startswith('hits-LT_SMALL_DENSE-')]
        if enabled:
            hits = sum(x[0] for x in counts)
            calls = sum(x[1] for x in counts)
            lt_require(0 < hits <= calls, folder.name+' 没有实际补丁命中')
            return dict(hits=hits,calls=calls)
        lt_require(not counts, '原版混入补丁命中记录')

    hits = {}
    expected_labels = {f'{arm}{i}' for arm in 'OQ' for i in range(ab['pairs'])}
    lt_require(len(ab['sessions']) == len(expected_labels) > 0
               and {x[0] for x in ab['sessions']} == expected_labels, '性能轮次不完整')
    for label,arm in ab['sessions']:
        lt_require(label[0] == arm and all(stats['sessions'][label+'-'+phase]['n_err'] == 0
                   for phase in ('P1','P2')), label+' 测量异常')
        count = session(stage/label,arm,('P1.json','P2.json'))
        if count:
            hits[label] = count
    kernels = {}
    for label,arm in frozen['sessions']:
        count = session(trace/label,arm,('P1.json',))
        if count:
            hits[label] = count
        kernels[label] = lt_trace(trace/label/'trace.sqlite',signatures)
    result = lt_compare(kernels)
    primary = {key:stats['results'][key]['change_pct'] for key in ('P1:tpot_tokw','P2:e2e_mean')}
    return dict(roles={'TRACE_O':'原版','TRACE_Q':'补丁版'}, window=summary['window_s'],
                graph_replay_hits=hits, kernels_calls_ns=kernels, average=result,
                performance_pct=primary, gates=stats['gates_used'], receipt=receipt,
                trace_sha256={key:summary['arms'][key]['sha256'] for key in kernels},
                source=patch['state']['dirty_sha256'], signature_sha256=digest(mapping))
"""

"""修改：任务只使用随项目提供的公开知识库。"""


def kb_root(driver, run=None):
    # 修改：API 和实验主机固定使用同一目录，不读取环境变量或驱动自带的旧库。
    import json
    from pathlib import Path

    root = Path(driver).resolve().parents[2]/'knowledge/kb'
    network = root/'network'
    if not network.is_dir() or network.resolve() != network:
        raise ValueError('外部知识库缺失或已被重定向')
    if any(p != network for p in root.iterdir()):
        raise ValueError('外部知识库目录只能包含 network')
    # 新增：旧任务可能已缓存私有资料，不能把它们带入开发、复核或登记。
    if run is not None:
        folder = Path(run)/'S3/api-screening'
        summary = json.loads((folder/'summary.json').read_bytes())
        if (summary.get('kb_release') != 'network-only-v1' or summary.get('method_sha256')
                or 'facts' in summary.get('supplemental', {})):
            raise ValueError('旧任务的知识库筛选结果不能复用，请新建任务')
        lookup = json.loads((folder/'kb-lookup.json').read_bytes())
        if (lookup.get('memory_entries') or any(row.get('hits') for row in lookup['rows'])
                or any(json.loads((folder/name).read_bytes())['rows'] for name in ('methods.json','closed.json'))):
            raise ValueError('筛选结果含非公开知识条目，请新建任务')
    return root

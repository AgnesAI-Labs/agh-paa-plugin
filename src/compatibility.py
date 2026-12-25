"""Appended to the current runner and release verifier for read-only S0 checks."""

_release_status = handle  # release.py, not a remotely installed runner
# Historical driver trees are approved for verifying sealed S0 only, never for installation.
_S0_CHECKOUTS = (
    ('04f05ee3b75d584b5540f5877d9c61f45786b3b1', 'ee69f34e18139c9831a4cf0c16437786958e00b9642b6512202878c0527c9180'),
    ('e7f7504bc054f432584f0eb54d95e84194bc95f3', '922d9847a2052eda6d72fa4b80f917aa05f57bc21082fd30c2a8c3ba726b8dbd'),
    ('32b537b317f2ecea651f7da276f706aa6b789033', 'f233244caa96cb8b826d7d9d23e3c5dd2e6d51b5fd0f9e1c8c692c28cb5f3f1a'),
)


def _original_release(req, workspace):
    # The saved digest authenticates both old archive and runner hashes. Rebuild
    # the manifest from those bytes and the original owner/release, not its file list.
    root = _private(workspace / 'releases' / req['release'])
    raw = read_file(root / 'manifest.json', 4 * 1024 * 1024)
    require(digest(raw) == req['manifestHash'], '原工作区的版本清单与已保存摘要不符。')
    manifest = json.loads(raw)
    archive = manifest['engineHash']
    checkout = CHECKOUT
    if archive != req['engineHash']:
        # The authenticated HEAD selects a pin; layout still verifies every byte against it.
        head = manifest['files']['engine/.git/HEAD'][2]
        checkout = next((pin for pin in _S0_CHECKOUTS if digest((pin[0] + '\n').encode()) == head), None)
        require(checkout is not None, '原工作区的引擎版本不受支持。')
    status = _release_status(dict(action='status', owner=req['owner'], release=req['release'],
                                  engineHash=archive, runnerHash=manifest['runnerHash'],
                                  manifestHash=req['manifestHash']), status_checkout=checkout)
    require(status['ready'] and status['manifestHash'] == req['manifestHash'],
            '原工作区的引擎版本、驱动、运行器或解释器未通过完整性校验。')


def _check_runs(value):
    # A custom runs parent may not have been populated before the first upgrade.
    runs = _absolute(value)
    require(runs.resolve() == runs, '原实验输出路径包含符号链接。')
    parent = runs
    while not os.path.lexists(parent):
        parent = parent.parent
    require(parent.is_dir() and os.access(parent, os.W_OK | os.X_OK), '原实验输出目录不可写。')


def _check_environment(req, state, driver):
    site = _document(Path(state['site']))
    blocked = (Path(req['workspace']), Path.home() / '.agh/paa')
    model = _site_external(site['stack']['model']['path'], blocked)
    require(site['remote_root'] == req['workspace'] and site['python'] == req['python']
            and site['gpus'] == state['gpus'] and site['port'] == state['port'] and str(model) == state['model'],
            '参考站点与原 S0 的工作区、解释器或启动参数不一致。')
    require(_site_model_identity(model) == site['stack']['model']['input_identity_sha256'],
            '模型权重、配置、分词器或模板已变化。')
    external = (*blocked, model)
    require(_site_sglang(req, driver.parents[3], external) == site['sglang'], 'SGLang 源码与原 S0 不一致。')
    # Read executable identities and package metadata only. Do not invoke the
    # inference environment, the old driver, a grader or a GPU probe.
    _site_nsys(site, external)
    require(_site_executables(site) == site['executables_sha256'], '推理解释器或 Nsight Systems 已变化。')
    versions = _site_python(req, external)
    recorded = site['stack']['versions']
    require(all(recorded.get(key) == versions.get(key) for key in versions.keys() | {'flashinfer', 'sglang_kernel'}),
            '推理环境依赖版本与原 S0 不一致。')


def handle(req):
    try:
        require(req['action'] == 'verify' and re.fullmatch('[a-f0-9]{64}', req['release'])
                and re.fullmatch('[a-f0-9]{32}', req['owner']), '无效的封存校验请求。')
        workspace = _private(Path.home() / '.agh/paa' / req['owner'])
        require(str(workspace) == req['workspace'], '封存记录不属于当前工作区。')
        if req['release'] != req['activeRelease']:
            _original_release(req, workspace)
        _check_runs(req['runs'])
        # verify addresses the saved job directly, even if a later job is now latest.
        state = _l3_dispatch(req)
        require(state['site'] == req['site'] and state['reference'] == req['reference'], 'S0 站点或参考路径已变化。')
        driver = Path(req['driver'])
        _s0_scripts(Path(state['reference']), driver)
        _check_environment(req, state, driver)
        return {key: state[key] for key in ('status', 'id', 'seal', 'binding', 'site', 'reference')}
    except (ReleaseError, _Problem):
        raise
    except (ValueError, OSError, KeyError, TypeError, IndexError, AttributeError, RuntimeError,
            OverflowError, subprocess.SubprocessError) as error:
        if type(error) is ValueError and str(error).startswith('S0 '):
            raise
        raise _Problem('无法核实原版本、S0 证据或运行环境，请检查文件与权限。') from None

// 隔离网络响应，在真实 Edge 中验证前端异步竞争；不调用实验写接口。
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({headless:true, channel:'msedge'});
  try {
    const page = await browser.newPage();
    const errors=[];
    page.on('pageerror', e=>errors.push(e.message));
    await page.addInitScript(() => {
      window.EventSource = class {static CLOSED=2; constructor(url){this.url=url;} close(){}};
    });
    await page.route('**/v1/**', route=>route.fulfill({json:{runs:[]}}));
    await page.goto('http://127.0.0.1:8000/console/?view=progress-fixed');
    await page.waitForFunction(()=>typeof renderRun==='function');
    const result=await page.evaluate(async()=>{
      const make=(id,status='running')=>({run_id:id,model:'Qwen',managed:true,status,next_stage:'S0',completed_stages:[],required_action:null});
      const a=make('A');state.id='A';state.runs=[a];renderRun(a);
      renderRun({...a,completed_stages:['S0']});
      const cacheUpdated=state.runs[0].completed_stages.length===1;
      const originalFetch=window.fetch;
      const response=value=>({ok:true,json:async()=>value});
      let release;
      window.fetch=async url=>url===api ? new Promise(resolve=>release=resolve) : response({evidence:{}});
      const pending=refresh();
      watch('A');
      state.stream.onmessage({data:JSON.stringify({...a,completed_stages:['S0','S1']})});
      release(response({runs:[make('A','pending')]}));
      await pending;
      const newerProgressKept=state.run.status==='running' && state.run.completed_stages.length===2;
      const pendingRequests=[];
      window.fetch=async url=>url===api ? new Promise(resolve=>pendingRequests.push(resolve)) : response({evidence:{}});
      const older=refresh();const newer=refresh();
      pendingRequests[1](response({runs:[{...a,completed_stages:['S0','S1','S2']}]}));
      await newer;
      pendingRequests[0](response({runs:[make('A','pending')]}));
      await older;
      const olderListIgnored=state.run.completed_stages.length===3;
      const b={...make('B','needs_human'),required_action:'accept_baseline'};
      state.runs=[{...a,status:'needs_human',required_action:'accept_baseline'},b];
      state.run=state.runs[0];state.id='A';
      state.report={evidence:{baseline_performance:{aa_sha256:'abc'}}};
      renderReview();
      const form=$('review-form');const button=form.querySelector('button');
      form.querySelector('[value="continue"]').checked=true;
      $('criteria').value='A decision';
      let releasePost;
      window.fetch=async (url,options)=>options?.method==='POST' ? new Promise(resolve=>releasePost=resolve) : response({evidence:{}});
      form.dispatchEvent(new SubmitEvent('submit',{bubbles:true,cancelable:true,submitter:button}));
      selectRun('B');
      $('criteria').value='B decision must survive';
      releasePost(response({}));
      for(let i=0;i<10&&button.disabled;i++) await new Promise(resolve=>setTimeout(resolve,0));
      const otherFormKept=$('criteria').value==='B decision must survive';
      const taggedNotice=document.body.textContent.includes('任务 A 的验收决定已提交');
      window.fetch=originalFetch;
      return {cacheUpdated,newerProgressKept,olderListIgnored,otherFormKept,taggedNotice};
    });
    for(const [key,value] of Object.entries(result)) assert.equal(value,true,key);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({checks:result,pageErrors:errors},null,2));
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});

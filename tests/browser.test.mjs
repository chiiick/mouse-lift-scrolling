/* End-to-end UI checks. npm install --no-save playwright, then npx playwright install chromium.
 * Optional CHROMIUM_EXECUTABLE and PLAYWRIGHT_MODULE select a preinstalled browser/runtime.
 * This launches its own server + browser, stores QA data in a temporary folder, and never
 * mixes automated input with user experiment data. */
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=dirname(dirname(fileURLToPath(import.meta.url)));
const temp=await mkdtemp(join(tmpdir(),'mouselift-e2e-'));
const screenshots=process.env.QA_OUTPUT||join(temp,'screenshots');await mkdir(screenshots,{recursive:true});
const port=18765;const url=`http://127.0.0.1:${port}`;
const server=spawn(process.env.PYTHON||'python',['-u','app.py','--no-browser','--port',String(port),'--data-dir',join(temp,'data')],{cwd:root,stdio:['ignore','pipe','pipe']});
let serverLog='';server.stdout.on('data',d=>serverLog+=d);server.stderr.on('data',d=>serverLog+=d);
let browser;const errors=[],checks=[];
try{
 for(let i=0;i<100;i++){try{if((await fetch(url+'/api/state')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 const args=['--no-sandbox','--disable-dev-shm-usage','--disable-gpu','--no-zygote','--single-process','--disable-features=IsolateOrigins,site-per-process'];
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args});
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 const page=await context.newPage();page.on('pageerror',err=>errors.push(err.message));
 await page.goto(url);await page.locator('#serverStatus').getByText('로컬 서버 연결됨').waitFor();await page.evaluate(()=>document.fonts.ready);
 await page.screenshot({path:join(screenshots,'dashboard.png'),fullPage:true});
 const check=(label)=>{checks.push(label);console.log('PASS',label);};
 // UI contract only; mock radio results explicitly, without claiming a physical BLE test.
 await page.locator('[data-tab="device"]').click();
 await page.route('**/api/ble/scan',route=>route.fulfill({json:{ok:true,devices:[{address:'AA:TEST',name:'MouseLift-S3',rssi:-50}]}}));
 let bleAddress;
 await page.route('**/api/ble/connect',route=>{bleAddress=route.request().postDataJSON().address;return route.fulfill({json:{ok:true}});});
 await page.locator('#scanBle').click();await page.locator('#bleDevice option[value="AA:TEST"]').waitFor({state:'attached'});
 await page.locator('#connectBle').click();await page.waitForTimeout(100);assert.equal(bleAddress,'AA:TEST');
 await page.unroute('**/api/ble/scan');await page.unroute('**/api/ble/connect');
 await page.screenshot({path:join(screenshots,'sensor_ble_panel.png'),fullPage:true});
 await page.locator('[data-tab="setup"]').click();check('BLE panel searches and submits selected device (mocked radio responses)');
 const config=async(doc,method,profile='SEARCH_CLICK')=>{
  await page.locator(`[data-doc="${doc}"]`).click();await page.locator('#sessionMode').selectOption('single');await page.locator('#singleCondition').selectOption(method);await page.locator('#profile').selectOption(profile);await page.locator('#windowMode').check();
 };
 async function begin(){await page.locator('#launch').click();await page.locator('#ready').waitFor({timeout:45000});const before=await page.locator('#documentViewport').evaluate(el=>el.scrollTop);await page.locator('#ready').click();await page.mouse.move(500,500);await page.mouse.wheel(0,120);assert.equal(await page.locator('#documentViewport').evaluate(el=>el.scrollTop),before);await page.locator('#overlay').waitFor({state:'hidden',timeout:10000});return before;}
 async function getTop(){return page.locator('#documentViewport').evaluate(el=>el.scrollTop);}
 async function finishByScrolling(){
  const distance=await page.locator('.selected-target').evaluate(el=>{const vp=document.getElementById('documentViewport');return el.getBoundingClientRect().top-vp.getBoundingClientRect().top-vp.clientHeight/2;});
  await page.mouse.move(600,500);await page.mouse.wheel(0,distance);await page.waitForTimeout(100);await page.locator('.selected-target').click();await page.locator('#nextTrial').waitFor();
 }
 async function back(){await page.locator('#leaveResult').click();await page.locator('#experiment').waitFor({state:'hidden'});}
 for(const doc of ['code','paper','chat','pdf']){
  await config(doc,'WHEEL');const start=await begin();assert.equal(start,0);await page.mouse.wheel(0,120);await page.waitForTimeout(60);assert.equal(await getTop(),120);
  if(doc==='pdf'){assert.equal(await page.locator('.pdf-page canvas').count(),30);const dimensions=await page.locator('.pdf-page canvas').first().evaluate(c=>[c.width,c.height]);assert.ok(dimensions[0]>500);}
  await finishByScrolling();await page.screenshot({path:join(screenshots,doc+'_result.png')});await back();check(doc+' document: countdown blocks input, 1x wheel, target click and durable result');
 }
 await config('code','BUTTON');await begin();
 let old=await getTop();await page.mouse.wheel(0,120);await page.waitForTimeout(70);assert.equal(await getTop()-old,120);
 old=await getTop();await page.mouse.down({button:'right'});await page.mouse.wheel(0,120);await page.waitForTimeout(70);assert.equal(await getTop()-old,480);await page.mouse.up({button:'right'});
 old=await getTop();await page.mouse.wheel(0,120);await page.waitForTimeout(70);assert.equal(await getTop()-old,120);await finishByScrolling();await back();check('right-button clutch applies exactly 4x and release immediately restores 1x');
 await config('paper','SCROLLBAR');await begin();
 const thumb=await page.locator('#scrollThumb').boundingBox(),track=await page.locator('#scrollTrack').boundingBox();
 await page.mouse.move(thumb.x+thumb.width/2,thumb.y+4);await page.mouse.down();await page.mouse.move(thumb.x+thumb.width/2,track.y+track.height-2,{steps:15});await page.mouse.up();
 const extent=await page.locator('#documentViewport').evaluate(v=>[v.scrollTop,v.scrollHeight-v.clientHeight]);assert.ok(Math.abs(extent[0]-extent[1])<1);
 await page.mouse.move(thumb.x+thumb.width/2,track.y+track.height-5);await page.mouse.down();await page.mouse.move(thumb.x+thumb.width/2,track.y,{steps:15});await page.mouse.up();assert.ok(await getTop()<1);
 await page.mouse.move(600,500);await page.mouse.wheel(0,120);await page.waitForTimeout(70);assert.equal(await getTop(),120);await finishByScrolling();await back();check('scrollbar minimum thumb reaches both endpoints and permits 1x fine wheel');
 // Fullscreen path (separate from explicit window-mode demonstration).
 await config('code','WHEEL','CONTROLLED_CLICK');await page.locator('#windowMode').uncheck();await page.locator('#launch').click();await page.locator('#ready').waitFor();
 assert.equal(await page.evaluate(()=>document.fullscreenElement?.id),'experiment');await page.locator('#ready').click();await page.locator('#overlay').waitFor({state:'hidden',timeout:10000});await page.screenshot({path:join(screenshots,'fullscreen_trial.png')});
 const targetInfo=await page.locator('.selected-target').evaluate(el=>{const v=document.getElementById('documentViewport');return {distance:(el.getBoundingClientRect().top+el.getBoundingClientRect().bottom)/2-v.getBoundingClientRect().top-v.clientHeight/2,h:v.clientHeight};});assert.ok(Math.abs(targetInfo.distance-12*targetInfo.h)<1);
 await page.evaluate(()=>document.exitFullscreen());await page.locator('#nextTrial').waitFor();assert.ok((await page.locator('#dialog').innerText()).includes('중단'));await back();check('actual fullscreen, exact 12H placement and fullscreen-exit interruption');
 await config('paper','WHEEL','CONTROLLED_CLICK');await begin();await page.setViewportSize({width:1400,height:960});await page.locator('#nextTrial').waitFor();assert.ok((await page.locator('#dialog').innerText()).includes('중단'));await back();check('viewport resize interrupts window-mode measurement');
 // Recover a running attempt after a refresh, preserving the abandoned attempt.
 await config('chat','WHEEL','CONTROLLED_CLICK');await begin();await page.mouse.wheel(0,200);await page.reload();await page.locator('#resume').waitFor();await page.waitForTimeout(5200);await page.locator('#resume').click();await page.locator('#ready').waitFor();await page.locator('#abortTrial').click();check('browser reload restores session and retains interrupted attempt');
 // Sensor simulation uses the same target engine; disconnect/stale is verified separately by API tests.
 await page.locator('[data-tab="device"]').click();await page.waitForTimeout(1600);await page.locator('#calibrate').click();await page.waitForTimeout(150);
 await page.locator('[data-tab="setup"]').click();await config('code','LIFT_CONTINUOUS');await page.locator('#simulation').check();await begin();await page.keyboard.down('l');await page.waitForTimeout(250);assert.equal(await page.locator('#expGain').textContent(),'4.0×');await page.keyboard.up('l');await page.waitForTimeout(200);assert.equal(await page.locator('#expGain').textContent(),'1.0×');await finishByScrolling();await back();check('calibrated sensor simulation switches gain through the same trial engine');
 await config('paper','LIFT_DISCRETE');await begin();await page.route('**/api/demo',route=>route.abort());await page.locator('#nextTrial').waitFor({timeout:5000});assert.ok((await page.locator('#dialog').innerText()).includes('센서'));await back();await page.unroute('**/api/demo');check('missing sensor stream interrupts a Lift attempt instead of silently continuing');
 await config('paper','WHEEL','ALIGN');await page.locator('#simulation').uncheck();await begin();await page.keyboard.press('Space');await page.locator('#overlay').waitFor({state:'hidden'});
 const alignDelta=await page.locator('.selected-target').evaluate(el=>{const v=document.getElementById('documentViewport'),r=el.getBoundingClientRect();return (r.top+r.bottom)/2-v.getBoundingClientRect().top-v.clientHeight/2;});await page.mouse.move(600,500);await page.mouse.wheel(0,alignDelta);await page.waitForTimeout(80);await page.keyboard.press('Space');await page.locator('#nextTrial').waitFor();await back();check('ALIGN rejects an early confirmation and accepts a centered target with Space');
 // The default three-condition workflow includes the actual block questionnaires.
 await config('chat','WHEEL');await page.locator('#sessionMode').selectOption('compare');await begin();
 for(let i=0;i<3;i++){
  await finishByScrolling();await page.locator('#nextTrial').click();await page.locator('#qControl').selectOption('5');await page.locator('#qComfort').selectOption('4');await page.locator('#qFatigue').selectOption('2');if(await page.locator('#qSwitch').count())await page.locator('#qSwitch').selectOption('3');await page.locator('#qSave').click();
  if(i<2){await page.locator('#ready').waitFor();await page.locator('#ready').click();await page.locator('#overlay').waitFor({state:'hidden',timeout:10000});}
 }
 await page.locator('#viewResults').click();check('default three-method session completes all tasks and saves block questionnaires');
 await page.locator('[data-tab="results"]').click();await page.locator('#trialTable tbody tr').first().waitFor();await page.screenshot({path:join(screenshots,'results_dashboard.png'),fullPage:true});
 assert.equal(errors.length,0,'Browser errors: '+errors.join('\n'));
 const sessions=(await (await fetch(url+'/api/sessions')).json()).sessions;assert.ok(sessions.some(s=>s.trials.some(t=>t.status==='success')));assert.ok(sessions.some(s=>s.trials.some(t=>['browser_restart','tab_hidden'].includes(t.reason))));
 for(const s of sessions){if(s.trials.length){const bytes=await (await fetch(url+`/api/session/${s.session_id}/export.zip`)).arrayBuffer();assert.ok(bytes.byteLength>100);}}
 check('result table, trace and raw ZIP export contain saved attempts; no JavaScript errors');
 // Validate actual HTML layout, including high-resolution screen typography.
 const geometryPage=await context.newPage();await geometryPage.goto(url);
 for(const viewport of [{width:1280,height:800},{width:1440,height:1080},{width:2560,height:1800}]){
  await geometryPage.setViewportSize(viewport);
  const layouts=await geometryPage.evaluate(async()=>{
   const {renderDocument}=await import('/static/js/renderers.mjs');const {chooseTarget}=await import('/static/js/protocol.mjs');
   document.getElementById('experiment').hidden=false;document.body.classList.add('in-experiment');const vp=document.getElementById('documentViewport');const results=[];
   for(const documentType of ['code','paper','chat'])for(const variant of ['A','B','C']){
    const els=await renderDocument({document:documentType,variant});const H=vp.clientHeight;const max=vp.scrollHeight-H;vp.scrollTop=0;
    for(const size of [40,120]){for(const el of els)el.style.height=size+'px';const base=vp.getBoundingClientRect().top;const candidates=els.map(el=>{const r=el.getBoundingClientRect();return {top:r.top-base,bottom:r.bottom-base,center:(r.top+r.bottom)/2-base};});
     for(const distance_h of [2,12])for(const direction of [-1,1]){const picked=chooseTarget(candidates,{profile:'CONTROLLED_CLICK',distance_h,direction,seed:42},H,max);if(Math.abs(picked.target.center-(picked.start+H/2)-direction*distance_h*H)>1)throw Error('Distance mismatch');}
    }results.push({documentType,variant,height:vp.scrollHeight,H});
   }return results;
  });assert.equal(layouts.length,9);
 }
 await geometryPage.close();check('all HTML variants support all controlled cells at 800 / 1080 / 1800 pixel screen heights');
 await writeFile(join(screenshots,'browser_report.json'),JSON.stringify({checks,errors,sessions:sessions.length,temp,automatedData:true},null,2));
 console.log(JSON.stringify({checks:checks.length,errors,screenshots,qaData:temp}));
}catch(err){console.error(err);console.error(serverLog.slice(-1500));process.exitCode=1;}
finally{if(browser)await browser.close();server.kill();}

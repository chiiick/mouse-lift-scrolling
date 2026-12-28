import {$,api,notify,conditions} from './common.mjs';
import {makeTasks} from './protocol.mjs';
import {Experiment} from './experiment.mjs';
import {Results} from './results.mjs';

let documentType='code',state=null,demoMm=13,replay=[],replayIndex=0;const sensorHistory=[];
const results=new Results();
const experiment=new Experiment((viewResults,sid,recoverSensor)=>{if(sid){$('resume').hidden=false;$('resumeDevice').hidden=false;}if(recoverSensor)tab('device');if(viewResults){tab('results');results.refresh(sid);}refreshState();});
function tab(id){for(const el of document.querySelectorAll('.tab-panel'))el.hidden=el.id!==id;for(const b of document.querySelectorAll('.nav'))b.classList.toggle('active',b.dataset.tab===id);if(id==='results')results.refresh();}
document.querySelectorAll('.nav').forEach(b=>b.onclick=()=>tab(b.dataset.tab));
const previews={code:['navigation_pipeline.py','연결 재시도 종료 조건'],paper:['navigation_study.html','연습 시행 제외'],pdf:['field_manual.pdf · 30 pages','오류 상태 복구 순서'],chat:['project_conversation · 36 turns','최종 데이터 분할 기준']};
for(const b of document.querySelectorAll('[data-doc]'))b.onclick=()=>{documentType=b.dataset.doc;document.querySelectorAll('[data-doc]').forEach(x=>x.classList.toggle('selected',x===b));[$('previewFile').textContent,$('previewTarget').textContent]=previews[documentType];};
function updateOptions(){const mode=$('sessionMode').value;$('methodLabel').hidden=mode!=='single';if(mode==='pilot'){$('profile').value='CONTROLLED_CLICK';$('windowMode').checked=false;$('simulation').checked=false;}$('profile').disabled=mode==='pilot';$('windowMode').disabled=mode==='pilot';$('simulation').disabled=mode==='pilot';$('launchNote').textContent=mode==='pilot'?'연습 6회 + 본 시행 24회 · 방법별로 나누어 진행합니다.':'전체화면에서 과제 안내부터 시작합니다.';}
$('sessionMode').onchange=updateOptions;
function getConfig(){
 const participant=$('participant').value.trim();if(!/^[A-Za-z0-9_-]{1,40}$/.test(participant))throw Error('참가자 ID는 영문/숫자/_/- 1–40자로 입력하세요.');
 const seed=Number($('seed').value),linePx=Number($('linePx').value),timeout=Number($('timeout').value);
 if(!Number.isInteger(seed)||seed<1||seed>2147483647||linePx<8||linePx>80||timeout<15||timeout>600)throw Error('seed 또는 고급 설정의 범위를 확인하세요.');
 return {participant,document:documentType,mode:$('sessionMode').value,profile:$('profile').value,seed,linePx,timeout,singleCondition:$('singleCondition').value,includeLift:$('includeLift').checked,simulation:$('simulation').checked,simulationInput:replay.length?'csv_replay_30hz':'keyboard_L',windowMode:$('windowMode').checked,mouseNote:$('mouseNote').value,fastGain:4,maxGain:4,scrollbarWheelAllowed:true,scrollbarType:'custom_page_track',smoothScroll:false,contentVersion:'original-content-1',schemaVersion:2,userAgent:navigator.userAgent,language:navigator.language,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,devicePixelRatio:window.devicePixelRatio,screen:{width:screen.width,height:screen.height},createdClient:new Date().toISOString(),sensorSnapshot:state?.sensor??null};
}
$('launch').onclick=()=>{try{const config=getConfig(),tasks=makeTasks(config);if(tasks.some(t=>t.condition.startsWith('LIFT'))){if(!experiment.sensor?.fresh)throw Error('센서 수신이 끊겼습니다. 센서 · 장치 탭에서 거리 값이 계속 갱신되는지 확인하세요.');if(!experiment.sensor?.configured)throw Error('영점 보정값이 없습니다. BLE 재연결 시 영점이 초기화됩니다. 마우스를 책상에 내려놓고 1초 이상 기다린 뒤 영점 보정을 다시 해주세요.');if(!config.simulation&&!['serial','ble'].includes(experiment.sensor.source))throw Error('실제 Lift 측정에는 USB 또는 BLE 센서가 필요합니다. 발표에서는 시뮬레이션 허용을 선택하세요.');if(config.simulation&&['serial','ble'].includes(experiment.sensor.source))throw Error('시뮬레이션에서는 모의 입력으로 전환하세요.');}experiment.launch(config,tasks);}catch(err){notify(err.message);}};
const last=localStorage.getItem('ml2_last_session');if(last){$('resume').hidden=false;$('resumeDevice').hidden=false;}
$('resume').onclick=async()=>{try{await refreshState();const sid=localStorage.getItem('ml2_last_session');const s=(await api('session/'+sid)).session;await experiment.launch(s.config,s.tasks,s);}catch(err){notify(err.message);}};
$('resumeDevice').onclick=()=>$('resume').onclick();
async function resumeSession(sid){
 if(!sid)return;
 try{await refreshState();const s=(await api('session/'+sid)).session;await experiment.launch(s.config,s.tasks,s);}catch(err){notify(err.message);}
}
async function refreshResume(){
 const button=$('refreshResume');button.disabled=true;
 try{
  const sessions=(await api('sessions')).sessions;
  const selected=$('resumeSession').value;
  const options=sessions.map(s=>{
   const option=document.createElement('option');option.value=s.session_id;
   const time=new Date(s.created_at).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'});
   option.textContent=`${time} · ${s.config.participant} · ${s.config.document} · ${s.cursor}/${s.tasks.length} 완료 · ${s.session_id.slice(0,8)}`;
   return option;
  });
  $('resumeSession').replaceChildren(...options);
  if(sessions.some(s=>s.session_id===selected))$('resumeSession').value=selected;
  $('resumeSelected').disabled=!sessions.length;
  $('resumeInfo').textContent=sessions.length?'날짜·참가자·진행 횟수로 세션을 선택하세요. 완료한 결과는 유지됩니다.':'저장된 세션이 없습니다.';
 }catch(err){$('resumeInfo').textContent=err.message;}finally{button.disabled=false;}
}
$('refreshResume').onclick=refreshResume;
$('resumeSelected').onclick=()=>resumeSession($('resumeSession').value);
refreshResume();

async function refreshState(){try{state=await api('state');$('serverStatus').textContent='로컬 서버 연결됨';$('nativeState').textContent=state.wheel.enabled?'활성화':'비활성화';$('nativeToggle').textContent=state.wheel.enabled?'PC 휠 적용 끄기':'PC 휠 적용 켜기';$('nativeToggle').disabled=!state.wheel.supported;const b=state.ble;const labels={disconnected:'연결 안 됨',connecting:'연결 중',connected:'연결됨',reconnecting:'재연결 중 · 영점 재보정 필요'};$('bleStatus').textContent=b.driver_installed?`${labels[b.status]??b.status} · ${b.lines_received}개 수신${b.error?' · '+b.error:''}`:'install_ble.bat 실행 후 서버를 재시작하세요.';const s=state.sensor;if(experiment.root.hidden)experiment.setSensor({...s});$('sensorError').textContent=s.error||state.serial.error||'';$('calibrationInfo').textContent=s.configured?`영점 ${s.rest_mm.toFixed(2)} mm · ${s.fresh?'정상 수신':'수신 대기'} · 설정은 세션에 함께 저장됩니다.`:'마우스를 내려놓고 1초 이상 기다린 뒤 보정합니다.';return state;}catch(err){$('serverStatus').textContent='서버 연결 끊김';}}
const stream=new EventSource('/api/stream');stream.onmessage=ev=>{const s=JSON.parse(ev.data);experiment.setSensor(s);$('sensorSource').textContent=s.source==='serial'?'USB SERIAL':s.source==='ble'?'BLUETOOTH LE':replay.length?'SIMULATION · REPLAY':'SIMULATION';$('rawDistance').textContent=s.raw_mm==null?'—':s.raw_mm.toFixed(1)+' mm';$('relativeHeight').textContent=s.height_mm.toFixed(1)+' mm';$('sensorGain').textContent=s.gain.toFixed(2)+'×';if(s.sample_seq!==sensorHistory.at(-1)?.seq){sensorHistory.push({seq:s.sample_seq,height:s.height_mm,gain:s.gain});if(sensorHistory.length>400)sensorHistory.shift();}};
stream.onerror=()=>{$('serverStatus').textContent='상태 스트림 재연결 중';};
setInterval(async()=>{if(experiment.sensor?.source!=='demo')return;let mm=demoMm;if(replay.length){mm=replay[replayIndex++%replay.length];}else if(experiment.task?.simulation&&!experiment.root.hidden){mm=experiment.demoHeight;}
 try{await api('demo',{distance_mm:mm});}catch(err){}},33);
$('demoRange').oninput=()=>{demoMm=Number($('demoRange').value);$('demoValue').textContent=demoMm.toFixed(1);};
async function ports(){try{const list=(await api('ports')).ports;$('port').innerHTML=list.map(p=>{const o=document.createElement('option');o.value=p.port;o.textContent=p.port+' · '+p.label;return o.outerHTML;}).join('')||'<option value="">감지된 포트 없음</option>';}catch(err){$('port').innerHTML='<option value="">pyserial 설치 후 사용</option>';notify('USB 센서 연결은 install_sensor.bat 실행 후 사용할 수 있습니다.');}}
$('refreshPorts').onclick=ports;
$('connect').onclick=async()=>{try{await api('connect',{port:$('port').value});await refreshState();notify('시리얼 연결됨 · 책상 위 영점을 보정하세요.');}catch(err){notify(err.message);}};
$('disconnect').onclick=async()=>{try{await api('disconnect',{});await refreshState();notify('모의 입력으로 전환했습니다. 영점을 다시 보정하세요.');}catch(err){notify(err.message);}};
$('calibrate').onclick=async()=>{try{const r=await api('calibrate',{});await refreshState();experiment.demoHeight=r.rest_mm;notify(`영점 보정 완료 · ${r.rest_mm.toFixed(2)} mm · 표준편차 ${r.sigma_mm.toFixed(2)} mm`);}catch(err){notify(err.message);}};
$('applySensor').onclick=async()=>{try{await api('settings',{mapping:$('mapping').value,fast_gain:4,max_gain:4,lift_on_mm:Number($('liftOn').value),lift_off_mm:Number($('liftOff').value),full_gain_mm:Number($('fullHeight').value),stale_ms:Number($('staleMs').value),max_distance_mm:Number($('maxDistance').value)});await refreshState();notify('설정을 적용했습니다.');}catch(err){notify(err.message);}};
$('nativeToggle').onclick=async()=>{try{await api('wheel',{enabled:!state.wheel.enabled});await refreshState();}catch(err){notify(err.message);}};
$('replayFile').onchange=async ev=>{const f=ev.target.files[0];if(!f)return;try{if(experiment.sensor?.source!=='demo')throw Error('먼저 시뮬레이션으로 전환하세요.');const lines=(await f.text()).trim().split(/\r?\n/);const head=lines[0].split(',').map(x=>x.trim());const col=head.indexOf('distance_mm');replay=(col>=0?lines.slice(1):lines).map(x=>Number(x.split(',')[col>=0?col:0])).filter(x=>Number.isFinite(x)&&x>0&&x<=500);if(!replay.length)throw Error('유효한 거리값이 없습니다.');replayIndex=0;notify('거리 기록을 약 30Hz로 반복 재생합니다. 모의 입력으로만 기록됩니다.');}catch(err){notify(err.message);}};
$('stopReplay').onclick=()=>{replay=[];notify('재생을 정지했습니다.');};
setInterval(()=>{const c=$('sensorChart'),ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);ctx.strokeStyle='#dde9e4';ctx.lineWidth=1;for(let i=1;i<4;i++){ctx.beginPath();ctx.moveTo(0,i*c.height/4);ctx.lineTo(c.width,i*c.height/4);ctx.stroke();}ctx.strokeStyle='#168473';ctx.lineWidth=2;ctx.beginPath();sensorHistory.forEach((p,i)=>{const x=i/400*c.width,y=c.height-12-Math.min(60,p.height)/60*(c.height-25);i?ctx.lineTo(x,y):ctx.moveTo(x,y);});ctx.stroke();},150);
setInterval(refreshState,2000);refreshState();updateOptions();

$('scanBle').onclick=async()=>{const button=$('scanBle');button.disabled=true;$('bleStatus').textContent='5초 동안 검색 중…';try{const list=(await api('ble/scan',{})).devices;const options=list.map(d=>{const o=document.createElement('option');o.value=d.address;o.textContent=d.name+' · '+d.address+' · '+d.rssi+' dBm';return o;});$('bleDevice').replaceChildren(...options);if(!options.length)notify('MouseLift-S3를 찾지 못했습니다. 펌웨어·보드 전원·안테나·PC Bluetooth를 확인하세요.');}catch(err){notify(err.message);}finally{button.disabled=false;await refreshState();}};
$('connectBle').onclick=async()=>{try{await api('ble/connect',{address:$('bleDevice').value});await refreshState();notify('BLE 연결을 시작했습니다. 거리 수신 후 책상 위 영점을 보정하세요.');}catch(err){notify(err.message);}};

import {$,api,conditions,escapeHTML as e,frame,sleep,normalizeDelta,scrollbarGeometry,gainFor} from './common.mjs';
import {renderDocument} from './renderers.mjs';
import {chooseTarget} from './protocol.mjs';
import {Recorder} from './recorder.mjs';
import {WrongScrollTracker} from './wrong_scroll.mjs';

export class Experiment{
 constructor(onExit){
  this.onExit=onExit;this.phase='idle';this.right=false;this.sensor=null;this.sensorAt=0;this.demoHeight=13;this.owner=crypto.randomUUID();this.lastRendered='';this.gain=1;
  this.vp=$('documentViewport');this.host=$('documentContent');this.root=$('experiment');this.track=$('scrollTrack');this.thumb=$('scrollThumb');
  this.root.addEventListener('contextmenu',ev=>ev.preventDefault());
  this.root.addEventListener('wheel',ev=>this.wheel(ev),{passive:false});
  this.root.addEventListener('pointerdown',ev=>this.down(ev));
  window.addEventListener('pointerup',ev=>this.up(ev));window.addEventListener('pointercancel',()=>this.cancelInput('pointer_cancel'));
  this.root.addEventListener('pointermove',ev=>this.move(ev));
  this.thumb.addEventListener('lostpointercapture',()=>{if(this.drag)this.endDrag('capture_lost');});
  this.host.addEventListener('click',ev=>this.click(ev));
  this.vp.addEventListener('scroll',()=>{if(this.phase==='running'&&Math.abs(this.vp.scrollTop-this.lastTop)>.1)this.observeScroll(this.lastTop,this.vp.scrollTop,'scroll_event');this.updateThumb();});
  window.addEventListener('keydown',ev=>this.key(ev,true));window.addEventListener('keyup',ev=>this.key(ev,false));
  window.addEventListener('blur',()=>{this.cancelInput('blur');this.interrupt('window_blur');});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)this.interrupt('tab_hidden');});
  document.addEventListener('fullscreenchange',()=>{if(!this.root.hidden&&!this.windowMode&&document.fullscreenElement!==this.root)this.interrupt('fullscreen_exit');});
  window.addEventListener('resize',()=>{if(['running','countdown'].includes(this.phase))this.interrupt('viewport_resize');});
  $('abortTrial').onclick=()=>this.stopSession();
  setInterval(()=>this.watch(),50);
 }
 setSensor(s){s.client_received=performance.now();this.sensor=s;this.sensorAt=s.client_received;
  if(this.phase==='running'&&this.task.condition.startsWith('LIFT')){
   if(s.sample_seq!==this.lastSample){this.lastSample=s.sample_seq;this.rec.emit('sensor',{sample_seq:s.sample_seq,source:s.source,server_received_at:s.received_at,distance_mm:s.raw_mm,filtered_mm:s.filtered_mm,relative_lift_mm:s.height_mm,sample_age_ms:s.age_ms,valid:s.valid,calibrated:s.configured,gain:gainFor(this.task.condition,this.right,s)});}
   this.setGain(gainFor(this.task.condition,this.right,s));
  }
 }
 show(html,countdown=false){$('overlay').hidden=false;$('dialog').classList.toggle('countdown-dialog',countdown);$('dialog').innerHTML=html;}
 async fullscreen(){if(this.windowMode)return;await this.root.requestFullscreen();await frame();}
 async launch(config,tasks,existing=null){
  this.config=config;this.windowMode=config.windowMode;this.phase='loading';this.root.hidden=false;document.body.classList.add('in-experiment');
  this.show('<p class="eyebrow">PREPARING THE SESSION</p><h2>실험을 준비하고 있습니다.</h2><p>문서와 입력 환경을 확인합니다.</p>');
  try{await this.fullscreen();}catch(err){
   this.phase='fullscreen_failed';this.show('<h2>전체화면 진입이 필요합니다.</h2><p>아래 버튼을 눌러 다시 시도하세요.</p><button id="retryFullscreen" class="primary">전체화면으로 계속</button><button id="closeFullscreen" class="secondary">돌아가기</button>');
   $('retryFullscreen').onclick=()=>this.launch(config,tasks,existing);$('closeFullscreen').onclick=()=>this.leave();return;
  }
  try{
   this.session=existing??(await api('session',{config,tasks})).session;this.sid=this.session.session_id;localStorage.setItem('ml2_last_session',this.sid);
   await api('lease',{session_id:this.sid,owner:this.owner});this.leased=true;
   this.rec=new Recorder(this.sid,status=>$('saveIndicator').textContent=status);
   await this.rec.flush();
   const pending=JSON.parse(localStorage.getItem('ml2_finish_'+this.sid)||'null');
   if(pending){this.session=(await api(`session/${this.sid}/finish`,pending)).session;localStorage.removeItem('ml2_finish_'+this.sid);}
   if(this.session.active_attempt){const a=this.session.active_attempt;this.session=(await api(`session/${this.sid}/finish`,{result:{attempt_id:a.attempt_id,status:'interrupted',reason:'browser_restart',duration_ms:null},advance:false})).session;}
   this.heartbeat=setInterval(async()=>{try{await api('lease',{session_id:this.sid,owner:this.owner});}catch(err){this.interrupt('server_connection_lost');}},1500);
   const previous=this.session.tasks[this.session.cursor-1],next=this.session.tasks[this.session.cursor];
   if(previous&&!previous.practice&&(!next||previous.block!==next.block)&&!this.session.questionnaires.some(q=>q.block===previous.block)){
    this.task=previous;this.questionnaire();
   }else await this.prepare();
  }catch(err){this.phase='error';this.show(`<h2>준비를 완료하지 못했습니다.</h2><p>${e(err.message)}</p><button class="secondary" id="setupBack">설정으로 돌아가기</button>`);$('setupBack').onclick=()=>this.leave();}
 }
 async prepare(){
  this.phase='loading';this.right=false;this.gain=1;this.drag=null;this.pointer=null;
  if(this.session.cursor>=this.session.tasks.length)return this.sessionComplete();
  this.task=this.session.tasks[this.session.cursor];const t=this.task;
  if(t.condition.startsWith('LIFT')){
   const s=this.sensor;
   if(!s?.configured||!s.fresh||performance.now()-s.client_received>s.settings.stale_ms)return this.sensorRecovery();
   if(!t.simulation&&!['serial','ble'].includes(s.source))throw Error('실센서 조건에는 USB 또는 BLE 입력이 필요합니다.');
   if(t.simulation&&['serial','ble'].includes(s.source))throw Error('시뮬레이션 세션에서는 모의 입력 소스를 사용하세요.');
  }
  this.trialSensorSource=this.sensor?.source;
  this.show('<p class="eyebrow">DOCUMENT LOADING</p><h2 id="loadingProgress">문서를 준비하고 있습니다.</h2><p>모든 페이지가 준비된 뒤 시작합니다.</p>');
  const key=t.document+t.variant;
  if(this.lastRendered!==key){await renderDocument(t,text=>{if($('loadingProgress'))$('loadingProgress').textContent=text;});this.lastRendered=key;}
  const els=[...this.host.querySelectorAll('.targetable')];
  for(const el of els){el.classList.remove('selected-target');el.style.height=(t.profile==='ALIGN'?40:t.target_size)+'px';}
  this.vp.scrollTop=0;await frame();
  const rect=this.vp.getBoundingClientRect();const H=this.vp.clientHeight;
  const candidates=els.map(el=>{const r=el.getBoundingClientRect();return {el,id:el.dataset.unit,title:el.dataset.title,top:r.top-rect.top,bottom:r.bottom-rect.top,center:(r.top+r.bottom)/2-rect.top};});
  const selected=chooseTarget(candidates,t,H,this.vp.scrollHeight-H);this.target=selected.target;this.target.el.classList.add('selected-target');this.startTop=selected.start;
  this.vp.scrollTop=this.startTop;this.lastTop=this.vp.scrollTop;
  if(this.visible(this.lastTop))throw Error('목표가 시작 화면에 보입니다. 과제 배치를 다시 확인하세요.');
  this.track.classList.toggle('inactive',t.condition!=='SCROLLBAR');this.updateThumb();
  $('alignBand').hidden=t.profile!=='ALIGN';$('alignBand').style.height=t.target_size+'px';$('alignBand').style.top=`calc(50% + 34px - ${t.target_size/2}px)`;
  $('expCondition').textContent=conditions[t.condition].name;
  $('expTarget').textContent=(t.profile==='SEARCH_CLICK'?'':(t.direction>0?'↓ 아래 방향 · ':'↑ 위 방향 · '))+this.target.title;
  $('expProgress').textContent=`${this.session.cursor+1} / ${this.session.tasks.length}${t.practice?' · 연습':''}`;
  $('simBadge').hidden=!t.simulation;$('expGain').textContent='1.0×';$('expGain').classList.remove('fast');
  this.phase='instruction';
  this.show(`<p class="eyebrow">${t.practice?'PRACTICE · 연습 시행':'READY TO EXPLORE'}</p><h2>${t.profile==='ALIGN'?'노란 표식의 중심을<br>화면 중앙에 맞추세요.':'노란 표식을 찾아<br>왼쪽 버튼으로 클릭하세요.'}</h2><div class="target-preview">◎ ${e(this.target.title)}</div><p><b>${e(conditions[t.condition].name)}</b><br>${e(conditions[t.condition].guide)}${t.profile==='ALIGN'?'<br>중앙 구간 안에 맞춘 뒤 Space로 완료합니다.':''}${t.profile!=='SEARCH_CLICK'?`<br>${t.direction>0?'아래':'위'} 방향 · ${t.distance_h}화면 거리`:''}${t.simulation?'<br><strong>모의 입력으로 진행합니다. 실제 센서 결과가 아닙니다.</strong>':''}</p><p class="small">검색 · Home/End · 페이지 이동 키를 사용하지 마세요.</p><button class="primary" id="ready">준비 완료</button>`);
  $('ready').onclick=()=>this.countdown().catch(err=>this.showError(err));
 }
 async countdown(){
  if(this.phase!=='instruction')return;
  const task=this.task;this.attemptId=crypto.randomUUID();this.rec.begin(this.attemptId);
  this.metrics={wheel_events:0,wheel_raw_abs:0,wheel_normalized_abs:0,scroll_distance_px:0,wheel_reversals:0,scroll_reversals:0,wrong_clicks:0,wrong_scroll:[],wrong_scroll_count:0,target_passes:0,target_reentries:0,skipped_target:0,first_visible_ms:null,scrollbar_drags:0,scrollbar_drag_px:0,track_clicks:0,track_entries:0,pointer_path_px:0,high_gain_ms:0,gain_transitions:0,peak_gain:1,lift_count:0,lift_hold_ms:0};
  const base={attempt_id:this.attemptId,task_index:this.session.cursor,trial_id:task.id,condition:task.condition,document:task.document,variant:task.variant,profile:task.profile,practice:task.practice,simulation:task.simulation,seed:task.seed,target_id:this.target.id,target_title:this.target.title,target_top:this.target.top,target_bottom:this.target.bottom,target_size:task.target_size,start_scroll_top:this.vp.scrollTop,distance_h:task.distance_h,direction:task.direction,actual_center_distance_px:this.target.center-(this.vp.scrollTop+this.vp.clientHeight/2),viewport_h:this.vp.clientHeight,viewport_w:this.vp.clientWidth,document_height:this.vp.scrollHeight,fullscreen:document.fullscreenElement===this.root,sensor_settings:this.sensor?.settings??null,rest_mm:this.sensor?.rest_mm??null,started_at:new Date().toISOString()};
  this.wrongScroll=new WrongScrollTracker(this.target.top,this.target.bottom,this.vp.clientHeight,this.vp.scrollTop);
  this.phase='saving_start';await api(`session/${this.sid}/begin`,{attempt:base});this.attemptBase=base;
  this.phase='countdown';this.rec.emit('countdown_started',{task_id:task.id});this.countToken=crypto.randomUUID();const token=this.countToken;
  for(const n of [3,2,1]){if(this.phase!=='countdown'||token!==this.countToken)return;this.show(`<p class="eyebrow">GET READY</p><div class="countdown">${n}</div><p>표식이 보이면 탐색을 시작하세요.</p>`,true);await sleep(1000);}
  if(this.phase!=='countdown'||token!==this.countToken)return;
  await frame();this.t0=performance.now();this.rec.t0=this.t0;this.phase='running';this.deadline=this.t0+this.config.timeout*1000;this.lastWheelDir=0;this.lastScrollDir=0;this.lastTop=this.vp.scrollTop;this.wasVisible=false;this.frameVisible=false;this.exposureScheduled=false;this.lastSample=null;this.pointer=null;this.pointerInTrack=false;this.lastPointerAt=0;this.highSince=null;this.liftSince=null;this.lastPhysicalLift=false;this.enteredTargetFrom=0;this.targetApproach=Math.sign(this.target.center-(this.lastTop+this.vp.clientHeight/2));
  $('overlay').hidden=true;this.rec.emit('reveal',{scroll_top:this.lastTop,target_top:this.target.top,target_bottom:this.target.bottom,viewport_h:this.vp.clientHeight});this.setGain(gainFor(this.task.condition,this.right,this.sensor));
 }
 visible(top){return top+this.vp.clientHeight>this.target.top&&top<this.target.bottom;}
 setGain(g){if(!Number.isFinite(g))g=1;const now=performance.now();
  if(this.phase==='running'){
   if(g>1.01&&this.gain<=1.01){this.highSince=now;this.metrics.gain_transitions++;}
   if(g<=1.01&&this.gain>1.01&&this.highSince!==null){this.metrics.high_gain_ms+=now-this.highSince;this.highSince=null;this.metrics.gain_transitions++;}
   this.metrics.peak_gain=Math.max(this.metrics.peak_gain,g);
   if(Math.abs(g-this.gain)>.02)this.rec.emit('gain',{gain:g,right_down:this.right});
  }
  this.gain=g;$('expGain').textContent=g.toFixed(1)+'×';$('expGain').classList.toggle('fast',g>1.01);
 }
 wheel(ev){
  ev.preventDefault();if(this.phase!=='running')return;
  if(ev.ctrlKey||Math.abs(ev.deltaX)>Math.abs(ev.deltaY)){this.rec.emit('blocked_input',{input:'zoom_or_horizontal_wheel'});return;}
  // Some Chromium/driver combinations report buttons=0 on wheel events even
  // during a held button. Pointer down/up is authoritative; a positive wheel
  // bitmask may recover a press that began before document reveal.
  if(this.task.condition==='BUTTON'&&(ev.buttons&2))this.right=true;
  const delta=normalizeDelta(ev.deltaY,ev.deltaMode,this.config.linePx,this.vp.clientHeight);
  const gain=gainFor(this.task.condition,this.right,this.sensor);this.setGain(gain);
  if(!delta)return;this.metrics.wheel_events++;this.metrics.wheel_raw_abs+=Math.abs(ev.deltaY);this.metrics.wheel_normalized_abs+=Math.abs(delta);
  const dir=Math.sign(delta);if(this.lastWheelDir&&dir!==this.lastWheelDir)this.metrics.wheel_reversals++;this.lastWheelDir=dir;
  this.rec.emit('wheel',{delta_y:ev.deltaY,delta_x:ev.deltaX,delta_mode:ev.deltaMode,normalized_delta:delta,gain,right_down:this.right,scroll_before:this.vp.scrollTop});this.setScroll(this.vp.scrollTop+delta*gain,'wheel');
 }
 setScroll(top,source){const old=this.vp.scrollTop;this.vp.scrollTop=top;const next=this.vp.scrollTop;if(next!==old)this.observeScroll(old,next,source);this.updateThumb();}
 observeScroll(old,next,source){
  if(this.phase!=='running')return;
  this.metrics.wrong_scroll=this.wrongScroll.update(old,next);
  this.metrics.wrong_scroll_count=this.wrongScroll.count;
  const delta=next-old;const dir=Math.sign(delta);this.metrics.scroll_distance_px+=Math.abs(delta);if(dir&&this.lastScrollDir&&dir!==this.lastScrollDir)this.metrics.scroll_reversals++;if(dir)this.lastScrollDir=dir;
  const H=this.vp.clientHeight,low=this.target.top-H,high=this.target.bottom;const before=old<=low?-1:old>=high?1:0;const after=next<=low?-1:next>=high?1:0;
  const visible=this.visible(next);
  if(before&&after&&before!==after){this.metrics.skipped_target++;this.metrics.target_passes++;this.rec.emit('target_skipped',{from:old,to:next,direction:dir});}
  if(visible&&!this.wasVisible)this.enteredTargetFrom=before||-dir;
  if(!visible&&this.wasVisible&&after&&after!==this.enteredTargetFrom){this.metrics.target_passes++;this.rec.emit('target_passed',{direction:dir,scroll_top:next});}
  this.wasVisible=visible;this.lastTop=next;this.rec.emit('scroll',{scroll_top:next,delta_px:delta,gain:this.gain,source,target_overlap:visible,wrong_scroll:this.metrics.wrong_scroll,wrong_scroll_count:this.metrics.wrong_scroll_count});this.sampleExposure();
 }
 sampleExposure(){
  if(this.exposureScheduled)return;this.exposureScheduled=true;const attempt=this.attemptId;
  requestAnimationFrame(()=>{
   this.exposureScheduled=false;if(this.phase!=='running'||this.attemptId!==attempt)return;
   const top=this.vp.scrollTop,visible=this.visible(top);
   if(visible&&!this.frameVisible){if(this.metrics.first_visible_ms===null){this.metrics.first_visible_ms=performance.now()-this.t0;this.rec.emit('target_first_visible',{scroll_top:top});}else{this.metrics.target_reentries++;this.rec.emit('target_reentry',{scroll_top:top});}}
   this.frameVisible=visible;this.rec.emit('render_sample',{scroll_top:top,gain:this.gain,target_visible:visible});
  });
 }
 down(ev){
  if(this.phase!=='running')return;
  if(ev.button===1){ev.preventDefault();this.rec.emit('blocked_input',{input:'middle_button'});return;}
  if(ev.button===2){ev.preventDefault();this.right=true;this.rec.emit('button_down',{button:2});this.setGain(gainFor(this.task.condition,this.right,this.sensor));return;}
  if(ev.button!==0||this.task.condition!=='SCROLLBAR')return;
  if(ev.target===this.thumb){
   ev.preventDefault();this.drag={y:ev.clientY,top:this.vp.scrollTop,lastY:ev.clientY,pointerId:ev.pointerId};this.metrics.scrollbar_drags++;this.rec.emit('scrollbar_drag_start',{y:ev.clientY,scroll_top:this.vp.scrollTop});this.thumb.setPointerCapture(ev.pointerId);
  }else if(ev.target===this.track){
   ev.preventDefault();const box=this.thumb.getBoundingClientRect(),dir=ev.clientY<box.top?-1:1;this.metrics.track_clicks++;this.rec.emit('track_click',{direction:dir,y:ev.clientY});this.setScroll(this.vp.scrollTop+dir*this.vp.clientHeight*.9,'track_click');
  }
 }
 up(ev){if(ev.button===2&&this.right){this.right=false;if(this.phase==='running')this.rec.emit('button_up',{button:2});this.setGain(gainFor(this.task?.condition??'WHEEL',false,this.sensor));}if(this.drag&&ev.pointerId===this.drag.pointerId)this.endDrag('pointer_up');}
 endDrag(reason){if(!this.drag)return;const id=this.drag.pointerId;this.drag=null;if(this.thumb.hasPointerCapture(id))this.thumb.releasePointerCapture(id);if(this.phase==='running')this.rec.emit('scrollbar_drag_end',{reason,scroll_top:this.vp.scrollTop});}
 move(ev){if(this.phase!=='running')return;
  if(this.drag){const geo=this.geometry();this.metrics.scrollbar_drag_px+=Math.abs(ev.clientY-this.drag.lastY);this.drag.lastY=ev.clientY;this.setScroll(this.drag.top+(ev.clientY-this.drag.y)/Math.max(1,geo.travel)*geo.maxScroll,'scrollbar_drag');}
  const now=performance.now();if(now-this.lastPointerAt<40)return;this.lastPointerAt=now;const p={x:ev.clientX,y:ev.clientY};if(this.pointer)this.metrics.pointer_path_px+=Math.hypot(p.x-this.pointer.x,p.y-this.pointer.y);this.pointer=p;
  const r=this.track.getBoundingClientRect();const inTrack=ev.clientX>=r.left&&ev.clientY>=r.top&&ev.clientY<=r.bottom;
  if(inTrack&&!this.pointerInTrack&&this.task.condition==='SCROLLBAR'){this.metrics.track_entries++;this.rec.emit('track_enter',p);}this.pointerInTrack=inTrack;
  this.rec.emit('pointer',{...p,in_track:inTrack});
 }
 geometry(){return scrollbarGeometry(this.vp.clientHeight,this.vp.scrollHeight,this.track.clientHeight);}
 updateThumb(){const g=this.geometry();this.thumb.style.height=g.thumb+'px';this.thumb.style.top=(g.maxScroll?this.vp.scrollTop/g.maxScroll*g.travel:0)+'px';this.track.setAttribute('aria-valuenow',Math.round(this.vp.scrollTop));this.track.setAttribute('aria-valuemax',Math.round(g.maxScroll));}
 click(ev){if(this.phase!=='running'||ev.button!==0)return;
  const el=ev.target.closest('.selected-target');const hit=el===this.target.el&&this.visible(this.vp.scrollTop);this.rec.emit('click',{x:ev.clientX,y:ev.clientY,hit,scroll_top:this.vp.scrollTop});
  if(hit&&this.task.profile!=='ALIGN')this.finish('success');else if(this.task.profile!=='ALIGN')this.metrics.wrong_clicks++;
 }
 key(ev,down){if(this.root.hidden)return;
  if(ev.code==='KeyL'&&this.task?.simulation&&['running','countdown','instruction'].includes(this.phase)){ev.preventDefault();if(this.config.simulation&&this.sensor?.source==='demo')this.demoHeight=down?(this.sensor.rest_mm??13)+25:(this.sensor.rest_mm??13);return;}
  if(this.phase==='running'&&this.task.profile==='ALIGN'&&ev.code==='Space'&&down){ev.preventDefault();const error=this.target.center-(this.vp.scrollTop+this.vp.clientHeight/2);this.rec.emit('align_confirm',{error_px:error});if(Math.abs(error)<=this.task.target_size/2)this.finish('success');else{this.metrics.wrong_clicks++;$('expTarget').textContent=this.target.title+' · 중앙 구간 안에 맞춰주세요';}return;}
  if(['running','countdown'].includes(this.phase)&&(['Home','End','PageUp','PageDown','Space','ArrowUp','ArrowDown'].includes(ev.code)||(ev.ctrlKey||ev.metaKey)&&['KeyF','KeyG','Equal','Minus','Digit0'].includes(ev.code))){ev.preventDefault();if(down)this.rec.emit('blocked_input',{key:ev.code});}
 }
 cancelInput(reason){this.right=false;this.demoHeight=this.sensor?.rest_mm??13;if(this.drag)this.endDrag(reason);this.setGain(gainFor(this.task?.condition??'WHEEL',false,this.sensor));}
 watch(){if(this.phase!=='running')return;
  if(performance.now()>=this.deadline){this.finish('timeout');return;}
  if(this.task.condition.startsWith('LIFT')){
   const valid=this.sensor?.fresh&&this.sensor?.configured&&performance.now()-this.sensorAt<(this.sensor.settings?.stale_ms??300)&&this.sensor.source===(this.task.simulation?'demo':this.trialSensorSource);
   if(!valid){this.rec.emit('sensor_interruption',{configured:this.sensor?.configured??false,fresh:this.sensor?.fresh??false,sample_age_ms:this.sensor?.age_ms??null,client_update_age_ms:performance.now()-this.sensorAt,stale_ms:this.sensor?.settings?.stale_ms??300,source:this.sensor?.source??null,expected_source:this.task.simulation?'demo':this.trialSensorSource});this.setGain(1);this.interrupt('sensor_stale_or_source_changed');return;}
   const lifted=this.sensor.lifted;if(lifted&&!this.lastPhysicalLift){this.metrics.lift_count++;this.liftSince=performance.now();}if(!lifted&&this.lastPhysicalLift&&this.liftSince!==null){this.metrics.lift_hold_ms+=performance.now()-this.liftSince;this.liftSince=null;}this.lastPhysicalLift=lifted;
   this.setGain(gainFor(this.task.condition,this.right,this.sensor));
  }
 }
 interrupt(reason){if(!['running','countdown'].includes(this.phase))return;this.finish('interrupted',reason);}
 async finish(status,reason=''){
  if(!['running','countdown'].includes(this.phase))return;
  const running=this.phase==='running',now=performance.now();this.phase='finishing';this.countToken=null;
  if(running&&this.highSince!==null){this.metrics.high_gain_ms+=now-this.highSince;this.highSince=null;}if(running&&this.liftSince!==null){this.metrics.lift_hold_ms+=now-this.liftSince;this.liftSince=null;}
  const result={attempt_id:this.attemptId,status,reason,duration_ms:running?now-this.t0:null,...this.metrics,final_scroll_top:this.vp.scrollTop,final_alignment_error_px:this.target.center-(this.vp.scrollTop+this.vp.clientHeight/2)};
  this.rec.emit('finish',{status,reason,duration_ms:result.duration_ms,scroll_top:this.vp.scrollTop});this.cancelInput('finish');this.setGain(1);
  const payload={result,advance:status==='success'||status==='timeout'};localStorage.setItem('ml2_finish_'+this.sid,JSON.stringify(payload));
  this.show('<p class="eyebrow">SAVING YOUR OBSERVATION</p><h2>기록을 저장하고 있습니다.</h2>');
  await this.commitResult(payload);
 }
 async commitResult(payload){try{await this.rec.flush();this.session=(await api(`session/${this.sid}/finish`,payload)).session;localStorage.removeItem('ml2_finish_'+this.sid);this.phase='result';this.resultDialog(payload.result);}catch(err){this.phase='save_error';this.show(`<h2>기록이 전송 대기 중입니다.</h2><p>${e(err.message)}<br>서버 연결을 확인한 뒤 저장을 다시 시도하세요.</p><button id="retrySave" class="primary">저장 재시도</button>`);$('retrySave').onclick=()=>this.commitResult(payload);}}
 resultDialog(r){
  const interrupted=['interrupted','aborted'].includes(r.status);const success=r.status==='success';
  this.show(`<p class="eyebrow">${interrupted?'ATTEMPT INTERRUPTED':this.task.practice?'PRACTICE COMPLETE':'OBSERVATION SAVED'}</p><h2>${interrupted?'시행이 중단되었습니다.':success?'목표를 찾았습니다.':'제한시간이 지났습니다.'}</h2>${interrupted?`<p>${e({fullscreen_exit:'전체화면에서 나갔습니다.',viewport_resize:'화면 크기가 바뀌었습니다.',window_blur:'다른 창으로 이동했습니다.',tab_hidden:'탭이 숨겨졌습니다.',sensor_stale_or_source_changed:'센서 신호가 끊겼거나 입력 소스가 바뀌었습니다.',server_connection_lost:'서버 연결이 끊겼습니다.',user_abort:'사용자가 종료했습니다.'}[r.reason]??r.reason)}<br>기록은 보존하고 새 시도로 다시 시작합니다.</p>`:`<div class="result-time">${(r.duration_ms/1000).toFixed(2)} <small>초</small></div><div class="trial-tags"><span>휠 ${r.wheel_events}회</span><span>방향 반전 ${r.scroll_reversals}회</span><span>오클릭 ${r.wrong_clicks}회</span><span>잘못된 스크롤 ${Array.isArray(r.wrong_scroll)?JSON.stringify(r.wrong_scroll):Math.round(r.wrong_scroll??0)}px · ${r.wrong_scroll_count??0}회</span></div>`}<button class="primary" id="nextTrial">${interrupted?'같은 과제 다시 준비':'다음으로'}</button>${r.reason==='sensor_stale_or_source_changed'?'<button class="primary" id="recoverSensor">진행 유지 · 센서 확인</button>':''}<button class="secondary" id="leaveResult">설정으로</button>`);
  $('nextTrial').onclick=async()=>{try{if(!this.windowMode&&document.fullscreenElement!==this.root)await this.fullscreen();if(interrupted)await this.prepare();else await this.advance();}catch(err){this.showError(err);}};$('leaveResult').onclick=()=>this.leave();if($('recoverSensor'))$('recoverSensor').onclick=()=>this.leave(false,true);
 }
 async advance(){
  const next=this.session.tasks[this.session.cursor];
  if(!this.task.practice&&(!next||next.block!==this.task.block))return this.questionnaire();
  return this.prepare();
 }
 questionnaire(){this.phase='questionnaire';const choice=()=>'<option value="">선택</option>'+Array.from({length:7},(_,i)=>`<option value="${i+1}">${i+1}</option>`).join('');
  this.show(`<p class="eyebrow">A MOMENT TO REFLECT</p><h2>${e(conditions[this.task.condition].name)}은 어땠나요?</h2><p>1 = 매우 낮음 / 7 = 매우 높음 · 자체 설문 문항</p><div class="question-row"><label>통제감</label><select id="qControl">${choice()}</select></div><div class="question-row"><label>손의 편안함</label><select id="qComfort">${choice()}</select></div><div class="question-row"><label>손·손목 피로도</label><select id="qFatigue">${choice()}</select></div>${this.task.condition==='SCROLLBAR'?`<div class="question-row"><label>본문↔조작부 전환 불편</label><select id="qSwitch">${choice()}</select></div>`:''}<textarea id="qNote" placeholder="선택: 느낀 점을 짧게 적어주세요." maxlength="1000"></textarea><p id="qError"></p><button class="primary" id="qSave">응답 저장 · 계속</button>`);
  $('qSave').onclick=async()=>{try{const q={condition:this.task.condition,block:this.task.block,control:Number($('qControl').value),comfort:Number($('qComfort').value),fatigue:Number($('qFatigue').value),note:$('qNote').value};if($('qSwitch'))q.switch_discomfort=Number($('qSwitch').value)||null;await api(`session/${this.sid}/questionnaire`,q);await this.prepare();}catch(err){$('qError').textContent=err.message;}};
 }
 sessionComplete(){this.phase='complete';this.show('<p class="eyebrow">SESSION COMPLETE</p><h2>모든 과제를 마쳤습니다.</h2><p>조건별 기록과 스크롤 궤적을 확인할 수 있습니다.</p><button id="viewResults" class="primary">결과 보기</button>');$('viewResults').onclick=()=>this.leave(true);}
 sensorRecovery(){
  this.phase='sensor_recovery';
  const s=this.sensor,limit=s?.settings?.stale_ms??300;
  const message=!s?.configured
   ?'영점 보정값이 없습니다. BLE 재연결이나 입력 소스 변경 시 초기화됩니다. 장치 탭에서 다시 보정하세요.'
   :`영점 보정값은 유지되어 있습니다. 센서 수신 또는 브라우저 상태 갱신이 유효시간(${limit}ms)을 넘겼습니다. 장치 탭에서 정상 수신을 확인하면 재보정 없이 이어갈 수 있습니다.`;
  this.show(`<h2>센서 상태 확인이 필요합니다.</h2><p>${e(message)}</p><p>완료한 결과와 진행 순서는 저장되어 있습니다.</p><button id="retrySensor" class="primary">수신 다시 확인 · 이어하기</button><button id="recoverSensor" class="secondary">진행 유지 · 센서 확인</button>`);
  $('retrySensor').onclick=async()=>{try{const state=await api('state');this.setSensor(state.sensor);await this.prepare();}catch(err){this.showError(err);}};
  $('recoverSensor').onclick=()=>this.leave(false,true);
 }
 showError(err){this.phase='error';this.show(`<h2>계속 진행할 수 없습니다.</h2><p>${e(err.message)}</p><button id="errorBack" class="secondary">설정으로</button>`);$('errorBack').onclick=()=>this.leave();}
 async stopSession(){if(['running','countdown'].includes(this.phase)){await this.finish('aborted','user_abort');return;}if(this.phase==='finishing'||this.phase==='save_error'||this.phase==='saving_start')return;await this.leave();}
 async leave(results=false,recoverSensor=false){
  this.phase='leaving';clearInterval(this.heartbeat);this.cancelInput('leave');if(this.rec){await this.rec.flush().catch(()=>{});this.rec.close();}
  if(this.leased){await api('release',{session_id:this.sid,owner:this.owner}).catch(()=>{});this.leased=false;}
  if(document.fullscreenElement===this.root)await document.exitFullscreen().catch(()=>{});
  this.root.hidden=true;document.body.classList.remove('in-experiment');this.phase='idle';this.onExit(results,this.sid,recoverSensor);
 }
}

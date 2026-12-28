export const $=id=>document.getElementById(id);
export const escapeHTML=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export async function api(path,body){const r=await fetch('/api/'+path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});const data=await r.json();if(!r.ok||data.ok===false)throw Error(data.error||'서버 요청 실패');return data;}
export const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export const frame=()=>new Promise(r=>requestAnimationFrame(r));
export const median=a=>{if(!a.length)return null;const s=[...a].sort((a,b)=>a-b);return s.length%2?s[s.length>>1]:(s[(s.length>>1)-1]+s[s.length>>1])/2;};
export const conditions={WHEEL:{name:'일반 휠',guide:'평소처럼 휠을 돌려 탐색하세요. 배율은 항상 1×입니다.'},BUTTON:{name:'우클릭 배속',guide:'오른쪽 마우스 버튼을 누른 채 휠을 돌리면 4×, 놓으면 1×입니다.'},SCROLLBAR:{name:'스크롤바 + 휠',guide:'오른쪽 손잡이를 드래그하거나 빈 트랙을 클릭하세요. 일반 휠로 미세 조정할 수 있습니다.'},LIFT_DISCRETE:{name:'Mouse-Lift · 이진',guide:'마우스 앞쪽을 들어 올리면 4×, 내려놓으면 1×입니다. 시뮬레이션에서는 L 키를 누르세요.'},LIFT_CONTINUOUS:{name:'Mouse-Lift · 연속',guide:'앞쪽을 들어 올리는 정도에 따라 1–4×로 조절됩니다. 시뮬레이션에서는 L 키를 누르세요.'}};
export function download(name,body,mime='text/plain'){const u=URL.createObjectURL(new Blob([body],{type:mime}));const a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}
export function csv(rows){if(!rows.length)return '';const keys=[...new Set(rows.flatMap(Object.keys))];const val=v=>{let s=typeof v==='object'?JSON.stringify(v):String(v??'');if(/^[=+\-@]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};return '\ufeff'+[keys,...rows.map(r=>keys.map(k=>r[k]))].map(r=>r.map(val).join(',')).join('\r\n');}
export function notify(msg){$('notice').textContent=msg;$('notice').hidden=false;clearTimeout(notify.timer);notify.timer=setTimeout(()=>$('notice').hidden=true,9000);}
export function normalizeDelta(delta,mode,linePx,height){return delta*(mode===1?linePx:mode===2?height:1);}
export function scrollbarGeometry(viewHeight,docHeight,trackHeight,minThumb=24){const thumb=Math.min(trackHeight,Math.max(minThumb,trackHeight*viewHeight/docHeight));return {thumb,travel:Math.max(0,trackHeight-thumb),maxScroll:Math.max(0,docHeight-viewHeight)};}
export function gainFor(condition,rightDown,sensor,now=performance.now()){
 if(condition==='BUTTON')return rightDown?4:1;
 if(!condition.startsWith('LIFT'))return 1;
 const cfg=sensor?.settings;
 if(!cfg||!sensor.fresh||!sensor.configured||now-(sensor.client_received??0)>cfg.stale_ms)return 1;
 if(condition==='LIFT_DISCRETE')return sensor.lifted?cfg.fast_gain:1;
 return 1+(cfg.max_gain-1)*Math.max(0,Math.min(1,(sensor.height_mm-cfg.lift_off_mm)/(cfg.full_gain_mm-cfg.lift_off_mm)));
}

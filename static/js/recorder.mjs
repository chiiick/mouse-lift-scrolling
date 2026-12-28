import {api} from './common.mjs';
export class Recorder{
 constructor(sid,onStatus){this.sid=sid;this.onStatus=onStatus;this.key='ml2_outbox_'+sid;this.queue=JSON.parse(localStorage.getItem(this.key)||'[]');this.seq=0;this.attempt=null;this.t0=null;this.flushPromise=null;this.interval=setInterval(()=>this.flush().catch(()=>{}),500);}
 persist(){try{localStorage.setItem(this.key,JSON.stringify(this.queue));}catch(e){this.onStatus('브라우저 임시 저장 공간 부족 · 서버 저장 확인 필요');throw e;}}
 begin(attempt){this.attempt=attempt;this.seq=0;this.t0=null;}
 emit(type,data={}){if(!this.attempt)return;const now=performance.now();const event={event_id:this.attempt+':'+(++this.seq),event_seq:this.seq,attempt_id:this.attempt,type,clock_ms:now,elapsed_ms:this.t0===null?null:now-this.t0,...data};this.queue.push(event);this.persist();}
 async flush(){if(this.flushPromise)return this.flushPromise;this.flushPromise=this._flush();try{return await this.flushPromise;}finally{this.flushPromise=null;}}
 async _flush(){while(this.queue.length){const batch=this.queue.slice(0,400);try{await api(`session/${this.sid}/events`,{events:batch});const ids=new Set(batch.map(x=>x.event_id));this.queue=this.queue.filter(e=>!ids.has(e.event_id));this.persist();this.onStatus('저장됨');}catch(e){this.onStatus('저장 대기 · '+this.queue.length+'개');throw e;}}}
 close(){clearInterval(this.interval);}
}

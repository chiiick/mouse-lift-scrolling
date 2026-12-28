export function hash(text){let x=2166136261;for(const c of String(text)){x^=c.charCodeAt(0);x=Math.imul(x,16777619);}return x>>>0;}
export function rng(seed){let s=seed>>>0;return()=>{s=(s+0x6D2B79F5)|0;let t=Math.imul(s^(s>>>15),1|s);t^=t+Math.imul(t^(t>>>7),61|t);return((t^(t>>>14))>>>0)/4294967296;};}
export function shuffle(values,random){let a=[...values];for(let i=a.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
const permutations=[['WHEEL','BUTTON','SCROLLBAR'],['WHEEL','SCROLLBAR','BUTTON'],['BUTTON','WHEEL','SCROLLBAR'],['BUTTON','SCROLLBAR','WHEEL'],['SCROLLBAR','WHEEL','BUTTON'],['SCROLLBAR','BUTTON','WHEEL']];
export function makeTasks(c){
 const numeric=c.participant.match(/\d+$/);const participantIndex=numeric?Math.max(0,Number(numeric[0])-1):hash(c.participant);
 let order=c.mode==='single'?[c.singleCondition]:[...permutations[participantIndex%6]];
 if(c.includeLift&&c.mode!=='single'){
  const all=['WHEEL','BUTTON','SCROLLBAR','LIFT_DISCRETE','LIFT_CONTINUOUS'];
  const row=participantIndex%5;const indices=[0,1,4,2,3].map(i=>(i+row)%5);
  order=(Math.floor(participantIndex/5)%2?indices.reverse():indices).map(i=>all[i]);
 }
 const tasks=[], random=rng(c.seed+participantIndex);
 order.forEach((condition,block)=>{
  const variant='ABC'[(participantIndex+['WHEEL','BUTTON','SCROLLBAR','LIFT_DISCRETE','LIFT_CONTINUOUS'].indexOf(condition))%3];
  const base={condition,block,document:c.document,variant,profile:c.profile,simulation:condition.startsWith('LIFT')&&c.simulation};
  if(c.mode==='pilot'){
   for(let p=0;p<2;p++)tasks.push({...base,practice:true,distance_h:p?12:2,direction:p?-1:1,target_size:p?40:120,seed:Math.floor(random()*1e9)});
   const cells=[];[2,12].forEach((d,i)=>[-1,1].forEach((direction,j)=>[40,120].forEach((size,k)=>{if((i+j+k)%2===0)cells.push({distance_h:d,direction,target_size:size});})));
   for(const cell of shuffle(cells,random))tasks.push({...base,...cell,practice:false,seed:Math.floor(random()*1e9)});
  }else tasks.push({...base,practice:false,distance_h:12,direction:1,target_size:120,seed:Math.floor(random()*1e9)});
 });
 return tasks.map((t,i)=>({...t,id:'T'+String(i+1).padStart(3,'0'),index:i}));
}
export function chooseTarget(candidates,task,viewportH,maxScroll){
 const random=rng(task.seed);
 if(task.profile==='SEARCH_CLICK'){
  const list=candidates.filter(c=>c.center>Math.max(viewportH*2,maxScroll*.32)&&c.center<maxScroll+viewportH*.5);
  if(!list.length)throw Error('문서 길이가 과제에 부족합니다. 창을 작게 하거나 다른 문서를 선택하세요.');
  return {target:list[Math.floor(random()*list.length)],start:0};
 }
 const distance=task.distance_h*viewportH;
 const valid=candidates.map(c=>({target:c,start:c.center-task.direction*distance-viewportH/2})).filter(x=>x.start>=0&&x.start<=maxScroll);
 if(!valid.length)throw Error('지정한 통제 거리를 만족하는 목표가 없습니다. 화면 크기를 확인하세요.');
 return valid[Math.floor(random()*valid.length)];
}

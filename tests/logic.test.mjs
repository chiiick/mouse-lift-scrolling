import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDelta,scrollbarGeometry,gainFor} from '../static/js/common.mjs';
import {makeTasks,chooseTarget} from '../static/js/protocol.mjs';
import {WrongScrollTracker} from '../static/js/wrong_scroll.mjs';

test('wrong_scroll excludes approach and partial visibility, counts upward overshoot once',()=>{
 const t=new WrongScrollTracker(1000,1100,500,1600);
 const positions=[1400,1100,1050,600,500,350,400,300,450,510];
 let old=1600;const totals=positions.map(top=>{const total=t.update(old,top);old=top;return total;});
 assert.deepEqual(totals,[[],[],[],[],[0],[150],[150],[200],[200],[200]]);
 assert.equal(t.count,1);
});
test('wrong_scroll sums separate overshoots in both directions',()=>{
 const t=new WrongScrollTracker(1000,1100,500,0);
 let old=0;for(const top of [600,1200,1250,1150,1000,400,450,600]){t.update(old,top);old=top;}
 assert.equal(t.count,2);
 assert.deepEqual(t.distances,[150,100]);
 assert.equal(t.total,250); // 150px below the target, then 100px above it.
});
test('wrong_scroll includes skipped targets and unfinished excursions without counting return distance',()=>{
 const t=new WrongScrollTracker(1000,1100,500,1600);
 assert.deepEqual(t.update(1600,300),[200]);
 assert.equal(t.count,1);
 assert.deepEqual(t.update(300,400),[200]);
 assert.deepEqual(t.update(400,1200),[200,100]);
 assert.deepEqual(t.update(1200,1300),[200,200]);
 assert.equal(t.count,2);
});

test('all wheel units normalize once and right clutch yields 4x only while held',()=>{
 assert.equal(normalizeDelta(3,1,22,900),66);assert.equal(normalizeDelta(1,2,22,900),900);assert.equal(normalizeDelta(120,0,22,900),120);
 assert.equal(gainFor('BUTTON',true,null),4);assert.equal(gainFor('BUTTON',false,null),1);assert.equal(gainFor('WHEEL',true,null),1);assert.equal(gainFor('SCROLLBAR',true,null),1);
});
test('minimum scrollbar thumb still maps exactly to both document endpoints',()=>{
 const g=scrollbarGeometry(900,100000,900);assert.equal(g.thumb,24);assert.equal(g.travel,876);assert.equal(g.maxScroll,99100);
 assert.equal(g.travel/g.travel*g.maxScroll,99100);const fitting=scrollbarGeometry(900,500,900);assert.equal(fitting.maxScroll,0);assert.equal(fitting.travel,0);
});
test('stale and uncalibrated sensor gives unit gain; continuous has no binary gate',()=>{
 const s={fresh:true,configured:true,lifted:false,height_mm:4,client_received:100,settings:{stale_ms:300,lift_off_mm:3,full_gain_mm:20,max_gain:4,fast_gain:4}};
 assert.ok(gainFor('LIFT_CONTINUOUS',false,s,110)>1);assert.equal(gainFor('LIFT_DISCRETE',false,s,110),1);assert.equal(gainFor('LIFT_CONTINUOUS',false,s,500),1);
 assert.equal(gainFor('LIFT_CONTINUOUS',false,{...s,configured:false},110),1);
});
const base={participant:'P001',seed:42,mode:'pilot',includeLift:false,document:'code',profile:'CONTROLLED_CLICK',simulation:false};
test('pilot balances four measured cells per method and separates two practice trials',()=>{
 const tasks=makeTasks(base);assert.equal(tasks.length,18);for(const c of ['WHEEL','BUTTON','SCROLLBAR']){const measured=tasks.filter(t=>t.condition===c&&!t.practice);assert.equal(measured.length,4);assert.equal(new Set(measured.map(t=>[t.distance_h,t.direction,t.target_size].join('/'))).size,4);assert.equal(tasks.filter(t=>t.condition===c&&t.practice).length,2);}assert.deepEqual(tasks,makeTasks(base));
});
test('six consecutive participants get all six method orders and rotated variants',()=>{
 const plans=Array.from({length:6},(_,i)=>makeTasks({...base,mode:'compare',participant:'P00'+(i+1)}));assert.equal(new Set(plans.map(t=>t.map(x=>x.condition).join('/'))).size,6);for(const c of ['WHEEL','BUTTON','SCROLLBAR'])assert.equal(new Set(plans.map(t=>t.find(x=>x.condition===c).variant)).size,3);
});
test('five-method extension balances all positions across ten participants',()=>{
 const plans=Array.from({length:10},(_,i)=>makeTasks({...base,mode:'compare',includeLift:true,participant:'P'+(i+1)}));
 for(let position=0;position<5;position++){const counts={};for(const p of plans)counts[p[position].condition]=(counts[p[position].condition]??0)+1;assert.deepEqual(Object.values(counts),[2,2,2,2,2]);}
 assert.equal(new Set(plans.map(p=>p.map(t=>t.condition).join('/'))).size,10);
});
test('up/down controlled targets satisfy exact 2H/12H distances at multiple screen heights',()=>{
 for(const H of [500,700,1012,1372])for(const direction of [-1,1])for(const distance_h of [2,12]){
  const candidates=Array.from({length:36},(_,i)=>({center:1000+i*1000,top:980+i*1000,bottom:1020+i*1000}));
  const p=chooseTarget(candidates,{profile:'CONTROLLED_CLICK',seed:42,direction,distance_h},H,37000-H);
  assert.ok(p.start>=0&&p.start<=37000-H);assert.equal(Math.round(p.target.center-(p.start+H/2)),direction*distance_h*H);
 }
});
test('search target begins outside initial viewport without disclosing its position',()=>{
 const c=Array.from({length:30},(_,i)=>({center:1000*i}));const p=chooseTarget(c,{profile:'SEARCH_CLICK',seed:1},900,29000);assert.equal(p.start,0);assert.ok(p.target.center>900*2);
});

test('wrong_scroll_count ignores initial approach and partial visibility',()=>{
 const t=new WrongScrollTracker(1000,1100,500,1600);
 t.update(1600,1200);t.update(1200,1050);t.update(1050,600);
 assert.equal(t.count,0);
 t.update(600,500);assert.equal(t.count,1);
 t.update(500,400);t.update(400,450);assert.equal(t.count,1);
});

test('wrong_scroll event snapshots remain unchanged as an excursion grows',()=>{
 const t=new WrongScrollTracker(1000,1100,500,1600);
 const first=t.update(1600,290);
 const second=t.update(290,200);
 assert.deepEqual(first,[210]);assert.deepEqual(second,[300]);
 t.update(200,600);t.update(600,1250);
 assert.deepEqual(t.distances,[300,150]);assert.equal(t.count,t.distances.length);
});

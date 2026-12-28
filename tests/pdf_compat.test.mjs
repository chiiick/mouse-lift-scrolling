import test from 'node:test';
import assert from 'node:assert/strict';
import '../static/js/pdf_compat.mjs';
test('PDF map cache preserves undefined entries and computes only missing keys',()=>{
 const m=new Map([['present',undefined]]);let calls=0;
 assert.equal(m.getOrInsertComputed('present',()=>{calls++;return 5;}),undefined);
 assert.equal(m.getOrInsertComputed('missing',k=>{calls++;assert.equal(k,'missing');return 8;}),8);
 assert.equal(m.get('missing'),8);assert.equal(calls,1);
 assert.throws(()=>m.getOrInsertComputed('present',42),TypeError);
});
test('PDF weak cache validates keys before invoking a default factory',()=>{
 const m=new WeakMap(),key={};let calls=0;
 assert.equal(m.getOrInsertComputed(key,()=>{calls++;return 3;}),3);
 assert.equal(m.getOrInsertComputed(key,()=>{calls++;return 4;}),3);
 assert.throws(()=>m.getOrInsertComputed(5,()=>{calls++;}),TypeError);
 assert.equal(calls,1);
});

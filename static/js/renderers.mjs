import {$,escapeHTML as e,frame} from './common.mjs';
let contentPromise,pdfModule;
export async function loadCatalog(){return contentPromise??=fetch('/static/content/documents.json').then(r=>{if(!r.ok)throw Error('문서를 불러오지 못했습니다.');return r.json();});}
function target(u){return `<div class="target-slot"><div class="targetable" data-unit="${u.id}" data-title="${e(u.title)}">${e(u.title)} · ${e(u.body.split('.')[0])}</div></div>`;}
function highlight(line){
 if(line.trim().startsWith('#'))return `<span class="comment">${e(line)}</span>`;
 if(line.trim().startsWith('"""'))return `<span class="str">${e(line)}</span>`;
 const keyword=/^(class|def|return|if|else|for|in|not|and|True|False|None|self)$/;
 return line.split(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:class|def|return|if|else|for|in|not|and|True|False|None|self)\b)/g).map(token=>{
  if(keyword.test(token))return `<span class="kw">${e(token)}</span>`;
  if(token.startsWith('"')||token.startsWith("'"))return `<span class="str">${e(token)}</span>`;
  return e(token);
 }).join('');
}
export async function renderDocument(task,onProgress=()=>{}){
 const catalog=await loadCatalog();const units=catalog.variants[task.variant];const host=$('documentContent');host.className='doc-'+task.document;host.innerHTML='';
 if(task.document==='code'){
  let n=0;host.innerHTML=`<div class="file-banner">navigation_pipeline_${task.variant}.py · 원본 실험용 코드</div>`+units.map(u=>u.code.split('\n').map(line=>`<div class="code-line"><span class="line-number">${++n}</span><span class="code-text">${highlight(line)}</span></div>`).join('')+target(u)).join('');
 }else if(task.document==='paper'){
  host.innerHTML=`<div class="paper-cover"><small>ORIGINAL EXPERIMENTAL MANUSCRIPT · ${task.variant}</small><h1>문서 탐색 인터랙션의 설계와<br>관측 가능한 수행 과정</h1><p>MouseLift Lab · 실험용으로 작성한 논문형 자료<br>실제 출판 논문이나 연구 결과가 아닙니다.</p></div>`+units.map((u,i)=>`<section class="paper-section"><h2>${i+1}. ${e(u.title)}</h2><p>${e(u.body)}</p><p>${e(u.english)} ${e(u.detail)}</p><table><thead><tr><th>검토 단계</th><th>기록할 항목</th></tr></thead><tbody><tr><td>입력 확인</td><td>${e(u.title)}의 원본 관측값과 유효 여부</td></tr><tr><td>상태 변경</td><td>변경 직전 상태, 판단 기준, 변경 이후 상태</td></tr><tr><td>시행 종료</td><td>정상 완료와 중단을 구분하여 원본과 함께 보존</td></tr></tbody></table>${target(u)}<p>이 항목은 전체 실험 절차의 ${i+1}번째 검토 지점이다. ${e(u.body.split('。')[0])}</p></section>`).join('');
 }else if(task.document==='chat'){
  host.innerHTML=`<div class="file-banner">실험 프로그램 개발 대화 · 변형 ${task.variant} · 독자적으로 작성한 시연 자료</div>`+units.map((u,i)=>`<section class="chat-turn"><div class="chat-user">${e(u.question)}</div><div class="chat-assistant"><small>ASSISTANT · ${i+1}</small><h3>${e(u.title)}</h3><p>${e(u.body)}</p><p>${e(u.detail)}</p>${i%2===0?`<pre>policy = ${e(JSON.stringify({name:u.slug,version:task.variant,enabled:true},null,2))}\nrecord(policy, elapsed_ms=clock.now())</pre>`:`<ul><li>입력 상태와 변경 시각을 함께 남깁니다.</li><li>${e(u.english)}</li><li>실패한 경우도 원본 기록에서 삭제하지 않습니다.</li></ul>`}${target(u)}<p>다음 항목으로 넘어가기 전에 실제 한 시행의 기록을 확인하면 이 규칙이 적용되는 위치를 점검할 수 있습니다.</p></div></section>`).join('');
 }else if(task.document==='pdf'){
  if(typeof Promise.try!=='function'||typeof Uint8Array.prototype.toHex!=='function')throw Error('PDF 표시에는 최신 Chrome 또는 Edge가 필요합니다. 브라우저를 업데이트하거나 다른 문서로 시연하세요.');
  await import('./pdf_compat.mjs');
  pdfModule??=await import('/static/vendor/pdf.mjs');pdfModule.GlobalWorkerOptions.workerSrc='/static/js/pdf_worker.mjs';
   const pdf=await pdfModule.getDocument({url:`/static/content/field_manual_${task.variant}.pdf`,isEvalSupported:false}).promise;
  const width=Math.min(850,$('documentViewport').clientWidth-95);const scale=width/595;
  const pages=[];
  for(let i=1;i<=pdf.numPages;i++){
   const box=document.createElement('div');box.className='pdf-page';box.style.width=width+'px';box.style.height=842*scale+'px';
   const canvas=document.createElement('canvas');const dpr=Math.min(window.devicePixelRatio,1.25);canvas.width=Math.ceil(width*dpr);canvas.height=Math.ceil(842*scale*dpr);box.appendChild(canvas);
   box.insertAdjacentHTML('beforeend',target(units[i-1]));host.appendChild(box);pages.push({box,canvas,dpr});
  }
  // Fully render before revealing. No lazy blank pages during fast traversal.
  for(let i=0;i<pages.length;i++){
   const page=await pdf.getPage(i+1);const {canvas,dpr}=pages[i];await page.render({canvasContext:canvas.getContext('2d'),viewport:page.getViewport({scale:scale*dpr})}).promise;
   onProgress(`PDF 준비 ${i+1} / ${pages.length}`);
  }
  await pdf.destroy();
 }
 await document.fonts.ready;await frame();await frame();
 return [...host.querySelectorAll('.targetable')];
}

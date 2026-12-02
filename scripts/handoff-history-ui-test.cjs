'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const html=readFileSync('docs/handoff.html','utf8');
const script=html.slice(html.indexOf('// Only the teacher\'s own day'),html.indexOf("window.addEventListener('beforeunload'"));

function fixture(reply){
  const ids=new Map(),calls=[];
  function element(id){
    if(!ids.has(id)){
      const el={innerHTML:'',textContent:'',open:false,attrs:{},listeners:{},
        setAttribute(k,v){this.attrs[k]=v;},
        addEventListener(k,fn){this.listeners[k]=fn;},
        showModal(){this.open=true;},close(){this.open=false;this.listeners.close?.();},
        replaceChildren(){this.innerHTML='';},insertAdjacentHTML(_,value){this.innerHTML+=value;}};
      ids.set(id,el);
    }
    return ids.get(id);
  }
  const ctx={
    $:element,identity:{uid:'teacher-personal'},day:'2026-12-04',loaded:true,locked:false,mode:'teacher',
    esc:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'),
    clock:n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0'),
    stamp:n=>'saved-at-'+n,label:d=>'day '+d,flush:async()=>{},notice:()=>{},
    rpc:async body=>{calls.push({...body});return reply(body);}
  };
  vm.createContext(ctx);vm.runInContext(script,ctx);
  return {ctx,element,calls,open:()=>element('historyOpen').onclick(),close:()=>element('historyClose').onclick()};
}
const original={id:12,name:'가상 <학생>',type:'개별',schoolGrade:'중학교 2학년',start:845,end:930,note:''};
const changed={...original,schoolGrade:'중학교 3학년',type:'1:1',start:850,note:'보강 예정'};
const entry=(revision,changes)=>({revision,time:revision,action:'saveDraft',changes});

test('own date history shows field comparisons, excludes private form edits and pages by revision',async()=>{
  const f=fixture(b=>b.cursor?{items:[entry(2,[{kind:'row',before:null,after:original}])],cursor:null}:
    {items:[entry(7,[{kind:'row',before:original,after:changed},{kind:'subject',hour:14,before:'수학',after:'영어'}])],cursor:7});
  await f.open();
  assert.equal(f.element('historyDate').textContent,'day 2026-12-04');
  const first=f.element('historyList').innerHTML;
  for(const value of ['학교·학년','중학교 2학년','중학교 3학년','개별정규','1:1','14:05','14:10','보강 예정','수학','영어','&lt;학생&gt;'])
    assert(first.includes(value),value);
  assert(!first.includes('<학생>'));
  assert.equal(f.element('historyMore').hidden,false);
  await f.element('historyMore').onclick();
  assert.deepEqual(f.calls,[{action:'history',date:'2026-12-04'},{action:'history',date:'2026-12-04',cursor:7}]);
  assert(f.element('historyList').innerHTML.startsWith(first));
  assert.match(f.element('historyList').innerHTML,/수업 추가/);assert.equal(f.element('historyMore').hidden,true);
  f.close();
  assert.equal(f.element('historyContent').innerHTML,'');
});

test('old submissions have their own paged read and preserve the version, rows, subject and review state',async()=>{
  const v={number:1,state:'반영 완료',time:42,rows:[original],subjects:{14:'영어'}};
  const f=fixture(b=>b.action==='history'?{items:[],cursor:null}:
    b.cursor?{versions:[v],cursor:null}:{versions:[{...v,number:2}],cursor:2});
  await f.open();
  assert.match(f.element('historyStatus').textContent,/변경 기록이 없습니다/);
  await f.element('historyVersions').onclick();
  await f.element('historyMore').onclick();
  assert.deepEqual(f.calls,[{action:'history',date:'2026-12-04'},{action:'versions',date:'2026-12-04'},{action:'versions',date:'2026-12-04',cursor:2}]);
  for(const v of ['2차 제출','1차 제출','반영 완료','&lt;학생&gt;','중학교 2학년','영어'])assert(f.element('historyList').innerHTML.includes(v));
  await f.element('historyChanges').onclick();
  assert.equal(f.element('historyList').innerHTML,'');
  assert.equal(f.calls.length,3);
  f.ctx.mode='admin';f.ctx.updateHistoryButton();f.close();await f.open();
  assert.equal(f.element('historyOpen').hidden,true);assert.equal(f.calls.length,3);
});

test('history retries failed pages and ignores a response after a close and date change',async()=>{
  let reply;
  const f=fixture(b=>reply(b));
  reply=()=>{throw Error('UNAVAILABLE');};
  await f.open();
  assert.match(f.element('historyStatus').textContent,/다시 시도/);assert.equal(f.element('historyMore').hidden,false);
  let resolve;
  reply=()=>new Promise(r=>{resolve=r;});
  const stale=f.element('historyMore').onclick();
  await new Promise(setImmediate);
  f.close();f.ctx.day='2026-12-05';reply=()=>({items:[],cursor:null});await f.open();
  resolve({items:[entry(3,[{kind:'row',before:original,after:null}])],cursor:null});await stale;
  assert.equal(f.element('historyList').innerHTML,'');assert.equal(f.element('historyDate').textContent,'day 2026-12-05');
  assert.match(f.element('historyStatus').textContent,/변경 기록이 없습니다/);
});

test('a failed save leaves the stored history readable; a page failure keeps prior entries and its cursor',async()=>{
  let fail=true;
  const f=fixture(b=>{
    if(!b.cursor)return {items:[entry(8,[{kind:'row',before:null,after:changed}])],cursor:8};
    if(fail)throw Error('UNAVAILABLE');
    return {items:[entry(4,[{kind:'row',before:null,after:original}])],cursor:null};
  });
  f.ctx.flush=async()=>{throw Error('CONFLICT');};
  await f.open();
  assert.equal(f.element('historyWarning').hidden,false);
  assert.match(f.element('historyWarning').textContent,/최근 입력을 저장하지 못/);
  const prior=f.element('historyList').innerHTML;
  await f.element('historyMore').onclick();
  assert.equal(f.element('historyList').innerHTML,prior);assert.match(f.element('historyStatus').textContent,/다시 시도/);
  fail=false;await f.element('historyMore').onclick();
  assert(f.element('historyList').innerHTML.startsWith(prior));assert(f.element('historyList').innerHTML.length>prior.length);
  assert.deepEqual(f.calls.map(b=>b.cursor),[undefined,8,8]);
});

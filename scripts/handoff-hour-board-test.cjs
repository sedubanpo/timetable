'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('docs/handoff.html','utf8');
const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const run=script.slice(script.indexOf('const $='),script.indexOf("$('entry').onsubmit="));

function board(lessons) {
  const nodes=new Map();
  function element(id){
    if(!nodes.has(id))nodes.set(id,{setAttribute(k,v){this[k]=v;},querySelectorAll(){return [];},value:''});
    return nodes.get(id);
  }
  const ctx=vm.createContext({document:{getElementById:element},lessons});
  vm.runInContext(run,ctx);
  vm.runInContext("rows=lessons; day='2026-12-02'; const locked=false; render()",ctx);
  return {element,html:()=>element('board').innerHTML};
}
const row=(id,type,start,end,schoolGrade='중학교 2학년')=>({id,type,start,end,name:'학생'+id,schoolGrade,note:''});

test('hour cells group regular students, separate one-to-one lessons, and clip partial participation',()=>{
  const b=board([row(1,'개별',14*60+45,15*60+30),row(2,'개별',14*60,15*60),
    row(3,'1:1',14*60+10,14*60+25),row(4,'1:1',14*60+30,14*60+50,''),
    row(5,'그룹',17*60,17*60+30)]);
  const sections=[...b.html().matchAll(/<section class="hour[^"]*" data-hour-start="(\d+)"[^>]*>([\s\S]*?)<\/section>/g)];
  assert.deepEqual(sections.map(x=>Number(x[1])),[14,15,16,17]);
  const first=sections[0][2];
  assert.equal([...first.matchAll(/class="lesson" data-type="개별"/g)].length,1);
  assert.equal([...first.matchAll(/class="lesson" data-type="1:1"/g)].length,2);
  assert.match(first,/개별정규/);
  assert.match(first,/학생1[\s\S]*?14:45–15:00[\s\S]*?15분/);
  assert.match(sections[1][2],/학생1[\s\S]*?15:00–15:30[\s\S]*?30분/);
  assert.match(first,/학교·학년 미입력/);assert.match(first,/중학교 2학년/);
  assert.match(sections[2][2],/data-empty-hour="16"/);
  assert.match(sections[3][2],/data-type="그룹"/);
  assert.match(b.element('summary').textContent,/최대 동시 3명/);
  b.element('dayRange').onclick();
  assert.deepEqual([...b.html().matchAll(/data-hour-start="(\d+)"/g)].map(m=>Number(m[1])),
    Array.from({length:16},(_,i)=>i+8));
  assert.match(b.html(),/– 24:00/);
  assert.equal(b.element('dayRange')['aria-pressed'],'true');
});

test('empty day gives working-hour choices without invented students, with a full-day option',()=>{
  const b=board([]);
  assert.match(b.html(),/data-empty-hour="14"/);
  assert(!b.html().includes('data-edit='));
  assert.match(b.element('summary').textContent,/학생 0명/);
  b.element('dayRange').onclick();assert.match(b.html(),/data-empty-hour="8"/);
});

// Run against a local checkout only. Every external connection is blocked.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
const {default: pw} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve('docs');
const out = process.env.BOARD_SCREENSHOTS;
if (out) fs.mkdirSync(out,{recursive:true});
const server = http.createServer((req,res)=>{
  const pathname = new URL(req.url,'http://localhost').pathname;
  const f = path.resolve(root,'.'+pathname);
  if (!f.startsWith(root+'/') || !fs.existsSync(f) || !fs.statSync(f).isFile()) return res.writeHead(404).end();
  res.setHeader('Content-Type',({'js':'text/javascript', 'mjs':'text/javascript','css':'text/css','woff2':'font/woff2','svg':'image/svg+xml','html':'text/html'})[f.split('.').at(-1)]||'application/octet-stream');
  res.end(fs.readFileSync(f));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const browser=await pw.chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_CHANNEL});
try {
  for (const [width,height,teacher] of [[1688,878,false],[1280,800,false],[1040,768,true],[390,844,true],[320,568,true]]) {
    const ctx=await browser.newContext({viewport:{width,height},timezoneId:'Asia/Seoul',serviceWorkers:'block',hasTouch:width<768});
    await ctx.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort());
    const p=await ctx.newPage(), errors=[];
    p.setDefaultTimeout(4000);
    p.on('pageerror',e=>errors.push(e.message));
    await p.clock.setFixedTime(new Date('2026-12-24T10:30:00+09:00'));
    await p.goto(base+'/index.html');
    await p.evaluate(teacher=>{
      window.checks={calls:[],mode:'normal',revision:'a'};
      authState={loggedIn:true,isMaster:!teacher,isLookup:false,role:teacher?'TEACHER':'ADMIN',loginId:'fixture',teacherName:teacher?'김하늘':''};
      currentSheetName='12/24(목)'; accessMode=teacher?'teacher':'all';
      for (const id of ['introPage','loginGate']) document.getElementById(id).style.display='none';
      document.getElementById('mainPage').style.display='flex';
      loadSharedSubjectIcons=loadVisitorPortraits=loadNotice=calendarSync=refreshOptionalTeacherRoster=()=>Promise.resolve();
      applyRoleUi();
      document.body.classList.add('staff-toolbar-embedded');
      document.getElementById('calendarTrigger').textContent=currentSheetName;
      document.getElementById('attendanceWindow').hidden=false;
      document.getElementById('attendanceWindow').innerHTML='<span class="attendance-window-empty">오늘 접수된 출결 메시지가 없습니다.</span>';
      document.getElementById('attendanceMessageTools').hidden=false;
      document.getElementById('snapshotNotice').hidden=false;
      document.getElementById('snapshotNotice').style.display='flex';
      document.getElementById('snapshotNotice').textContent='실시간 시간표 · 원본 조회 기준 · 자동 갱신';
      const headers=teacher?['1관 1강의실']:Array.from({length:16},(_,i)=>i<9?'1관 '+(i+1)+'강의실':i<12?'3관 '+(i-8)+'강의실':'2관 '+[5,6,7,9][i-12]+'강의실');
      const names=['김하늘','한주연','박선우','홍수진','이윤재','차은영','최성진','서시온','류태윤','윤서진','남궁하늬','채유나','이하연','우정현','안신우','한결'];
      const subjects=['수학','국어','영어','사탐','과학','국어','수학'];
      const grid={};
      for (let h=13;h<=21;h++) grid[h]=headers.map((room,i)=>{
        if(i>0 && (h===13 || h===14 && i%4 || h<16 && i>8 || h>=19 && i%3===0))return [];
        const head=(i===10?'개별정규':i%5===1?'1:1':'개별')+' '+subjects[i%7]+' '+names[i]+'T';
        const pupil=['김','이','박','서','유','한','차','류','전','장','임','홍','최','강','윤','도'][i];
        if (h===13) return [head,'김세연 가상초6 첫수업','안다현 가상초6 신규생'];
        const rows=[head,pupil+'소연 가상중3 정규 수업 준비물 확인'];
        if(i%5!==1) rows.push(pupil+'민재b 교육청2012 '+(i%3?'보강':'결석예고'));
        if(i%2===0) rows.push(pupil+'도영 가상여중3 '+(i%4?'정규':'당일취소'));
        if(i%5===4) rows.push(pupil+'아름 가상고2 정규');
        if(i===10) rows.push('남궁하늘 검증국제고등학교3 결석예고');
        return rows;
      });
      lastData={headers,grid,version:'v1'};
      teacherMobileSimpleView=true;
      renderTable(lastData,true);
      snapshotRequest=async(action,sheet,who,receipt,extra)=>{
        checks.calls.push({action,sheet,who,extra});
        if(action!=='teacher_changes')throw Error('UNEXPECTED_ACTION');
        if(checks.mode==='hold')await new Promise(r=>checks.release=r);
        if(checks.mode==='error')throw Error('OFFLINE');
        const before={time:'16:00–18:00',type:'개별',subject:'수학',room:'1관 1강의실',status:'정규'};
        return {date:'2026-12-24',revision:checks.revision,stale:checks.mode==='stale',changes:checks.mode==='empty'?[]:[
          {name:'김소연',sentAt:Date.parse('2026-12-23T16:10:00+09:00'),title:'시간 변경',before:[before],after:[{...before,time:'16:30–18:00'}]},
          {name:'안다현',title:'출결 변경',before:[before],after:[{...before,status:'결석예고'}]},
          {name:'한서우',title:'수업 추가',before:[],after:[{...before,arrival:'16:10 도착 가능'}]}
        ]};
      };
      return teacherScheduleChanges.sync();
    },teacher);
    const shot=async label=>{if(out)await p.screenshot({path:path.join(out,width+'-'+label+'.png')});};
    await p.waitForFunction(()=>!!document.getElementById('firstLessonNotice') && !document.getElementById('firstLessonNotice').hidden);
    await p.evaluate(()=>document.fonts.ready);
    await shot('base');
    assert.deepEqual(errors,[]);
    const view=await p.evaluate(()=>{
      const visible=selector=>Array.from(document.querySelectorAll(selector)).filter(e=>e.getClientRects().length);
      const overflow=visible('#scheduleTable .student-item :is(button,.school-text,.type-badge,.subject-badge,.teacher-suffix,.enrollment-alert-badge)').filter(el=>{
        const rect=el.getBoundingClientRect(),td=el.closest('td').getBoundingClientRect();
        return rect.left<td.left-1 || rect.right>td.right+1;
      }).map(el=>el.className).slice(0,6);
      const suffix=visible('#scheduleTable .teacher-suffix');
      const room=visible('#scheduleTable thead th .room-guide-button');
      return {width:document.documentElement.scrollWidth,overflow,
        rooms:room.length,headers:room.map(el=>el.getBoundingClientRect().height),
        gap:Math.min(...suffix.map(el=>el.closest('td').getBoundingClientRect().right-el.getBoundingClientRect().right)),
        teacherTags:suffix.length, first:visible('.first-lesson-trigger').length,
        hasAlert:!!visible('#teacherChanges').length,count:checks.calls.length,
        tableWidth:document.getElementById('scheduleTable').offsetWidth,container:document.getElementById('tableContainer').clientWidth};
    });
    console.log(width,JSON.stringify(view));
    assert(view.width<=width+1);assert.deepEqual(view.overflow,[]);assert.equal(view.first,2);
    assert.equal(view.hasAlert,teacher);assert.equal(view.count,Number(teacher));
    if(width>768){
      assert.equal(view.rooms,teacher?1:16);assert(view.headers.every(h=>h<=36));
      assert(view.teacherTags>0 && view.gap>=3);
      assert.equal(await p.locator('#scheduleTable .time-start').first().textContent(),'13:00');
      assert.equal(await p.locator('#scheduleTable .room-guide-button').first().getAttribute('aria-haspopup'),'dialog');
      await p.locator('#scheduleTable .teacher-suffix').first().click();
      assert(await p.locator('#scheduleTable .teacher-focused').count()>0);
      await p.locator('#scheduleTable .teacher-suffix').first().click();
      await p.locator('#scheduleTable .student-name-button').first().click();
      assert(await p.locator('#scheduleTable .student-selected').count()>0);
      await p.locator('#scheduleTable .student-name-button').first().click();
      assert.equal(await p.locator('#scheduleTable .student-selected').count(),0);
      await p.locator('#scheduleTable .status-note-btn').first().click();
      assert(await p.locator('#scheduleTable .note-bubble').isVisible());
      await p.evaluate(()=>closeAllNoteBubbles());
      if(!teacher){
        const col=await p.evaluate(()=>{
          const input=document.getElementById('searchInput');input.value='김하늘';searchTable();
          const visible=document.querySelectorAll('#scheduleTable th[data-col-index]:not([style*="none"])').length;
          input.value='';searchTable();
          return visible;
        });
        assert.equal(col,1);
      }
    }
    if (teacher) {
      const toggle=p.locator('#teacherChanges .tc-summary button');
      await toggle.click();
      assert.equal(await p.locator('#teacherChangeList li').count(),3);
      assert((await p.locator('#teacherChangeList').innerText()).includes('16:30–18:00'));
      assert((await p.locator('#teacherChangeList').innerText()).includes('12/23 16:10 발송'));
      await shot('changes');
      await p.locator('#teacherChanges footer button').click();
      assert.equal(await p.locator('#teacherChanges').getAttribute('data-state'),'read');
      await p.evaluate(async()=>{teacherScheduleChanges.reset();await teacherScheduleChanges.sync();});
      assert.equal(await p.locator('#teacherChanges').getAttribute('data-state'),'read');
      await p.evaluate(()=>{checks.revision='b';return teacherScheduleChanges.sync(true);});
      assert.equal(await p.locator('#teacherChanges').getAttribute('data-state'),'new');
      await toggle.click();await p.keyboard.press('Escape');assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    }
    const tools=p.locator('.mobile-toolbar-toggle');
    if(await tools.isVisible())await tools.click();
    const summary=p.locator('.staff-toolbar summary').filter({hasText:'보기 설정'});
    await summary.click();
    const names=()=>p.evaluate(()=>{
      const blur=s=>[...document.querySelectorAll(s)].some(x=>x.getClientRects().length&&getComputedStyle(x).filter.includes('blur'));
      return [blur('.student-name-button,.teacher-simple-name-trigger,.mobile-student-name'),blur('#scheduleTable .teacher-name,.teacher-simple-teacher-label'),blur('.school-text,.teacher-simple-school,.status-note-btn'),blur('.first-lesson-notice-name')];
    });
    assert.deepEqual(await names(),[false,false,false,false]);
    await p.locator('#teacherPrivacyControl .toggle-switch').click();
    assert.deepEqual(await names(),[false,true,false,false]);
    await p.locator('#privacyControl .toggle-switch').click();
    assert.deepEqual(await names(),[true,true,false,true]);
    await p.waitForTimeout(240);
    await shot('privacy');
    if (width<=768) {
      await p.evaluate(()=>{teacherMobileSimpleView=false;renderTable(lastData,true);});
      await p.waitForTimeout(160);
      assert.deepEqual(await names(),[true,true,false,true]);
      assert.equal(await p.evaluate(()=>getComputedStyle(document.querySelector('.teacher-student-name .teacher-lesson-time')).filter),'none');
      await p.evaluate(()=>{teacherMobileSimpleView=true;renderTable(lastData,true);});
    }
    if(width>768)assert.deepEqual(await p.evaluate(async()=>{
      const original=renderExportCanvas;
      renderExportCanvas=async (node,options)=>{
        const doc=document.cloneNode(true);options.onclone(doc);
        return ['.student-name-button','.teacher-name'].map(s=>doc.querySelector('#scheduleTable '+s).textContent);
      };
      try{return await captureScheduleTableCanvas();}finally{renderExportCanvas=original;}
    }),['•••','•••']);
    await p.locator('#teacherPrivacyControl .toggle-switch').click();
    assert.deepEqual(await names(),[true,false,false,true]);
    await p.locator('#privacyControl .toggle-switch').click();
    assert.deepEqual(await names(),[false,false,false,false]);
    await summary.click();
    if(teacher) {
      const checks=await p.evaluate(async()=>{
        const root=document.querySelector('#teacherChanges');
        const outcomes=[];
        for(const mode of ['error','stale','empty']){
          window.checks.mode=mode;
          await teacherScheduleChanges.sync(true);
          outcomes.push(root.hidden?'hidden':root.querySelector('button').textContent);
        }
        window.checks.mode='hold';
        const delayed=teacherScheduleChanges.sync(true);
        currentSheetName='12/25(금)';
        teacherScheduleChanges.prepare();
        window.checks.release();
        await delayed;
        outcomes.push(root.hidden && !root.querySelector('li'));
        authState.isLookup=true;
        await teacherScheduleChanges.sync();
        outcomes.push(root.hidden);
        return {outcomes,calls:window.checks.calls};
      });
      assert.deepEqual(checks.outcomes,['다시 확인','시간표 갱신','hidden',true,true]);
      assert(checks.calls.every(c=>c.action==='teacher_changes' && !c.who && c.extra.version==='v1'));
    }
    assert.deepEqual(errors,[]);
    await ctx.close();
  }
  console.log('PASS board density, interaction, masking, capture, change alert scope and stale responses');
} finally {await browser.close();server.close();}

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
      attendanceRealtimeState.firebaseAdmin=!teacher;
      attendanceRealtimeState.loading=false;
      attendanceRealtimeState.reports=[];
      renderAttendanceWindow(true);
      setSnapshotNotice(null,'원본 조회 기준 · 자동 갱신');
      document.getElementById('snapshotHistoryBtn').hidden=teacher;
      document.getElementById('snapshotQuickSaveBtn').hidden=teacher;
      document.getElementById('attendanceInboxCount').textContent='61';
      document.getElementById('attendanceInboxCount').classList.add('is-visible');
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
        if(i===0 && h===16) rows.push('가하진 정규','가우빈 교육청1 정규','가수아 검증고1 결석예고');
        if(i===0 && (h===17 || h===18)) rows.push('가유진 브랭섬G7 정규 12/24(목)확정');
        return rows;
      });
      studentEnrollmentStatusState=buildEnrollmentStatusIndex([
        {id:'missing',name:'가하진',school:'KIS제주',grade:'2012',status:'ACTIVE'},
        {id:'wrong',name:'가우빈',school:'검증여고',grade:'1',status:'ACTIVE'},
        {id:'stale',name:'가수아',school:'검증고',grade:'2',status:'ACTIVE'},
        {id:'old',name:'가유진',school:'브랭섬',grade:'G7',status:'MERGED',isAlias:true},
        {id:'active',name:'가유진',school:'브랭섬',grade:'7',status:'ACTIVE'}
      ]);
      lastData={headers,grid,version:'v1'};
      teacherMobileSimpleView=true;
      renderTable(lastData,true);
      snapshotRequest=async(action,sheet,who,receipt,extra)=>{
        checks.calls.push({action,sheet,who,extra});
        if(action==='teacher_confirmation_mark') {
          if(extra.revision!==checks.revision||who||receipt)throw Error('INVALID_CONFIRMATION');
          checks.read={date:'2026-12-24',revision:extra.revision,confirmedAt:Date.now()};
          return checks.read;
        }
        if(action==='teacher_confirmation_read')return checks.read||{date:'2026-12-24',revision:extra.revision,confirmedAt:null};
        if(action!=='teacher_changes')throw Error('UNEXPECTED_ACTION');
        if(checks.mode==='hold')await new Promise(r=>checks.release=r);
        if(checks.mode==='error')throw Error('OFFLINE');
        const before={time:'16:00–18:00',type:'개별',subject:'수학',room:'1관 1강의실',status:'정규'};
        if(checks.mode==='timeline'){
          const at=Date.parse('2026-12-23T16:10:00+09:00');
          const updated={...before,time:'16:30–18:00'};
          return {date:'2026-12-24',revision:'history',checkedAt:at+3600000,changes:[],history:[
            {name:'김소연',current:[before],events:[
              {kind:'sent',at,latestAt:at+120000,after:[before]},
              {kind:'observed',at:at+60000,before:[before],after:[updated],title:'시간 변경'}
            ]}
          ]};
        }
        return {date:'2026-12-24',revision:checks.revision,confirmedAt:checks.read?.revision===checks.revision?checks.read.confirmedAt:null,stale:checks.mode==='stale',changes:checks.mode==='empty'?[]:[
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
    assert(await p.locator('.staff-status').isHidden());
    assert(await p.locator('#firstLessonList').isHidden());
    const schoolLabels=width>768?'#scheduleTable .school-text':'.teacher-simple-school';
    async function checkSchools(selector){
      for(const label of ['KIS제주2012','검증여고1','검증고2'])assert.equal(await p.locator(selector).filter({hasText:label}).count(),1,label);
    }
    await checkSchools(schoolLabels);
    assert.equal(await p.locator(schoolLabels).filter({hasText:'브랭섬7학년'}).count(),2);
    if(width>768){
      const rows=p.locator('#scheduleTable .is-student').filter({hasText:'가유진'});
      assert.deepEqual(await rows.locator('.status-note-btn').evaluateAll(buttons=>buttons.map(b=>decodeURIComponent(b.dataset.note))),['비고 없음','비고 없음']);
    }
    await shot('base');
    const firstSummary=p.locator('.first-lesson-summary');
    const firstPos=await firstSummary.boundingBox();
    assert(firstPos.x>width-280 && firstPos.y>height-85);
    assert.match(await firstSummary.innerText(),/2명/);
    await firstSummary.click();
    assert.equal(await p.locator('#firstLessonList button').count(),2);
    await shot('first');
    await p.keyboard.press('Escape');
    assert(await p.locator('#firstLessonList').isHidden());
    assert(await firstSummary.evaluate(e=>document.activeElement===e));
    assert.deepEqual(errors,[]);
    const view=await p.evaluate(()=>{
      const visible=selector=>Array.from(document.querySelectorAll(selector)).filter(e=>e.getClientRects().length);
      const overflow=visible('#scheduleTable .student-item :is(button,.school-text,.type-badge,.subject-badge,.teacher-suffix,.enrollment-alert-badge)').filter(el=>{
        const rect=el.getBoundingClientRect(),td=el.closest('td').getBoundingClientRect();
        return rect.left<td.left-1 || rect.right>td.right+1;
      }).map(el=>el.className).slice(0,6);
      const wrapped=visible('#scheduleTable .is-student').filter(el=>{
        const name=el.querySelector('.student-name-button').getBoundingClientRect();
        return [...el.querySelectorAll('.school-text,.status-note-btn,.enrollment-alert-badge,.first-lesson-trigger')].some(child=>{
          const r=child.getBoundingClientRect();
          return Math.abs(r.top+r.height/2-name.top-name.height/2)>4;
        });
      }).length;
      const suffix=visible('#scheduleTable .teacher-suffix');
      const room=visible('#scheduleTable thead th .room-guide-button');
      return {width:document.documentElement.scrollWidth,overflow,wrapped,
        rooms:room.length,headers:room.map(el=>el.getBoundingClientRect().height),
        gap:Math.min(...suffix.map(el=>el.closest('td').getBoundingClientRect().right-el.getBoundingClientRect().right)),
        teacherTags:suffix.length, first:visible('.first-lesson-trigger').length,
        hasAlert:!!visible('#teacherChanges').length,count:checks.calls.length,
        tableWidth:document.getElementById('scheduleTable').offsetWidth,container:document.getElementById('tableContainer').clientWidth};
    });
    console.log(width,JSON.stringify(view));
    assert(view.width<=width+1);assert.deepEqual(view.overflow,[]);assert.equal(view.wrapped,0);assert.equal(view.first,2);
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
        assert.equal(await p.locator('#scheduleTable').evaluate(e=>getComputedStyle(e).tableLayout),'auto');
        assert.equal(await p.locator('#scheduleTable').evaluate(t=>t.offsetWidth),view.tableWidth);
      }
    }
    if (teacher) {
      const toggle=p.locator('#teacherChanges .tc-toggle');
      await toggle.click();
      assert.equal(await p.locator('#teacherChangeList li').count(),3);
      assert((await p.locator('#teacherChangeList').innerText()).includes('16:30–18:00'));
      assert((await p.locator('#teacherChangeList').innerText()).includes('12/23 16:10 발송'));
      await shot('changes');
      await p.locator('#teacherChanges').getByRole('button',{name:'확인 완료'}).click();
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
      return [blur('.student-name-button,.teacher-simple-name-trigger,.mobile-student-name'),blur('#scheduleTable .teacher-name,.teacher-simple-teacher-label'),blur('.school-text,.teacher-simple-school,.status-note-btn'),getComputedStyle(document.querySelector('.first-lesson-notice-name')).filter.includes('blur')];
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
      await checkSchools('.teacher-student-school');
      assert.equal(await p.locator('.teacher-student-school').filter({hasText:'브랭섬7학년'}).count(),2);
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
    if(width===1688){
      // Check the right edge as well as the number of columns. The long-name
      // stress case above may scroll, but this 13-occupied-room day should fit.
      await p.evaluate(()=>{
        const grid={};
        const lessons=[
          ['개별 수학 김하늘T','김한별 가상여고2 결석예고','한가람 한가고2 정규'],
          ['개별 수학 한주연T','김다현 예시중2 정규','문유진 가상중2 결석예고'],
          ['1:1 국어 박선우T','서다연 가상중1 정규'],[],
          ['개별 국어 이윤재T','이도영 가나다중3 정규','신도희 가상고1 정규'],
          ['개별 사탐 차은영T','차준현b 가상고2 정규','최윤희 가가부중3 결석예고'],
          ['개별 영어 최성진T','최나현 한가고2 보강','고민서 가상중2 정규','한세진b 가나다중2 결석예고'],
          ['개별 수학 서시온T','이하늘 교육청2012 정규','남정윤 가상중3 결석예고'],
          ['개별 수학 류태윤T','구주아 가상초5 결석예고','소유나 가상고2 정규'],
          ['개별 영어 윤서진T','오하윤 가상중3 정규','권윤희b 가상중3 결석예고'],
          ['개별 국어 장여름T','김수하 가상중2 정규','조유나 가상중2 결석예고'],
          [],[],[],['1:1 사탐 안신우T','박이준c 가상고1 결석예고'],
          ['개별 수학 한결T','김민수 가상중2 오늘만','박진후 가상고2 정규','한예은 가상중2 정규']
        ];
        for(let h=13;h<=21;h++)grid[h]=lessons.map((rows,i)=>{
          if(h<16)return i===3?['개별 국어 홍수진T','가예림 가상초6 첫수업','나현지 가상초6 첫수업']:[];
          if(i===4&&h<19||i===14&&h<20||i===10&&h===16)return [];
          return h>=17&&h<=19?rows:rows.slice(0,2);
        });
        getEnrollmentWarningForStudent=n=>n==='최윤희'?'중지':'';
        lastData={headers:lastData.headers,grid,version:'v2'};
        renderTable(lastData,true);
        updateFirstLessonNotice();
        document.getElementById('calendarTrigger').textContent=currentSheetName+' ▾';
        const area=document.getElementById('tableContainer');
        const first=document.querySelector('#scheduleTable tr[data-hour="16"]');
        area.scrollTo({top:first?first.offsetTop-34:0,left:0,behavior:'instant'});
      });
      await p.waitForFunction(()=>document.querySelectorAll('#firstLessonList button').length===2);
      const normal=await p.evaluate(()=>{
        const area=document.getElementById('tableContainer'),table=document.getElementById('scheduleTable');
        const last=table.querySelector('thead th:last-child');
        const chips=[...document.querySelectorAll('.staff-controls .staff-refresh-actions button')];
        const absent=[...table.querySelectorAll('.absent-gray :is(.student-name-button,.school-text,.status-note-btn)')];
        return {
          spill:[...table.querySelectorAll('.student-item')].filter(el=>{
            const cell=el.closest('td').getBoundingClientRect();
            return [el,...el.querySelectorAll('button,.school-text,.enrollment-alert-badge')].some(child=>{
              const rect=child.getBoundingClientRect();
              return rect.left<cell.left-1||rect.right>cell.right+1;
            });
          }).length,
          available:area.clientWidth, right:Math.round(last.getBoundingClientRect().right-area.getBoundingClientRect().left),
          rooms:table.querySelectorAll('thead .room-guide-button').length,
          wrapped:[...table.querySelectorAll('.is-student')].filter(el=>{
            const name=el.querySelector('.student-name-button').getBoundingClientRect();
            const status=el.querySelector('.status-note-btn').getBoundingClientRect();
            return name.bottom<=status.top||status.bottom<=name.top;
          }).length,
          colors:[...new Set(absent.map(el=>getComputedStyle(el).color))],
          tools:chips.map(b=>b.textContent.trim()), height:document.querySelector('.staff-controls').offsetHeight
        };
      });
      console.log('ordinary day',normal);
      assert.equal(normal.rooms,16);assert(normal.right<=normal.available+1);
      assert.equal(normal.wrapped,0);assert.equal(normal.spill,0);assert(normal.height<=55);
      assert.deepEqual(normal.colors,['rgb(104, 110, 120)']);
      assert.deepEqual(normal.tools,['출결 갱신','스냅샷 이력','시간표 갱신','스냅샷 저장']);
      await p.mouse.move(0,0);
      await p.waitForTimeout(165);
      await shot('overview');
      await firstSummary.click();
      await shot('roster');
      await p.keyboard.press('Escape');
      await p.evaluate(()=>{
        setSnapshotNotice(Date.now()-1000,'최신 시간표를 불러오지 못했습니다.');
      });
      assert(await p.locator('#snapshotRetryBtn').isVisible());
      await p.evaluate(()=>{
        setSnapshotNotice(null,'원본 조회 기준 · 자동 갱신');
        attendanceRealtimeState.reports=[{__id:'test',dateKey:attendanceLocalDateKey(new Date()),reportedAtMs:Date.now(),studentName:'가예림',status:'결석예고'}];
        renderAttendanceWindow(true);
      });
      assert(await p.locator('.attendance-window-chip').isVisible());
      await p.evaluate(()=>{attendanceRealtimeState.reports=[];renderAttendanceWindow(true);});
      assert(await p.locator('.staff-status').isHidden());
    }
    await p.locator('.first-lesson-dismiss').click();
    assert(await p.locator('#firstLessonNotice').isHidden());
    await p.evaluate(()=>updateFirstLessonNotice());
    assert(await p.locator('#firstLessonNotice').isHidden());
    if(teacher) {
      // Two identical deliveries with a recorded change in between must
      // keep their real place in time rather than hiding the later receipt.
      await p.evaluate(async()=>{window.checks.mode='timeline';await teacherScheduleChanges.sync(true);});
      await p.locator('#teacherChanges .tc-history').click();
      assert.deepEqual(await p.locator('#teacherChangeHistory li time').allTextContents(),
        ['12/23 17:10 확인','12/23 16:12','12/23 16:11','12/23 16:10']);
      await p.locator('#teacherChangeHistory .tc-close').click();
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
      assert.equal(checks.calls.filter(c=>c.action==='teacher_confirmation_mark').length,1);
      assert(checks.calls.every(c=>!c.who && (c.action==='teacher_confirmation_read'||(['teacher_changes','teacher_confirmation_mark'].includes(c.action)&&c.extra.version==='v1'))));
    }
    if (teacher) {
      await p.evaluate(()=>{
        accessMode='lookup';
        document.getElementById('searchInput').value='가유진';
        resetVisitorLookupIndexCache();
        renderVisitorLookupResults();
      });
      assert.equal(await p.locator('.visitor-lookup-school').innerText(),'브랭섬7학년');
      assert.equal(await p.locator('.visitor-lookup-card').count(),1);
      await p.evaluate(()=>{document.getElementById('searchInput').value='가하진';renderVisitorLookupResults();});
      assert.equal(await p.locator('.visitor-lookup-school').innerText(),'KIS제주2012');
    }
    assert.deepEqual(errors,[]);
    await ctx.close();
  }
  console.log('PASS board density, interaction, masking, capture, change alert scope and stale responses');
} finally {await browser.close();server.close();}

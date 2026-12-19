const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const fs=require('node:fs'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  for(const [width,height] of [[1440,960],[390,844]]){
   const page=await browser.newPage({viewport:{width,height}});
   page.setDefaultTimeout(3500);
   await page.route('**/*',r=>r.abort());
   const html=fs.readFileSync('docs/index.html','utf8');
   await page.setContent(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,''));
   const roster=fs.readFileSync('assets/alimtalk-roster.js','utf8').trim();
   assert(html.includes(roster));assert(fs.readFileSync('Index.html','utf8').includes(roster));
   await page.addScriptTag({content:html.slice(html.indexOf('function renderCardMessageReference(){'),html.indexOf(roster))+roster});
   await page.evaluate(()=>{
    const modal=document.getElementById('studentImageModal');
    document.querySelectorAll('style').forEach(n=>document.head.append(n));document.body.replaceChildren(modal);
    document.body.className='';modal.style.display='flex';modal.dataset.cardMode='message';
    document.querySelectorAll('[data-card-channel=image]').forEach(n=>n.hidden=true);document.getElementById('cardMessageReference').hidden=false;
    Object.assign(window,{studentCardMode:'message',cardAudience:'guardian',currentSheetName:'12/20(일)_직보',attendanceDateKey:()=> '2026-12-20',getScheduleSessionKey:()=> 'offline',timetableLoginSequence:1,studentImageScheduleMap:{가학생:[]},selectedStudentForImage:'가학생',isStudentImageModalOpen:()=>true,cardAlimtalkSelections:{},cardAlimtalkKey:()=> 'test',
     refreshStudentImageListSelectionState:()=>{},selectStudentImageItem:n=>{selectedStudentForImage=n;},filterStudentImageList:()=>drawAlimtalkRoster(document.getElementById('studentImageList'),'')});
    cardRosterScope=rosterKey();cardRosterRows=[{name:'가학생',state:'unsent',issue:'학교·학년이 달라요 · 학생 선택',schoolChoices:[{token:'example',studentId:'a',sourceSchool:'교육청1',school:'가상고1',contacts:['모 010-****-0001']},{token:'other',studentId:'b',sourceSchool:'교육청1',school:'반포중2',contacts:['모 010-****-0002']}]}];
    window.calls=[];window.cardAlimtalkApi=async(action,input)=>{
     calls.push([action,input.studentId]);if(action==='batchConfirmDayStudent'&&input.studentId==='b'&&input.token==='other'&&input.confirmed)return {studentId:'b'};
     if(action==='batchRoster')return {rows:[{name:'가학생',state:'unsent',studentId:'b',waitReason:'이 수업일의 발송 기록 없음'}]};
     throw Error('UNEXPECTED_ACTION');
    };
    filterStudentImageList();
   });
   const choices=page.locator('.day-student-choice');
   assert.equal(await choices.locator('button').count(),2);
   assert.equal(await page.getByRole('button',{name:'가학생 학부모 발송'}).count(),0);
   assert(await choices.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
   await choices.getByRole('button',{name:/반포중2/}).click();
   await page.getByRole('button',{name:'가학생 학부모 발송',exact:true}).waitFor();
   assert.deepEqual(await page.evaluate(()=>calls.map(c=>c.join('/'))),['batchConfirmDayStudent/b','batchRoster/']);
   assert.equal(await choices.count(),0);
   console.log(width,'one selection, roster refresh, no dispatch');
   await page.close();
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

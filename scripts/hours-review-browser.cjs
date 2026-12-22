'use strict';
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const fs=require('node:fs'),assert=require('node:assert/strict');
const {fixture,sheet}=require('./hours-setup.cjs');
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
  for(const [width,height] of [[1440,960],[390,844],[320,710]]){
   const page=await browser.newPage({viewport:{width,height}});
   page.setDefaultTimeout(3500);
   const errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',r=>r.abort());
   const html=fs.readFileSync('docs/index.html','utf8');
   const code=html.slice(html.indexOf('var activeHoursTransfer=null;'),html.indexOf('// Shared timetable hours rules'));
   assert(fs.readFileSync('Index.html','utf8').includes(code));
   await page.setContent(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,''));
   const f=fixture();
   f.teachers=[{uid:'t',name:'가상강사'}];
   f.cells[10][0][1]='가상학생 예시고1 보충 확정, 10-11:30 12/9 당취에 대한 +12/14 30분 지각에 대한';
   f.cells[11]=f.cells[10];
   f.cells[15]=[['개별 수학 가상강사T','연습학생 예시고1 정규']];
   await f.send(await f.call());
   f.cells[19]=[['개별 수학 가상강사T','신규학생 예시고1 정규 확인필요']];
   await page.exposeFunction('hoursMock',async input=>f.call(input));
   await page.evaluate(sheet=>{
    const dialog=document.getElementById('hoursTransferDialog');
    document.querySelectorAll('style').forEach(n=>document.head.append(n));
    document.body.replaceChildren(dialog);document.body.className='';
    Object.assign(window,{authState:{loggedIn:true,isMaster:true},currentSheetName:sheet,
      getActiveTeacherName:()=>'',getScheduleSessionKey:()=>1,timetableLoginSequence:1,
      getLiveFirebaseAuth:async()=>({currentUser:{uid:'test',getIdToken:async()=>'mock'}}),
      fetch:async(url,opt)=>({ok:true,json:()=>hoursMock(JSON.parse(opt.body))})});
   },sheet);
   await page.addScriptTag({content:code});
   await page.evaluate(()=>openHoursTransfer(null));
   const blocks=page.locator('.hours-decision');
   await blocks.first().waitFor();
   assert.equal(await blocks.count(),3);
   assert.equal(await page.locator('#hoursPrimary').innerText(),'다시 확인');
   const existing=page.locator('#hoursCompareRows li').filter({hasText:'가상학생'});
   const fresh=page.locator('#hoursReview li').filter({hasText:'신규학생'});
   if(process.env.PREVIEW_PATH)await page.screenshot({path:process.env.PREVIEW_PATH+width+'.png'});
   assert(await page.locator('#hoursPreview').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
   await existing.getByRole('button',{name:'90분',exact:true}).click();
   await existing.getByRole('checkbox').check();
   await fresh.locator('select').selectOption('cancel');
   assert(await fresh.locator('input[type=number]').isDisabled());
   assert.equal(await fresh.locator('input[type=number]').inputValue(),'0');
   await fresh.getByRole('checkbox').check();
   await fresh.locator('select').selectOption('free');
   await fresh.locator('input[type=number]').fill('61');
   assert(await page.locator('#hoursPrimary').isHidden());
   await fresh.locator('input[type=number]').fill('37');
   assert.equal(await page.locator('#hoursPrimary').innerText(),'2건 전송');
   await page.locator('#hoursReady').click();
   assert.match(await page.locator('#hoursDetailStats').innerText(),/2시간 7분/);
   await page.locator('#hoursBack').click();
   assert.equal(f.portal.length,0);
   await page.locator('#hoursPrimary').click();
   await page.getByText(/이번 Supabase 반영 완료 2건/).waitFor();
   assert.deepEqual(f.stored.map(l=>l.payMinutes),[90,60,37]);assert.equal(f.stored[2].kind,'free');
   assert.equal(f.changes.length,1);assert.equal(f.portal.length,2);
   assert.deepEqual(errors,[]);
   console.log(width,'OK: confirmed 90 + 37, zero/invalid controls, exact send scope (in-memory only)');
   await page.close();
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

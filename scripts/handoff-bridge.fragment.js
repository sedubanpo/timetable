      // Only this isolated frame can invoke the Firebase-only handoff endpoint.
      var handoffDialog=null,handoffFrame=null,handoffSession='',handoffUid='',handoffWatch=null,handoffReturnFocus=null;
      var HANDOFF_ORIGIN='https://sedubanpo.github.io';
      var teacherHoursUrl='https://asia-northeast3-fir-lms-prod.cloudfunctions.net/timetableTeacherHoursApi';
      var handoffStartDate='',hoursReminderSession=0,hoursReminderDialog=null;
      function resetHoursReminder(){
        hoursReminderSession++;
        if(hoursReminderDialog){hoursReminderDialog.close();hoursReminderDialog.remove();hoursReminderDialog=null;}
      }
      async function checkHoursOnEntry(){
        resetHoursReminder();
        if(!authState.loggedIn||authState.isLookup||authState.isMaster)return;
        var serial=hoursReminderSession,session=getScheduleSessionKey();
        function active(){return serial===hoursReminderSession&&authState.loggedIn&&!authState.isLookup&&!authState.isMaster&&session===getScheduleSessionKey();}
        try{
          var auth=await getLiveFirebaseAuth(),user=auth.currentUser;
          if(!user||!active())return;
          var dates=await collectHoursDue(async function(before){
            var token=await user.getIdToken();
            if(!active()||auth.currentUser!==user)return;
            var response=await fetch(teacherHoursUrl,{method:'POST',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(35000),
              headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
              body:JSON.stringify(before?{action:'hoursDue',before:before}:{action:'hoursDue'})});
            if(!active()||auth.currentUser!==user||!response.ok)return;
            var result=await response.json();
            if(!result.ok||!Array.isArray(result.dates))return;
            return result;
          });
          if(!dates.length||!active()||auth.currentUser!==user||handoffDialog?.open)return;
          // This is a reminder, never a requirement to enter the timetable.
          showHoursReminder(dates,function(date){
            if(active()&&auth.currentUser===user)openTimetableHandoff(date);
          });
        }catch(error){/* Loading a timetable remains independent of the optional hours service. */}
      }
      async function collectHoursDue(read){
        var before='',dates=[];
        do{
          var page=await read(before);
          if(!page||!Array.isArray(page.dates)||!/^20\d\d-\d\d-\d\d$/.test(page.today))break;
          var valid=page.dates.filter(function(d){
            return d&&/^20\d\d-\d\d-\d\d$/.test(d.date)&&d.date<page.today&&d.assigned>0&&
              ['draft','empty'].includes(d.state);
          });
          dates.push.apply(dates,valid);
          // Never make a teacher wait on their entire archive after finding pending work.
          if(dates.length>=5||!page.before||(before&&page.before>=before)||(before&&dates.length))break;
          before=page.before;
        }while(true);
        return dates.slice(0,5);
      }
      function showHoursReminder(dates,choose){
        var dialog=document.createElement('dialog');
        hoursReminderDialog=dialog;
        dialog.setAttribute('aria-labelledby','hoursReminderTitle');
        dialog.className='teacher-hours-reminder';
        dialog.innerHTML='<h2 id="hoursReminderTitle">제출할 시수가 있어요</h2><p>어제까지 배정된 수업입니다. 날짜를 선택해 시수를 입력하세요.</p><div class="reminder-dates"></div><button type="button" class="reminder-later">나중에</button>';
        dates.slice(0,5).forEach(function(item){
          var button=document.createElement('button'),date=new Date(item.date+'T12:00:00+09:00');
          button.type='button';
          button.textContent=item.date.slice(0,4)+'년 '+date.toLocaleDateString('ko-KR',{month:'long',day:'numeric',weekday:'short',timeZone:'Asia/Seoul'})+' · '+item.assigned+'건';
          var action=document.createElement('strong');action.textContent='시수 입력';
          button.appendChild(action);
          button.onclick=function(){dialog.close();choose(item.date);};
          dialog.querySelector('.reminder-dates').appendChild(button);
        });
        dialog.querySelector('.reminder-later').onclick=function(){dialog.close();};
        dialog.addEventListener('close',function(){dialog.remove();if(hoursReminderDialog===dialog)hoursReminderDialog=null;},{once:true});
        document.body.appendChild(dialog);dialog.showModal();
      }
      // Accept only the current Hub parent and the Firebase account that owns the alert.
      async function receiveHoursRequest(event) {
        var m=event.data;
        if(window.parent===window||event.source!==window.parent||event.origin!==HANDOFF_ORIGIN||
           !m||m.channel!=='sedu-hours-v1'||m.type!=='open'||typeof m.requestId!=='string'||
           !/^[A-Za-z0-9_-]{43}$/.test(m.nonce||'')||m.nonce!==new URL(window.location.href).searchParams.get('hub_nonce')||
           typeof m.date!=='string'||!/^20\d\d-\d\d-\d\d$/.test(m.date)||!Number.isFinite(Date.parse(m.date))||
           new Date(m.date).toISOString().slice(0,10)!==m.date||m.date<'2027-01-02'||
           m.date>new Date(Date.now()+9*3600000).toISOString().slice(0,10))return;
        var session=getScheduleSessionKey();
        try{
          var auth=await getLiveFirebaseAuth();
          if(!authState.loggedIn||authState.isMaster||authState.isLookup||session!==getScheduleSessionKey()||
             !auth.currentUser||auth.currentUser.uid!==m.uid)return;
          resetHoursReminder();
          if(handoffDialog&&handoffDialog.open){
            if(session!==handoffSession||!handoffFrame||(handoffUid&&handoffUid!==m.uid))return;
            handoffStartDate=m.date;
            handoffFrame.contentWindow.postMessage({channel:'timetable-handoff',type:'openHours',date:m.date},HANDOFF_ORIGIN);
          }else openTimetableHandoff(m.date);
          event.source.postMessage({channel:'sedu-hours-v1',type:'opened',requestId:m.requestId,nonce:m.nonce},HANDOFF_ORIGIN);
        }catch{/* The Hub can offer a retry without discarding an open editor. */}
      }
      function openTimetableHandoff(startDate){
        if(!authState.loggedIn||authState.isLookup){alert('로그인 후 시간표 매니저를 열어 주세요.');return;}
        if(handoffDialog&&handoffDialog.open)return;
        handoffStartDate=typeof startDate==='string'&&/^20\d\d-\d\d-\d\d$/.test(startDate)?startDate:'';
        handoffSession=getScheduleSessionKey();handoffUid='';handoffReturnFocus=document.activeElement;
        handoffDialog=document.createElement('dialog');handoffDialog.setAttribute('aria-label','시간표 매니저');
        handoffDialog.style.cssText='padding:0;border:0;border-radius:10px;width:min(1400px,98vw);max-width:98vw;height:94dvh;max-height:94dvh;background:#fff;';
        handoffFrame=document.createElement('iframe');handoffFrame.title='시간표 매니저';handoffFrame.style.cssText='width:100%;height:100%;border:0;display:block';
        handoffFrame.src=HANDOFF_ORIGIN+'/timetable/handoff.html?v=20270102-hours-4';
        handoffDialog.appendChild(handoffFrame);document.body.appendChild(handoffDialog);
        handoffDialog.addEventListener('cancel',function(e){e.preventDefault();if(handoffFrame)handoffFrame.contentWindow.postMessage({channel:'timetable-handoff',type:'close'},HANDOFF_ORIGIN);});
        handoffDialog.showModal();
        handoffWatch=setInterval(function(){if(handoffSession!==getScheduleSessionKey()||!authState.loggedIn)disposeTimetableHandoff();},300);
      }
      function disposeTimetableHandoff(){clearInterval(handoffWatch);handoffWatch=null;if(handoffDialog){handoffDialog.close();handoffDialog.remove();}handoffFrame=null;handoffDialog=null;if(handoffReturnFocus&&handoffReturnFocus.isConnected)handoffReturnFocus.focus();}
      window.addEventListener('message',async function(event){
        if(event.data&&event.data.channel==='sedu-hours-v1')return receiveHoursRequest(event);
        if(!handoffFrame||event.source!==handoffFrame.contentWindow||event.origin!==HANDOFF_ORIGIN)return;
        var m=event.data;if(!m||m.channel!=='timetable-handoff')return;
        if(handoffSession!==getScheduleSessionKey()||!authState.loggedIn||authState.isLookup){disposeTimetableHandoff();return;}
        if(m.type==='ready'){handoffFrame.contentWindow.postMessage({channel:'timetable-handoff',type:'init',enableTeacherHours:true,previewTeacher:authState.isMaster&&typeof getAdminSelectedTeacher==='function'?getAdminSelectedTeacher():'',openHours:!!handoffStartDate,date:handoffStartDate||attendanceDateKey(currentSheetName)},HANDOFF_ORIGIN);return;}
        if(m.type==='closed'){disposeTimetableHandoff();return;}
        if(typeof m.id!=='string'||m.id.length>30||!m.body||typeof m.body!=='object')return;
        var hoursRequest=['hoursRequestPreview','hoursRequest','hoursProfile','hoursInspect','hoursAudit','hoursMatch','hoursOverview','hoursDue','hoursDay','hoursImport','hoursSave','hoursSubmit','hoursInbox','hoursReview','hoursReturn','hoursPreview','hoursApply'].includes(m.body.action);
        var attendanceRequest=['attendanceDay','attendanceSave','attendanceCandidates'].includes(m.body.action);
        var frame=handoffFrame,session=handoffSession,controller=new AbortController(),timeout=setTimeout(function(){controller.abort();},hoursRequest?(['hoursApply','hoursPreview','hoursAudit'].includes(m.body.action)?295000:40000):attendanceRequest?30000:20000);
        function checkSession(auth,user){
          if(frame!==handoffFrame||session!==getScheduleSessionKey()||!authState.loggedIn||authState.isLookup||
              auth.currentUser!==user||(handoffUid&&handoffUid!==user.uid))throw Error('SESSION_CHANGED');
          if(controller.signal.aborted)throw Error('UNAVAILABLE');
        }
        try{
          var auth=await getLiveFirebaseAuth(),user=auth.currentUser;
          if(!user)throw Error('UNAUTHORIZED');
          checkSession(auth,user);
          handoffUid=user.uid;
          var token=await user.getIdToken();
          checkSession(auth,user);
          var response=await fetch(hoursRequest?teacherHoursUrl:'https://asia-northeast3-fir-lms-prod.cloudfunctions.net/timetableHandoffApi',{
            method:'POST',cache:'no-store',redirect:'error',signal:controller.signal,
            headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(m.body)
          });
          if(response.status===401)throw Error('UNAUTHORIZED');
          if(response.status===403&&!hoursRequest)throw Error('FORBIDDEN');
          var result=await response.json();
          checkSession(auth,user);
          if(!result.ok)throw Error(result.error||'UNAVAILABLE');
          frame.contentWindow.postMessage({channel:'timetable-handoff',id:m.id,result:result},HANDOFF_ORIGIN);
        }catch(error){
          if(frame!==handoffFrame)return;
          if(error.message==='SESSION_CHANGED'){disposeTimetableHandoff();return;}
          var known=['FORBIDDEN','UNAUTHORIZED','CONFLICT','INVALID_DATA','INVALID_DATE','INVALID_OPERATION',
            'INVALID_ACTION','OVERLAP','NOT_FOUND','UNFINISHED_INPUT','NOT_ON_ROSTER','LINK_CHANGED','INTRANET_DENIED','SNAPSHOT_AMBIGUOUS','SNAPSHOT_INVALID',
            'SNAPSHOT_CHANGED','TEACHER_CHANGED','MATCH_CHANGED','BEFORE_ENROLLMENT','INVALID_TIME','NEED_ORIGINAL','NEED_REASON',
            'LOCKED','ROW_CONFLICT','PLAN_CHANGED','IN_PROGRESS','RESULT_UNKNOWN','INTRANET_UNAVAILABLE',
            'SOURCE_INCOMPLETE','TOO_MANY_MONTHS','TOO_MANY_ROWS'];
          frame.contentWindow.postMessage({channel:'timetable-handoff',id:m.id,
            error:known.includes(error.message)?error.message:'UNAVAILABLE'},HANDOFF_ORIGIN);
        }
        finally{clearTimeout(timeout);}
      });

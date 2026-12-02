      // Only this isolated frame can invoke the Firebase-only handoff endpoint.
      var handoffDialog=null,handoffFrame=null,handoffSession='',handoffUid='',handoffWatch=null,handoffReturnFocus=null;
      var HANDOFF_ORIGIN='https://sedubanpo.github.io';
      function openTimetableHandoff(){
        if(!authState.loggedIn||authState.isLookup){alert('로그인 후 시간표 매니저를 열어 주세요.');return;}
        if(handoffDialog&&handoffDialog.open)return;
        handoffSession=getScheduleSessionKey();handoffUid='';handoffReturnFocus=document.activeElement;
        handoffDialog=document.createElement('dialog');handoffDialog.setAttribute('aria-label','시간표 매니저');
        handoffDialog.style.cssText='padding:0;border:0;border-radius:10px;width:min(1400px,98vw);max-width:98vw;height:94dvh;max-height:94dvh;background:#fff;';
        handoffFrame=document.createElement('iframe');handoffFrame.title='시간표 매니저';handoffFrame.style.cssText='width:100%;height:100%;border:0;display:block';
        handoffFrame.src=HANDOFF_ORIGIN+'/timetable/handoff.html?v=20261202-3';
        handoffDialog.appendChild(handoffFrame);document.body.appendChild(handoffDialog);
        handoffDialog.addEventListener('cancel',function(e){e.preventDefault();if(handoffFrame)handoffFrame.contentWindow.postMessage({channel:'timetable-handoff',type:'close'},HANDOFF_ORIGIN);});
        handoffDialog.showModal();
        handoffWatch=setInterval(function(){if(handoffSession!==getScheduleSessionKey()||!authState.loggedIn)disposeTimetableHandoff();},300);
      }
      function disposeTimetableHandoff(){clearInterval(handoffWatch);handoffWatch=null;if(handoffDialog){handoffDialog.close();handoffDialog.remove();}handoffFrame=null;handoffDialog=null;if(handoffReturnFocus&&handoffReturnFocus.isConnected)handoffReturnFocus.focus();}
      window.addEventListener('message',async function(event){
        if(!handoffFrame||event.source!==handoffFrame.contentWindow||event.origin!==HANDOFF_ORIGIN)return;
        var m=event.data;if(!m||m.channel!=='timetable-handoff')return;
        if(handoffSession!==getScheduleSessionKey()||!authState.loggedIn||authState.isLookup){disposeTimetableHandoff();return;}
        if(m.type==='ready'){handoffFrame.contentWindow.postMessage({channel:'timetable-handoff',type:'init',date:attendanceDateKey(currentSheetName)},HANDOFF_ORIGIN);return;}
        if(m.type==='closed'){disposeTimetableHandoff();return;}
        if(typeof m.id!=='string'||m.id.length>30||!m.body||typeof m.body!=='object')return;
        var attendanceRequest=['attendanceDay','attendanceSave','attendanceCandidates'].includes(m.body.action);
        var frame=handoffFrame,session=handoffSession,controller=new AbortController(),timeout=setTimeout(function(){controller.abort();},attendanceRequest?30000:20000);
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
          var response=await fetch('https://asia-northeast3-fir-lms-prod.cloudfunctions.net/timetableHandoffApi',{
            method:'POST',cache:'no-store',signal:controller.signal,
            headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(m.body)
          });
          if(response.status===401)throw Error('UNAUTHORIZED');
          if(response.status===403)throw Error('FORBIDDEN');
          var result=await response.json();
          checkSession(auth,user);
          if(!result.ok)throw Error(result.error||'UNAVAILABLE');
          frame.contentWindow.postMessage({channel:'timetable-handoff',id:m.id,result:result},HANDOFF_ORIGIN);
        }catch(error){
          if(frame!==handoffFrame)return;
          if(error.message==='SESSION_CHANGED'){disposeTimetableHandoff();return;}
          var known=['FORBIDDEN','UNAUTHORIZED','CONFLICT','INVALID_DATA','INVALID_DATE','INVALID_OPERATION',
            'INVALID_ACTION','OVERLAP','NOT_FOUND','UNFINISHED_INPUT','NOT_ON_ROSTER','LINK_CHANGED'];
          frame.contentWindow.postMessage({channel:'timetable-handoff',id:m.id,
            error:known.includes(error.message)?error.message:'UNAVAILABLE'},HANDOFF_ORIGIN);
        }
        finally{clearTimeout(timeout);}
      });

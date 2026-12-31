(function(root){
  'use strict';
  const R=root.TimetableAlimtalk;
  // Display the exact server text, including whitespace, as selectable text.
  function messagePreview(text,channel='ATA'){
    const node=(tag,cls,label)=>{
      const el=document.createElement(tag);el.className=cls;
      if(label!==undefined)el.textContent=label;
      return el;
    };
    const sms=channel==='LMS',scene=node('div','notice-scene'+(sms?' notice-sms':''));
    const sender=node('div','notice-sender','에스학원');
    const avatar=node('span','notice-avatar','S');avatar.setAttribute('aria-hidden','true');
    sender.prepend(avatar);
    const bubble=node('div','notice-bubble'),strip=node('div','notice-strip',sms?'문자 메시지':'알림톡');
    const body=node('pre','notice-message');body.setAttribute('aria-label',sms?'문자 전용 본문':'실제 치환 본문');
    for(const piece of text.split(/(\d{2}:\d{2}\s*[–~]\s*\d{2}:\d{2}|\d{2}:\d{2} 도착 가능)/g)){
      body.append(/^\d{2}:\d{2}/.test(piece)?node('b','notice-time',piece):document.createTextNode(piece));
    }
    bubble.append(strip,body);
    if(!sms&&text.includes('수업 문의'))bubble.append(node('span','notice-inquiry','수업 문의'));
    scene.append(sender,bubble);return scene;
  }
  function mount({host,api,context,onMemoSaved,deadline=10000,previewDeadline=deadline}){
    let preview=null,selection=[],generation=0,busy=false,requestContext='';
    function current(g){if(g!==generation)return false;if(requestContext!==JSON.stringify(context())){reset();shell();host.append(el('p','학생·날짜·로그인 상태가 변경됐습니다. 다시 미리보기해 주세요.'));return false;}return true;}
    const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
    const button=(text,fn)=>{const b=el('button',text);b.type='button';b.onclick=fn;return b;};
    function reset(){generation++;preview=null;selection=[];busy=false;host.replaceChildren();}
    function shell(){host.replaceChildren();host.append(el('h3','알림톡 안내'));const note=el('p','받는 번호와 수업 시각을 확인해 주세요.');host.append(note);}
    function error(e,previewRead){
      const batch=root.TimetableBatchUI;
      if(batch?.sourceIssue?.(e)||['SNAPSHOT_OUTDATED','SNAPSHOT_REQUIRED'].includes(e?.code)&&batch?.sourceRecovery){
        preview=null;selection=[];shell();
        host.append(batch.sourceRecovery(e,context().date,()=>load()));
        if(['SNAPSHOT_OUTDATED','SNAPSHOT_REQUIRED'].includes(e.code)&&typeof root.setCardNoticeSource==='function'){
          host.append(button('실시간 명단 보기',()=>root.setCardNoticeSource('live')));
        }
        host.append(button('발송 결과 확인',()=>showResults()));return;
      }
      if(previewRead)shell();const messages={LIVE_CHANGED:'미리본 뒤 원본 시간표가 바뀌었습니다. 최신 본문을 다시 확인해 주세요.',SNAPSHOT_REQUIRED:'저장본을 불러오지 못했습니다. 최신 명단을 다시 확인해 주세요.',SNAPSHOT_OUTDATED:'시간표가 변경되었습니다. 새 본문을 다시 확인해 주세요.',MEMO_REVIEW_CHANGED:'비고 또는 수업 내용이 바뀌었습니다. 최신 본문을 다시 확인해 주세요.',RESULT_UNCERTAIN:'저장 결과를 확인하지 못했습니다. 미리보기를 다시 조회해 저장 여부를 확인하세요.',TIMEOUT:previewRead?'미리보기 조회 시간이 초과되었습니다. 잠시 후 다시 확인해 주세요.':'요청 시간이 초과되었습니다. 재발송 전에 발송 결과를 확인하세요.',AUTH_CONNECTION_FAILED:'로그인 연결을 불러오지 못했습니다.',TOKEN_UNAVAILABLE:'로그인 인증을 확인하지 못했습니다. 로그인 상태를 확인해 주세요.',NETWORK_UNAVAILABLE:'알림톡 서버에 연결하지 못했습니다. 네트워크 또는 브라우저 차단을 확인하세요.',INVALID_RESPONSE:'서버 응답을 해석하지 못했습니다.',UNAUTHORIZED:'허브 로그인 상태를 확인해 주세요.',FORBIDDEN:'반포관 실무자 권한을 확인할 수 없습니다. 시간표·데스크 접근 권한을 확인해 주세요.',SESSION_CHANGED:'학생·날짜·로그인 상태가 변경됐습니다.'};const code=e&&typeof e.code==='string'&&/^[A-Z_]{1,60}$/.test(e.code)?e.code:'UI_ERROR';const p=el('p','확인을 완료하지 못했습니다. '+(messages[code]||'확인 코드: '+code));p.setAttribute('role','alert');host.append(p,button('미리보기 다시 확인',()=>load()),button('발송 결과 확인',()=>showResults()));}
    async function run(fn,operationDeadline=deadline,previewRead=false){
      if(busy)return;
      busy=true;const g=++generation;requestContext=JSON.stringify(context());
      host.querySelectorAll('button').forEach(b=>b.disabled=true);
      let timer,renewDeadline;
      const timeout=new Promise((_,reject)=>{
        renewDeadline=()=>{
          clearTimeout(timer);
          timer=setTimeout(()=>reject(Object.assign(Error('TIMEOUT'),{code:'TIMEOUT'})),operationDeadline);
        };
        renewDeadline();
      });
      try{await Promise.race([fn(g,renewDeadline),timeout]);}
      catch(e){
        if(!current(g))return;
        if(!previewRead&&preview?.snapshotRef&&!preview.testMode&&['SNAPSHOT_OUTDATED','LIVE_CHANGED'].includes(e?.code)){
          // The server rejected the old plan before delivery. Only request a
          // new preview. Never retry a send, including on an unknown result.
          preview=null;selection=[];busy=false;
          return load(true);
        }
        error(e,previewRead);
      }
      finally{
        clearTimeout(timer);
        if(current(g)){generation++;busy=false;host.querySelectorAll('button').forEach(b=>{if(!b.dataset.locked)b.disabled=false;});}
      }
    }
    function locked(b){b.disabled=true;b.dataset.locked='true';return b;}
    function draw(p){
      shell();preview=p;
      if(p.snapshotAt)host.append(el('p',new Date(p.snapshotAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})+' 저장본 · 발송 직전에 원본 재확인'));
      if(p.snapshotDiffers)host.append(el('p','시간표가 바뀌었습니다. 최신 본문을 다시 확인해 주세요.'));
      if(p.snapshotRef?.source==='live'&&root.cardNoticeSource==='snapshot')host.append(el('p','저장 지연으로 최신 원본을 사용합니다. 발송 직전에 다시 확인합니다.'));
      if(p.testMode)host.append(el('p','관리자 테스트 전용 · '+(p.realScheduleTest?'실제 학생 일정':'가상 학생 일정')+' · '+p.testRecipient+' · 실제 학부모에게는 발송하지 않습니다.'));
      if(!p.rows?.length){host.append(el('p','확인할 학생이 없습니다.'));return;}
      for(const row of p.rows){
        const section=el('section');section.append(el('h4',(row.name||'학생 ID 미확인')+' · '+(row.date||p.date||'')));
        const receivers=el('fieldset');receivers.append(el('legend','받는 번호'));
        for(const r of row.choices||[]){const label=el('label');const check=el('input');check.type='checkbox';check.checked=(selection.find(t=>t.studentId===row.studentId)?.recipientIds||[]).includes(r.id);
          check.onchange=()=>{host.querySelector('.alimtalk-confirm')?.remove();preview=null;let target=selection.find(t=>t.studentId===row.studentId);if(!target){target={studentId:row.studentId,recipientIds:[]};selection.push(target);}target.recipientIds=check.checked?[...new Set([...target.recipientIds,r.id])]:target.recipientIds.filter(id=>id!==r.id);locked(send);void load();};
          label.append(check,document.createTextNode(' '+r.relation+' · '+r.masked+(r.channel==='LMS'?' · 문자 전용':'')));receivers.append(label);}
        if(!row.choices?.length)receivers.append(el('p','이 대상에게 보낼 수 있는 번호가 없습니다. 학생 원장의 연락처와 이 수업일의 수신자 설정을 확인해 주세요.'));
        section.append(receivers);
        for(const warning of row.memoWarnings||[]){const p=el('p',warning);p.className='notice-staff-note';section.append(p);}
        for(const r of row.reasons||[]){
          if(!row.choices?.length&&!row.memoReview&&r==='시간 메모 확인 필요')continue;
          const reason=el('p','보류 · '+r);reason.className='notice-hold';section.append(reason);
          if(r==='시간 메모 확인 필요')for(const detail of row.timeReviewDetails||[])section.append(el('p',detail));
        }
        if(row.memoReview){
          const memo=el('fieldset');memo.append(el('legend','시간표 원본 비고'));
          for(const text of row.memoReview.notes)memo.append(el('p',text));
          const schedule=row.variables?.['#{수업목록}'];
          if(schedule){
            const summary=el('details');summary.append(el('summary','안내할 수업 시각'),el('pre',schedule));memo.append(summary);
          }
          if(row.memoReview.persisted){
            memo.append(el('p','확인 완료 · 저장됨. 수업 내용이 바뀌면 다시 확인합니다.'));
          }else{
            const approve=button('비고 확인 · 승인 저장',async()=>{
              if(!preview?.previewId||busy)return;
              const id=preview.previewId;
              preview=null;locked(approve);locked(send);approve.textContent='승인 저장 중…';
              let saved=false;
              await run(async g=>{
                const result=await api('saveMemoReview',{previewId:id,confirmed:true});
                if(!result?.saved)throw Object.assign(Error(),{code:'RESULT_UNCERTAIN'});
                if(current(g))saved=true;
              },28000);
              if(!saved&&approve.isConnected)approve.textContent='저장 결과 확인 필요';
              if(saved&&onMemoSaved){
                host.replaceChildren(el('h3',row.name+' · 비고 승인 저장 완료'),el('p','발송 명단에서 이 학생의 수신 상태를 확인하고 있습니다.'));
                await onMemoSaved(row.studentId);
              }else if(saved)await load();
            });
            approve.className='memo-approve primary';memo.append(approve);
          }
          section.append(memo);
        }
        for(const r of row.excluded||[])section.append(el('p','제외 · '+r.reason));
        if(row.messageText){section.append(messagePreview(row.messageText,'LMS'));}
        if(row.text&&(!row.messageText||row.recipients.some(r=>r.channel!=='LMS'))){section.append(messagePreview(row.text));}
        host.append(section);
      }
      const c=p.counts||{students:0,messages:0,numbers:0};host.append(el('p','학생 '+c.students+'명 · 메시지 '+c.messages+'건 · 수신번호 '+c.numbers+'개'));
      const send=button(p.testMode?'관리자 번호로 테스트 발송':(context().audience==='student'?'학생 본인에게 발송':'학부모에게 발송'),()=>confirmSend(false));send.className='send-action';
      if(p.sendEnabled===false)host.append(el('p','실제 발송은 아직 비활성화되어 있습니다. 관리자 테스트 번호 지정 후 활성화합니다.'));
      if(p.snapshotDiffers||p.sendEnabled===false||!p.previewId||!c.messages||p.rows.some(r=>r.reasons.length))locked(send);
      host.append(send,button('발송 결과',()=>showResults()));
    }
    async function load(renewed=false){return run(async(g,renewDeadline)=>{const ctx=context();preview=null;shell();host.append(el('p','받는 번호와 수업 일정을 확인하고 있습니다…'));if(!ctx.studentId){selection=[];draw({date:ctx.date,rows:[{name:ctx.name,date:ctx.date,reasons:['현재 시간표는 이름 기반입니다. 원본 셀과 학생 ID를 확인한 매핑이 필요합니다.','서버·연락처 연결 전에는 발송할 수 없습니다.'],excluded:[],choices:[],recipients:[]} ]});return;}
      const initial=!selection.length||selection[0].studentId!==ctx.studentId;
      if(initial)selection=[{studentId:ctx.studentId,recipientIds:[]}];
      const read=()=>api('preview',{date:ctx.date,...(initial&&!selection[0].recipientIds.length?{selectOnlyRecipient:true}:{}),targets:selection.map(t=>({...t,recipientIds:[...t.recipientIds]}))});
      let p=await read();
      if(!current(g))return;
      const row=p.rows?.length===1?p.rows[0]:null;
      if(!p.testMode&&row?.studentId===ctx.studentId&&['student','guardian'].includes(ctx.audience)){
        const target=selection[0],only=row.choices?.length===1?row.choices[0]:null;
        let again=false;
        if(initial&&only&&(ctx.audience==='student'?only.id==='student':['mother','father'].includes(only.id))){
          target.recipientIds=[only.id];again=!row.recipients?.some(r=>r.id===only.id);
        }
        if(again){renewDeadline();p=await read();if(!current(g))return;}
      }
      draw(p);
      if(renewed)host.prepend(el('p','시간표 변경을 반영했습니다. 받는 분과 새 본문을 다시 확인해 주세요.'));
    },previewDeadline,true);}
    function confirmSend(confirmChanges){
      if(!preview)return;const p=preview,c=p.counts;const box=el('div');box.className='alimtalk-confirm';box.setAttribute('role','group');box.setAttribute('aria-label','알림톡 발송 확인');
      if(!p.testMode)for(const row of p.rows)box.append(el('p',row.name+' · '+row.date+' · '+(row.recipients||[]).map(r=>r.relation+' '+r.masked+(r.channel==='LMS'?' · 문자 전용':'')).join(', ')));
      if(p.testMode)box.append(el('p','선택한 관리자에게만 실제 알림톡을 발송합니다. '+(p.realScheduleTest?'실제 학생 일정입니다.':'가상 학생 일정입니다.')));
      box.append(el('p',c.students+'명의 하루 수업 안내 '+c.messages+'건을 '+c.numbers+'개 번호로 요청합니다. API 접수는 수신 완료나 읽음을 뜻하지 않습니다.'));
      const commit=button('확인 후 발송 요청',()=>run(async g=>{
        if(preview!==p)return;
        const r=await api('send',{previewId:p.previewId,confirmChanges});if(!current(g))return;
        if(r.changed){preview=null;shell();host.append(el('p','미리보기 이후 일정 또는 수신자 정보가 변경됐습니다. 다시 미리보기해 주세요.'));changes(r.previous?.rows,r.current?.rows);host.append(button('최신 미리보기',()=>load()));return;}
        if(r.requiresChangeConfirmation){shell();host.append(el('p','이전에 안내한 일정과 다릅니다. 변경 내용을 확인하세요.'));changes(r.changes.map(x=>({text:x.previous})),r.changes.map(x=>({text:x.current})));host.append(button('변경 내용 확인 후 재안내',()=>confirmSend(true)));return;}
        preview=null;renderResults(r.results);
      },p.testMode?deadline:previewDeadline));box.append(commit,button('취소',()=>box.remove()));host.querySelector('.alimtalk-confirm')?.remove();host.append(box);commit.focus();
    }
    function changes(before=[],after=[]){host.append(el('h4','이전 안내'));before.forEach(x=>host.append(el('pre',x.text||'')));host.append(el('h4','현재 안내'));after.forEach(x=>host.append(el('pre',x.text||'')));}
    function renderResults(rows){shell();host.append(el('h4','발송 결과'));if(!rows.length)host.append(el('p','알림톡 이력이 없습니다. 수동 전달 기록과는 별도입니다.'));
      for(const r of rows){const line=el('section');
        line.append(el('p',[r.date,r.relation,r.masked,r.channel==='LMS'?'문자':''].filter(Boolean).join(' · ')));
        const state=el('strong',(r.state==='DELIVERED'?'✓ ':'')+(({CHECKING:'문자 대체 결과 확인 중',DELIVERED:'대체 문자 수신 완료',FAILED:'대체 문자 발송 실패',NOT_SENT:'대체 문자 미발송'})[r.fallbackResult]||R.historyLabel(r)));
        state.className=r.state==='DELIVERED'?'delivery-success':'delivery-state';line.append(state);
        if(r.errorCode)line.append(el('p','오류 코드: '+r.errorCode));if(r.messageId)line.append(el('p','메시지 ID: '+r.messageId));if(r.groupId)line.append(el('p','그룹 ID: '+r.groupId));
        if(r.text){const details=el('details');details.append(el('summary','전송 내용 이력'),el('pre',r.messageText||r.text));line.append(details);}
        if(['UNKNOWN','REQUESTING','ACCEPTED','PROCESSING'].includes(r.state))line.append(button('서버에서 결과 확인',()=>run(async g=>{const result=await api('reconcile',{id:r.id});if(current(g))renderResults([result]);})));
        host.append(line);}
      host.append(button('알림톡 미리보기',()=>load()));
    }
    async function showResults(){
      preview=null;
      return run(async(g,renewDeadline)=>{
        const ctx=context();
        if(!ctx.studentId){shell();host.append(el('p','학생 ID 연결 전에는 알림톡 이력을 조회할 수 없습니다.'));return;}
        const {results}=await api('results',{date:ctx.date,studentIds:[ctx.studentId]});
        if(!current(g))return;
        renderResults(results);
        let deferred=false;
        for(const [index,row] of results.entries()){
          if(row.fallbackResult!=='CHECKING'||!['REQUESTING','UNKNOWN','ACCEPTED','PROCESSING'].includes(row.state))continue;
          renewDeadline();
          try{results[index]=await api('reconcile',{id:row.id});}
          catch{deferred=true;}
          if(!current(g))return;
          renderResults(results);
        }
        if(deferred)host.append(el('p','대체 문자 결과 조회가 지연됐습니다. 잠시 후 다시 확인해 주세요.'));
      });
    }
    function refreshPreview(){
      if(!preview?.snapshotRef||preview.testMode||busy||requestContext!==JSON.stringify(context()))return false;
      preview=null;selection=[];void load(true);return true;
    }
    return {load,showResults,reset,refreshPreview};
  }
  root.TimetableAlimtalkUI={mount,messagePreview};
})(globalThis);

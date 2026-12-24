// Manager-only view inside the existing status dialog. Input is a server-scoped,
// read-only projection. No local storage, teacher selection changes or mark action.
(() => {
  'use strict';
  window.createTeacherConfirmationDetail=function(panel,add,stamp) {
    let selected='students',data=null;
    const stats=add(panel,'div','','tcd-stats');
    const tabs=add(panel,'div','','tcd-tabs');
    tabs.setAttribute('role','group');
    tabs.setAttribute('aria-label','변경 이력 보기');
    const students=add(tabs,'button','학생별 변경');
    const checks=add(tabs,'button','강사 확인 기록');
    const scroll=add(panel,'div','','tcd-scroll');
    scroll.tabIndex=0;
    scroll.setAttribute('role','region');
    const studentRows=add(scroll,'div','','tcd-students');
    const checkRows=add(scroll,'div','','tcd-checks');
    const fields=['time','subject','type','room','status','arrival','attendance'];
    const when=(parent,value,full=true)=>{
      const time=add(parent,'time',full?stamp(value).join(' '):stamp(value)[1]);
      time.dateTime=new Date(value).toISOString();
      return time;
    };
    function switchTo(tab,reset=true) {
      selected=tab;
      const first=tab==='students';
      students.setAttribute('aria-pressed',String(first));
      checks.setAttribute('aria-pressed',String(!first));
      studentRows.hidden=!first;
      checkRows.hidden=first;
      scroll.setAttribute('aria-label',first?'학생별 변경 내역':'시각별 확인 기록');
      if(reset)scroll.scrollTop=0;
    }
    students.type=checks.type='button';
    students.onclick=()=>switchTo('students');
    checks.onclick=()=>switchTo('checks');
    function lesson(parent,label,items,reference,empty='배정 없음') {
      const row=add(parent,'div','','tcd-lesson');
      add(row,'span',label,'tcd-label');
      const content=add(row,'div','','tcd-values');
      if(!items?.length)add(content,'span',empty,'tcd-empty-value');
      (items||[]).forEach((lesson,i)=>{
        const line=add(content,'div','','tcd-slots');
        for(const key of fields) {
          if(!lesson[key])continue;
          const different=reference&&reference[i]?.[key]!==lesson[key];
          add(line,different?'mark':'span',lesson[key],'tcd-'+key);
        }
      });
    }
    function compare(parent,item,recorded=false) {
      if(item.review) {
        add(parent,'p','원본 확인이 필요합니다. 학생이나 수업을 정확히 대조할 수 없습니다.','tcd-note');
        return;
      }
      const block=add(parent,'div','','tcd-compare');
      lesson(block,'발송',item.before);
      if(item.lastConfirmed&&!item.recheckOnly&&!item.lastConfirmed.review)lesson(block,'직전 확인',item.lastConfirmed.after);
      lesson(block,recorded?'확인 당시':'현재',item.after,item.before);
    }
    function fact(parent,item) {
      const text=item.review?'원본 확인 필요':window.teacherScheduleChanges.difference(item);
      add(parent,'p',text,'tcd-fact');
    }
    function history(parent,group,item,eventsByName) {
      const events=[];
      for(const e of group?.events||[]) {
        events.push(e);
        if(e.latestAt&&e.latestAt>e.at)events.push({kind:'repeat',at:e.latestAt,after:e.after});
      }
      if(item?.sentAt&&!events.some(e=>['sent','resent','repeat'].includes(e.kind)&&e.at===item.sentAt))
        events.push({kind:'sent',at:item.sentAt,after:item.before});
      events.push(...(eventsByName.get(item?.name||group?.name)||[]));
      if(!events.length)return;
      const details=add(parent,'details','','tcd-history');
      const summary=add(details,'summary','발송·변경 이력');
      add(summary,'span',events.length+'건');
      const track=add(details,'ol','','tcd-timeline');
      const types={sent:'시간표 발송',resent:'다시 발송',repeat:'같은 수업 재발송',observed:'변경 감지',checked:'강사 확인'};
      for(const e of events.sort((a,b)=>b.at-a.at)) {
        const step=add(track,'li','','tcd-step');
        step.dataset.event=e.kind;
        const heading=add(step,'div','','tcd-event-title');
        add(heading,'strong',types[e.kind]);
        when(heading,e.at);
        if(e.review) {add(step,'p','원본 확인 필요','tcd-note');continue;}
        if(e.before&&e.kind!=='checked') {
          if(e.after.length)fact(step,e);
          lesson(step,'이전',e.before);
        }
        lesson(step,e.kind==='checked'?'확인 당시':e.kind==='observed'?'변경':'안내',e.after,e.before,
          e.kind==='observed'?'안내 목록에서 제외':'배정 없음');
        if(e.kind==='observed'&&!e.after.length)
          add(step,'p','당시 안내 기록에는 제외 사유가 남아 있지 않습니다.','tcd-note');
      }
    }
    function student(item,group,eventsByName) {
      const section=add(studentRows,'section','','tcd-student-row');
      const title=add(section,'div','','tcd-row-title');
      add(title,'h3',item.name,'tcd-student');
      add(title,'span',item.title,'tcd-kind');
      const badge=add(title,'span','','tcr-flag');
      if(data.unavailable) {
        badge.textContent='기록 조회 오류';
        section.dataset.state='error';
      } else if(item.confirmedAt) {
        badge.textContent='확인 완료';
        when(badge,item.confirmedAt,false);
        section.dataset.state='confirmed';
      } else {
        const uncertain=item.recheckOnly||(data.checks[0]&&!data.checks[0].items);
        badge.textContent=uncertain?'재확인 필요':item.lastConfirmed?'확인 후 변경':'미확인';
        section.dataset.state='pending';
      }
      const last=item.lastConfirmed;
      if(last&&!item.review&&!last.review&&JSON.stringify(last.after)!==JSON.stringify(item.after)) {
        const revised={before:last.after,after:item.after,title:item.title};
        const text=window.teacherScheduleChanges.difference(revised);
        add(section,'p','직전 확인 이후 · '+text,'tcd-fact');
      } else fact(section,item);
      compare(section,item);
      const bottom=add(section,'div','','tcd-row-bottom');
      if(!item.review)history(bottom,group,item,eventsByName);
      if(item.lastConfirmed) {
        const prior=add(bottom,'span','직전 확인 ','tcd-previous');
        when(prior,item.lastConfirmed.at);
      } else if(item.sentAt) {
        const sent=add(bottom,'span','발송 ','tcd-previous');
        when(sent,item.sentAt);
      }
    }
    function receipt(record,idx) {
      const details=add(checkRows,'details','','tcd-receipt');
      details.dataset.at=String(record.confirmedAt);
      const head=add(details,'summary','');
      const header=add(head,'span','','tcd-receipt-title');
      add(header,'strong',idx?'이전 확인':'최근 확인');
      when(header,record.confirmedAt);
      add(header,'b',record.changeCount+'건');
      if(!record.items) {
        add(details,'p',record.legacy?'이전 기록에는 확인 시각과 건수만 남아 있습니다.':
          '당시 확인한 학생별 내용을 불러오지 못했습니다.','tcd-note');
        return;
      }
      for(const item of record.items) {
        const entry=add(details,'div','','tcd-item');
        if(item.unresolved) {
          add(entry,'p','발송 기록에서 학생을 식별할 수 없어 세부 내용을 표시하지 않습니다.','tcd-note');
          continue;
        }
        const title=add(entry,'div','','tcd-row-title');
        add(title,'h3',item.name,'tcd-student');
        add(title,'span',item.title,'tcd-kind');
        fact(entry,item);
        compare(entry,item,true);
      }
    }
    function show(result,at) {
      const initial=!data;
      const offset=scroll.scrollTop;
      const opened=new Set([...checkRows.querySelectorAll('details[open]')].map(n=>n.dataset.at));
      const studentName=el=>el.closest('section')?.querySelector('.tcd-student')?.textContent;
      const histories=new Set([...studentRows.querySelectorAll('details[open]')].map(studentName));
      const focused=scroll.contains(document.activeElement)?document.activeElement.closest('details'):null;
      const activeTime=focused?.dataset.at,activeName=focused&&studentName(focused);
      data=result;
      stats.replaceChildren();
      studentRows.replaceChildren();
      checkRows.replaceChildren();
      const total=data.changes.length;
      const done=data.changes.filter(c=>c.confirmedAt).length;
      const recent=data.checks[0];
      const label=add(stats,'strong',data.unavailable?'강사 확인 기록을 불러오지 못했습니다':
        !total?'현재 발송 내용과 차이가 없습니다':
        recent&&!recent.items?'현재 변경 '+total+'건 · 재확인 필요':
        '현재 변경 '+total+'건 중 '+done+'건 확인');
      label.className=data.confirmedAt?'tcd-complete':'';
      if(!data.unavailable) {
        const hint=add(stats,'span',recent?'최근 확인 ':'아직 확인한 기록이 없습니다.');
        if(recent)when(hint,recent.confirmedAt);
      }
      students.textContent='학생별 변경';
      checks.textContent='강사 확인 기록';
      add(students,'span',String(total));
      add(checks,'span',String(data.checks.length));
      if(total&&done===total&&!data.confirmedAt)
        add(studentRows,'p','확인 후 변경 목록의 구성이 달라졌습니다. 현재 목록을 다시 확인해야 합니다.','tcd-note');
      if(data.historyPartial)add(studentRows,'p','일부 변경 이력을 불러오지 못했습니다. 확인 가능한 내역만 표시합니다.','tcd-note');
      if(recent&&!recent.items)add(studentRows,'p',recent.legacy?'직전 확인에는 학생별 기록이 없어 현재 내용과 대조할 수 없습니다.':
        '직전 확인 내용을 불러오지 못해 학생별 확인 범위를 대조할 수 없습니다.','tcd-note');
      const groups=new Map(data.history.map(g=>[g.name,g]));
      const events=new Map();
      for(const check of data.checks)for(const item of check.items||[]) {
        if(item.unresolved)continue;
        if(!events.has(item.name))events.set(item.name,[]);
        events.get(item.name).push({...item,at:check.confirmedAt,kind:'checked'});
      }
      const ordered=[...data.changes].sort((a,b)=>Number(!!a.confirmedAt)-Number(!!b.confirmedAt));
      for(const item of ordered) {
        student(item,groups.get(item.name),events);
        groups.delete(item.name);
        events.delete(item.name);
      }
      for(const name of events.keys()) {
        if(!groups.has(name))groups.set(name,{name,events:[],current:null});
      }
      if(groups.size)add(studentRows,'h3','현재 차이가 없는 학생 · '+groups.size+'명','tcd-past-title');
      for(const g of groups.values()) {
        const section=add(studentRows,'section','','tcd-student-row tcd-past');
        add(section,'h3',g.name,'tcd-student');
        if(g.current)lesson(section,'현재',g.current);
        history(section,g,null,events);
      }
      if(!total&&!groups.size)add(studentRows,'p','현재 비교할 학생별 변경 내역이 없습니다.','tcr-empty');
      if(!recent)add(checkRows,'p',data.unavailable?'확인 기록을 조회할 수 없습니다.':'이 강사가 ‘확인 완료’를 누르면 당시 변경 내용과 확인 시각이 여기에 남습니다.','tcr-empty');
      data.checks.forEach(receipt);
      switchTo(at?'checks':initial?'students':selected,false);
      panel.hidden=false;
      let active;
      for(const entry of studentRows.querySelectorAll('.tcd-history')) {
        entry.open=histories.has(studentName(entry));
        if(activeName===studentName(entry))active=entry;
      }
      const target=at&&[...checkRows.children].find(n=>n.dataset.at===String(at));
      for(const entry of checkRows.querySelectorAll('.tcd-receipt')) {
        entry.open=initial?(target?entry===target:entry===checkRows.firstElementChild):opened.has(entry.dataset.at);
        if(activeTime===entry.dataset.at)active=entry;
      }
      scroll.scrollTop=initial?0:offset;
      if(target) {
        scroll.scrollTop=target.getBoundingClientRect().top-scroll.getBoundingClientRect().top;
        target.querySelector('summary').focus({preventScroll:true});
      } else if(active)active.querySelector('summary').focus({preventScroll:true});
    }
    function clear() {
      panel.hidden=true;
      stats.replaceChildren();
      studentRows.replaceChildren();
      checkRows.replaceChildren();
      data=null;
      selected='students';
    }
    return {show,clear};
  };
})();

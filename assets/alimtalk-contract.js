/* Shared image-card / Alimtalk rules. No credentials, contacts or transport. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.TimetableAlimtalk=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const templateId='KA01TP261031071126880OfXypO8g3NZ';
  const pfId='KA01PF261023080711057TMM3XbQDxHN';
  const templateName='반포관 등원 안내 알림톡';
  // Exact text observed in the SOLAPI template API on 2026-11-06. Recheck server-side before send.
  const content="[에스학원 수업 일정 안내]\n#{학생명} 학생의 수업 안내드립니다.\n\n▶ 수업일: #{수업일}\n▶ 등원 시각: #{등원시각}\n\n[수업 안내: 과목·시간·강사·관·강의실]\n#{수업목록}\n\n수업 일정에 관한 변경 문의는 아래 ‘수업 문의’ 버튼을 이용해 주세요 💬\n\n전과목, 소수 정예 수업\n 💫 반포 에스학원";
  const labels={REQUESTING:'요청 중',ACCEPTED:'접수',PROCESSING:'처리 중',DELIVERED:'수신 완료',FAILED:'실패',NOT_ACCEPTED:'미접수 확인',UNKNOWN:'결과 확인 필요'};
  // Parse only a proven lesson prefix. A student's memo mentioning a teacher is not a header.
  function studentNameKey(value){
    return String(value||'').trim().replace(/([가-힣])([A-Z])$/,(_,last,suffix)=>last+suffix.toLowerCase());
  }
  function studentNameSpellings(value){
    const key=studentNameKey(value);
    return /[가-힣][a-z]$/.test(key)?[key,key.slice(0,-1)+key.slice(-1).toUpperCase()]:[key];
  }
  // Some older rosters separate the homonym suffix from the name. Only
  // join it immediately before a school field, never inside a status or note.
  function noticeStudentText(raw){
    return raw.replace(/^([가-힣]{2,5})\s+([a-z])(\s+)(\S+)/i,(prefix,name,suffix,space,school)=>{
      if(!/^[가-힣A-Za-z·]+[초중고]\d*$/.test(school)&&!internationalSchoolGrade(school)&&!isKisJejuGrade(school))return prefix;
      return name+suffix+space+school;
    });
  }
  function parseRoomLabel(value){
    const match=String(value||'').trim().match(/^(?:(본관|[123]관)\s*(?:-\s*)?)?(\d+강의실|스터디카페)$/);
    return match?{building:match[1]||'본관',room:match[2]}:null;
  }
  function isKisJejuGrade(value){
    return /^KIS제주(?:[1-9]|1[0-2]|20[0-9]{2})$/.test(String(value||''));
  }
  function internationalSchoolGrade(school) {
    var match = String(school || "").match(/^([가-힣A-Za-z][가-힣A-Za-z0-9.·-]*)[Gg]([1-9]|1[0-2])$/);
    return match ? { school: match[1], grade: match[2] } : null;
  }
  function isRemoteType(value){
    return /줌|zoom|비대면|온라인/i.test(value||'');
  }
  function parseLessonHeader(value){
    const text=String(value||'').trim();
    // Stored grids may flatten the subject, type and supervisor cells into one string.
    const activity=text.match(/^(클리닉|식사|자습|자기주도(?:\s*학습)?|자율\s*학습)(?:\s+자습(?:\s+(?:자습|자기주도(?:\s*학습)?|자율\s*학습))?)?$/);
    if (activity) {
      const subject=/^(클리닉|식사)$/.test(activity[1])?activity[1]:'자기주도학습';
      return {subject,type:'자습',teacher:'',note:''};
    }
    const type=/^(개별정규|개별|정규|[1-9][0-9]*:1|특강|보강|보충|직보|상담|줌|zoom)$/i;
    // A tab separates original sheet fields. This distinguishes an unlisted
    // subject from a school-less student's name before an attendance status.
    const fields=text.split('\t');
    const typed=fields.length>=3 && /^(?:[가-힣A-Za-z]+)\s*T$/.test(fields[2].trim()) &&
      (type.test(fields[1])||isRemoteType(fields[1])||fields[1]==='컨설팅');
    if(typed && fields[0].trim()){
      return {subject:fields[0].trim(),type:/^zoom$/i.test(fields[1])?'줌':fields[1],teacher:fields[2].trim().replace(/\s*T$/,''),note:fields.slice(3).join(' ').trim()};
    }
    const match=text.match(/^(.*?)\s*([가-힣A-Za-z]+)\s*T(?=$|\s|[,，:：])/);
    if(!match)return null;
    // A student with suffix T followed by their school is a student row.
    if(!match[1].trim()){
      const next=text.slice(match[0].length).trim().split(/\s+/)[0];
      if(/[초중고]\d+$/.test(next)||internationalSchoolGrade(next)||isRetakerLabel(next)||isHomeschoolLabel(next)||isEducationOfficeYear(next))return null;
    }
    const tokens=match[1].trim().split(/\s+/).filter(Boolean);
    const subject=/^(수학|수II|수I|수1|수2|미적|기하|확통|과학|물리|물리학|화학|생명과학|생명|지구과학|물|화|생|지|국어|언매|화작|영어|사회|한국사|역사|사탐|생활과윤리|윤리와사상|생윤|윤사|지리|한국지리|세계지리|한지|세지|사회문화|사문|정치와법|정법|경제|동아시아사|동사|세계사|컨설팅|클리닉|면접)(?:[12ⅠⅡ])?$/;
    // Older snapshots have only spaces. Ratios and individual lesson types
    // are unambiguous even without the original columns.
    if(tokens.length===2 && !subject.test(tokens[0]) && !type.test(tokens[0]) &&
       /^[\p{L}][\p{L}\p{N}·&()+/-]*$/u.test(tokens[0]) &&
       /^(?:[1-9][0-9]*:1|개별|개별정규)$/.test(tokens[1])){
      return {subject:tokens[0],type:tokens[1],teacher:match[2],note:text.slice(match[0].length).replace(/^[\s,，:：]+/,'').trim()};
    }
    const remoteType=tokens.filter(t=>!subject.test(t)).join(' ');
    if(isRemoteType(remoteType) && tokens.filter(t=>subject.test(t)).length===1){
      return {subject:tokens.find(t=>subject.test(t)),type:/^zoom$/i.test(remoteType)?'줌':remoteType,teacher:match[2],note:text.slice(match[0].length).replace(/^[\s,，:：]+/,'').trim()};
    }
    if(tokens.some(t=>!subject.test(t)&&!type.test(t)))return null;
    // 컨설팅 is a subject in "개별 컨설팅" and the lesson type in "수학 컨설팅".
    const consulting=tokens.length===2&&tokens.includes('컨설팅')&&tokens.some(t=>t!=='컨설팅'&&subject.test(t));
    const subjects=tokens.filter(t=>subject.test(t)&&!(consulting&&t==='컨설팅'));
    const types=consulting?['컨설팅']:tokens.filter(t=>type.test(t));
    if(subjects.length>1||types.length>1)return null;
    return {subject:subjects[0]||'',type:/^zoom$/i.test(types[0])?'줌':types[0]||'',teacher:match[2],note:text.slice(match[0].length).replace(/^[\s,，:：]+/,'').trim()};
  }
  function activityLabel(row){
    if (row.type!=='자습'||row.teacher) return '';
    if (row.subject==='자기주도학습') return '자기주도학습(자습)';
    return row.subject==='클리닉'||row.subject==='식사'?row.subject:'';
  }
  function exclusion(row){
    if(row.generated===true||row.isBreak===true)return '자동 생성 공강';
    const s=String(row.status||'').trim();
    if(['결석예고','결석','당일취소','당취','휴강'].includes(s))return s;
    return '';
  }
  function time(s){if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(s)))return NaN;return Number(s.slice(0,2))*60+Number(s.slice(3));}
  function clock(n){return String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');}
  function validDate(d){return /^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;}
  // A clock without 오전/오후 is resolved only against this lesson's grid block.
  // Attendance lateness does not change the scheduled lesson category.
  function scheduleStatus(status){const s=String(status||'').trim();return s==='지각'?'정규':s;}
  function lessonStatusLabel(status,todayOnly){
    const labels={정규:'정규',보충:'보충',보강:'보강',결석보강:'결석보강',당취보충:'당취보충',일반보충:'보충',오늘만:'오늘만',첫수업:'첫수업',신규생:'신규생'};
    const label=Object.hasOwn(labels,status)?labels[status]:'';
    return todayOnly&&label!=='오늘만'?[label,'오늘만'].filter(Boolean).join(' · '):label;
  }
  // Retaker labels are academic fields. Do not search free-text notes for them.
  function isRetakerLabel(value){
    return /^(?:고3@|재수(?:생|[12])?|삼수(?:생)?|교육청(?:[123](?:학년)?)?)$/.test(String(value||'').replace(/\s+/g,''));
  }
  function isEducationOfficeYear(label){
    return /^교육청(?:19|20)[0-9]{2}$/.test(String(label||''));
  }
  function isHomeschoolLabel(label){
    return /^홈스쿨(?:링)?[1-6]$/.test(String(label||''));
  }
  function directorySchoolKey(school,grade){
    const name=String(school||'').trim();
    const level=String(grade||'').trim();
    // The directory keeps the G marker in the grade field. Never infer it from a name or memo.
    const international=internationalSchoolGrade(name+level);
    if(international && international.school===name)return name+'G'+international.grade;
    if(isKisJejuGrade(name+level)||isEducationOfficeYear(name+level))return name+level;
    if(isRetakerLabel(name)||isRetakerLabel(level)||isRetakerLabel(name+level))return '재수생';
    const digit=level.match(/^(?:초|중|고)?([1-6])(?:학년)?$/);
    if(!name||!digit)return '';
    const key=name.replace(/고등학교$/,'고').replace(/중학교$/,'중').replace(/초등학교$/,'초')+digit[1];
    // Do not turn a trailing G in a different school's name into a grade prefix.
    return internationalSchoolGrade(key)?'':key;
  }
  // Each grid cell is scoped before adjacent lessons are merged. Only a dated
  // heading starts a new entry; dates mentioned inside an explanation do not.
  function timeNoteForDate(note,date,keepHeading){
    const text=String(note||'').trim();
    if(!text||!validDate(date))return text;
    const heading=/(?:^|[;,，\n]|\s+\/\s+)\s*(?:(\d{4})-(\d{1,2})-(\d{1,2})|(?:(\d{4})\s*[/년]\s*)?(\d{1,2})\s*[/월]\s*(\d{1,2})일?)(?!\d)(?:\s*\([월화수목금토일](?:요일)?\))?/g;
    const entries=[...text.matchAll(heading)];
    if(!entries.length)return text;
    const kept=[text.slice(0,entries[0].index)];
    entries.forEach((entry,index)=>{
      const body=text.slice(entry.index+entry[0].length,entries[index+1]?.index??text.length);
      const month=Number(entry[2]||entry[5]),day=Number(entry[3]||entry[6]);
      const targetYear=Number(date.slice(0,4));
      let year=Number(entry[1]||entry[4]||targetYear);
      if(!entry[1]&&!entry[4]){
        const distance=month-Number(date.slice(5,7));
        if(distance>6)year--;
        if(distance< -6)year++;
      }
      const key=[year,String(month).padStart(2,'0'),String(day).padStart(2,'0')].join('-');
      const effectiveFrom=/^\s*(?:부터|이후)/.test(body)&&key<=date;
      const effectiveUntil=/^\s*까지/.test(body)&&date<=key;
      const oneDayOnly=body.includes('오늘만');
      // Keep ambiguous date ranges for review rather than discard an applicable instruction.
      if(!validDate(key)||key===date||/^\s*[-~～–]/.test(body)||(!oneDayOnly&&(effectiveFrom||effectiveUntil)))kept.push(keepHeading ? entry[0]+body : body);
    });
    return kept.join(' ').trim();
  }
  // Match complete, confirmed change records. Compare their intended lessons
  // only after contiguous cells and ordinary minute-level notes are resolved.
  function confirmedChange(scoped,date){
    const text=scoped.replace(/[,，]?\s*담당자\s*[:：]\s*[가-힣]{1,8}\s*$/,'').trim();
    if(!/^확정[\s,，]/.test(text)||!validDate(date))return null;
    const body=text.replace(/^확정[\s,，]+/,'').replace(/\s+/g,'').replace(/，/g,',');
    const reason='(?:(?:시험|내신)기간(?:으로인해|이라서?|때문에))?';
    const range='(\\d{1,2})시?[-~～–](\\d{1,2})시?';
    const subject='([가-힣A-Za-zⅠⅡ0-9]+?)';
    const move=new RegExp('^(?:오늘만,?)?'+reason+'([월화수목금토일])요일'+range+subject+'(?:수업)?[을를]([월화수목금토일])요일'+range+'(?:으)?로(?:변경|진행)[.]?$').exec(body);
    if(move){
      const [,from,oldStart,oldEnd,name,to,start,end]=move;
      const weekday='일월화수목금토'[new Date(date+'T00:00:00Z').getUTCDay()];
      return {applicable:to===weekday&&from!==to&&Number(oldStart)<=23&&Number(oldEnd)<=24,
        blocks:[{name,start,end}]};
    }
    const replace=new RegExp('^(?:(?:1회성|일회성)추가수업,?)?'+reason+range+subject+'(?:\\[[가-힣A-Za-z]+\\])?(?:수업)?대신'+subject+'(\\d+)시간추가,?기존'+subject+'(?:수업)?시간은'+range+'(\\d+)시간만진행[.]?$').exec(body);
    if(!replace)return null;
    const [,start,end,,replacement,hours,regular,lastStart,lastEnd,lastHours]=replace;
    return {applicable:true,blocks:[
      {name:replacement,start,end,hours:Number(hours),status:'오늘만'},
      {name:regular,start:lastStart,end:lastEnd,hours:Number(lastHours),status:'정규'}
    ]};
  }
  function changeMatches(change,blocks,sourceId){
    function hourMatches(minutes,hour){
      const h=Number(hour);
      return minutes%60===0&&(minutes===h*60||(h>=1&&h<=12&&minutes===((h%12)+12)*60));
    }
    if(!change.applicable)return false;
    const matched=change.blocks.map(spec=>blocks.filter(block=>block.subject===spec.name&&
      (!spec.status||block.status===spec.status)&&hourMatches(block.start,spec.start)&&hourMatches(block.end,spec.end)&&
      (spec.hours===undefined||block.end-block.start===spec.hours*60)));
    return matched.every(list=>list.length===1)&&matched.some(list=>list[0].sourceIds.includes(sourceId));
  }
  function isOperatingSheet(name){
    var m = String(name || "").match(/^(\d{1,2})\/(\d{1,2})(?:\([일월화수목금토](?:요일)?\))?(?:[ _-]*직보)?\s*$/);
    if (!m) return false;
    var month = Number(m[1]), day = Number(m[2]);
    return month >= 1 && month <= 12 && day >= 1 && day <= new Date(2000,month,0).getDate();
  }
  function isBackupSheet(name){
    return /^\s*\d{1,2}\/\d{1,2}/.test(String(name||'')) && !isOperatingSheet(name);
  }
  function readTimeNote(note,status,date,minuteStep=30){
    note=timeNoteForDate(note,date);
    if(confirmedChange(note,date))return {ranges:[],held:true,todayOnly:false};
    // Only 오늘만 introduces this shorthand. Dates and durations are not clock ranges.
    const todayRange=/(오늘만\s*)(\d{1,2})\s*[-~～–—]\s*(\d{1,2})\s*시(?![간\d]|\s*\d)/g;
    let todayOnly=false;
    note=String(note||'').replace(todayRange,(_,prefix,start,end)=>{
      todayOnly=true;
      return prefix+start+':00-'+end+':00';
    });
    // A recorded arrival is about attendance, not the start of a lesson. Match
    // complete clauses so a range endpoint or a separate timing instruction survives.
    const token='(오전|오후)?\\s*(\\d+)(?::(\\d+)|\\s*시(?:\\s*(\\d+)\\s*분?)?)';
    const pattern=new RegExp('(?:^|[^\\d:])'+token+'\\s*[-~～–—]\\s*'+token+'(?![\\d:])','g');
    function candidates(hour,minute,period,step=minuteStep){
      hour=Number(hour);minute=Number(minute);
      if(hour>24||minute>=60||minute%step||hour===24&&minute)return [];
      const hours=period?(hour>=1&&hour<=12?[hour%12+(period==='오후'?12:0)]:[]):hour>=1&&hour<=12?[hour%12,hour%12+12]:[hour];
      return hours.map(h=>h*60+minute);
    }
    const ranges=[];
    let rest=note.replace(pattern,(_,p1,h1,m1,k1,p2,h2,m2,k2)=>{
      ranges.push([candidates(h1,m1||k1||0,p1),candidates(h2,m2||k2||0,p2)]);return ' ';
    });
    const arrivals=[];
    // A separate arrival clause qualifies attendance within a stated lesson range.
    if(ranges.length){
      rest=rest.replace(/([,，;\n])\s*(오전|오후)?\s*(\d{1,2})(?::(\d{2})|시(?:\s*(\d{1,2})분)?)\s*도착(?:\s*(?:가능|할\s*수도(?:\s*있음)?|예정))?\s*(?=$|[,，;\n])/g,
        (clause,separator,period,hour,minutes,koreanMinutes)=>{
          const times=candidates(hour,minutes||koreanMinutes||0,period,1);
          if(!times.length)return clause;
          arrivals.push(times);
          return separator;
        });
    }
    const late=status==='지각'||/지각/.test(note);
    rest=rest.replace(/(^|[,，;\n])\s*(?:(?:확정|지각)\s+)*(?:오전|오후)?\s*(?:[01]?\d|2[0-3]):([0-5]\d)\s*(도착|등원)\s*(완료|예정)?[.!]?\s*(?=$|[,，;\n])/g,
      (clause,separator,minute,verb,qualifier)=>{
        // A bare grid-aligned "16:30 등원" can still be a scheduled start.
        const recorded=verb==='도착'||late||qualifier==='완료'||(!!separator&&!qualifier&&Number(minute)%30!==0);
        return recorded?separator:clause;
      });
    // The makeup ends at the stated time. Its start comes from its own grid block.
    if(status==='보강'||status==='결석보강')rest=rest.replace(/(?:^|[,，]\s*|\s+)(오전|오후)?\s*(\d{1,2}):(\d{2})\s*까지\s*(?:결석)?보강(?=$|[\s.,，])/g,(_,period,hour,minute)=>{
      ranges.push([null,candidates(hour,minute,period)]);
      return ' ';
    });
    const held=/\d+\s*분\s*\d+\s*초|\d+:\d+:\d+/.test(note)||/\d{1,2}\s*:\s*\d{2}|\d+\s*시(?!간)|시간\s*변경/.test(rest)
      ||ranges.some(([a,b])=>(a!==null&&!a.length)||!b.length);
    // Staff prose is advisory unless it describes an unresolved schedule instruction.
    const scheduleInstruction=/미정|미확정|보류|여부|조퇴|또는|시작|종료|(?:\d|시|분)\s*(?:등원|부터|까지)|(?:\d{1,2}:\d{2}|\d{1,2}시)\s*(?:수업|진행)|\d+\s*분\s*\d+\s*초|\d+:\d+:\d+/;
    const advisory=held&&!ranges.some(([a,b])=>(a!==null&&!a.length)||!b.length)&&!scheduleInstruction.test(rest);
    return {ranges,held,todayOnly,...(advisory?{advisory:true}:{}),...(arrivals.length?{arrivals}:{})};
  }
  function applyTimeNotes(block){
    let selected=null;
    for(const [starts,ends] of block.timeRanges){
      const possible=(starts||[block.start]).flatMap(start=>ends.filter(end=>end>start&&start>=block.start-30&&end<=block.end+30).map(end=>[start,end]));
      if(possible.length!==1||(selected&&(selected[0]!==possible[0][0]||selected[1]!==possible[0][1])))return false;
      selected=possible[0];
    }
    if(selected)[block.start,block.end]=selected;
    return true;
  }
  const saturdayChoiceLabel='오전 10시 또는 11시 시작(학생 선택)';
  // This marker describes the note, not authorization to ignore a time hold.
  function isSaturdayChoiceNote(note,date){
    if(!validDate(date)||new Date(date+'T00:00:00Z').getUTCDay()!==6)return false;
    const scoped=timeNoteForDate(note,date);
    return /^\s*(?:(?:확정|지각)[\s,，;]*)*(?:오전\s*)?10(?:시|:00)\s*또는\s*(?:오전\s*)?11(?:시|:00)\s*시작(?:\s*\(학생\s*선택\))?\s*[.]?\s*$/.test(scoped);
  }
  function cardTimeRange(startHour,endHour,note,status){
    const parsed=readTimeNote(note,status);
    const block={start:startHour*60,end:endHour*60,timeRanges:parsed.ranges};
    if(parsed.held||!applyTimeNotes(block))return {start:startHour,end:endHour,todayOnly:false};
    return {start:block.start/60,end:block.end/60,todayOnly:parsed.todayOnly};
  }
  function normalize(rows,studentId,date){
    const reasons=[],excluded=[],lessons=[],memoChecks=[],timeReviewDetails=new Set(),memoWarnings=new Set();
    if(!studentId)reasons.push('학생 ID 연결 필요');
    if(!validDate(date))reasons.push('한국 기준 대상일 확인 필요');
    for(const r of rows){
      if(r.studentId!==studentId||r.date!==date){reasons.push('학생 ID 또는 대상일 불일치');continue;}
      const why=exclusion(r);if(why){excluded.push({sourceId:r.sourceId||'',reason:why});continue;}
      if(r.timeMemoAdvisory)memoWarnings.add(r.subject+' 시간 메모 참고 · '+timeNoteForDate(r.timeNoteText,date));
      const review=Array.isArray(r.reviewReasons)?r.reviewReasons:[];
      const memoHeld=review.includes('시간 메모 확인 필요');
      const change=memoHeld&&r.timeNoteText&&confirmedChange(timeNoteForDate(r.timeNoteText,date),date);
      const timeHeld=memoHeld&&!change;
      if(memoHeld)memoChecks.push({sourceId:r.sourceId,change});
      if(review.length){
        reasons.push(...review.filter(reason=>!change||reason!=='시간 메모 확인 필요').map(reason=>['시간 메모 확인 필요','강의실 표기 확인 필요','강사 메모 확인 필요'].includes(reason)?reason:'원본 수업 확인 필요'));
        // Show the complete grid interval in a held preview; never treat an ambiguous note as a new start.
        if(review.some(reason=>!['시간 메모 확인 필요','강사 메모 확인 필요'].includes(reason)))continue;
      }
      const fields=['subject','teacher','building','room','type','sourceId'];
      const activity=activityLabel(r);
      if(fields.filter(k=>k!=='teacher'||!activity).some(k=>typeof r[k]!=='string'||!r[k].trim())){reasons.push('필수 수업 정보 누락');continue;}
      const start=time(r.start),end=r.end==='24:00'?1440:time(r.end);
      if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start){reasons.push('수업 시각 확인 필요');continue;}
      lessons.push({subject:r.subject.trim(),teacher:(r.teacher||'').trim(),building:r.building.trim(),room:r.room.trim(),type:r.type.trim(),status:scheduleStatus(r.status),timeHeld,arrivals:[...(r.arrivals||[])],timeRanges:[...(r.timeRanges||[])],todayOnly:r.todayOnly===true,start,end,sourceIds:[r.sourceId]});
    }
    lessons.sort((a,b)=>a.start-b.start||a.end-b.end||JSON.stringify(a).localeCompare(JSON.stringify(b)));
    const merged=[];
    for(const l of lessons){
      const last=merged[merged.length-1];
      const same=last&&['subject','teacher','building','room','type','status'].every(k=>last[k]===l[k]);
      // Only adjacent repeated cells merge. Overlapping entries always require human review.
      if(last&&l.start<last.end)reasons.push('수업 시간 충돌');
      if(same&&last.end===l.start){last.end=l.end;last.timeHeld=last.timeHeld||l.timeHeld;last.todayOnly=last.todayOnly||l.todayOnly;last.arrivals.push(...l.arrivals);last.timeRanges.push(...l.timeRanges);last.sourceIds.push(...l.sourceIds);}else merged.push(l);
    }
    for(const block of merged){
      if(!block.timeHeld&&!applyTimeNotes(block)){
        reasons.push('시간 메모 확인 필요');
        timeReviewDetails.add(block.subject+' '+clock(block.start)+'–'+clock(block.end)+' 시간표 칸과 메모의 시간 범위를 대조해 주세요.');
      }
      else if(!block.timeHeld&&block.arrivals.length){
        const times=block.arrivals.map(options=>options.filter(t=>t>=block.start&&t<block.end));
        if(times.every(options=>options.length===1&&options[0]===times[0][0]))block.possibleArrival=times[0][0];
        else memoWarnings.add(block.subject+' 도착 메모 참고 · 도착 가능 시각은 안내 본문에서 생략했습니다.');
      }
      delete block.arrivals;delete block.timeHeld;delete block.timeRanges;
    }
    for(const {sourceId,change} of memoChecks){
      if(change&&changeMatches(change,merged,sourceId))continue;
      reasons.push('시간 메모 확인 필요');
      const block=merged.find(l=>l.sourceIds.includes(sourceId));
      if(!block)continue;
      const slot=block.subject+' '+clock(block.start)+'–'+clock(block.end);
      const expected=change&&change.blocks.map(s=>s.name+' '+s.start+'–'+s.end+'시').join(', ');
      timeReviewDetails.add(expected?'메모에 적힌 변경 일정('+expected+')과 수업일·과목·시간을 대조해 주세요. 해당 시간표 칸은 '+slot+'입니다.':
        slot+' 수업의 메모에서 안내할 시각을 확정할 수 없습니다. 원본 비고와 수업 시각을 대조해 주세요.');
    }
    merged.sort((a,b)=>a.start-b.start||a.end-b.end);
    if(merged.some((l,i)=>i>0&&l.start<merged[i-1].end))reasons.push('수업 시간 충돌');
    if(!merged.length)reasons.push('발송할 유효 수업 없음');
    return {lessons:merged,excluded,...(memoWarnings.size?{memoWarnings:[...memoWarnings]}:{}),...(timeReviewDetails.size?{timeReviewDetails:[...timeReviewDetails]}:{}),reasons:[...new Set(reasons)]};
  }
  function formatLesson(l, index, date){
    // Older sheets use 2관 for the Shopping Town site.
    const sites={'1관':'덕성빌딩','2관':'덕성빌딩','3관':'쇼핑타운2동'};
    const site=date>='2026-12-02' && sites[l.building];
    const building=site?l.building+'('+site+')':l.building;
    const number=index<20?String.fromCharCode(0x2460+index):(index+1)+'.';
    const minutes=l.end-l.start, hours=Math.floor(minutes/60), rest=minutes%60;
    const duration=[hours&&hours+'시간',rest&&rest+'분'].filter(Boolean).join(' ');
    const activity=activityLabel(l);
    if(activity){
      return [number+' '+activity+' '+clock(l.start)+'–'+clock(l.end),building+' '+l.room].join('\n');
    }
    const teacher=l.teacher?l.teacher.replace(/(?:\s*(?:선생님|T))+$/iu,'').trimEnd()+'T':'강사 확인 필요';
    return [
      number+' '+[l.subject,lessonStatusLabel(l.status,l.todayOnly)].filter(Boolean).join(' ')+' '+clock(l.start)+'–'+clock(l.end)+(l.end===1440?'(자정)':''),
      teacher+' · '+l.type+' '+duration,
      isRemoteType(l.type) && /^\d+강의실$/.test(l.room)?building:building+' '+l.room,
      Number.isFinite(l.possibleArrival)?clock(l.possibleArrival)+' 도착 가능':''
    ].filter(Boolean).join('\n');
  }
  function compose(student,date,rows){
    let result=normalize(rows,student.id,date);
    const first=result.lessons[0];
    const flexible=student.timetableSaturdayArrivalChoice===true&&student.mappingVerified===true&&validDate(date)
      &&new Date(date+'T00:00:00Z').getUTCDay()===6&&first&&[600,660].includes(first.start)&&first.end>660;
    if(flexible){
      const ids=new Set(first.sourceIds);
      result=normalize(rows.map(r=>r.saturdayChoiceNote&&ids.has(r.sourceId)
        ?{...r,reviewReasons:r.reviewReasons.filter(reason=>reason!=='시간 메모 확인 필요')}:r),student.id,date);
    }
    if(!student.name||student.mappingVerified!==true)result.reasons.push('학생 ID 매핑 미확인');
    const variables={'#{학생명}':student.name||'','#{수업일}':date,'#{등원시각}':flexible?saturdayChoiceLabel:result.lessons.length?clock(result.lessons[0].start):'',
      '#{수업목록}':result.lessons.map((l,i)=>{
        const line=formatLesson(l,i,date);
        if(!flexible||i!==0)return line;
        return line.replace(clock(l.start)+'–'+clock(l.end),'10:00 또는 11:00 시작 · '+clock(l.end)+' 종료')
          .replace(/( · [^\n]+) \d+(?:시간|분)(?: \d+분)?\n/,'$1\n');
      }).join('\n\n')};
    const text=content.replace(/#\{[^}]+\}/g,key=>variables[key]);
    if(text.length>1000)result.reasons.push('본문 1,000자 제한 초과');
    if(/#\{[^}]+\}/.test(text))result.reasons.push('치환되지 않은 변수 또는 입력 확인 필요');
    return {...result,text,variables};
  }
  function verifyTemplate(t){
    return !!t&&t.templateId===templateId&&(t.channelId||t.pfId)===pfId&&t.name===templateName&&t.status==='APPROVED'&&t.content===content&&!t.isDeleted&&!t.isHidden;
  }
  function historyLabel(record){
    const label=labels[record.state]||'결과 확인 필요';
    if(['LMS','SMS'].includes(record.channel))return '문자 '+label;
    return label;
  }
  function mask(phone){return /^010\d{8}$/.test(phone)?phone.slice(0,3)+'-****-'+phone.slice(-4):'번호 확인 필요';}
  return {templateId,pfId,templateName,content,labels,historyLabel,studentNameKey,studentNameSpellings,noticeStudentText,parseRoomLabel,isKisJejuGrade,internationalSchoolGrade,isRemoteType,parseLessonHeader,exclusion,isRetakerLabel,isEducationOfficeYear,isHomeschoolLabel,directorySchoolKey,isOperatingSheet,isBackupSheet,timeNoteForDate,scheduleStatus,readTimeNote,applyTimeNotes,isSaturdayChoiceNote,cardTimeRange,lessonStatusLabel,normalize,formatLesson,compose,verifyTemplate,mask,validDate};
});

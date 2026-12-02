// Coordinates use the supplied, uncropped illustrations. The photograph and
// its overlay share a viewBox so doors and paths stay aligned at every size.
(() => {
  const assetRoot = new URL('assets/', document.currentScript.src);
  // Each door shares the same ordered corridor junctions from the elevator.
  const entrance = ['506 1378', '506 1349', '311 1349', '311 1126'];
  const front = [...entrance, '617 1126'];
  const west = [...entrance, '311 773'];
  const middle = [...west, '311 545', '380 545'];
  const north = [...middle, '628 545', '628 380'];
  const east = [...middle, '628 545', '690 545', '711 538'];
  const rooms = {
    1: {walk: [...front, '617 1184'], interior: 'M590 1154H652V1110H808V1291H590Z', label: [705, 1236], turn: '데스크 앞 복도로 우회전한 뒤, 2강의실 맞은편 문으로 들어가세요.'},
    2: {walk: [...front, '617 1069'], interior: 'M590 960H808V1096H590Z', label: [705, 1046], turn: '데스크 앞 복도로 우회전한 뒤, 데스크를 지나 왼쪽 문으로 들어가세요.'},
    3: {walk: [...west, '385 773'], interior: 'M352 735H638V875H352Z', label: [498, 829], turn: '입구에서 직진해 데스크를 지나면 오른쪽에 3강의실 문이 있습니다.'},
    4: {walk: [...middle, '382 545', '382 612'], interior: 'M352 583H638V720H352Z', label: [498, 674], turn: '3강의실을 지나 오른쪽 복도로 들어가세요. 바로 오른쪽 문이 4강의실입니다.'},
    5: {walk: [...middle, '380 482'], interior: 'M352 354H575V499H352Z', label: [471, 455], turn: '3강의실을 지나 오른쪽 복도로 들어가세요. 바로 왼쪽 문이 5강의실입니다.'},
    6: {walk: [...north, '610 380', '610 320'], interior: 'M352 216H677V342H352Z', label: [491, 303], turn: '4·5강의실 사이를 지나 왼쪽 복도로 들어가세요. 복도 끝 정면이 6강의실입니다.'},
    7: {walk: [...north, '727 380'], interior: 'M689 263H936V398H689Z', label: [807, 348], turn: '4·5강의실 사이를 지나 왼쪽 복도로 들어가세요. 6강의실 앞에서 오른쪽 문이 7강의실입니다.'},
    8: {walk: [...east, '748 538', '763 538'], interior: 'M689 411H936V569H710V503H689Z', label: [815, 499], turn: '4·5강의실 사이 복도를 따라 직진하세요. 복도 끝 정면이 8강의실입니다.'},
    9: {walk: [...east, '748 538', '748 613'], interior: 'M706 583H936V720H706Z', label: [825, 674], turn: '4·5강의실 사이 복도 끝까지 가세요. 8강의실 쪽에서 오른쪽으로 꺾으면 9강의실 문입니다.'}
  };
  const halls = {
    '1관': {building:'덕성빌딩', floor:'5층', address:'서울 서초구 반포대로 300'},
    '2관': {building:'덕성빌딩', floor:'4층', address:'서울 서초구 반포대로 300'},
    '3관': {building:'반포쇼핑타운 2동', floor:'5층', address:'서울 서초구 신반포로 165'}
  };

  const campus = {
    deokseong: {
      footprint: '582,2353 798,2274 864,2453 648,2529', pin: [728,2388],
      leader: 'M728 2388 L873 2244 H918', caption: [899,2161,480,93]
    },
    shopping: {
      footprint: '1244,2657 1890,2412 1908,2470 1893,2478 1919,2576 1908,2589 1868,2606 1861,2592 1330,2805 1294,2696 1259,2710',
      pin: [1571,2619], leader: 'M1571 2619 L1670 2741', caption: [1410,2736,670,95]
    }
  };

  function buildingOverlay(hall, role = '') {
    const site = hall === '3관' ? campus.shopping : campus.deokseong;
    const {building, floor} = halls[hall];
    const [x,y,w,h] = site.caption;
    const [cx,cy] = site.pin;
    const ink = role === '출발' ? '#4b606f' : 'var(--guide-accent)';
    const tint = role === '출발' ? '#dbe2e7' : 'var(--guide-tint)';
    const label = role ? `${role} · ${hall} ${building} ${floor}` : `${hall} · ${building} ${floor}`;
    return `<polygon points="${site.footprint}" fill="${tint}" stroke="white" stroke-width="18" stroke-linejoin="round"/>
      <polygon points="${site.footprint}" fill="none" stroke="${ink}" stroke-width="10" stroke-linejoin="round"/>
      <path d="${site.leader}" fill="none" stroke="${ink}" stroke-width="10"/>
      <circle cx="${cx}" cy="${cy}" r="19" fill="${ink}" stroke="white" stroke-width="8"/>
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${ink}"/>
      <text x="${x+w/2}" y="${y+h/2+15}" text-anchor="middle" fill="white" font-size="${role ? 36 : 45}" font-weight="800">${label}</text>`;
  }

  // Trim the common corridor before reversing the walk out of the first room.
  function floorWalk(from, to) {
    const start = from?.walk || [entrance[0]], finish = to?.walk || [entrance[0]];
    let fork = 0;
    while (fork + 1 < start.length && start[fork + 1] === finish[fork + 1]) fork++;
    return start.slice(fork).reverse().concat(finish.slice(fork + 1));
  }

  let mapSequence = 0;
  function walkingLine(points) {
    if (points.length < 2) return '';
    const d = 'M' + points.join(' L');
    const [x,y] = points[0].split(' ');
    const marker = 'room-guide-arrival-' + (++mapSequence);
    return `<defs><marker id="${marker}" viewBox="0 0 16 16" refX="14" refY="8" markerWidth="22" markerHeight="22" markerUnits="userSpaceOnUse" orient="auto"><path class="room-guide-tip" d="M2 2 L14 8 L2 14 Z" stroke="white" stroke-width="1.5" fill="var(--guide-accent)"/></marker></defs>
      <g fill="none" stroke-linejoin="round" stroke-linecap="round">
        <path class="room-guide-trace" pathLength="1" d="${d}" stroke="white" stroke-width="14"/>
        <path class="room-guide-trace room-guide-route" pathLength="1" d="${d}" stroke="var(--guide-accent)" stroke-width="7" marker-end="url(#${marker})"/>
      </g><circle cx="${x}" cy="${y}" r="10" fill="white" stroke="var(--guide-accent)" stroke-width="5"/>`;
  }

  function secondHallMap(from, to, label, alt, drawWalk = true) {
    const destination = rooms[to];
    const walk = drawWalk ? floorWalk(rooms[from], destination) : [];
    let highlight = '';
    if (destination) {
      const [x,y] = destination.label;
      const unlit = Object.entries(rooms).filter(([key]) => Number(key) !== to)
        .map(([key,room]) => `<path data-room="${key}" d="${room.interior}"/>`).join('');
      highlight = `<g class="room-guide-lights" fill="#102033">${unlit}</g>
        <rect x="${x-86}" y="${y-28}" width="172" height="56" rx="16" fill="var(--guide-accent)" stroke="white" stroke-width="4"/>
        <text x="${x}" y="${y+12}" fill="white" text-anchor="middle" font-size="36" font-weight="800">${to}강의실</text>`;
    }
    return {kind:'floor', label, alt, file:'banpo-hall-2-floor.webp', box:'252 196 712 1200', animate:walk.length > 1,
      overlay:highlight + walkingLine(walk) +
        '<g fill="#122f39" stroke="#fff" stroke-width="5" paint-order="stroke" font-size="22" font-weight="800"><text x="528" y="1384">엘리베이터</text><text x="352" y="1333">2관 입구</text></g>'};
  }

  function firstHallTransfer(from, to) {
    // The visitor floor plan supplies the same room outlines and door positions.
    const plan = firstHallRoomLayout();
    const start = plan.find(room => room[0] === String(from)), end = plan.find(room => room[0] === String(to));
    if ((from && !start) || (to && !end) || (!start && !end) || start === end) return null;
    function corridor(room) {
      if (!room) return ['298 430','298 230'];
      return room[0] === '9' ? ['185 335','240 335','240 230'] : [room[5]+' '+room[6],room[5]+' 230'];
    }
    const points = corridor(start).concat(corridor(end).reverse()).filter((p,i,a) => i === 0 || p !== a[i-1]);
    const boxes = plan.map(([number,x,y,w,h]) => {
      const active = number === end?.[0], leaving = number === start?.[0];
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${active ? 'var(--guide-accent)' : leaving ? '#dceaf7' : '#f0f3f5'}" stroke="#718492" stroke-width="2"/>
        <text x="${x+w/2}" y="${y+h/2}" fill="${active ? 'white' : '#233c4c'}">${number}강의실</text>
        ${active || leaving ? `<text x="${x+w/2}" y="${y+h/2+27}" font-size="16" fill="${active ? 'white' : '#34546c'}">${active ? '도착' : '출발'}</text>` : ''}`;
    }).join('');
    const label = !start ? '도착 강의실' : !end ? '출발 강의실' : '강의실 이동';
    const origin = start ? from + '강의실 문' : '1관 입구';
    const destination = end ? to + '강의실 문' : '1관 출입문';
    return {kind:'main',label,alt:`덕성빌딩 5층 ${origin}에서 ${destination}까지 가는 복도 경로`,box:'0 0 1000 470',animate:true,
      overlay:`<g text-anchor="middle" font-size="21" font-weight="800"><path d="M45 40H960V430H185V370H45Z" fill="#fff" stroke="#718492" stroke-width="3"/>${boxes}
        <rect x="260" y="140" width="140" height="55" fill="#e6ecef"/><text x="330" y="174" fill="#4b606f">데스크</text>
        <text x="298" y="457" fill="#344958" font-size="17">1관 출입문</text></g>` + walkingLine(points)};
  }

  function validRoom(hall, room) {
    return Object.hasOwn(halls, hall) && /^(?:\d+강의실|스터디카페)$/.test(room);
  }

  function roomDirections(hall, room, origin) {
    const {building,floor,address} = halls[hall];
    const route = hall === '2관' && rooms[parseInt(room,10)];
    if (origin?.hall === hall) {
      if (origin.room === room) return ['다음 수업도 같은 강의실에서 진행합니다.'];
      return [`${building} ${floor}에서 ${origin.room} 문을 나와 ${room}로 이동하세요.`];
    }
    const steps = [];
    if (origin) {
      const previous = halls[origin.hall];
      if (previous.building === building) {
        steps.push(`${origin.room}에서 나와 ${building} ${previous.floor}에서 ${floor}으로 ${hall === '2관' ? '내려가세요' : '올라가세요'}.`);
      } else {
        steps.push(`${previous.building} ${previous.floor} ${origin.room}에서 1층으로 내려와 ${building}(${address})으로 이동하세요.`);
      }
    }
    if (route) return steps.concat(['4층 엘리베이터에서 내려 왼쪽 2관 입구로 들어가세요.', route.turn]);
    if (hall === '3관') return steps.concat('2동 입구로 들어가 5층으로 올라가세요.');
    if (!origin) steps.push('반포대로에서 금정빌딩과 상화빌딩 사이의 덕성빌딩을 찾으세요.');
    steps.push(origin && halls[origin.hall].building === building
      ? '1관 입구로 들어가 ' + room + '로 이동하세요.'
      : '엘리베이터로 ' + floor + '에 올라가세요.');
    return steps;
  }

  function guideMaps(hall, room, origin) {
    const number = parseInt(room,10), from = parseInt(origin?.room,10);
    const sameHall = origin?.hall === hall;
    const crossBuilding = origin && halls[origin.hall].building !== halls[hall].building;
    const maps = [];
    if (origin?.hall === '1관' && !sameHall && from) {
      const indoor = firstHallTransfer(from,null);
      if (indoor) maps.push(indoor);
    } else if (origin?.hall === '2관' && !sameHall && rooms[from]) {
      maps.push(secondHallMap(from,null,'출발 강의실',origin.room + ' 문에서 2관 입구를 거쳐 4층 엘리베이터까지 가는 경로'));
    }
    let arrival;
    if (origin && hall === '1관' && number && (!sameHall || from)) {
      arrival = firstHallTransfer(sameHall ? from : null,number);
    } else if (hall === '2관' && rooms[number]) {
      const start = sameHall ? origin.room + ' 문에서 ' : '4층 엘리베이터에서 2관 입구를 거쳐 ';
      const walk = !sameHall || (!!rooms[from] && from !== number);
      arrival = secondHallMap(sameHall ? from : null, number, '도착 강의실',
        walk ? start + room + ' 문까지 표시한 경로' : '2관 ' + room + ' 위치를 강조한 평면도', walk);
    }
    if (crossBuilding || !arrival) {
      maps.push({kind:'campus',label:crossBuilding ? '건물 간 이동' : '건물 위치',file:'banpo-campus-map.webp',box:'116 1842 2008 1068',
        alt:crossBuilding ? halls[origin.hall].building + '에서 ' + halls[hall].building + '까지 출발지와 도착지를 표시한 약도' : halls[hall].building + ' 위치를 강조한 반포관 약도',
        overlay:(crossBuilding ? buildingOverlay(origin.hall,'출발') : '') + buildingOverlay(hall,crossBuilding ? '도착' : '')});
    }
    if (arrival) maps.push(arrival);
    return maps;
  }

  function displayMap(figure, view) {
    figure.classList.remove('is-enlarged');
    figure.innerHTML = `<div class="room-map-viewport"><div class="room-map-art" role="img" aria-label="${view.alt}">
      ${view.file ? `<img src="${new URL(view.file,assetRoot).href}" alt="" decoding="async" draggable="false">` : ''}
      <svg viewBox="${view.box}" aria-hidden="true" focusable="false">${view.overlay}</svg>
      </div></div><button type="button" class="room-map-zoom" aria-label="지도 확대" aria-pressed="false">확대</button>`;
    const art = figure.querySelector('.room-map-art'), img = art.querySelector('img');
    if (view.animate) {
      art.classList.add('has-walk');
      const ready = () => art.classList.add('is-ready');
      if (!img || (img.complete && img.naturalWidth)) ready();
      else img.addEventListener('load',ready,{once:true});
    }
    img?.addEventListener('error', () => {
      if (figure.contains(img)) figure.textContent = '지도를 불러오지 못했습니다. 이동 안내 문구를 확인해 주세요.';
    }, {once:true});
    const viewport = figure.querySelector('.room-map-viewport'), zoom = figure.querySelector('button');
    zoom.addEventListener('click', () => {
      const enlarged = figure.classList.toggle('is-enlarged');
      zoom.setAttribute('aria-pressed', String(enlarged));
      zoom.textContent = enlarged ? '축소' : '확대';
      zoom.setAttribute('aria-label', '지도 ' + zoom.textContent);
      if (enlarged) {
        viewport.tabIndex = 0;
        viewport.setAttribute('aria-label','확대한 지도 스크롤');
        viewport.focus({preventScroll:true});
      } else {
        viewport.removeAttribute('tabindex');
        viewport.scrollTo(0,0);
      }
    });
  }

  class ClassroomMap extends HTMLElement {
    connectedCallback() {
      if (this.querySelector('figure')) return;
      const hall = this.getAttribute('hall'), room = this.getAttribute('room') || '';
      if (!validRoom(hall, room)) return;
      const fromHall = this.getAttribute('from-hall'), fromRoom = this.getAttribute('from-room') || '';
      const origin = validRoom(fromHall,fromRoom) ? {hall:fromHall,room:fromRoom} : null;
      const {building,floor,address} = halls[hall];
      const maps = guideMaps(hall,room,origin), steps = roomDirections(hall,room,origin);
      const heading = origin ? origin.hall + ' ' + origin.room + ' → ' + hall + ' ' + room
        : hall === '2관' && rooms[parseInt(room,10)] ? '강의실까지 가는 길' : '찾아오시는 길';
      this.innerHTML = `<div class="room-map-layout"><div class="room-map-details">
        <h3>${building} ${floor}</h3><p class="room-map-address">${address}</p>
        ${maps.length > 1 ? '<div class="room-map-segments" role="group" aria-label="이동 구간 지도">' + maps.map(v => '<button type="button">' + v.label + '</button>').join('') + '</div>' : ''}
      </div><div class="room-map-directions">
        <h4>${heading}</h4>
        ${steps.length === 1 ? '<p class="room-map-step">' + steps[0] + '</p>' : '<ol>' + steps.map(step => '<li>' + step + '</li>').join('') + '</ol>'}
        ${hall === '3관' ? '<a class="room-map-directions-link" href="https://app.notion.com/p/3-3b3d8b6280e780c78fadda35b0a11b00?source=copy_link" target="_blank" rel="noopener noreferrer" aria-label="3관 가시는 길 (새 탭)">3관 가시는 길 <span aria-hidden="true">↗</span></a>' : ''}
        ${hall === '2관' && !rooms[parseInt(room,10)] ? '<p class="room-map-address">이 강의실의 실내 경로는 데스크에서 확인해 주세요.</p>' : ''}
      </div><figure class="room-map-figure" aria-label="${hall} ${room} 안내"></figure></div>`;
      const figure = this.querySelector('figure'), switches = [...this.querySelectorAll('.room-map-segments button')];
      const selectMap = index => {
        this.className = 'room-map-' + maps[index].kind;
        switches.forEach((button,i) => button.setAttribute('aria-pressed',String(i === index)));
        displayMap(figure, maps[index]);
      };
      switches.forEach((button,i) => button.addEventListener('click',() => selectMap(i)));
      selectMap(0);
    }
  }
  customElements.define('sedu-room-map', ClassroomMap);
})();

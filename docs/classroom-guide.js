// Coordinates use the supplied, uncropped illustrations. The photograph and
// its overlay share a viewBox so doors and paths stay aligned at every size.
(() => {
  const assetRoot = new URL('assets/', document.currentScript.src);
  const elevatorToEntrance = 'M506 1378 V1349 H311';
  const frontPassage = ' V1126 H617';
  const middlePassage = ' V545';
  const northPassage = middlePassage + ' H628 V380';
  const rooms = {
    1: {path: frontPassage + ' V1184', label: [705, 1236], turn: '데스크 앞 복도로 우회전한 뒤, 2강의실 맞은편 문으로 들어가세요.'},
    2: {path: frontPassage + ' V1069', label: [705, 1046], turn: '데스크 앞 복도로 우회전한 뒤, 데스크를 지나 왼쪽 문으로 들어가세요.'},
    3: {path: ' V773 H385', label: [498, 829], turn: '입구에서 직진해 데스크를 지나면 오른쪽에 3강의실 문이 있습니다.'},
    4: {path: middlePassage + ' H382 V612', label: [498, 674], turn: '3강의실을 지나 오른쪽 복도로 들어가세요. 바로 오른쪽 문이 4강의실입니다.'},
    5: {path: middlePassage + ' H380 V482', label: [471, 455], turn: '3강의실을 지나 오른쪽 복도로 들어가세요. 바로 왼쪽 문이 5강의실입니다.'},
    6: {path: northPassage + ' H610 V320', label: [491, 303], turn: '4·5강의실 사이를 지나 왼쪽 복도로 들어가세요. 복도 끝 정면이 6강의실입니다.'},
    7: {path: northPassage + ' H727', label: [807, 348], turn: '4·5강의실 사이를 지나 왼쪽 복도로 들어가세요. 6강의실 앞에서 오른쪽 문이 7강의실입니다.'},
    8: {path: middlePassage + ' H690 L711 538 H763', label: [815, 499], turn: '4·5강의실 사이 복도를 따라 직진하세요. 복도 끝 정면이 8강의실입니다.'},
    9: {path: middlePassage + ' H690 L711 538 H748 V613', label: [825, 674], turn: '4·5강의실 사이 복도 끝까지 가세요. 8강의실 쪽에서 오른쪽으로 꺾으면 9강의실 문입니다.'}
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

  function buildingOverlay(hall, place) {
    const site = hall === '3관' ? campus.shopping : campus.deokseong;
    const [x,y,w,h] = site.caption;
    const [cx,cy] = site.pin;
    return `<polygon points="${site.footprint}" fill="var(--guide-tint)" stroke="white" stroke-width="18" stroke-linejoin="round"/>
      <polygon points="${site.footprint}" fill="none" stroke="var(--guide-accent)" stroke-width="10" stroke-linejoin="round"/>
      <path d="${site.leader}" fill="none" stroke="var(--guide-accent)" stroke-width="10"/>
      <circle cx="${cx}" cy="${cy}" r="19" fill="var(--guide-accent)" stroke="white" stroke-width="8"/>
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="var(--guide-accent)"/>
      <text x="${x+w/2}" y="${y+h/2+15}" text-anchor="middle" fill="white" font-size="45" font-weight="800">${hall} · ${place}</text>`;
  }

  function floorOverlay(route, number) {
    const path = elevatorToEntrance + route.path;
    const [x,y] = route.label;
    // A visitor can open a dialog over the inline map, so marker IDs must be unique.
    const marker = 'room-guide-arrival-' + (++mapSequence);
    return `<defs><marker id="${marker}" viewBox="0 0 16 16" refX="14" refY="8" markerWidth="22" markerHeight="22" markerUnits="userSpaceOnUse" orient="auto"><path d="M2 2 L14 8 L2 14 Z" stroke="white" stroke-width="1.5" fill="var(--guide-accent)"/></marker></defs>
      <rect x="${x-86}" y="${y-28}" width="172" height="56" rx="16" fill="var(--guide-accent)" stroke="white" stroke-width="4"/>
      <text x="${x}" y="${y+12}" fill="white" text-anchor="middle" font-size="36" font-weight="800">${number}강의실</text>
      <g fill="none" stroke-linejoin="round" stroke-linecap="round">
        <path d="${path}" stroke="white" stroke-width="14"/>
        <path class="room-guide-route" d="${path}" stroke="var(--guide-accent)" stroke-width="7" marker-end="url(#${marker})"/>
      </g>
      <circle cx="506" cy="1378" r="10" fill="white" stroke="var(--guide-accent)" stroke-width="5"/>
      <text x="528" y="1384" fill="#122f39" stroke="#fff" stroke-width="5" paint-order="stroke" font-size="23" font-weight="800">엘리베이터</text>
      <text x="352" y="1333" fill="#122f39" stroke="#fff" stroke-width="5" paint-order="stroke" font-size="22" font-weight="800">2관 입구</text>`;
  }

  let mapSequence = 0;
  class ClassroomMap extends HTMLElement {
    connectedCallback() {
      if (this.querySelector('figure')) return;
      const hall = this.getAttribute('hall');
      const room = this.getAttribute('room') || '';
      if (!['1관','2관','3관'].includes(hall) || !/^(?:\d+강의실|스터디카페)$/.test(room)) return;
      const number = parseInt(room, 10);
      const route = hall === '2관' && rooms[number];
      const shopping = hall === '3관';
      const place = shopping ? '반포쇼핑타운 2동' : '덕성빌딩';
      const floor = hall === '2관' ? '4층' : '5층';
      const location = place + ' ' + floor;
      const address = shopping ? '서울 서초구 신반포로 165' : '서울 서초구 반포대로 300';
      const destination = hall + ' ' + room;
      const steps = route
        ? ['4층 엘리베이터에서 내려 왼쪽 2관 입구로 들어가세요.', route.turn]
        : shopping ? ['2동 입구로 들어가 ' + floor + '으로 올라가세요.']
        : ['반포대로에서 금정빌딩과 상화빌딩 사이의 덕성빌딩을 찾으세요.', '엘리베이터로 ' + floor + '에 올라가세요.'];
      const file = route ? 'banpo-hall-2-floor.webp' : 'banpo-campus-map.webp';
      const viewBox = route ? '252 196 712 1200' : '116 1842 2008 1068';
      const alt = route ? '4층 엘리베이터에서 2관 입구를 거쳐 ' + room + ' 문까지 표시한 경로' : place + ' 위치를 강조한 반포관 약도';
      this.className = route ? 'room-map-floor' : 'room-map-campus';
      this.innerHTML = `<div class="room-map-layout"><div class="room-map-details">
        <h3>${location}</h3>
        <p class="room-map-address">${address}</p>
      </div><div class="room-map-directions">
        <h4>${route ? '강의실까지 가는 길' : '찾아오시는 길'}</h4>
        ${steps.length === 1 ? '<p class="room-map-step">' + steps[0] + '</p>'
          : '<ol>' + steps.map(step => '<li>' + step + '</li>').join('') + '</ol>'}
        ${shopping ? '<a class="room-map-directions-link" href="https://app.notion.com/p/3-3b3d8b6280e780c78fadda35b0a11b00?source=copy_link" target="_blank" rel="noopener noreferrer" aria-label="3관 가시는 길 (새 탭)">3관 가시는 길 <span aria-hidden="true">↗</span></a>' : ''}
        ${!route && hall === '2관' ? '<p class="room-map-address">이 강의실의 실내 경로는 데스크에서 확인해 주세요.</p>' : ''}
      </div><figure class="room-map-figure" aria-label="${destination} 안내">
        <div class="room-map-viewport"><div class="room-map-art" role="img" aria-label="${alt}">
          <img src="${new URL(file,assetRoot).href}" alt="" decoding="async" draggable="false">
          <svg viewBox="${viewBox}" aria-hidden="true" focusable="false">${route ? floorOverlay(route,number) : buildingOverlay(hall,location)}</svg>
        </div></div>
        <button type="button" class="room-map-zoom" aria-label="지도 확대" aria-pressed="false">확대</button>
      </figure></div>`;
      const figure = this.querySelector('figure');
      const viewport = figure.querySelector('.room-map-viewport');
      const zoom = figure.querySelector('button');
      zoom.addEventListener('click', () => {
        const enlarged = figure.classList.toggle('is-enlarged');
        zoom.setAttribute('aria-pressed', String(enlarged));
        zoom.textContent = enlarged ? '축소' : '확대';
        zoom.setAttribute('aria-label', '지도 ' + zoom.textContent);
        if (enlarged) {
          viewport.tabIndex = 0;
          viewport.setAttribute('aria-label', '확대한 지도 스크롤');
          viewport.focus({preventScroll:true});
        } else {
          viewport.removeAttribute('tabindex');
          viewport.scrollTo(0,0);
        }
      });
      figure.querySelector('img').addEventListener('error', () => {
        figure.textContent = '지도를 불러오지 못했습니다. 이동 안내 문구를 확인해 주세요.';
      }, {once:true});
    }
  }
  customElements.define('sedu-room-map', ClassroomMap);
})();

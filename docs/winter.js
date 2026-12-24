// A single decoration for the shared timetable, independent of role and selected lesson date.
(() => {
  'use strict';
  const main=document.getElementById('mainPage');
  if(!main)return;
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const preference='sedu.timetable.snowPaused';
  let paused=false, override=false, scene, button, timer;
  try {paused=localStorage.getItem(preference)==='1';} catch {}
  function updateMotion() {
    if(!scene)return;
    const stopped=paused || (motion.matches && !override);
    scene.classList.toggle('winter-still',stopped || document.hidden);
    const label=stopped?'눈 내리기 시작':'눈 내리기 멈추기';
    button.setAttribute('aria-label',label);
    button.title=label;
    button.classList.toggle('winter-play',stopped);
  }
  function mount() {
    scene=document.createElement('div');
    scene.id='winterScene';
    scene.setAttribute('data-html2canvas-ignore','true');
    scene.innerHTML=[
      '<div aria-hidden="true" class="winter-land"></div>',
      '<div aria-hidden="true" class="winter-snow"><i></i><i></i><i></i></div>',
      '<div class="winter-greeting" lang="en">',
      '<span class="winter-friend" aria-hidden="true"></span>',
      '<span class="winter-message"></span>',
      '<span class="winter-tree" aria-hidden="true"></span></div>',
      '<button type="button"><svg width="17" height="17" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">',
      '<path d="M5 4h3v12H5zm7 0h3v12h-3z"/><path d="M6 3.5v13L16.5 10Z"/></svg></button>'
    ].join('');
    button=scene.querySelector('button');
    button.addEventListener('click',()=>{
      paused=!(paused || (motion.matches && !override));
      override=motion.matches && !paused;
      try {localStorage.setItem(preference,paused?'1':'0');} catch {}
      updateMotion();
    });
    main.prepend(scene);
  }
  function sync() {
    // Korean midnight, even on a kiosk that stays open through New Year's Day.
    clearTimeout(timer);
    const kst=Date.now()+9*3600000;
    const today=new Date(kst);
    const active=today.getUTCMonth()===11;
    document.documentElement.classList.toggle('winter-season',active);
    if(active) {
      if(!scene)mount();
      scene.querySelector('.winter-message').textContent=today.getUTCDate()<=25?'Merry Christmas':'Happy Holidays';
      updateMotion();
    } else if(scene) {
      scene.remove();
      scene=button=null;
      override=false;
    }
    timer=setTimeout(sync,86400000-kst%86400000+50);
  }
  motion.addEventListener('change',()=>{override=false;updateMotion();});
  document.addEventListener('visibilitychange',()=>document.hidden?updateMotion():sync());
  window.addEventListener('pageshow',sync);
  sync();
})();

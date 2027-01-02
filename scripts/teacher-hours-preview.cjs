'use strict';
// Build a single, disconnected file using the actual manager, parser and review service.
// No URLs, Firebase client, service credentials or transport implementations are embedded.
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const get=p=>fs.readFileSync(path.resolve(root,p),'utf8');
const esbuild=require(require.resolve('esbuild',{paths:[root,process.env.SEDU_INTRANET||path.resolve(root,'../sedu-intranet')]}));
function cut(source,begin,end){
  const i=source.indexOf(begin),j=source.indexOf(end,i+1);
  if(i<0||j<0)throw Error(`Missing preview boundary ${begin} / ${end}`);
  return source.slice(i,j);
}
const inlineJs=source=>source.replace(/<\/script/gi,'<\\/script');
const frame=get('docs/handoff.html')
  .replace(/<link rel="stylesheet" href="\.\/([a-z-]+\.css)\?[^"]+">/g,(_,asset)=>'<style>'+get('docs/'+asset)+'</style>')
  .replace(/<script src="\.\/([a-z-]+\.js)\?[^"]+"><\/script>/g,(_,asset)=>'<script>'+inlineJs(get('docs/'+asset))+'</script>')
  .replace('window.localStorage','window.parent.guideMemory')
  // file:// serializes the two opaque origins to "null". Only this offline frame and its parent can communicate.
  .replace('parentOrigin=e.origin;',`parentOrigin=e.origin==='null'?'*':e.origin;`)
  .replace('if(e.origin!==parentOrigin)return;',`if(parentOrigin!=='*'&&e.origin!==parentOrigin)return;`);
if(/<link[^>]*stylesheet|<script src=/.test(frame)||!frame.includes('function createTeacherHours('))throw Error('Missing manager assets');
const reminder=cut(get('scripts/handoff-bridge.fragment.js'),'async function collectHoursDue(','function openTimetableHandoff(');
const reminderStyle=cut(get('docs/index.html'),'.teacher-hours-reminder {','#hoursEntryButton');
const stub=`
// Local identifiers only. The live code uses Node's crypto module in a trusted function.
const labels=new Map();
function tag(value=''){
  let text=String(value);
  return {update(s){text+='|'+s;return this;},digest(){
    if(!labels.has(text))labels.set(text,(labels.size+1).toString(16).padStart(64,'0'));
    return labels.get(text);
  }};
}
module.exports={createHash:()=>tag(),createHmac:(_,seed)=>tag(seed),randomUUID:()=>crypto.randomUUID()};`;
const offlinePlugin={name:'hours-demo-only',setup(build){
  build.onResolve({filter:/^node:crypto$/},()=>({path:'ids',namespace:'offline'}));
  build.onLoad({filter:/.*/,namespace:'offline'},()=>({contents:stub}));
  build.onLoad({filter:/snapshot-functions\/hours-api\.js$/},({path:p})=>({
    contents:`const crypto=require('node:crypto'),{fail}=require('./teacher-hours-domain');\n`+
      cut(get(p),'async function withDayLock(','async function saveReady(')+'\nmodule.exports={withDayLock};'
  }));
  build.onLoad({filter:/snapshot-functions\/teacher-confirmations\.js$/},({path:p})=>({
    contents:`const core=require('./core'),{fail,keyName}=require('./teacher-hours-domain');
    const teacherRoles=['TEACHER','INSTRUCTOR'],changes={key:keyName};\n`+
      cut(get(p),'function unavailable(','function instructor(')+
      cut(get(p),'async function fields(','function teacherNames(')+'\nmodule.exports={roster};'
  }));
  build.onLoad({filter:/snapshot-functions\/alimtalk-source\.js$/},({path:p})=>({
    contents:`const core=require('./core'),rules=require('./alimtalk-contract'),{fail}=require('./teacher-hours-domain');\n`+
      cut(get(p),'function selectSourceSheet(','module.exports=')+'\nmodule.exports={selectSourceSheet};'
  }));
  build.onLoad({filter:/snapshot-functions\/alimtalk-contract\.js$/},({path:p})=>({
    contents:get(p).replace(/const (templateId|pfId|templateName|content)=.*?;\n/g,"const $1='';\n")
  }));
  build.onLoad({filter:/handoff-functions\/attendance\.js$/},({path:p})=>({
    contents:get(p).replace(/^const GAS_URL = .+$/m,'').replace(cut(get(p),'// Send the ID token','function studentKey('),'').replace(', fetchRoster','')
  }));
}};
async function build(){
  const js=await esbuild.build({
    stdin:{contents:`const previewFrame=${JSON.stringify(frame)};\nlet hoursReminderDialog=null;\n`+reminder+'\n'+get('scripts/teacher-hours-preview-client.js'),
      resolveDir:root,loader:'js'},
    bundle:true,write:false,platform:'browser',format:'iife',target:'es2022',charset:'utf8',minify:true,legalComments:'none',
    plugins:[offlinePlugin]
  });
  const html=get('scripts/teacher-hours-preview-shell.html')
    .replace('/* reminder */',()=>reminderStyle)
    .replace('<!-- app -->',()=>'<script>'+inlineJs(js.outputFiles[0].text)+'</script>');
  if(/https?:\/\/(?!www\.w3\.org\/)|(?:\bfetch|XMLHttpRequest|WebSocket)\s*\(|cloudfunctions\.net|AKfyc|KA01(?:PF|TP)|localStorage|indexedDB/i.test(html))throw Error('External dependency or persistent storage detected');
  const output=path.join(root,'preview','teacher-hours.html');
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.writeFileSync(output,html);
  console.log(`${path.relative(root,output)} · ${Buffer.byteLength(html)} bytes · offline only`);
}
build().catch(e=>{console.error(e);process.exitCode=1;});

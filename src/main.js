import './style.css';
import JSZip from 'jszip';
import * as lamejs from '@breezystack/lamejs';
import { Capacitor, registerPlugin } from '@capacitor/core';

const NativeDownloads = registerPlugin('NativeDownloads');
const $ = id => document.getElementById(id);
const DB_NAME = 'zhuzhi_voice_v2';
const STORE = 'projects';
const uid = () => 'p_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2,8);
let db, projects = [], activeProject = null, currentId = null;
let recorder = null, stream = null, chunks = [], recording = false, startedAt = 0, timer = null, playback = null;
let toastTimer = null, saveTimer = null;

function notify(msg){const el=$('toast');el.textContent=msg;el.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('show'),2400);}
function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE,{keyPath:'id'});};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
function dbPut(project){return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).put(project);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});}
function dbAll(){return new Promise((resolve,reject)=>{const req=db.transaction(STORE,'readonly').objectStore(STORE).getAll();req.onsuccess=()=>resolve(req.result||[]);req.onerror=()=>reject(req.error);});}
function dbDelete(id){return new Promise((resolve,reject)=>{const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).delete(id);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});}
function freshProject(title='未命名项目'){return {id:uid(),title,sentences:[],createdAt:Date.now(),updatedAt:Date.now()};}
function activeSave(){if(!activeProject)return;activeProject.updatedAt=Date.now();$('saveState').textContent='保存中…';clearTimeout(saveTimer);saveTimer=setTimeout(async()=>{try{await dbPut(activeProject);$('saveState').textContent='已保存';await refreshProjects();}catch(e){$('saveState').textContent='保存失败';notify('保存失败，请尽快导出备份。');}},180);}
function view(name){document.querySelectorAll('.view').forEach(v=>v.classList.add('hidden'));$(name+'View').classList.remove('hidden');$('drawer').classList.remove('open');if(name==='home')renderRecent();if(name==='history')renderHistory();if(name==='settings')storageInfo();}
function showEditor(project){activeProject=project;currentId=project.sentences[0]?.id||null;$('projectTitle').value=project.title;$('scriptInput').value=project.sentences.map(s=>s.text).join('\n');renderEditor();view('editor');}
function safeName(t,fallback='未命名项目'){return (String(t||'').replace(/[\\/:*?"<>|]/g,'_').trim().slice(0,40)||fallback);}
function formatDate(t){return new Date(t||Date.now()).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});}
function doneCount(){return activeProject?.sentences.filter(s=>s.audio&&!s.stale).length||0;}
function renderEditor(){if(!activeProject)return;const ss=activeProject.sentences;const list=$('sentenceList');list.innerHTML='';if(!ss.length)list.innerHTML='<div class="empty-state">粘贴文稿并自动断句后，这里会显示句子。</div>';
 ss.forEach((s,i)=>{const el=document.createElement('article');el.className='sentence'+(s.id===currentId?' active':'');const state=s.audio?(s.stale?'文字已修改':'已录制'):'未录制';el.innerHTML=`<div class="sentence-top"><span class="sentence-num">第 ${String(i+1).padStart(2,'0')} 句</span><span class="state-pill ${s.audio&&!s.stale?'done':s.stale?'edited':''}">${state}</span></div><div class="sentence-text"></div><div class="sentence-bottom"><span class="counter">${s.audio?`音频已保存 · ${Math.round((s.duration||0))} 秒`:'等待录音'}</span><div class="sentence-actions"><button data-act="select">选择</button><button data-act="edit">编辑</button><button data-act="up" ${i===0?'disabled':''}>↑</button><button data-act="down" ${i===ss.length-1?'disabled':''}>↓</button><button data-act="del" class="del">删除</button></div></div>`;el.querySelector('.sentence-text').textContent=s.text;el.addEventListener('click',e=>{const b=e.target.closest('button');if(!b){selectSentence(s.id);return;}const a=b.dataset.act;if(a==='select')selectSentence(s.id);if(a==='edit')editSentence(s.id);if(a==='up')moveSentence(i,-1);if(a==='down')moveSentence(i,1);if(a==='del')deleteSentence(i);});list.appendChild(el);});
 $('sentenceCount').textContent=`${ss.length} 句`;$('doneCount').textContent=`${doneCount()} / ${ss.length} 已录制`;$('progressBar').style.width=ss.length?(doneCount()/ss.length*100)+'%':'0%';updateCurrent();}
function updateCurrent(){const ss=activeProject?.sentences||[],i=ss.findIndex(s=>s.id===currentId),s=ss[i];$('currentIndex').textContent=s?`NO. ${String(i+1).padStart(2,'0')}`:'NO. —';$('currentText').textContent=s?.text||'选择一句文稿，开始录制。';$('positionLabel').textContent=s?`${i+1} / ${ss.length}`:`0 / ${ss.length}`;$('prevBtn').disabled=!s||i===0;$('nextBtn').disabled=!s||i===ss.length-1;$('recordBtn').disabled=!s||recording;$('stopBtn').disabled=!recording;$('playBtn').disabled=!s||!s.audio||recording;$('redoBtn').disabled=!s||recording;$('recordState').textContent=recording?'正在录音':s?.audio?(s.stale?'文字已修改':'已录制'):'等待录音';$('recordState').className='state-pill '+(recording?'edited':s?.audio&&!s.stale?'done':s?.stale?'edited':'');}
function selectSentence(id){if(recording)return;currentId=id;renderEditor();}
function editSentence(id){const s=activeProject.sentences.find(x=>x.id===id);if(!s)return;const value=prompt('编辑这句话：',s.text);if(value===null)return;const v=value.trim();if(!v)return;if(v!==s.text&&s.audio)s.stale=true;s.text=v;activeSave();renderEditor();}
function moveSentence(i,d){if(recording)return;const j=i+d;if(j<0||j>=activeProject.sentences.length)return;[activeProject.sentences[i],activeProject.sentences[j]]=[activeProject.sentences[j],activeProject.sentences[i]];activeSave();renderEditor();}
function deleteSentence(i){if(recording)return;if(!confirm('确定删除这句话及其对应录音吗？'))return;const gone=activeProject.sentences.splice(i,1)[0];if(currentId===gone.id)currentId=activeProject.sentences[Math.min(i,activeProject.sentences.length-1)]?.id||null;activeSave();renderEditor();}
function splitText(t){return t.replace(/\r/g,'\n').split(/(?<=[。！？!?；;…])\s*|\n+/u).map(x=>x.trim()).filter(Boolean);}
function createSentence(text){return {id:uid(),text,audio:null,stale:false,duration:0};}
function renderProjects(container,items){container.innerHTML='';if(!items.length){container.innerHTML='<div class="empty-state">还没有项目。创建一个新项目，开始录制你的第一篇口播。</div>';return;}items.forEach(p=>{const card=document.createElement('article');card.className='project-card';const total=p.sentences?.length||0,done=p.sentences?.filter(s=>s.audio&&!s.stale).length||0;card.innerHTML=`<h3></h3><p class="muted">${total} 句 · ${done} 句已录制</p><p class="muted">最近编辑：${formatDate(p.updatedAt)}</p><div class="card-actions"><button data-act="open">继续编辑</button><button data-act="copy">复制</button><button data-act="rename">重命名</button><button data-act="delete">删除</button></div>`;card.querySelector('h3').textContent=p.title;card.addEventListener('click',async e=>{const a=e.target.closest('button')?.dataset.act;if(!a)return;if(a==='open')showEditor(p);if(a==='copy'){const cp=structuredClone(p);cp.id=uid();cp.title=p.title+'（副本）';cp.createdAt=Date.now();cp.updatedAt=Date.now();await dbPut(cp);await refreshProjects();notify('项目已复制');}if(a==='rename'){const n=prompt('项目新标题：',p.title);if(n?.trim()){p.title=n.trim();p.updatedAt=Date.now();await dbPut(p);await refreshProjects();}}if(a==='delete'){if(confirm(`确定删除「${p.title}」及其全部录音吗？此操作不可撤销。`)){await dbDelete(p.id);await refreshProjects();notify('项目已删除');}}});container.appendChild(card);});}
async function refreshProjects(){projects=(await dbAll()).sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0));renderRecent();if(!$('historyView').classList.contains('hidden'))renderHistory();}
function renderRecent(){renderProjects($('recentProjects'),projects.slice(0,4));}
function renderHistory(){const q=$('historySearch').value.trim().toLowerCase();renderProjects($('historyProjects'),projects.filter(p=>(p.title||'').toLowerCase().includes(q)));}
async function createNew(){
  const button=$('newProjectBtn');
  if(button)button.disabled=true;
  try{
    if(!db)db=await openDB();
    const p=freshProject();
    await dbPut(p);
    projects.unshift(p);
    showEditor(p);
  }catch(e){
    console.error('创建项目失败',e);
    notify('创建项目失败：'+(e?.message||'本地存储不可用'));
  }finally{
    if(button)button.disabled=false;
  }
}
function setTimer(){clearInterval(timer);timer=setInterval(()=>{const sec=Math.floor((Date.now()-startedAt)/1000);$('timer').textContent=fmt(sec);$('meterBar').style.width=((sec%8)/8*100)+'%';},200);}
function fmt(n){return String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');}
function stopTracks(){if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}}
async function startRecording(){const s=activeProject?.sentences.find(x=>x.id===currentId);if(!s||recording)return;try{if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw new Error('当前环境不支持录音，请使用 HTTPS 或 Android 应用并允许麦克风权限。');stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});const mime=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4'].find(t=>MediaRecorder.isTypeSupported(t));recorder=mime?new MediaRecorder(stream,{mimeType:mime}):new MediaRecorder(stream);chunks=[];recorder.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data);};recorder.onstop=async()=>{s.audio=new Blob(chunks,{type:recorder.mimeType||'audio/webm'});s.stale=false;s.duration=(Date.now()-startedAt)/1000;recording=false;stopTracks();clearInterval(timer);$('meterBar').style.width='0';activeSave();renderEditor();notify('本句录音已保存');};recorder.start(500);recording=true;startedAt=Date.now();$('timer').textContent='00:00';setTimer();updateCurrent();}catch(e){stopTracks();notify('无法开始录音：'+e.message);}}
function stopRecording(){if(recorder&&recording){$('stopBtn').disabled=true;recorder.stop();}}
function playBlob(blob){if(playback){playback.pause();playback=null;}const url=URL.createObjectURL(blob);playback=new Audio(url);playback.onended=()=>URL.revokeObjectURL(url);playback.play().catch(e=>notify('播放失败：'+e.message));}
function playCurrent(){const s=activeProject?.sentences.find(x=>x.id===currentId);if(s?.audio)playBlob(s.audio);}
async function playAll(){const list=(activeProject?.sentences||[]).filter(s=>s.audio&&!s.stale);if(!list.length){notify('没有可连续播放的有效录音');return;}for(const s of list){await new Promise(resolve=>{const url=URL.createObjectURL(s.audio);const a=new Audio(url);a.onended=()=>{URL.revokeObjectURL(url);resolve();};a.onerror=()=>{URL.revokeObjectURL(url);resolve();};a.play().catch(()=>resolve());});}}
async function download(blob,name){
 if(Capacitor.isNativePlatform()){
  const dataBase64=await blob64(blob);
  await NativeDownloads.saveToDownloads({
   filename:name,
   dataBase64,
   mimeType:blob.type||'application/octet-stream'
  });
  return;
 }
 const url=URL.createObjectURL(blob);
 const a=document.createElement('a');
 a.href=url;
 a.download=name;
 document.body.appendChild(a);
 a.click();
 a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function setExportProgress(p,label){$('exportProgress').classList.remove('hidden');$('exportBar').style.width=p+'%';$('exportLabel').textContent=label;}
function finishExport(){setTimeout(()=>$('exportProgress').classList.add('hidden'),1200);}
function titleName(){return safeName(activeProject?.title,'逐字_VOICE_未命名项目');}
function audioList(){return (activeProject?.sentences||[]).map((s,i)=>({...s,index:i+1})).filter(s=>s.audio&&!s.stale);}
async function decodeBlob(blob,ctx){return await ctx.decodeAudioData(await blob.arrayBuffer());}
async function resampleBuffer(buffer,targetRate=44100){if(buffer.sampleRate===targetRate)return buffer;const len=Math.ceil(buffer.duration*targetRate);const off=new OfflineAudioContext(Math.min(2,buffer.numberOfChannels),len,targetRate);const src=off.createBufferSource();src.buffer=buffer;src.connect(off.destination);src.start();return await off.startRendering();}
function encodeMp3(left,right,sampleRate=44100){const Encoder=lamejs.Mp3Encoder;const enc=new Encoder(2,sampleRate,128),chunks=[];const block=1152;for(let i=0;i<left.length;i+=block){const l=new Int16Array(Math.min(block,left.length-i)),r=new Int16Array(l.length);for(let j=0;j<l.length;j++){l[j]=Math.max(-32768,Math.min(32767,left[i+j]*32767));r[j]=Math.max(-32768,Math.min(32767,right[i+j]*32767));}const out=enc.encodeBuffer(l,r);if(out.length)chunks.push(new Uint8Array(out));}const tail=enc.flush();if(tail.length)chunks.push(new Uint8Array(tail));return new Blob(chunks,{type:'audio/mpeg'});}
async function convertOneToMp3(blob){const Ctx=window.AudioContext||window.webkitAudioContext;const ctx=new Ctx();try{let b=await decodeBlob(blob,ctx);b=await resampleBuffer(b,44100);const left=b.getChannelData(0),right=b.numberOfChannels>1?b.getChannelData(1):left;return encodeMp3(left,right,44100);}finally{await ctx.close();}}
async function exportOne(){const s=activeProject?.sentences.find(x=>x.id===currentId);if(!s?.audio||s.stale){notify('当前句没有有效录音');return;}try{setExportProgress(10,'正在转换为 MP3…');const mp3=await convertOneToMp3(s.audio);await download(mp3,`${String(activeProject.sentences.indexOf(s)+1)}-${safeName(s.text,'句子')}.mp3`);setExportProgress(100,'MP3 导出完成');notify('当前句 MP3 已导出');}catch(e){notify('MP3 转换失败：'+e.message);}finally{finishExport();}}
async function exportZip(){const list=audioList();if(!list.length){notify('没有可导出的有效录音');return;}const missing=activeProject.sentences.length-list.length;if(missing&&!confirm(`有 ${missing} 句尚未录制或文字已修改。将只打包 ${list.length} 句有效录音，继续吗？`))return;const zip=new JSZip();try{for(let i=0;i<list.length;i++){setExportProgress(Math.round((i/list.length)*85),`正在编码 MP3：${i+1}/${list.length}`);const s=list[i],mp3=await convertOneToMp3(s.audio);zip.file(`${s.index}-${safeName(s.text,'句子')}.mp3`,mp3);}setExportProgress(90,'正在生成 ZIP…');const blob=await zip.generateAsync({type:'blob',compression:'DEFLATE'},m=>setExportProgress(90+m.percent*.1,'正在打包 ZIP…'));await download(blob,`${titleName()}.zip`);setExportProgress(100,'ZIP 导出完成');notify('全部句子 ZIP 已导出');}catch(e){notify('ZIP 导出失败：'+e.message);}finally{finishExport();}}
async function exportMerged(){const list=audioList();if(!list.length){notify('没有可合并的有效录音');return;}const missing=activeProject.sentences.length-list.length;if(missing&&!confirm(`有 ${missing} 句没有有效录音。将按当前顺序合并其余 ${list.length} 句，继续吗？`))return;const Ctx=window.AudioContext||window.webkitAudioContext;const ctx=new Ctx();try{const buffers=[];for(let i=0;i<list.length;i++){setExportProgress(Math.round(i/list.length*35),`读取录音：${i+1}/${list.length}`);let b=await decodeBlob(list[i].audio,ctx);b=await resampleBuffer(b,44100);buffers.push(b);}const total=buffers.reduce((n,b)=>n+b.length,0);const left=new Float32Array(total),right=new Float32Array(total);let offset=0;for(const b of buffers){const l=b.getChannelData(0),r=b.numberOfChannels>1?b.getChannelData(1):l;left.set(l,offset);right.set(r,offset);offset+=b.length;}setExportProgress(45,'正在编码完整 MP3…');const mp3=encodeMp3(left,right,44100);await download(mp3,`${titleName()}.mp3`);setExportProgress(100,'完整 MP3 导出完成');notify('完整口播 MP3 已导出');}catch(e){notify('合并 MP3 失败：'+e.message);}finally{await ctx.close();finishExport();}}
async function blob64(blob){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=reject;r.readAsDataURL(blob);});}
function from64(b64,type){const bin=atob(b64),arr=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);return new Blob([arr],{type});}
async function backupProjects(items,filename){const data={app:'逐字 VOICE',version:2,createdAt:new Date().toISOString(),projects:[]};for(const p of items){const cp={...p,sentences:[]};for(const s of p.sentences){cp.sentences.push({...s,audio:s.audio?{type:s.audio.type,data:await blob64(s.audio)}:null});}data.projects.push(cp);}await download(new Blob([JSON.stringify(data)],{type:'application/json'}),filename);}
async function restoreProjects(file){const data=JSON.parse(await file.text());if(!Array.isArray(data.projects))throw new Error('备份文件中没有项目列表');let count=0;for(const p of data.projects){const project={...p,id:uid(),title:String(p.title||'恢复的项目'),updatedAt:Date.now(),sentences:(p.sentences||[]).map(s=>({...s,id:uid(),audio:s.audio?.data?from64(s.audio.data,s.audio.type||'audio/webm'):null}))};await dbPut(project);count++;}await refreshProjects();notify(`成功恢复 ${count} 个项目`);}
async function storageInfo(){try{const est=await navigator.storage?.estimate?.();$('storageInfo').textContent=est?`已使用 ${(est.usage/1024/1024).toFixed(1)} MB · 配额约 ${(est.quota/1024/1024).toFixed(0)} MB · 当前 ${projects.length} 个项目`:`当前 ${projects.length} 个项目。浏览器未提供存储空间估算。`;}catch{$('storageInfo').textContent=`当前 ${projects.length} 个项目。`;}}
async function init(){db=await openDB();await refreshProjects();if('serviceWorker'in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('./sw.js').catch(()=>{});}
$('menuBtn').onclick=()=>$('drawer').classList.toggle('open');$('homeBtn').onclick=()=>view('home');$('drawer').querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>view(b.dataset.view));$('newProjectBtn').onclick=createNew;$('allHistoryBtn').onclick=()=>view('history');$('backHomeBtn').onclick=()=>{activeSave();view('home');};$('historySearch').oninput=renderHistory;
$('projectTitle').oninput=()=>{if(activeProject){activeProject.title=$('projectTitle').value.trim()||'未命名项目';activeSave();}};
$('splitBtn').onclick=()=>{if(recording)return;const parts=splitText($('scriptInput').value);if(!parts.length){notify('请先粘贴文稿');return;}if(activeProject.sentences.length&&!confirm('重新断句会替换当前项目的全部句子和录音，建议先备份。继续吗？'))return;activeProject.sentences=parts.map(createSentence);currentId=activeProject.sentences[0]?.id||null;activeSave();renderEditor();notify(`已拆分为 ${parts.length} 句`);};
$('addSentenceBtn').onclick=()=>{const t=prompt('请输入新句子的内容：');if(t?.trim()){const s=createSentence(t.trim());activeProject.sentences.push(s);currentId=s.id;activeSave();renderEditor();}};
$('recordBtn').onclick=startRecording;$('stopBtn').onclick=stopRecording;$('playBtn').onclick=playCurrent;$('redoBtn').onclick=()=>{const s=activeProject?.sentences.find(x=>x.id===currentId);if(s&&confirm('重新录制会替换当前句子的旧录音，确定继续吗？')){s.audio=null;s.stale=false;activeSave();renderEditor();startRecording();}};
$('prevBtn').onclick=()=>{const i=activeProject.sentences.findIndex(s=>s.id===currentId);if(i>0)selectSentence(activeProject.sentences[i-1].id);};$('nextBtn').onclick=()=>{const i=activeProject.sentences.findIndex(s=>s.id===currentId);if(i<activeProject.sentences.length-1)selectSentence(activeProject.sentences[i+1].id);};

async function runExportTest(name, action){
  notify(name + '：按钮已触发，正在处理…');
  console.log('[导出诊断]', name, '已触发');
  try{
    await action();
  }catch(e){
    console.error('[导出诊断]', name, e);
    notify(name + '失败：' + (e?.message || String(e)));
  }
}

$('singleExportBtn').onclick=()=>runExportTest('单句 MP3 导出',exportOne);
$('zipExportBtn').onclick=()=>runExportTest('ZIP 导出',exportZip);
$('mergeExportBtn').onclick=()=>runExportTest('合并 MP3 导出',exportMerged);
$('backupBtn').onclick=()=>backupProjects([activeProject],`${titleName()}.json`);$('backupAllBtn').onclick=()=>backupProjects(projects,'逐字_VOICE_全部项目备份.json');$('renameBtn').onclick=()=>{const n=prompt('项目标题：',activeProject.title);if(n?.trim()){$('projectTitle').value=n.trim();activeProject.title=n.trim();activeSave();}};
$('restoreAllBtn').onclick=()=>$('restoreFile').click();$('restoreFile').onchange=async e=>{const f=e.target.files[0];if(!f)return;try{await restoreProjects(f);}catch(err){notify('恢复失败：'+err.message);}finally{e.target.value='';}};
$('clearDataBtn').onclick=async()=>{if(!confirm('确定清空全部本地项目和录音吗？此操作不可恢复。'))return;if(!confirm('再次确认：你已经将需要保留的项目备份到设备外了吗？'))return;for(const p of projects)await dbDelete(p.id);activeProject=null;await refreshProjects();view('home');notify('本地项目已清空');};
$('restoreFile').accept='.json,application/json';
window.addEventListener('beforeunload',e=>{if(recording){e.preventDefault();e.returnValue='';}});
init().catch(e=>notify('初始化失败：'+e.message));

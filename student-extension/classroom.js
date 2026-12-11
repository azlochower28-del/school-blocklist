const $=id=>document.getElementById(id);
const SERVER="https://school-blocklist.onrender.com";
let ws=null,pc=null,stream=null,teacherId=null,pendingCandidates=[];
function status(t){$("status").textContent=t}
function send(o){if(ws&&ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(o))}
function signal(payload){if(teacherId)send({type:"signal",to:teacherId,payload})}
function setClassLock(locked,message=""){
 $("classLock").style.display=locked?"flex":"none";
 $("lockMessage").textContent=message||"Your teacher has temporarily paused this classroom page.";
}
function stop(notify=true){
 if(stream)stream.getTracks().forEach(t=>t.stop());
 if(pc){pc.onicecandidate=null;pc.close()}
 stream=null;pc=null;pendingCandidates=[];$("preview").srcObject=null;
 $("stop").disabled=true;$("accept").disabled=true;
 send({type:"share-state",sharing:false});
 if(notify&&teacherId)signal({type:"ended"});
 status("Screen sharing stopped.");
}
$("connect").onclick=()=>{
 const room=$("room").value.trim(),name=$("name").value.trim();
 if(!room||!name){status("Enter your class code and name.");return}
 if(ws)ws.close();
 ws=new WebSocket(SERVER.replace(/^http/,"ws"));
 ws.onopen=()=>send({type:"join",role:"student",room,name});
 ws.onmessage=async ev=>{
  let m;try{m=JSON.parse(ev.data)}catch{return}
  if(m.type==="joined"){status("Connected to class. Your screen is not being shared.");$("disconnect").disabled=false;$("connect").disabled=true}
  else if(m.type==="error")status(m.message);
  else if(m.type==="classroom-lock"){setClassLock(!!m.locked,m.message);status(m.locked?"Your teacher has paused this classroom page.":"Your teacher has removed the classroom pause.");}
  else if(m.type==="signal"){
   teacherId=m.from;const p=m.payload||{};
   if(p.type==="request"){$("accept").disabled=false;status("Your teacher requested screen sharing. Review the request, then choose whether to accept.");}
   else if(p.type==="offer"&&pc){
    try{await pc.setRemoteDescription({type:"offer",sdp:p.sdp});for(const c of pendingCandidates)await pc.addIceCandidate(c);pendingCandidates=[];const answer=await pc.createAnswer();await pc.setLocalDescription(answer);signal({type:"answer",sdp:answer.sdp});status("Sharing your selected screen. You can stop at any time.");}
    catch(e){status("Connection error: "+e.message);stop();}
   }else if(p.type==="candidate"&&pc){try{const c=new RTCIceCandidate(p.candidate);if(pc.remoteDescription)await pc.addIceCandidate(c);else pendingCandidates.push(c)}catch(e){}}
   else if(p.type==="end")stop(false);
  }
 };
 ws.onclose=()=>{if(stream)stop(false);setClassLock(false);status("Disconnected from classroom server.");$("disconnect").disabled=true;$("connect").disabled=false};
 ws.onerror=()=>status("Could not connect. Check the class code and server availability.");
};
$("accept").onclick=async()=>{
 if(!teacherId)return;
 try{
  stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:12},audio:false});
  $("preview").srcObject=stream;
  pc=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"}]});
  stream.getTracks().forEach(t=>pc.addTrack(t,stream));
  pc.onicecandidate=e=>{if(e.candidate)signal({type:"candidate",candidate:e.candidate})};
  pc.onconnectionstatechange=()=>{if(pc)status(pc.connectionState==="connected"?"Sharing your selected screen. Stop sharing at any time.":"Screen connection: "+pc.connectionState)};
  stream.getVideoTracks()[0].addEventListener("ended",()=>stop());
  $("accept").disabled=true;$("stop").disabled=false;send({type:"share-state",sharing:true});signal({type:"accepted"});
  status("Screen selected. Waiting for teacher connection.");
 }catch(e){status("Screen sharing was not started: "+e.message);if(stream)stop(false)}
};
$("stop").onclick=()=>stop();
$("disconnect").onclick=()=>{stop();if(ws)ws.close();ws=null;setClassLock(false);$("connect").disabled=false;$("disconnect").disabled=true;status("Disconnected.")};

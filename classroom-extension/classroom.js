const $=id=>document.getElementById(id);
const SERVER="https://school-blocklist.onrender.com";
let ws=null,pc=null,stream=null,teacherId=null,pendingCandidates=[];
function status(t){$("status").textContent=t}
function send(o){if(ws&&ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(o))}
function signal(payload){if(teacherId)send({type:"signal",to:teacherId,payload})}
function setClassLock(locked,message=""){$("classLock").style.display=locked?"flex":"none";$("lockMessage").textContent=message||"Your teacher has temporarily paused this classroom page."}
async function stop(notify=true){
 if(stream)stream.getTracks().forEach(t=>t.stop());
 if(pc){pc.onicecandidate=null;pc.close()}
 stream=null;pc=null;pendingCandidates=[];$("preview").srcObject=null;
 $("stop").disabled=true;$("start").disabled=!ws||ws.readyState!==WebSocket.OPEN;
 send({type:"share-state",sharing:false});
 if(notify&&teacherId)signal({type:"ended"});
 status("Screen sharing stopped.");
}
$("connect").onclick=()=>{
 const room=$("room").value.trim(),name=$("name").value.trim();if(!room||!name){status("Enter your class code and name.");return}
 if(ws)ws.close();ws=new WebSocket(SERVER.replace(/^http/,"ws"));
 ws.onopen=()=>send({type:"join",role:"student",room,name});
 ws.onmessage=async ev=>{
  let m;try{m=JSON.parse(ev.data)}catch{return}
  if(m.type==="joined"){status("Connected. Choose Start sharing when your class begins.");$("disconnect").disabled=false;$("connect").disabled=true;$("start").disabled=false}
  else if(m.type==="error")status(m.message);
  else if(m.type==="classroom-lock"){setClassLock(!!m.locked,m.message);status(m.locked?"Your teacher has paused this classroom page.":"Your teacher has removed the classroom pause.")}
  else if(m.type==="signal){
   teacherId=m.from;const p=m.payload||{};
   if(p.type==="watch"&&stream&&pc){
    try{const offer=await pc.createOffer();await pc.setLocalDescription(offer);signal({type:"offer",sdp:offer.sdp});status("Your selected screen is being shared with your teacher.");}catch(e){status("Could not start the screen connection: "+e.message)}
   }else if(p.type==="answer"&&pc){try{await pc.setRemoteDescription({type:"answer",sdp:p.sdp});for(const c of pendingCandidates)await pc.addIceCandidate(c);pendingCandidates=[];status("Sharing your selected screen. You can stop at any time.");}catch(e){status("Connection error: "+e.message)}}
   else if(p.type==="candidate"&&pc){try{const c=new RTCIceCandidate(p.candidate);if(pc.remoteDescription)await pc.addIceCandidate(c);else pendingCandidates.push(c)}catch(e){}}
   else if(p.type==="end"){status("Teacher ended viewing. Your share remains active until you stop it.");}
  }
 };
 ws.onclose=()=>{if(stream)stop(false);setClassLock(false);status("Disconnected from classroom server.");$("disconnect").disabled=true;$("connect").disabled=false;$("start").disabled=true};
 ws.onerror=()=>status("Could not connect. Check the class code and server availability.");
};
$("start").onclick=async()=>{
 if(!ws||ws.readyState!==WebSocket.OPEN){status("Connect to your classroom first.");return}
 try{
  stream=await navigator.mediaDevices.getDisplayMedia({video:{frameRate:12},audio:false});
  $("preview").srcObject=stream;
  pc=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"}]});
  stream.getTracks().forEach(t=>pc.addTrack(t,stream));
  pc.onicecandidate=e=>{if(e.candidate)signal({type:"candidate",candidate:e.candidate})};
  pc.onconnectionstatechange=()=>{if(pc&&pc.connectionState==="connected")status("Screen is live for your teacher. You can stop sharing at any time.");};
  stream.getVideoTracks()[0].addEventListener("ended",()=>stop());
  $("start").disabled=true;$("stop").disabled=false;send({type:"share-state",sharing:true});status("Sharing is active. Your teacher can select View live screen.");
 }catch(e){status("Screen sharing was not started: "+e.message);if(stream)await stop(false)}
};
$("stop").onclick=()=>stop();
$("disconnect").onclick=async()=>{await stop();if(ws)ws.close();ws=null;setClassLock(false);$("connect").disabled=false;$("disconnect").disabled=true;$("start").disabled=true;status("Disconnected.")};
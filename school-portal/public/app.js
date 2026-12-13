const $=s=>document.querySelector(s);
let token=localStorage.getItem("schoolPortalToken"), currentUser=null, activePage="Overview", pendingTwoFactor=false;
const api=async(url,options={})=>{
 const headers={"Content-Type":"application/json",...(options.headers||{})};
 if(token) headers.Authorization="Bearer "+token;
 const response=await fetch(url,{...options,headers});
 const data=await response.json().catch(()=>({}));
 if(!response.ok) throw new Error(data.error||"Something went wrong.");
 return data;
};
const roleNames={admin:"Administrator",teacher:"Teacher",student:"Student",parent:"Parent"};
const navByRole={
 admin:[["Overview","▦"],["People","♙"],["Assignments","▤"],["Security","◇"]],
 teacher:[["Overview","▦"],["Assignments","▤"],["Security","◇"]],
 student:[["Overview","▦"],["Assignments","▤"],["Security","◇"]],
 parent:[["Overview","▦"],["Assignments","▤"],["Security","◇"]]
};
function showLogin(){ $("#loginView").classList.remove("hidden");$("#appView").classList.add("hidden");}
function showApp(){
 $("#loginView").classList.add("hidden");$("#appView").classList.remove("hidden");
 $("#sideName").textContent=currentUser.name;$("#sideRole").textContent=roleNames[currentUser.role];
 $("#avatar").textContent=currentUser.name.charAt(0).toUpperCase();$("#welcomeName").textContent=currentUser.name;
 $("#nav").innerHTML=navByRole[currentUser.role].map(([n,ic])=>'<button data-page="'+n+'" class="'+(activePage===n?"active":"")+'"><b>'+ic+'</b>'+n+'</button>').join("");
 $("#nav").querySelectorAll("button").forEach(b=>b.onclick=()=>renderPage(b.dataset.page));
 renderPage(activePage);
}
async function renderPage(page){
 activePage=page;$("#pageTitle").textContent=page;$("#dateLabel").textContent=new Intl.DateTimeFormat(undefined,{weekday:"long",month:"long",day:"numeric"}).format(new Date()).toUpperCase();
 $("#nav").querySelectorAll("button").forEach(b=>b.classList.toggle("active",b.dataset.page===page));
 const root=$("#pageContent");root.innerHTML='<div class="panel empty">Loading your information…</div>';
 try{
  if(page==="Overview") await overview(root);
  if(page==="People") await people(root);
  if(page==="Assignments") await assignments(root);
  if(page==="Security") security(root);
 }catch(e){root.innerHTML='<div class="panel error">'+escapeHtml(e.message)+'</div>';}
}
const escapeHtml=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function overview(root){
 const d=await api("/api/dashboard"), c=d.counts;
 const cards=currentUser.role==="admin"?[["Total accounts",c.users,"All portal users"],["Students",c.students,"Student accounts"],["Teachers",c.teachers,"Teacher accounts"],["Assignments",c.assignments,"Created so far"]]
 :currentUser.role==="student"?[["My grades",d.grades.length,"Recorded results"],["Assignments",d.assignments.length,"Available to view"],["Attendance",d.attendance.length,"Recent records"],["Account","Active","Portal access"]]
 :[["Assignments",c.assignments,"In the portal"],["Students",c.students,"School accounts"],["Teachers",c.teachers,"School accounts"],["My account","Active","Signed in securely"]];
 root.innerHTML='<div class="welcome"><div><h2>Good to see you, '+escapeHtml(currentUser.name.split(" ")[0])+'!</h2><p>Here is what is happening in your school community.</p></div><div class="welcome-icon">✦</div></div><div class="grid">'+cards.map(x=>'<div class="stat"><div class="label">'+x[0]+'</div><div class="value">'+x[1]+'</div><div class="hint">'+x[2]+'</div></div>').join("")+'</div><div class="panel"><div class="panel-head"><h3>Recent assignments</h3><span>Latest school work</span></div>'+assignmentTable(d.assignments)+'</div>'+
 (currentUser.role==="student"?'<div class="panel"><div class="panel-head"><h3>Recent grades</h3></div>'+gradeTable(d.grades)+'</div><div class="panel"><div class="panel-head"><h3>Attendance</h3></div>'+attendanceTable(d.attendance)+'</div>':'');
}
function assignmentTable(rows){return rows.length?'<table class="table"><thead><tr><th>ASSIGNMENT</th><th>CLASS</th><th>DUE DATE</th></tr></thead><tbody>'+rows.map(a=>'<tr><td><strong>'+escapeHtml(a.title)+'</strong><br><span style="color:#98a3b4">'+escapeHtml(a.description)+'</span></td><td>'+escapeHtml(a.class_name||"—")+'</td><td>'+escapeHtml(a.due_date||"Not set")+'</td></tr>').join("")+'</tbody></table>':'<div class="empty">No assignments have been posted yet.</div>'}
function gradeTable(rows){return rows.length?'<table class="table"><tr><th>SUBJECT</th><th>SCORE</th><th>COMMENTS</th></tr>'+rows.map(g=>'<tr><td>'+escapeHtml(g.subject)+'</td><td>'+escapeHtml(g.score)+' / '+escapeHtml(g.max_score)+'</td><td>'+escapeHtml(g.comments)+'</td></tr>').join("")+'</table>':'<div class="empty">No grades have been recorded yet.</div>'}
function attendanceTable(rows){return rows.length?'<table class="table"><tr><th>DATE</th><th>STATUS</th><th>NOTE</th></tr>'+rows.map(a=>'<tr><td>'+escapeHtml(a.attendance_date)+'</td><td><span class="badge">'+escapeHtml(a.status)+'</span></td><td>'+escapeHtml(a.note)+'</td></tr>').join("")+'</table>':'<div class="empty">No attendance records are available yet.</div>'}
async function people(root){
 const d=await api("/api/users");
 root.innerHTML='<div class="toolbar"><p>Manage portal accounts and assign school roles.</p><button class="primary" id="addUser">+ Add account</button></div><div class="panel"><table class="table"><thead><tr><th>NAME</th><th>USERNAME</th><th>EMAIL</th><th>ROLE</th><th>2FA</th></tr></thead><tbody>'+d.users.map(u=>'<tr><td><strong>'+escapeHtml(u.name)+'</strong></td><td>'+escapeHtml(u.username)+'</td><td>'+escapeHtml(u.email)+'</td><td><span class="badge">'+u.role+'</span></td><td>'+(u.totp_enabled?'Enabled':'Off')+'</td></tr>').join("")+'</tbody></table></div>';
 $("#addUser").onclick=()=>openModal('<h2>Create an account</h2><p>New users receive access based on the role you select.</p><form id="newUser" class="form-grid"><label>Name<input name="name" required></label><label>Username<input name="username" required></label><label>Email<input name="email" type="email" required></label><label>Role<select name="role"><option value="student">Student</option><option value="parent">Parent</option><option value="teacher">Teacher</option><option value="admin">Administrator</option></select></label><label class="wide">Temporary password (12+ characters)<input name="password" type="password" minlength="12" required></label><div class="wide"><button class="primary full">Create account</button><p id="formError" class="error"></p></div></form>');
 $("#newUser").onsubmit=async e=>{e.preventDefault();const data=Object.fromEntries(new FormData(e.target));try{await api("/api/users",{method:"POST",body:JSON.stringify(data)});closeModal();renderPage("People");}catch(err){$("#formError").textContent=err.message;}};
}
async function assignments(root){
 const d=await api("/api/assignments");
 root.innerHTML='<div class="toolbar"><p>Assignments and classroom work.</p>'+(["admin","teacher"].includes(currentUser.role)?'<button class="primary" id="addAssignment">+ New assignment</button>':'')+'</div><div class="panel"><div class="panel-head"><h3>All assignments</h3></div>'+assignmentTable(d.assignments)+'</div>';
 if($("#addAssignment")) $("#addAssignment").onclick=()=>openModal('<h2>New assignment</h2><form id="newAssignment" class="form-grid"><label class="wide">Title<input name="title" required></label><label class="wide">Description<input name="description"></label><label>Class<input name="class_name"></label><label>Due date<input name="due_date" type="date"></label><div class="wide"><button class="primary full">Publish assignment</button><p id="formError" class="error"></p></div></form>');
 if($("#newAssignment")) $("#newAssignment").onsubmit=async e=>{e.preventDefault();try{await api("/api/assignments",{method:"POST",body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});closeModal();renderPage("Assignments");}catch(err){$("#formError").textContent=err.message;}};
}
function security(root){
 root.innerHTML='<div class="panel"><div class="panel-head"><h3>Account security</h3><span>Keep your account protected</span></div><p style="color:#718096;font-size:13px">Password sign-in is always required. Authenticator-app verification is optional and can be enabled for an extra layer of protection.</p><div class="notice">Use an authenticator app such as Google Authenticator or Microsoft Authenticator. Save your phone securely; if you lose it, an administrator will need to help recover access.</div><p><strong>Two-factor authentication:</strong> '+(currentUser.twoFactorEnabled?'<span class="badge">Enabled</span>':'<span class="badge">Not enabled</span>')+'</p><button class="primary" id="twoFactor">'+(currentUser.twoFactorEnabled?'Disable authenticator':'Set up authenticator')+'</button></div>';
 $("#twoFactor").onclick=()=>currentUser.twoFactorEnabled?disable2fa():setup2fa();
}
async function setup2fa(){
 try{const d=await api("/api/auth/2fa/setup",{method:"POST",body:"{}"});openModal('<h2>Set up your authenticator</h2><p>Scan this QR code with your authenticator app, then enter the 6-digit code it generates.</p><img class="qr" src="'+d.qrCode+'"><div class="notice">Can’t scan? Enter this key manually: <strong>'+escapeHtml(d.manualKey)+'</strong></div><form id="enable2fa"><label>6-digit code<input name="code" inputmode="numeric" maxlength="6" required></label><button class="primary full">Verify and enable</button><p id="formError" class="error"></p></form>');
 $("#enable2fa").onsubmit=async e=>{e.preventDefault();try{await api("/api/auth/2fa/enable",{method:"POST",body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});currentUser.twoFactorEnabled=true;closeModal();renderPage("Security");}catch(err){$("#formError").textContent=err.message;}};
 }catch(e){alert(e.message);}
}
function disable2fa(){openModal('<h2>Disable authenticator verification?</h2><p>Enter your password to confirm.</p><form id="disable2fa"><label>Password<input name="password" type="password" required></label><button class="primary full">Disable 2FA</button><p id="formError" class="error"></p></form>');$("#disable2fa").onsubmit=async e=>{e.preventDefault();try{await api("/api/auth/2fa/disable",{method:"POST",body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});currentUser.twoFactorEnabled=false;closeModal();renderPage("Security");}catch(err){$("#formError").textContent=err.message;}};}
function openModal(html){$("#modalContent").innerHTML=html;$("#modal").classList.remove("hidden");}
function closeModal(){$("#modal").classList.add("hidden");}
$("#closeModal").onclick=closeModal;$("#modal").onclick=e=>{if(e.target.id==="modal")closeModal();};
$("#loginForm").onsubmit=async e=>{
 e.preventDefault();const f=Object.fromEntries(new FormData(e.target));$("#loginError").textContent="";
 try{const d=await api("/api/auth/login",{method:"POST",body:JSON.stringify(f)});token=d.token;currentUser=d.user;localStorage.setItem("schoolPortalToken",token);activePage="Overview";showApp();}
 catch(err){$("#loginError").textContent=err.message;if(err.message.includes("authenticator code"))$("#codeWrap").classList.remove("hidden");}
};
$("#logout").onclick=()=>{token=null;currentUser=null;localStorage.removeItem("schoolPortalToken");showLogin();};
(async()=>{if(token){try{const d=await api("/api/auth/me");currentUser=d.user;showApp();}catch{token=null;localStorage.removeItem("schoolPortalToken");showLogin();}}else showLogin();})();

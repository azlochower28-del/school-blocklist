const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const Database = require("better-sqlite3");
const speakeasy = require("speakeasy");
const QRCode = require("qrcode");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

const app = express();
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "30kb" }));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 300 }));
app.use(express.static(path.join(__dirname, "public")));

const dataDir = process.env.DATA_DIR || __dirname;
fs.mkdirSync(dataDir, { recursive: true });
const db = new Database(path.join(dataDir, "school-portal.sqlite"));
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 username TEXT NOT NULL UNIQUE,
 email TEXT NOT NULL UNIQUE,
 name TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('admin','teacher','student','parent')),
 password_hash TEXT NOT NULL,
 totp_secret TEXT,
 totp_enabled INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS students (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 user_id INTEGER,
 student_number TEXT,
 grade_level TEXT,
 homeroom TEXT,
 FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS assignments (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 title TEXT NOT NULL,
 description TEXT DEFAULT '',
 class_name TEXT DEFAULT '',
 due_date TEXT,
 created_by INTEGER,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS grades (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 student_user_id INTEGER NOT NULL,
 assignment_id INTEGER,
 subject TEXT NOT NULL,
 score REAL,
 max_score REAL DEFAULT 100,
 comments TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS attendance (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 student_user_id INTEGER NOT NULL,
 attendance_date TEXT NOT NULL,
 status TEXT NOT NULL,
 note TEXT DEFAULT ''
);
`);

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
 console.error("Set JWT_SECRET to a random value at least 32 characters long.");
 process.exit(1);
}
const roles = ["admin","teacher","student","parent"];
const safeUser = u => ({id:u.id, username:u.username, email:u.email, name:u.name, role:u.role, twoFactorEnabled:!!u.totp_enabled});

function auth(req,res,next) {
 const token = (req.headers.authorization || "").replace(/^Bearer\s+/i,"");
 try {
  if (!token) throw new Error("missing");
  req.user = jwt.verify(token, JWT_SECRET);
  next();
 } catch { res.status(401).json({error:"Please sign in again."}); }
}
function only(...allowed) {
 return (req,res,next) => allowed.includes(req.user.role) ? next() : res.status(403).json({error:"You do not have permission to do that."});
}
function issueToken(user) {
 return jwt.sign({id:user.id, role:user.role}, JWT_SECRET, {expiresIn:"8h"});
}
function getUser(id) { return db.prepare("SELECT * FROM users WHERE id=?").get(id); }

// One-time administrator bootstrap. Set ADMIN_SETUP_KEY in the hosting dashboard,
// call this once, then remove the environment variable.
app.post("/api/setup/first-admin", async (req,res) => {
 const key = req.get("x-setup-key");
 if (!process.env.ADMIN_SETUP_KEY || key !== process.env.ADMIN_SETUP_KEY)
  return res.status(403).json({error:"Setup key is invalid or setup is disabled."});
 if (db.prepare("SELECT COUNT(*) AS n FROM users").get().n)
  return res.status(409).json({error:"An account already exists. Bootstrap is closed."});
 const {username,email,name,password} = req.body || {};
 if (!username || !email || !name || !password || password.length < 12)
  return res.status(400).json({error:"Provide username, email, name, and a password of at least 12 characters."});
 try {
  const hash = await bcrypt.hash(password, 12);
  const info = db.prepare("INSERT INTO users(username,email,name,role,password_hash) VALUES(?,?,?,'admin',?)")
    .run(username.trim().toLowerCase(),email.trim().toLowerCase(),name.trim(),hash);
  res.status(201).json({message:"First administrator created.",user:safeUser(getUser(info.lastInsertRowid))});
 } catch(e) { res.status(409).json({error:"Username or email is already in use."}); }
});

app.post("/api/auth/login", async (req,res) => {
 const {login,password,code} = req.body || {};
 if (!login || !password) return res.status(400).json({error:"Enter your username/email and password."});
 const user = db.prepare("SELECT * FROM users WHERE username=? OR email=?")
  .get(String(login).trim().toLowerCase(),String(login).trim().toLowerCase());
 if (!user || !(await bcrypt.compare(password,user.password_hash)))
  return res.status(401).json({error:"Incorrect username/email or password."});
 if (user.totp_enabled) {
  const valid = code && speakeasy.totp.verify({secret:user.totp_secret,encoding:"base32",token:String(code),window:1});
  if (!valid) return res.status(401).json({error:"Enter the current 6-digit authenticator code.",needsTwoFactor:true});
 }
 res.json({token:issueToken(user),user:safeUser(user)});
});

app.get("/api/auth/me",auth,(req,res) => {
 const user=getUser(req.user.id);
 if (!user) return res.status(401).json({error:"Account not found."});
 res.json({user:safeUser(user)});
});
app.post("/api/auth/2fa/setup",auth,async(req,res)=>{
 const user=getUser(req.user.id);
 const secret=speakeasy.generateSecret({name:"School Portal ("+user.email+")",length:20});
 db.prepare("UPDATE users SET totp_secret=?,totp_enabled=0 WHERE id=?").run(secret.base32,user.id);
 const qr=await QRCode.toDataURL(secret.otpauth_url);
 res.json({qrCode:qr,manualKey:secret.base32});
});
app.post("/api/auth/2fa/enable",auth,(req,res)=>{
 const user=getUser(req.user.id);
 if(!user.totp_secret) return res.status(400).json({error:"Start authenticator setup first."});
 const ok=speakeasy.totp.verify({secret:user.totp_secret,encoding:"base32",token:String(req.body.code||""),window:1});
 if(!ok) return res.status(400).json({error:"That code is not valid. Try the current code in your app."});
 db.prepare("UPDATE users SET totp_enabled=1 WHERE id=?").run(user.id);
 res.json({message:"Two-factor authentication is enabled."});
});
app.post("/api/auth/2fa/disable",auth,(req,res)=>{
 const user=getUser(req.user.id);
 if(!bcrypt.compareSync(String(req.body.password||""),user.password_hash))
  return res.status(401).json({error:"Your password is required to disable 2FA."});
 db.prepare("UPDATE users SET totp_secret=NULL,totp_enabled=0 WHERE id=?").run(user.id);
 res.json({message:"Two-factor authentication is disabled."});
});

app.get("/api/dashboard",auth,(req,res)=>{
 const user=getUser(req.user.id);
 const counts={
  users:db.prepare("SELECT COUNT(*) n FROM users").get().n,
  students:db.prepare("SELECT COUNT(*) n FROM users WHERE role='student'").get().n,
  teachers:db.prepare("SELECT COUNT(*) n FROM users WHERE role='teacher'").get().n,
  assignments:db.prepare("SELECT COUNT(*) n FROM assignments").get().n
 };
 const assignments=req.user.role==="teacher"||req.user.role==="admin"
  ? db.prepare("SELECT * FROM assignments ORDER BY due_date LIMIT 8").all()
  : db.prepare("SELECT * FROM assignments ORDER BY due_date LIMIT 8").all();
 const grades=req.user.role==="student"
  ? db.prepare("SELECT subject,score,max_score,comments FROM grades WHERE student_user_id=? ORDER BY id DESC LIMIT 8").all(user.id)
  : [];
 const attendance=req.user.role==="student"
  ? db.prepare("SELECT attendance_date,status,note FROM attendance WHERE student_user_id=? ORDER BY attendance_date DESC LIMIT 8").all(user.id)
  : [];
 res.json({counts,assignments,grades,attendance});
});

app.get("/api/users",auth,only("admin"),(req,res)=>{
 res.json({users:db.prepare("SELECT id,username,email,name,role,totp_enabled,created_at FROM users ORDER BY role,name").all()});
});
app.post("/api/users",auth,only("admin"),async(req,res)=>{
 const {username,email,name,role,password}=req.body||{};
 if(!username||!email||!name||!roles.includes(role)||!password||password.length<12)
  return res.status(400).json({error:"Fill in all fields. Passwords must be at least 12 characters."});
 try {
  const hash=await bcrypt.hash(password,12);
  const info=db.prepare("INSERT INTO users(username,email,name,role,password_hash) VALUES(?,?,?,?,?)")
   .run(username.trim().toLowerCase(),email.trim().toLowerCase(),name.trim(),role,hash);
  res.status(201).json({user:safeUser(getUser(info.lastInsertRowid))});
 } catch { res.status(409).json({error:"Username or email is already in use."}); }
});
app.get("/api/assignments",auth,(req,res)=>{
 res.json({assignments:db.prepare("SELECT * FROM assignments ORDER BY due_date").all()});
});
app.post("/api/assignments",auth,only("admin","teacher"),(req,res)=>{
 const {title,description,class_name,due_date}=req.body||{};
 if(!title) return res.status(400).json({error:"Assignment title is required."});
 const info=db.prepare("INSERT INTO assignments(title,description,class_name,due_date,created_by) VALUES(?,?,?,?,?)")
  .run(title,description||"",class_name||"",due_date||null,req.user.id);
 res.status(201).json({assignment:db.prepare("SELECT * FROM assignments WHERE id=?").get(info.lastInsertRowid)});
});
app.get("/api/health",(_,res)=>res.json({ok:true,service:"school-portal"}));
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
const port=process.env.PORT||3000;
app.listen(port,()=>console.log("School Portal listening on "+port));

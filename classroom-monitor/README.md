# Classroom Monitor

This folder contains the separate Node.js/WebRTC classroom-monitor web application.

## Deploy on Render

- Repository: `azlochower28-del/school-blocklist`
- Branch: `main`
- Root Directory: `classroom-monitor`
- Build Command: `npm install`
- Start Command: `npm start`

Set these environment variables in Render (never commit their values):
- `ROOM_CODE`: a long, private classroom join code
- `TEACHER_PASSWORD`: a strong teacher password

After deployment, check `/health`; it should return `{"ok":true}`.

## Screen-sharing behavior

Students must actively accept a teacher's request and choose a screen/window in the browser's screen-sharing picker. The app does not start capture automatically and does not record or store screenshots on the server. Teacher-requested screenshots are downloaded locally by the teacher.

## Important

This is a prototype, not a production-ready student-monitoring system. Obtain school approval and provide required notice before use. Add individual teacher authentication, authorization, audit logging, rate limits, and a TURN relay where school networks require it. Do not place passwords or tokens in this repository.

The root-level `blocklist.json` remains separate for the existing GitHub Pages blocklist URL.

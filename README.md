# Education Blocker

This repository contains the student Chrome extension, staff blocklist manager, classroom monitor, and the public blocklist used by student devices.

## Repository layout

- `student-extension/` — Chrome Manifest V3 extension that blocks domains and periodically downloads the hosted blocklist.
- `teacher-extension/` — staff tool for editing, importing/exporting, and publishing `blocklist.json`.
- `classroom-monitor/` — separate consent-based classroom screen-sharing prototype and Node server.
- `blocklist.json` — public blocklist file. Keep this file in the repository root so the existing GitHub Pages address remains valid.

## Student extension setup

1. Open Chrome and go to `chrome://extensions`.
2. Turn on **Developer mode**.
3. Choose **Load unpacked**.
4. Select this repository's `student-extension` folder.
5. Open the extension's options page and configure the blocklist URL if you are not using school-managed Chrome policies.

The published blocklist URL is:

`https://azlochower28-del.github.io/school-blocklist/blocklist.json`

The student extension checks for updates every 15 minutes by default. For school-wide control, configure the managed `blocklistUrl` policy using `student-extension/managed_schema.json`.

## Staff extension setup

1. Open `chrome://extensions` and enable **Developer mode**.
2. Choose **Load unpacked**.
3. Select the `teacher-extension` folder.
4. Open **Education Blocker — Staff** and add domains.
5. In Automatic publishing to GitHub, enter:
   - Owner: `azlochower28-del`
   - Repository: `school-blocklist`
   - Branch: `main`
   - File path: `blocklist.json`
   - Fine-grained token: a repository-scoped token with **Contents: Read and write**.
6. Save the GitHub settings, then click **Publish blocklist now**.

**Token security:** The staff extension stores its GitHub token in the local Chrome profile. Use a dedicated school-controlled account and token, never share the profile, and revoke the token if the device/profile is no longer trusted. A server-side publishing service with teacher authentication is safer for production.

## Classroom monitor deployment

The monitor is a separate web application. In Render, configure the service with:

- Root directory: `classroom-monitor`
- Build command: `npm install`
- Start command: `npm start`
- Environment variables: `ROOM_CODE` and `TEACHER_PASSWORD`

Students must explicitly accept screen sharing in the browser. The student page must remain open while sharing. Review the monitor's README and complete security/privacy hardening before using it in a real school environment.

## Important notes

- Do not move or rename the root `blocklist.json`; the existing GitHub Pages URL depends on it.
- The staff and student extensions are separate Chrome extensions and must each be loaded from their own folder.
- The student settings-page password is a convenience gate, not a security boundary. Use Chrome enterprise policies for school-enforced settings.

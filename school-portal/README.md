# School Portal

A first working foundation for a single school website with role-based dashboards:
- Administrator
- Teacher
- Student
- Parent

## Included in this first version
- Username **or** email + password login
- Optional TOTP authenticator app 2FA (Google Authenticator, Microsoft Authenticator, and compatible apps)
- Admin-only account creation (users cannot choose their own role)
- Role-aware navigation and API authorization
- Starter assignment management
- Student grade and attendance display endpoints
- SQLite database

## Deploy as a separate Render Web Service
Do not change the existing classroom-monitor service. Create a new **Web Service** from this same GitHub repository:
- Root Directory: `school-portal`
- Runtime: Node
- Build Command: `npm install`
- Start Command: `npm start`

Environment variables:
- `JWT_SECRET`: a long random secret (at least 32 characters)
- `ADMIN_SETUP_KEY`: a separate one-time setup secret
- `DATA_DIR`: `/var/data` when using a persistent disk

Attach a Render persistent disk mounted at `/var/data` before using real school records. Without persistent storage, SQLite data can be lost during redeploys/restarts.

## Create the first administrator
After deployment, send one POST request to `/api/setup/first-admin` with header `x-setup-key: YOUR_ADMIN_SETUP_KEY` and JSON body:
```json
{
  "name": "School Administrator",
  "username": "schooladmin",
  "email": "admin@example.edu",
  "password": "Use-a-unique-password-at-least-12-chars"
}
```
The endpoint only works while the users table is empty. After creating the first admin, remove `ADMIN_SETUP_KEY` from Render and redeploy.

The administrator signs in and uses **People → Add account** to create teacher, student, parent, and additional administrator accounts.

## Important limitations before real deployment
This is an MVP foundation, not a finished student information system. Grade/attendance entry screens, parent-child linking, class rosters, assignment submissions, password reset/email delivery, recovery codes, audit logs, backups, and data import still need to be implemented. Do not upload real student records until the school has reviewed privacy, access controls, retention, backups, and applicable student-data requirements. Use HTTPS and strong unique secrets. Do not expose the SQLite database or setup key publicly.

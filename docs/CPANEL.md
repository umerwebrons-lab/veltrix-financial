# Deploying to cPanel shared hosting

Push to `main` → GitHub tests and builds → uploads over SSH → updates the database → switches over → goes back by itself if the new version doesn't answer.

**Status: prepared, never run against the real server.** Written for Namecheap shared hosting (checked against their documentation on 2026-12-19). The VPS setup in `DEPLOYMENT.md` remains the better home for this app.

## Limits of this hosting
- **Database:** the host's own PostgreSQL is 10.23, without security updates since 2022. Veltrix needs 13 or newer, so the database runs elsewhere, over an encrypted connection.
- **Memory** is limited per account. Reading scanned invoices needs the most; if it fails, the invoice waits for manual entry.
- **Virus scanning** (ClamAV) isn't available.
- **Jobs** run from cron, so e-mails and reminders can be some minutes late.
- **Backups:** `infra/backup` is for the Docker setup. Here, the database provider's backups and cPanel's backup of `~/veltrix/shared` have to be arranged, and a restore tried, before real data goes in.

## On the server
```
~/veltrix-app/        application root in cPanel: app.js only
~/veltrix/shared/     .env and uploads/, never touched by an update
~/veltrix/releases/   the three newest versions
~/veltrix/current     link to the live one
~/veltrix/run.sh      runs a command-line tool of the live version
```
None of it is inside `public_html`, so it can't be downloaded.

## Set up once
1. **Subdomain:** create it in cPanel → Domains, and make sure it has a valid SSL certificate. Sign-in needs HTTPS.
2. **Database:** create an empty PostgreSQL 13+ database and copy its connection string. It should end in `sslmode=verify-full` or at least `sslmode=require`.
3. **Settings:** in File Manager create the folders `veltrix/shared` in your home folder, and in it a file `.env` with permissions 600:
   ```
   DATABASE_URL=postgresql://...
   DATABASE_POOL_MAX=3
   APP_ENCRYPTION_KEY=...        # openssl rand -base64 32; also keep it in a password manager
   APP_URL=https://finance.example.com
   STORAGE_DIR=/home/ACCOUNT/veltrix/shared/uploads
   JOBS_MODE=cron
   SMTP_URL=                     # optional
   EMAIL_FROM="Veltrix <no-reply@example.com>"
   ```
   `STORAGE_DIR` must be a full path. Without it, uploads would be stored inside one version and disappear with it.
4. **App:** cPanel → Setup Node.js App → Create: Node.js 22, mode Production, application root `veltrix-app`, the subdomain as URL, startup file `app.js`. Don't run "NPM Install".
5. **SSH:** turn on SSH access in cPanel. Create a key used for nothing else and authorize its public half under SSH Access → Manage SSH Keys:
   `ssh-keygen -t ed25519 -f veltrix-deploy -N "" -C github-deploy`
6. **GitHub** → Settings → Secrets and variables → Actions:

   | Kind | Name | Value |
   |---|---|---|
   | Secret | `CPANEL_SSH_KEY` | the private key file, whole |
   | Secret | `CPANEL_SSH_USER` | the cPanel user name |
   | Variable | `CPANEL_SSH_HOST` | the server name |
   | Variable | `CPANEL_SSH_PORT` | `21098` on Namecheap shared hosting |
   | Variable | `CPANEL_KNOWN_HOSTS` | output of `ssh-keyscan -p 21098 -t ed25519 <server>` |
   | Variable | `CPANEL_DEPLOY` | `on`, last of all: this allows going live |

   To approve each update by hand: Settings → Environments → `production` → Required reviewers.
7. **First version:** Actions → "Check and deploy" → Run workflow. Then, in cPanel's Terminal, create the organization:
   `~/veltrix/run.sh bootstrap --org "Company" --slug company --email owner@company.com`
8. **Jobs:** cPanel → Cron Jobs, every 10 minutes:
   `flock -n $HOME/veltrix/jobs.lock $HOME/veltrix/run.sh jobs >> $HOME/veltrix/shared/jobs.log 2>&1`

Then check: `/api/health/ready` answers `"ready":true`; sign-in works; an uploaded PDF can be read and opened; a forged `X-Forwarded-For` header doesn't change the address in the audit log (sign-in limits rely on it).

## Later
- Stop going live: set `CPANEL_DEPLOY` to `off`. Pushes are still tested.
- Go back by hand: `ln -sfn ~/veltrix/releases/<older> ~/veltrix/current && touch ~/veltrix-app/tmp/restart.txt`. The database isn't rolled back; migrations only add.
- Problems: `~/veltrix-app/stderr.log` and `~/veltrix/shared/deploy.log`. They stay on the server because the workflow's log is public when the repository is.

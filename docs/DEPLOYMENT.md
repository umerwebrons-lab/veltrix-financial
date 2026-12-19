# Deployment

This is the Docker setup for a server of your own. For cPanel shared hosting see `CPANEL.md`.

**Nothing has been deployed. Deploying needs the owner's explicit approval.** These steps haven't been run on a server yet: do them on a test server first.

## What you need
- A Linux server (Ubuntu 24.04 or Debian 12, 2 CPUs, 4 GB RAM, 40 GB disk) and a domain name pointing to it.
- Docker Engine with the Compose plugin (both free).
- Optional: an SMTP server for invitations, password resets and reminders by e-mail, Cloudflare credentials for the free AI stages.

## 1. Secure the server
1. Create a user for administration, allow sign-in by SSH key only (`PasswordAuthentication no`, `PermitRootLogin no`), and test a second connection before closing the first.
2. Firewall: `ufw default deny incoming`, `ufw allow OpenSSH`, `ufw allow 80,443/tcp`, `ufw allow 443/udp`, `ufw enable`.
3. Install `unattended-upgrades` and `fail2ban`.
4. PostgreSQL has no published port in `docker-compose.yml`. Don't add one: Docker's published ports bypass ufw.

## 2. Configure
```bash
cd infra/docker
cp .env.example .env && chmod 600 .env   # then fill it in
```
Store `APP_ENCRYPTION_KEY` in a password manager as well. A restored backup is of little use without it: nobody could sign in with their verification codes.

## 3. Start
```bash
docker compose up -d --build
docker compose ps          # migrate: exited (0); web: healthy
docker compose run --rm worker node --conditions=react-server --import tsx scripts/bootstrap.ts --org "Company" --slug company --email owner@company.com
```
The last command prints an invitation link for the owner. Without SMTP, use `scripts/reset-link.ts --email person@company.com` the same way for someone who forgot their password. Then check that:
- `https://<domain>/api/health` answers `"status":"ok"`, and `/api/health/ready` answers `"ready":true` (the worker has started);
- sign-in with two-step verification works;
- an uploaded PDF can be read and opened;
- from another computer, port 5432 is closed.

## 4. Backups
```bash
docker compose run --rm backup
```
Writes `backups/<time>/` with the database, the uploaded files and checksums, verifies them, then removes backups older than `BACKUP_KEEP_DAYS`. Run it every night from cron:
```
15 2 * * * cd /opt/veltrix/infra/docker && docker compose run --rm backup >> /var/log/veltrix-backup.log 2>&1
```
The folder holds financial data and isn't encrypted. Copy it to another machine with a tool that encrypts, such as `restic` (free). A backup on the same server doesn't protect against losing that server.

### Restore drill (before going live, then every three months)
`restore.sh` only writes into an empty database and an empty folder, so it can't overwrite live data.
```bash
docker compose -p veltrix-drill up -d db
docker compose -p veltrix-drill run --rm --entrypoint sh backup /scripts/restore.sh 20270101T021500Z
docker compose -p veltrix-drill down --volumes     # removes only the drill's own copy
```
Compare the printed numbers of organizations, invoices and files with the live system.

## 5. Update
```bash
docker compose run --rm backup && git pull && docker compose up -d --build
```
Migrations run before the new version starts. If it misbehaves, check out the previous commit and run `up -d --build` again; migrations so far only add to the schema, so older code keeps working.

## 6. Monitoring
- Point a free uptime monitor at `/api/health`. It answers 503 when the database is unreachable.
- `docker compose logs --since 1h web worker` shows errors as JSON lines.
- If the daily reminders fail five times, the owners get a notification in the app.
- Watch disk space: uploads and backups grow.

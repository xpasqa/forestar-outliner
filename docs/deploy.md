# Deploy for free: Cloudflare Pages + Oracle Cloud Always Free

```
 Visitor ── https://<project>.pages.dev ── Cloudflare Pages
                │  static app (homepage, /app/)
                └─ /api/* → Pages Function ──(secret header)──► Oracle VM
                                                        Caddy (HTTPS) → Forestar API → Postgres
```

- **Cloudflare Pages** serves the web app and forwards `/api/*` to the VM. The app and API share one origin, so the session cookie stays first-party and no CORS is needed.
- **Oracle VM** runs Postgres, the API and Caddy with `docker compose`. Caddy gets a free HTTPS certificate for a `sslip.io` hostname (no domain needed) and refuses any request that does not carry the secret header Pages adds.

Cost: $0 within both free tiers.

## 1. Create the VM (Oracle Cloud, once)

1. Sign up at [cloud.oracle.com](https://cloud.oracle.com) (Always Free; a card is needed for verification but you won't be charged on Always Free resources). Pick a home region close to your users; it can't be changed later.
2. **Compute → Instances → Create instance**:
   - Image: **Canonical Ubuntu 24.04**.
   - Shape: **Ampere VM.Standard.A1.Flex**, 2 OCPU and 12 GB memory (Always Free allows up to 4 OCPU / 24 GB in total).
   - Networking: keep "Assign a public IPv4 address".
   - SSH keys: upload your public key (`~/.ssh/id_ed25519.pub`).
3. Open the web ports: on the instance page, open the **Subnet → Security list → Add ingress rules**: source `0.0.0.0/0`, TCP, destination ports `80` and `443`.
4. Note the instance's **public IP**.

If "out of capacity" appears for A1, try another availability domain or try again later; it's common in busy regions.

## 2. Pick a Pages project name

Your app will live at `https://<project>.pages.dev`. Choose a name now (for example `forestar-app`); it must be free on Cloudflare.

## 3. Deploy the API to the VM

From the repository on your laptop:

```bash
bash deploy/vm/deploy.sh ubuntu@<vm-public-ip> https://<project>.pages.dev
```

The first run installs Docker, opens ports 80/443 in the VM firewall, creates secrets in `~/forestar/deploy/vm/.env` **on the VM** (back that file up: without `FORESTAR_SECRET_KEY` saved AI keys can't be decrypted), and starts everything. Run the same command again to deploy updates.

## 4. Deploy the web app to Cloudflare Pages

```bash
pnpm exec wrangler login          # once: opens Cloudflare in your browser
bash deploy/pages.sh ubuntu@<vm-public-ip> <project>
```

It builds the app, reads the API hostname and proxy secret from the VM over SSH, stores them as Pages secrets, and deploys. Open `https://<project>.pages.dev`.

## Updating

```bash
bash deploy/vm/deploy.sh ubuntu@<vm-public-ip> https://<project>.pages.dev   # API changes
bash deploy/pages.sh ubuntu@<vm-public-ip> <project>                            # app changes
```

## Using your own domain later

1. Add the domain to Cloudflare, then add it to the Pages project (**Custom domains**).
2. Point a DNS record such as `api.example.com` at the VM's IP (DNS only, grey cloud) and redeploy with `API_HOST=api.example.com bash deploy/vm/deploy.sh …`.
3. Run `deploy/vm/deploy.sh` with the new public URL so the API knows it, then `deploy/pages.sh` again.

## Checking on it

```bash
ssh ubuntu@<vm-public-ip> 'cd ~/forestar/deploy/vm && sudo docker compose ps && sudo docker compose logs --tail 50 api'
```

Back up the database now and then:

```bash
ssh ubuntu@<vm-public-ip> 'cd ~/forestar/deploy/vm && sudo docker compose exec -T db pg_dump -U forestar forestar' > forestar-backup.sql
```

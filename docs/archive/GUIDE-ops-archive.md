# GUIDE operational archive

Extracted 2026-12-19 from the retired `GUIDE.md` before deletion. The Oracle/Coolify setup, troubleshooting and safety sections below remain operationally useful; Supabase/Netlify/Lemon Squeezy sections of the original guide are obsolete (Cloudflare Pages + D1/R2 + Better Auth + Creem are current — see `HANDOFF.md`) and were not archived. Original full text remains in git history.

## Part 4. Your own server: Oracle Cloud + Coolify

This replaces Render. Oracle Cloud lends you a computer for free. Coolify is a free control panel that runs on that computer and turns "here is my GitHub code" into "here is a running server", with a Deploy button. Your server does the heavy jobs: natural voices, AI, link import, audiobook files, and payment messages.

### Read this first: five honest warnings about Oracle's free tier
1. **Stay small.** Oracle's pages disagree about the free size. Older pages say 4 CPUs and 24 GB. Newer reports say the free limit was cut to **2 CPUs and 12 GB** in 2026, and that a machine bigger than the limit gets switched off, then deleted after 30 days. So choose **2 CPUs and 12 GB**. That is plenty for us.
2. **"Out of capacity" is normal.** Free ARM machines are popular. If creating the machine says *out of host capacity*, wait an hour and try again, try another "availability domain" in the form, or do the Pay As You Go upgrade in warning 4.
3. **Idle machines can be taken back.** Oracle may reclaim a free ARM machine if, for 7 days in a row, its processor use, network use *and* memory use are all under 20%. Running Coolify plus the Kokoro voice engine keeps memory above that line, which helps. Upgrading to Pay As You Go (next point) is the proper protection.
4. **Upgrade to "Pay As You Go". It still costs nothing while you stay inside the free limits.** It needs a card, which Oracle holds for verification. It also makes "out of capacity" much rarer and protects against reclaiming. **Menu, Billing and Cost Management, Upgrade and Manage Payment, Upgrade your account.** It can take a day. Then **create a budget alert of 1 dollar** (Billing and Cost Management, Budgets, Create budget) so you get an email if anything ever starts costing money. Only ever create things labelled **Always Free eligible**.
5. **Sign in to the Oracle console at least once a month.** Accounts left untouched for a long time can be suspended.

### Step 1. Create the machine (check your settings if you already started)
In the Oracle console: **Menu (three lines), Compute, Instances, Create instance.**

| Setting | Choose |
|---|---|
| Name | `earshelf-server` |
| Image | **Canonical Ubuntu 24.04**. Click **Change image**. Do **not** pick one that says "Minimal". Make sure it says aarch64 or Arm. (22.04 also works.) |
| Shape | Click **Change shape**, choose **Ampere**, then **VM.Standard.A1.Flex**. Set **OCPUs = 2** and **Memory = 12 GB**. |
| Networking | Let it create a new virtual cloud network and a public subnet. Tick **Assign a public IPv4 address**. |
| SSH keys | Choose **Generate a key pair for me**. Click **Save private key** AND **Save public key**. **You cannot download the private key again later.** |
| Boot volume | Tick **Specify a custom boot volume size** and enter **100** (GB). The free allowance is 200 GB in total. |

Click **Create**. Wait until the box says **Running** in green. Copy the **Public IP address** into your Notes (for example `129.150.1.2`).

Make a folder for the keys and move the two downloaded key files into it. In File Explorer create `C:\Users\YOURNAME\oracle-keys` and put both files there. Write down the name of the private key file (it ends in `.key`).

### Step 2. Open the doors in Oracle's network
1. On the instance page, under **Primary VNIC**, click the blue **Subnet** link.
2. Click the **Default Security List**.
3. Click **Add Ingress Rules**, and add these three rules one by one (leave everything else as it is):

| Source CIDR | IP Protocol | Destination Port Range |
|---|---|---|
| `0.0.0.0/0` | TCP | `80` |
| `0.0.0.0/0` | TCP | `443` |
| `0.0.0.0/0` | TCP | `8000` |

(Port 8000 is only for the Coolify control panel. In Step 9 you will close it.) Port 22, which lets you sign in, is already open.

### Step 3. Sign in to your server from Windows PowerShell
1. Press the **Windows key**, type **PowerShell**, press **Enter**. A blue or black window opens.
2. Check that the connection tool exists. Type `ssh -V` and press Enter. If it prints a version, good. If it says "not recognized": **Settings, Apps, Optional features, Add a feature, OpenSSH Client, Install**, then open PowerShell again.
3. **Protect your key file.** Windows refuses keys that other people could read. Copy these two lines into Notepad, change the path to your real key file, copy them into PowerShell, and press Enter after each:
```
icacls "C:\Users\YOURNAME\oracle-keys\YOUR-KEY-FILE.key" /inheritance:r
icacls "C:\Users\YOURNAME\oracle-keys\YOUR-KEY-FILE.key" /grant:r "$($env:USERNAME):(R)"
```
4. **Connect.** Change the path and the IP, then press Enter:
```
ssh -i "C:\Users\YOURNAME\oracle-keys\YOUR-KEY-FILE.key" ubuntu@YOUR_IP
```
5. The first time it asks *Are you sure you want to continue connecting?* Type `yes` and press Enter.
6. Success looks like a line ending in `ubuntu@earshelf-server:~$`. **Everything you type now happens on your server.**

Tips: in PowerShell, **right-click pastes** what you copied. To leave the server later, type `exit`.

### Step 4. Open the doors inside the server
Oracle's Ubuntu has its own firewall that blocks web traffic even after Step 2. Paste these lines one at a time (right-click to paste, Enter to run). If it asks for a password, it will not, because `sudo` just works on this machine.
```
sudo iptables -I INPUT 1 -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 1 -p tcp --dport 443 -j ACCEPT
sudo iptables -I INPUT 1 -p tcp --dport 8000 -j ACCEPT
sudo apt-get update
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y iptables-persistent
sudo netfilter-persistent save
```
The last line makes the rules survive a restart. Check with `sudo iptables -L INPUT -n --line-numbers`. You should see ACCEPT lines for ports 80, 443 and 8000 near the top.

### Step 5. Install Coolify (one line)
Still in PowerShell, connected to the server:
```
curl -fsSL https://cdn.coollabs.io/coolify/install.sh | sudo bash
```
It prints a lot of text and takes about 3 to 10 minutes. It installs Docker for you. When it finishes it shows a line like **Your instance is ready to use** with an address `http://YOUR_IP:8000`. If it complains that something is "locked", wait one minute and run the same line again.

### Step 6. Create your Coolify account (do this straight away)
1. On your own computer open `http://YOUR_IP:8000` in the browser.
2. **The first person to open this page becomes the owner.** Create your account right now with your email and a strong password.
3. Coolify's welcome screens ask you to connect a server. Choose **Localhost** (this very machine) and let it finish. Then it offers to create a project. Skip or accept, either is fine.

### Step 7. Let Coolify read your GitHub code
1. In Coolify's left menu click **Keys & Tokens**, then **Private Keys**, then **Add**. Name it `github-earshelf`. Click **Generate new Private Key** (any type). Click **Continue**. **Copy the public key** it shows.
2. On GitHub open your `earshelf` repository. **Settings, Deploy keys, Add deploy key.** Title: `Coolify`. Paste the public key. **Leave "Allow write access" unticked.** Click **Add key**.
3. Back in Coolify: **Projects, Add**, name it `earshelf`, then open it and its **production** environment.
4. Click **New Resource**, then **Private Repository (with Deploy Key)**.
5. Choose the **Localhost** server and the default destination. Choose the `github-earshelf` key.
6. For the repository address use the **SSH** form: `git@github.com:YOURNAME/earshelf.git`. Branch: `main`.
7. Set **Build Pack** to **Docker Compose**. **Base Directory**: `/`. **Docker Compose Location**: `/deploy/docker-compose.yml`. Click **Continue**.

### Step 8. Fill in the settings and deploy
1. Open the **Environment Variables** tab. Choose **Developer view** (a big text box). Paste this block and replace the values after each `=` (leave a line empty if you do not have it yet):
```
SUPABASE_URL=
SUPABASE_PUBLISHABLE_KEY=
SUPABASE_SECRET_KEY=
ALLOWED_ORIGINS=
AI_PROVIDER=anthropic
AI_API_KEY=
LEMON_SQUEEZY_SIGNING_SECRET=
LS_VARIANT_EARSHELF_PLUS=
LS_VARIANT_EARSHELF_PRO=
ELEVENLABS_API_KEY=
EMBED_API_KEY=
SENTRY_DSN=
```
   `ALLOWED_ORIGINS` is your Netlify address exactly, with no slash at the end. The Supabase values are from Part 2. Save. You can add more settings from the later parts the same way.
2. **Give the server an address with a padlock.** Open the **Configuration** tab, click the **api** service, and in **Domains** type `https://api.YOUR_IP.sslip.io:10000` (for example `https://api.129.150.1.2.sslip.io:10000`). The `:10000` tells Coolify which inside door to use; the public address stays plain `https://`. (sslip.io is a free service that turns any IP into a web address.) Leave **kokoro** without a domain: it is private on purpose. Save.
3. Click **Deploy**. Open the **Deployments** tab and watch the log. The first run takes several minutes because it downloads the voice engine (a few GB). Wait for **Running (healthy)**.
4. **Test it.** Open `https://api.YOUR_IP.sslip.io/health` in your browser. You should see `{"ok":true}`. If the browser warns about the certificate, wait two minutes and try again: Coolify is still getting it.
5. **Tell the website.** In Netlify, **Environment variables**, add `VITE_API_URL` = `https://api.YOUR_IP.sslip.io` (no `:10000`, no slash). Then **Deploys, Trigger deploy, Deploy site**.

**If the padlock never appears (sslip.io is shared and sometimes rate limited):** use a free name instead. Go to duckdns.org, sign in with GitHub, type a name like `myearshelf`, click **add domain**, paste your server IP in the box and click **update ip**. Then in Coolify use `https://myearshelf.duckdns.org:10000` as the Domain, redeploy, and use `https://myearshelf.duckdns.org` as `VITE_API_URL`.

### Step 9. Lock it down
1. Give the control panel its own padlock address too, so you no longer need port 8000: in Coolify **Settings**, set **Instance's Domain** to `https://coolify.YOUR_IP.sslip.io`, Save.
2. After that works, go back to the Oracle **Security List** and **delete the port 8000 rule**.
3. Once a month: connect with PowerShell and run `sudo apt-get update && sudo apt-get -y upgrade`, then `sudo reboot`. Wait two minutes before reconnecting.

### Step 10. Changing the code later
After you upload new files to GitHub, open the application in Coolify and click **Redeploy**. (Optional automatic version: in the application's **Webhooks** tab copy the GitHub webhook address and secret, then on GitHub **Settings, Webhooks, Add webhook**, paste them, content type `application/json`, push events. After that every upload redeploys by itself.)

### Good to know
- **Nothing important lives on this machine.** Your documents, accounts and audio files are in Supabase. If the machine is ever lost, you create a new one and press Deploy again.
- **Voice speed.** Kokoro on two ARM processors makes audio a few times faster than real time, so a long book can take hours to export the first time. Parts are saved as they are made, so nothing is lost if you close the page.
- **Too much memory used?** If the Coolify log for `kokoro` says it was killed or "out of memory", open `deploy/docker-compose.yml` on GitHub, change `mem_limit: 4g` to `6g`, and redeploy. Or delete the whole `kokoro` block if you only use another voice.

---

## Troubleshooting

| What you see | What to do |
|---|---|
| Netlify build is red | Copy the last 60 lines of the deploy log and send them to me. |
| Page stays on "Loading…" or is blank | Netlify environment variables missing or misspelled. Fix, then trigger a new deploy. |
| "Invalid API key" when signing in | You pasted the wrong key. Use the **publishable** key (or the older `anon` key) on Netlify. |
| "Could not reach the earshelf server" | `VITE_API_URL` is wrong, or `ALLOWED_ORIGINS` in Coolify does not match your Netlify address exactly. |
| "Sign in to use this" in the server logs, or 401 | `SUPABASE_URL` or the keys in Coolify are wrong. |
| Natural voice does not play | Coolify, your application, **Logs** tab. The error says what failed. If it says the voice server returned an error, check the `TTS_` values. |
| Sync says there was a problem | Read the message under Profile. Most often a SQL file was skipped. Run all six again in order. |
| "Search by meaning" finds nothing | New documents are prepared in the background after a sync. Wait a minute and try again. Check `EMBED_API_KEY` on Render. |
| Audiobook export stops with an error | Read the message. Usually the monthly voice minutes ran out or the voice provider was busy. Start it again; finished parts are reused. |
| The Share menu does not list earshelf | The app must be installed first (Chrome menu, Install app). iPhone does not support this. |
| The extension opens earshelf but nothing is filled in | Sign in first, then send again. Check the address in the extension's Settings is exactly your Netlify address. |
| Equations are read as plain text | They need dollar signs around them, like `$x^2$`. Check Profile, What gets read aloud, Equations. |
| The dialogue voice is not used | It needs the Pro plan, a natural voice switched on, and a voice chosen under Voice for quoted speech. |
| A sign-up email never arrives | Supabase's built-in email is heavily rate limited. Keep "Confirm email" off while testing. |

## Keep safe
- The **Secret key**, the **signing secret** and any API keys live only in Coolify. If one leaks, replace it in Supabase, Lemon Squeezy or the provider, then update Render.
- Supabase free projects can pause after a period of inactivity. If the site suddenly cannot sign in, open the Supabase dashboard and restore the project.


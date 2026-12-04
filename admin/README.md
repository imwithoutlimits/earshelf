# Admin dashboard

One dashboard for both apps. Pick Earshelf or Tapestry from the menu at the top left. It shows people, plans, revenue, what features get used, where people are and what devices they use, who is renewing soon (with reminders and discount offers), how close you are to your limits, and who is on the team.

It is a plain website (HTML, CSS and JavaScript). There is nothing to install and nothing to build.

**Try it without any setup:** open `index.html` through any web server and add `?demo` to the address. You get made-up people and nothing is sent.

**Putting it online:** follow GUIDE.md, Part 14. In short: run migration `0055`, set `ADMIN_SUPER_EMAILS` on the API, fill in `config.js`, and publish this folder on Cloudflare Pages.

Files: `index.html` (the page), `styles.css`, `config.js` (the only file you edit), `js/` (the code), `demo/` (made-up data for demo mode), `_headers` (security settings for Cloudflare Pages).

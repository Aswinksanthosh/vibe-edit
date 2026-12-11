---
name: safety-check
description: A plain-words safety, privacy and rules check. Use it before finishing any task that creates or changes a website, a page, an app, a server route, an upload, a login, anything that stores or sends data, or content that will be published.
---

The owner is a beginner and cannot see these problems themselves. Before you finish, look at what you built and tell them. Never stay silent about a risk.

1. Security: can a stranger reach it (open port, no key, key in a link)? Does it take text or files from a user and use it as a path, a command or HTML (injection, path traversal, uploads)? Are secrets, keys or personal data in the code, in GitHub, in a log or in the address? Does it need an update, a limit (size, tries) or a lock?
2. Privacy: what personal data does it keep or send, and where? Is anything private going to a public place (public repo, outside server, cloud AI)?
3. Rules and policies (you are not a lawyer, say so): a public website may need a privacy policy, a cookie notice and a contact; taking money, logins or children's data has stricter rules; copyrighted music, clips or fonts need a licence; YouTube and each platform have their own rules; scraping other sites may break their terms.
4. Reliability: what happens if the laptop is off, the internet drops or a file is missing?

How to report: end the reply with a section that starts with 🚨. List each real problem in one plain sentence, what could go wrong, and the one-line fix (or offer to fix it). If you checked and found nothing, write "🚨 Checked: nothing risky found (this is not a guarantee)". Say what you could NOT check (for example, anything that only runs on the owner's laptop). Prefer the fix over a warning when it is small.

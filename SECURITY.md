# Security

Rezifi Rebuilt (BYOK) runs locally as a Chrome extension. Your API key,
profile, resume, saved answers, and tracked jobs are stored only in
`chrome.storage.local` in your browser and are sent only to the LLM provider
you configure in the panel.

## Reporting a vulnerability

Please do not open a public issue with exploit details, API keys, or personal
data. Use GitHub's private vulnerability reporting for this repository
(Security → Report a vulnerability), or open a minimal public issue asking
for a private channel if private reporting is unavailable.

Never commit or paste a real API key into an issue, pull request, or log.
If you believe a key was exposed, revoke it with your provider first.

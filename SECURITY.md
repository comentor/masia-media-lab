# Security

Everything here runs on your machine. The editor's server, the player's dev server and the export's capture server listen
on 127.0.0.1 and answer only a loopback host name, so a web page that rebinds its name to your machine gets nothing. None of
them serves `.git` or an `.env` file. The network is used for three things only: the film's footage from `media.masia.to`
(`MML_FOOTAGE=off` turns it off), your prompts when you type them (to Anthropic's API with your key, or through your own
Claude Code), and installs. The API key stays in your environment or in `editor/.env`, which git ignores.

## Reporting a problem

Please keep the details out of public issues. Use GitHub's private vulnerability reporting: **Report a vulnerability** on the
[Security tab](https://github.com/comentor/masia-media-lab/security). If the button is not there, open an issue that says
only that you have a security report, and you will get a private way to send it.

Fixes land on `main`; there are no older versions to patch.

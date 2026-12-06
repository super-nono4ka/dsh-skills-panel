# dsh-skills-panel

A **Skills** panel for DeepSeek Harness: one place to see every skill, turn the
filesystem ones off or on, delete them, move project skills into your user
folder, and install new skills from GitHub — with a static security scan before
anything is written to disk.

## Features

- **List** user-scoped (`<DSH_HOME>/skills`), project-scoped
  (`<workspace>/.dsh/skills`, `<workspace>/.agents/skills`) and embedded skills.
- **Disable / enable** a filesystem skill by moving it between its root and the
  root's `.disabled` folder; a disabled skill is no longer loaded.
- **Delete** a filesystem skill by moving it into `<root>/.trash` (recoverable).
- **Move to user** a project-scoped skill into `<DSH_HOME>/skills`.
- **Install from GitHub** by URL (`https://github.com/owner/repo`,
  `https://github.com/owner/repo/tree/ref/path`, `github:owner/repo`) **or from a
  local folder** on this machine; both sources share the same analysis, security
  scan and install pipeline.
- **Analyze a repository or a local folder**: finds `SKILL.md` files up to two
  directories deep, summarizes each skill in the requested language (EN/RU),
  shows the repo's stars and release downloads, and offers a per-skill install
  button. The local-folder mode works on any directory, including one with
  several skill subfolders.
- **Security scan** before every install: critical findings block the install;
  warnings require a second confirmation. The scan covers code and instructions
  (download-and-execute, dynamic eval, credential reads, destructive shell,
  secret exfiltration, prompt injection). Instruction text is capped at a
  warning; only executable scripts can block.
- **Ask about a skill**: a small window answers follow-up questions about a
  skill through the configured model.

## How to use

Open **Settings → Skills**, or the **Skills** row in the sidebar. The table
lists name, description and the three per-row actions. The bottom bar holds the
source dialog: switch between **GitHub** and **Local folder**, enter a URL or a
path, and press **Analyze** to see the skills before installing one.

## Install

Via **Settings → Plugins → Add plugin**, or from a terminal:

```sh
dsh plugin --profile desktop add dsh-skills-panel
```

or straight from this repository:

```sh
dsh plugin --profile desktop add github:super-nono4ka/dsh-skills-panel
```

Then restart DeepSeek Harness. Requires DSH `0.2.2-rc.3` or newer (below 0.3).

## How it works

- The host half (`index.js`) serves a small API under `/skills-panel/api`:
  list, toggle, delete, move, analyze, install and ask.
- The client half (`client.js`) registers the settings section, the sidebar
  panellist row and the `main` panel (`key: skills`).
- Skills are plain files: `<root>/<name>/SKILL.md` with `name` and
  `description` frontmatter.

## Security notes

- The analyzer is static and best-effort: it flags known dangerous shapes, it
  does not prove a skill is safe. Review a warning before confirming.
- Binary files are skipped and not scanned.
- Embedded skills are read-only: they are provided by plugins, not files.
- The assistant window uses the configured default model directly.

## Development

```sh
# source lives in this repository; install the folder as a local bundle
dsh plugin --profile desktop add link:<path-to-this-folder>
```

Layout:

```
index.js            host half (API)
client.js           client half (UI)
cordis.patch.yml    bundle row
locale/{en,ru}.json display metadata
docs/DETAIL.md      plugin detail page
icon.svg            plugin icon
```

## License

MIT — see [LICENSE](LICENSE).

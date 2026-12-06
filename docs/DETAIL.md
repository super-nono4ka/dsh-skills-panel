# Skills panel

Adds a **Skills** section to Settings, next to Plugins. The panel lists the
skills discovered by the filesystem provider and the skills embedded by other
plugins, and lets the user manage the ones that live on disk.

## Capabilities

- **List** user-scoped (`<DSH_HOME>/skills`), project-scoped
  (`<workspace>/.dsh/skills`, `<workspace>/.agents/skills`) and embedded skills.
- **Disable / enable** a filesystem skill by moving it between its root and the
  root's `.disabled` folder; a disabled skill is no longer loaded.
- **Delete** a filesystem skill by moving it into `<root>/.trash` (recoverable).
- **Move to user** a project-scoped skill into `<DSH_HOME>/skills`.
- **Install from GitHub** by URL (`https://github.com/owner/repo`,
  `https://github.com/owner/repo/tree/ref/path` or `github:owner/repo`) **or from
  a local folder** on this machine.
- **Analyze a repository or a local folder**: finds `SKILL.md` files up to two
  directories deep, summarizes each skill in the requested language, and offers a
  per-skill install button. If nothing is found, the panel asks before searching
  one directory deeper.
- **Security scan** runs before every install: it blocks critical findings
  (download-and-execute, dynamic eval, credential reads, destructive shell) and
  warns on high findings (child processes, network plus secrets, prompt
  injection). Warnings require explicit confirmation.
- **Ask about a skill**: the chat button next to a description opens a small
  window that answers follow-up questions about that skill through the
  configured model.

## Usage

Open **Settings → Skills**. The table lists name, description and the three
per-row actions. The bottom bar holds the GitHub install and analyze buttons.

## Limitations

- The security analyzer is static and best-effort; it cannot prove a skill is
  safe, only flag known dangerous shapes. Review a warning before confirming.
- The analyzer scans text files; binaries are skipped and not scanned.
- Embedded skills are read-only: they are provided by plugins, not files.
- The chat window uses the configured default model directly; it is not the
  main agent session.

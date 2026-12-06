/**
 * dsh-skills-panel — client half.
 *
 * Registers the "Skills" section in Settings (beside Plugins) and renders the
 * management table, GitHub install/analyze dialogs, the security confirmation
 * and the per-skill question window.
 *
 * All comments are in English (project requirement).
 */
window.__ModuleLoader__.load({
  id: 'dsh-skills-panel',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    const API = '/skills-panel/api/'

    async function api(method, body) {
      const response = await fetch(API + method, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body ?? {}),
      })
      const data = await response.json().catch(() => ({ ok: false, error: 'invalid server response' }))
      if (!response.ok) throw new Error(data.error || 'request failed (' + response.status + ')')
      return data
    }

    // Theme-token based styles; no literal page colors.
    const S = {
      root: { padding: '8px 0 24px', color: 'var(--dsw-alias-label-primary)', fontSize: 13 },
      topbar: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
      title: { fontSize: 16, fontWeight: 600, margin: 0 },
      muted: { color: 'var(--dsw-alias-label-secondary)' },
      error: { marginTop: 8, color: 'var(--dsw-alias-state-error-primary)', whiteSpace: 'pre-wrap' },
      table: { width: '100%', borderCollapse: 'collapse' },
      headCell: { textAlign: 'left', fontSize: 12, fontWeight: 500, color: 'var(--dsw-alias-label-secondary)', padding: '6px 8px', borderBottom: '1px solid var(--dsw-alias-border-l1)' },
      row: { verticalAlign: 'top' },
      cell: { padding: '8px', borderBottom: '1px solid var(--dsw-alias-border-l1)' },
      nameCell: { padding: '8px', borderBottom: '1px solid var(--dsw-alias-border-l1)', fontWeight: 600, whiteSpace: 'nowrap' },
      badge: { display: 'inline-block', marginLeft: 6, padding: '0 6px', borderRadius: 8, fontSize: 11, color: 'var(--dsw-alias-label-secondary)', border: '1px solid var(--dsw-alias-border-l1)' },
      actions: { display: 'flex', gap: 6, flexWrap: 'wrap' },
      btn: {
        cursor: 'pointer', padding: '4px 10px', borderRadius: 6, fontSize: 12,
        border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
      },
      btnPrimary: {
        cursor: 'pointer', padding: '4px 10px', borderRadius: 6, fontSize: 12,
        border: '1px solid var(--dsw-alias-brand-primary)', background: 'var(--dsw-alias-brand-primary)',
        color: 'var(--dsw-alias-bg-base)',
      },
      btnDanger: {
        cursor: 'pointer', padding: '4px 10px', borderRadius: 6, fontSize: 12,
        border: '1px solid var(--dsw-alias-state-error-primary)', background: 'transparent',
        color: 'var(--dsw-alias-state-error-primary)',
      },
      footer: { display: 'flex', gap: 8, marginTop: 16 },
      overlay: {
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
      },
      dialog: {
        width: 'min(720px, 100%)', maxHeight: '80vh', overflow: 'auto', borderRadius: 10,
        background: 'var(--dsw-alias-bg-overlay)', color: 'var(--dsw-alias-label-primary)',
        border: '1px solid var(--dsw-alias-border-l1)', padding: 18, boxShadow: '0 12px 40px rgba(0,0,0,0.35)',
      },
      dialogTitle: { fontSize: 15, fontWeight: 600, margin: '0 0 10px' },
      input: {
        width: '100%', boxSizing: 'border-box', padding: '7px 9px', borderRadius: 6, fontSize: 13,
        background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)',
        border: '1px solid var(--dsw-alias-border-l1)',
      },
      rowSpread: { display: 'flex', gap: 8, marginTop: 12, justifyContent: 'flex-end' },
      finding: { display: 'flex', gap: 8, padding: '4px 0', fontSize: 12, alignItems: 'baseline' },
      sev: { fontWeight: 700, fontSize: 11, textTransform: 'uppercase' },
      chatLog: { display: 'flex', flexDirection: 'column', gap: 8, maxHeight: '45vh', overflow: 'auto', marginBottom: 10 },
      bubbleUser: { alignSelf: 'flex-end', maxWidth: '80%', padding: '7px 10px', borderRadius: 10, background: 'var(--dsw-alias-brand-primary)', color: 'var(--dsw-alias-bg-base)', whiteSpace: 'pre-wrap' },
      bubbleBot: { alignSelf: 'flex-start', maxWidth: '85%', padding: '7px 10px', borderRadius: 10, background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-border-l1)', whiteSpace: 'pre-wrap' },
      small: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' },
      linkBtn: { cursor: 'pointer', background: 'none', border: 'none', padding: '0 4px', color: 'var(--dsw-alias-brand-primary)', fontSize: 12 },
    }

    function severityColor(severity) {
      if (severity === 'critical') return 'var(--dsw-alias-state-error-primary)'
      if (severity === 'high') return 'var(--dsw-alias-state-warn-primary)'
      return 'var(--dsw-alias-label-secondary)'
    }

    function Dialog(props) {
      return h('div', { style: S.overlay, onMouseDown: (event) => { if (event.target === event.currentTarget && props.onClose) props.onClose() } },
        h('div', { style: S.dialog, role: 'dialog', 'aria-modal': 'true' },
          props.title ? h('h3', { style: S.dialogTitle }, props.title) : null,
          props.children,
        ),
      )
    }

    function SkillsPanel() {
      const [skills, setSkills] = useState(null)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState('')
      const [dialog, setDialog] = useState(null)

      async function load() {
        setError('')
        try {
          const data = await api('list', {})
          setSkills(data.skills)
        } catch (caught) {
          setError(caught.message)
          setSkills([])
        }
      }

      useEffect(() => { load() }, [])

      async function act(method, skill) {
        setBusy(skill.id)
        setError('')
        try {
          const data = await api(method, { id: skill.id })
          if (Array.isArray(data.skills)) setSkills(data.skills)
        } catch (caught) {
          setError(caught.message)
        } finally {
          setBusy('')
        }
      }

      function scopeLabel(skill) {
        if (skill.scope === 'builtin') return 'built-in'
        if (skill.scope === 'project') return 'project'
        return 'user'
      }

      function actionButtons(skill) {
        if (skill.scope === 'builtin') {
          return h('span', { style: S.small }, 'read-only')
        }
        const disabled = busy === skill.id
        return h('div', { style: S.actions },
          h('button', { style: S.btn, disabled, onClick: () => act('toggle', skill) }, skill.disabled ? 'Enable' : 'Disable'),
          skill.movable ? h('button', { style: S.btn, disabled, onClick: () => act('moveUser', skill) }, 'Move to user') : null,
          h('button', { style: S.btnDanger, disabled, onClick: () => setDialog({ type: 'confirmDelete', skill }) }, 'Delete'),
        )
      }

      function renderTable() {
        if (skills === null) return h('div', { style: S.muted }, 'Loading…')
        if (skills.length === 0) return h('div', { style: S.muted }, 'No skills found.')
        return h('table', { style: S.table },
          h('thead', null, h('tr', null,
            h('th', { style: S.headCell }, 'Name'),
            h('th', { style: S.headCell }, 'Description'),
            h('th', { style: S.headCell }, 'Actions'),
          )),
          h('tbody', null, skills.map((skill) => h('tr', { key: skill.id, style: S.row },
            h('td', { style: S.nameCell }, skill.name, h('span', { style: S.badge }, scopeLabel(skill))),
            h('td', { style: S.cell },
              h('div', null, skill.description || h('span', { style: S.muted }, '—')),
              skill.description ? h('button', { style: S.linkBtn, onClick: () => setDialog({ type: 'chat', skill }) }, 'Ask about this skill') : null,
            ),
            h('td', { style: S.cell }, actionButtons(skill)),
          ))),
        )
      }

      function renderDialog() {
        if (dialog === null) return null
        if (dialog.type === 'confirmDelete') {
          return h(Dialog, { title: 'Delete skill', onClose: () => setDialog(null) },
            h('div', null, 'Move "', dialog.skill.name, '" to the .trash folder? It can be restored from there.'),
            h('div', { style: S.rowSpread },
              h('button', { style: S.btn, onClick: () => setDialog(null) }, 'Cancel'),
              h('button', { style: S.btnDanger, onClick: () => { const skill = dialog.skill; setDialog(null); act('delete', skill) } }, 'Delete'),
            ),
          )
        }
        if (dialog.type === 'chat') {
          return h(ChatDialog, { skill: dialog.skill, onClose: () => setDialog(null) })
        }
        return h(InstallDialog, { onClose: () => setDialog(null), onInstalled: load })
      }

      return h('div', { style: S.root },
        h('div', { style: S.topbar },
          h('h2', { style: S.title }, 'Skills'),
          h('button', { style: S.btn, onClick: load }, 'Refresh'),
        ),
        error ? h('div', { style: S.error }, error) : null,
        renderTable(),
        h('div', { style: S.footer },
          h('button', { style: S.btnPrimary, onClick: () => setDialog({ type: 'install' }) }, 'Install from GitHub'),
          h('button', { style: S.btn, onClick: () => setDialog({ type: 'analyze' }) }, 'Analyze repository'),
        ),
        renderDialog(),
      )
    }

    /** GitHub install + analyze dialog with the result table and install buttons. */
    function InstallDialog(props) {
      const [url, setUrl] = useState('')
      const [mode, setMode] = useState('github')
      const [lang, setLang] = useState('ru')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [result, setResult] = useState(null)
      const [security, setSecurity] = useState(null)
      const [notice, setNotice] = useState('')
      const [chatSkill, setChatSkill] = useState(null)
      const [forceArmed, setForceArmed] = useState(false)
      const [installError, setInstallError] = useState(null)

      async function runAnalyze(deeper) {
        setBusy(true)
        setError('')
        setNotice('')
        try {
          const data = await api('analyze', mode === 'local'
            ? { localPath: url, lang, deeper: deeper === true }
            : { url, lang, deeper: deeper === true })
          setResult(data)
          if (data.empty) setError('No SKILL.md found in this repository.')
        } catch (caught) {
          setError(caught.message)
        } finally {
          setBusy(false)
        }
      }

      /** Summary of findings for the refine prompt. */
      function findingSummary(findings) {
        if (!Array.isArray(findings) || findings.length === 0) return ''
        const counts = {}
        for (const finding of findings) counts[finding.severity] = (counts[finding.severity] ?? 0) + 1
        const critical = findings.filter((finding) => finding.severity === 'critical').slice(0, 8)
          .map((finding) => `${finding.id} at ${finding.file}:${finding.line}`)
        return `Findings: ${Object.entries(counts).map(([severity, count]) => `${severity}:${count}`).join(', ')}`
          + (critical.length > 0 ? `. First critical: ${critical.join(' | ')}` : '')
      }

      /** Open the discussion in a new session with the failure reason. */
      function refineInSession(skill, reason, findings) {
        const lines = [
          `Help me review and adapt the skill "${skill.name}".`,
          mode === 'local' ? `Local path: ${url}` : `Repository: ${url}`,
          skill.path ? `Path: ${skill.path}` : '',
          `Reason: ${reason}`,
          findingSummary(findings),
          '',
          'Fetch the skill source from the repository, explain what is risky or why it cannot be installed, and propose a safe version I can install.',
        ]
        const prompt = lines.filter((line) => line !== '').join('\n')
        try {
          workspace?.startSession(undefined, { prompt, whenDraftExists: 'replace' })
        } catch {
          // the workspace service is not available
        }
        setSecurity(null)
        setInstallError(null)
        props.onClose()
      }

      async function runInstall(skill) {
        setBusy(true)
        setError('')
        setNotice('')
        setForceArmed(false)
        try {
          const data = await api('install', mode === 'local'
            ? { localPath: url, path: skill.path, confirm: false }
            : { url, ref: result?.ref, path: skill.path, confirm: false })
          if (data.ok) {
            setNotice('Installed: ' + (data.installedPath || skill.name))
            setSecurity(null)
            if (props.onInstalled) props.onInstalled()
          } else if (data.needsConfirm) {
            setSecurity({ ...data, skill })
          } else if (data.verdict === 'block') {
            setSecurity({ ...data, skill })
          } else {
            setInstallError({ skill, message: data.error || 'install failed' })
          }
        } catch (caught) {
          setInstallError({ skill, message: caught.message })
        } finally {
          setBusy(false)
        }
      }

      async function confirmInstall() {
        const skill = security?.skill
        setBusy(true)
        setError('')
        try {
          const data = await api('install', mode === 'local'
            ? { localPath: url, path: security.path, confirm: true }
            : { url, ref: result?.ref, path: security.path, confirm: true })
          if (data.ok) {
            setNotice('Installed: ' + (data.installedPath || data.name))
            setSecurity(null)
            if (props.onInstalled) props.onInstalled()
          } else if (data.verdict) {
            setSecurity({ ...data, skill })
          } else {
            setInstallError({ skill, message: data.error || 'install failed' })
          }
        } catch (caught) {
          setInstallError({ skill, message: caught.message })
        } finally {
          setBusy(false)
        }
      }

      async function forceInstall(skill) {
        setBusy(true)
        setError('')
        try {
          const data = await api('install', mode === 'local'
            ? { localPath: url, path: skill.path, confirm: true, force: true }
            : { url, ref: result?.ref, path: skill.path, confirm: true, force: true })
          if (data.ok) {
            setNotice('Installed: ' + (data.installedPath || skill.name))
            setSecurity(null)
            setForceArmed(false)
            if (props.onInstalled) props.onInstalled()
          } else {
            setInstallError({ skill, message: data.error || 'install failed' })
          }
        } catch (caught) {
          setInstallError({ skill, message: caught.message })
        } finally {
          setBusy(false)
        }
      }

      function renderFindings(findings) {
        if (!findings || findings.length === 0) return null
        return h('div', null, findings.map((finding, index) => h('div', { key: index, style: S.finding },
          h('span', { style: { ...S.sev, color: severityColor(finding.severity) } }, finding.severity),
          h('span', { style: S.muted }, finding.file + ':' + finding.line),
          h('span', null, finding.text),
        )))
      }

      if (security !== null) {
        const isBlock = security.verdict === 'block'
        const skill = security.skill
        return h(Dialog, {
          title: isBlock ? 'Blocked by the security scan' : 'Security warnings',
          onClose: () => { setSecurity(null); setForceArmed(false) },
        },
          h('div', { style: S.small }, isBlock
            ? 'This skill contains critical findings and was not installed. You can install it anyway at your own risk, or move the review to a new session.'
            : 'This skill contains warnings. Review them before installing.'),
          h('div', { style: { marginTop: 10 } }, renderFindings(security.findings)),
          forceArmed
            ? h('div', { style: { ...S.small, color: 'var(--dsw-alias-state-error-primary)', marginTop: 8 } },
                isBlock
                  ? 'Click again to install anyway. The critical findings stay in the installed skill.'
                  : 'Click again to confirm the install despite the warnings.')
            : null,
          h('div', { style: S.rowSpread },
            h('button', { style: S.btn, onClick: () => { setSecurity(null); setForceArmed(false) } }, 'Close'),
            h('button', {
              style: S.btn,
              onClick: () => refineInSession(skill, isBlock ? 'Blocked by the static security scan.' : 'The scan reported warnings.', security.findings),
            }, 'Refine in new session'),
            h('button', {
              style: forceArmed ? S.btnDanger : (isBlock ? S.btn : S.btnPrimary),
              disabled: busy,
              onClick: () => {
                if (!forceArmed) {
                  setForceArmed(true)
                  return
                }
                if (isBlock) forceInstall(skill)
                else confirmInstall()
              },
            }, busy ? '…' : 'Install anyway'),
          ),
        )
      }

      return h(Dialog, { title: 'GitHub', onClose: props.onClose },
        h('div', { style: { display: 'flex', gap: 6, marginBottom: 8 } },
          h('button', { style: mode === 'github' ? S.btnPrimary : S.btn, onClick: () => setMode('github') }, 'GitHub'),
          h('button', { style: mode === 'local' ? S.btnPrimary : S.btn, onClick: () => setMode('local') }, 'Local folder'),
        ),
        h('div', { style: { display: 'flex', gap: 8 } },
          h('input', {
            style: S.input, value: url,
            placeholder: mode === 'local' ? 'D:\\path\\to\\skills' : 'https://github.com/owner/repo[/tree/ref/path]',
            onChange: (event) => setUrl(event.target.value),
          }),
          h('select', { style: { ...S.btn, padding: '4px 6px' }, value: lang, onChange: (event) => setLang(event.target.value) },
            h('option', { value: 'ru' }, 'RU'),
            h('option', { value: 'en' }, 'EN'),
          ),
        ),
        h('div', { style: S.small }, 'Search is limited to two directories. If nothing is found, you may search one level deeper.'),
        error ? h('div', { style: S.error }, error) : null,
        notice ? h('div', { style: { ...S.error, color: 'var(--dsw-alias-state-success-primary)' } }, notice) : null,
        result !== null && result.stats
          ? h('div', { style: { ...S.small, marginTop: 10 } },
              '★ ' + (result.stats.stars !== null && result.stats.stars !== undefined ? result.stats.stars : '—')
              + '   ·   ⬇ ' + (result.stats.downloads !== null && result.stats.downloads !== undefined ? result.stats.downloads : 0)
              + '   ·   ' + url,
            )
          : null,
        result !== null && result.local === true
          ? h('div', { style: { ...S.small, marginTop: 10 } }, 'Local: ' + url)
          : null,
        result !== null && Array.isArray(result.skills) && result.skills.length > 0
          ? h('table', { style: { ...S.table, marginTop: 12 } },
              h('thead', null, h('tr', null,
                h('th', { style: S.headCell }, 'Skill'),
                h('th', { style: S.headCell }, 'Summary'),
                h('th', { style: S.headCell }, ''),
              )),
              h('tbody', null, result.skills.map((skill, index) => h('tr', { key: index },
                h('td', { style: S.nameCell }, skill.name),
                h('td', { style: S.cell },
                  h('div', null, skill.summary || skill.description || '—'),
                  h('button', {
                    style: S.linkBtn,
                    onClick: () => setChatSkill({ name: skill.name, description: skill.summary || skill.description || skill.name }),
                  }, 'Ask about this skill'),
                ),
                h('td', { style: S.cell }, h('button', { style: S.btnPrimary, disabled: busy, onClick: () => runInstall(skill) }, 'Install')),
              ))),
            )
          : null,
        h('div', { style: S.rowSpread },
          h('button', { style: S.btn, onClick: props.onClose }, 'Cancel'),
          h('button', { style: S.btnPrimary, disabled: busy, onClick: () => runAnalyze(false) }, busy ? 'Analyzing…' : 'Analyze'),
        ),
        chatSkill !== null ? h(ChatDialog, { skill: chatSkill, onClose: () => setChatSkill(null) }) : null,
        installError !== null ? h(Dialog, { title: 'Install failed', onClose: () => setInstallError(null) },
          h('div', { style: S.small }, installError.message),
          h('div', { style: S.rowSpread },
            h('button', { style: S.btn, onClick: () => setInstallError(null) }, 'Close'),
            h('button', { style: S.btnPrimary, onClick: () => refineInSession(installError.skill, installError.message, null) }, 'Refine in new session'),
          ),
        ) : null,
      )
    }

    /** Small per-skill question window: first message is the summary. */
    function ChatDialog(props) {
      const skill = props.skill
      const [messages, setMessages] = useState([{ role: 'assistant', text: skill.description || skill.name }])
      const [question, setQuestion] = useState('')
      const [busy, setBusy] = useState(false)
      const logRef = useRef(null)

      useEffect(() => {
        const node = logRef.current
        if (node) node.scrollTop = node.scrollHeight
      }, [messages])

      /** Plain-text transcript of the discussion, used as a new session draft. */
      function transcript() {
        const lines = [`Skill: ${skill.name}`]
        if (skill.description) lines.push(`Description: ${skill.description}`)
        for (let index = 1; index < messages.length; index += 1) {
          const message = messages[index]
          lines.push('', `${message.role === 'user' ? 'Q' : 'A'}: ${message.text}`)
        }
        return lines.join('\n')
      }

      /** Open a new session with the transcript prefilled in its draft. */
      function moveToNewSession() {
        try {
          workspace?.startSession(undefined, { prompt: transcript(), whenDraftExists: 'replace' })
        } catch {
          // the workspace service is not available
        }
        props.onClose()
      }

      async function send() {
        const text = question.trim()
        if (text === '' || busy) return
        setQuestion('')
        setMessages((current) => [...current, { role: 'user', text }])
        setBusy(true)
        try {
          const data = await api('ask', { name: skill.name, description: skill.description, question: text })
          setMessages((current) => [...current, { role: 'assistant', text: data.answer || '(no answer)' }])
        } catch (caught) {
          setMessages((current) => [...current, { role: 'assistant', text: 'Error: ' + caught.message }])
        } finally {
          setBusy(false)
        }
      }

      return h(Dialog, { title: 'Ask about ' + skill.name, onClose: props.onClose },
        h('div', { ref: logRef, style: S.chatLog },
          messages.map((message, index) => h('div', { key: index, style: message.role === 'user' ? S.bubbleUser : S.bubbleBot }, message.text)),
        ),
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
          h('button', {
            style: S.btn, disabled: busy, onClick: moveToNewSession,
            title: 'Continue this discussion in a new session',
          }, 'New session'),
          h('input', {
            style: { ...S.input, flex: '1 1 auto' }, value: question, placeholder: 'Ask a follow-up question…',
            onChange: (event) => setQuestion(event.target.value),
            onKeyDown: (event) => { if (event.key === 'Enter') send() },
          }),
          h('button', { style: S.btnPrimary, disabled: busy, onClick: send }, busy ? '…' : 'Send'),
        ),
      )
    }

    // Client layout service, captured in apply so the panel can select itself
    // and close back to the Conversation.
    let layout = null
    // Client workspace service, used to open a new session with a discussion transcript.
    let workspace = null

    function SkillsGlyph(props) {
      const size = props !== null && props !== undefined && typeof props.size === 'number' ? props.size : 18
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true, style: { display: 'block' } },
        h('rect', { x: 3, y: 4, width: 18, height: 3, rx: 1.5, fill: 'currentColor' }),
        h('rect', { x: 3, y: 10.5, width: 18, height: 3, rx: 1.5, fill: 'currentColor', opacity: 0.75 }),
        h('rect', { x: 3, y: 17, width: 11, height: 3, rx: 1.5, fill: 'currentColor', opacity: 0.55 }),
      )
    }

    function closeSkillsPanel() {
      try {
        layout?.selectPanel(null)
      } catch {
        // layout is not ready yet
      }
    }

    /**
     * Main-area panel keyed `skills`: the central slot the sidebar's panellist
     * row selects. It occupies the conversation column; the sidebar stays.
     */
    function SkillsMainPanel() {
      useEffect(() => {
        const onKeyDown = (event) => {
          if (event.key === 'Escape') closeSkillsPanel()
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [])
      return h('div', {
        style: {
          height: '100%', overflow: 'auto', padding: '16px 24px',
          background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)',
        },
      },
        h('div', { style: { maxWidth: 1180, margin: '0 auto' } },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 } },
            h('h2', { style: { margin: 0, fontSize: 20, fontWeight: 600 } }, 'Skills'),
            h('button', { style: S.btn, onClick: closeSkillsPanel }, 'Close (Esc)'),
          ),
          h(SkillsPanel, {}),
        ),
      )
    }

    /**
     * Register the top-of-sidebar panellist row (opens the main panel), the
     * footer action (same), and the Skills page inside Settings.
     */
    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.inject(['layout'], (scoped) => {
          layout = scoped.layout
        })
        ctx.inject(['uiWorkspace'], (scoped) => {
          workspace = scoped.uiWorkspace
        })
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: 'skills',
        }, SkillsMainPanel))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: 'skills', order: 2, label: 'Skills',
        }, (owner) => h(SkillsGlyph, { size: owner !== null && owner !== undefined && typeof owner.size === 'number' ? owner.size : 16 })))
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'skills', order: 16, label: 'Skills',
        }, SkillsPanel))
      },
    }
  },
})

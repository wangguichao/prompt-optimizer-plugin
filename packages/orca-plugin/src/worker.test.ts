import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as workerMod from '../dist/worker.mjs'

test('worker bootstraps real experts, saves config/secrets, and forwards terminal.sendText safely', async () => {
  const host = mockHost({
    settings: {
      baseUrl: 'https://api.openai-hk.com/v1',
      model: 'gpt-6.2-sol',
      targetModel: 'Claude Code',
      expertsDir: ''
    },
    results: {
      'workspace.readContext': {
        workspaceId: 'ws-local',
        branch: 'main',
        displayName: 'prompt-optimizer-plugin',
        terminals: [{ id: 'term-42', title: 'Claude' }]
      },
      'workspace.list': {
        workspaces: [
          {
            id: 'ws-local',
            kind: 'worktree',
            name: 'prompt-optimizer-plugin',
            path: 'D:/mock/repo',
            branch: 'main',
            hostId: 'local'
          }
        ],
        truncated: false
      },
      'agents.list': {
        agents: [
          {
            terminalId: 'term-42',
            title: 'Claude Code',
            agent: 'claude',
            state: 'waiting',
            stateStartedAt: Date.now()
          }
        ]
      },
      'terminal.sendText': { accepted: true }
    }
  })

  const worker = await mountWorker(workerMod, { host })

  const state = (await worker.request('optimizer.bootstrap')) as {
    experts: Array<{ id: string }>
    diagnostics: unknown[]
    modelCatalog: { models: Array<{ id: string }> }
    workspace: { targets: Array<{ id: string; kind: string; terminalId?: string }> }
  }
  assert.deepEqual(
    state.experts.map((e) => e.id).sort(),
    ['lijigang', 'poteto']
  )
  assert.deepEqual(state.diagnostics, [])
  assert.equal(state.modelCatalog.models[0]?.id, 'gpt-6.2-sol')
  assert.ok(
    state.workspace.targets.some((t) => t.kind === 'terminal' && t.terminalId === 'term-42'),
    'expected terminal target term-42'
  )

  const saved = (await worker.request('optimizer.saveConfig', {
    baseUrl: 'https://api.openai-hk.com/v1/chat/completions',
    model: 'gpt-6.2-sol',
    targetModel: 'Codex',
    expertsDir: '',
    apiKey: 'hk-test-secret-value'
  })) as { configured: boolean; apiKeySource: string }
  assert.equal(saved.configured, true)
  assert.equal(saved.apiKeySource, 'secrets')
  assert.equal(host.data().secrets['openai_api_key'], 'hk-test-secret-value')

  const switched = (await worker.request('optimizer.setModel', {
    model: 'claude-sonnet-5-6'
  })) as { model: string }
  assert.equal(switched.model, 'claude-sonnet-5-6')

  const sent = (await worker.request('optimizer.sendToAgent', {
    targetId: 'terminal:term-42',
    kind: 'terminal',
    terminalId: 'term-42',
    text: 'Optimized prompt',
    enter: false
  })) as { accepted: boolean; kind: string; enter: boolean }
  assert.equal(sent.accepted, true)
  assert.equal(sent.kind, 'terminal')
  assert.equal(sent.enter, false)
  assert.deepEqual(host.callsOf('terminal.sendText'), [
    { terminalId: 'term-42', text: 'Optimized prompt', enter: false }
  ])

  const reloadMsg = await worker.command('expert-prompt-optimizer.reloadExperts')
  assert.match(String(reloadMsg), /2 个专家包/)
  assert.deepEqual(worker.refusals, [])

  await worker.deactivate()
})

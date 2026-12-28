import {
  Button,
  CodeView,
  KeyValue,
  Row,
  Stack,
  Table,
  Text,
  type KeyValueItem,
  type OrcaNode,
  type TableColumn,
  type TableRow
} from 'orca'
import type { ExpertAddon } from './addon-types'

export interface AddonRendererContext {
  readonly title: string
  readonly addon: ExpertAddon
  readonly onCopy: (text: string, label: string) => void
  readonly onSend?: (text: string) => void
}

type AddonRenderer = (ctx: AddonRendererContext) => OrcaNode

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asCellValue(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  return JSON.stringify(value)
}

const renderReframeVocabulary: AddonRenderer = ({ title, addon, onCopy }) => {
  if (!Array.isArray(addon.data) || addon.data.length === 0) {
    return renderGenericAddon({ title, addon, onCopy })
  }

  const rows: TableRow[] = []
  const copyLines: string[] = []

  addon.data.forEach((item, index) => {
    if (!isRecord(item)) return
    const plain = typeof item.plain_phrase === 'string' ? item.plain_phrase : ''
    const pro = typeof item.pro_term === 'string' ? item.pro_term : ''
    const why =
      typeof item.why_it_unlocks_better_ai === 'string' ? item.why_it_unlocks_better_ai : ''
    rows.push({
      key: `vocab-${index}`,
      cells: { plain, pro, why }
    })
    copyLines.push(`- ${plain} → ${pro}：${why}`)
  })

  if (rows.length === 0) {
    return renderGenericAddon({ title, addon, onCopy })
  }

  const columns: TableColumn[] = [
    { key: 'plain', label: '原始大白话', width: 'sm' },
    { key: 'pro', label: '升级专业术语', width: 'md' },
    { key: 'why', label: '解锁效果', width: 'auto', minWidth: 'sm', hideBelow: 'sm' }
  ]

  return (
    <Stack gap="sm">
      <Row justify="between" align="center">
        <Text size="xs" muted>
          {addon.module_type}
        </Text>
        <Button
          size="xs"
          variant="ghost"
          icon="copy"
          onPress={() => onCopy(copyLines.join('\n'), '术语对照表')}
        >
          复制对照表
        </Button>
      </Row>
      <Table label={title} columns={columns} rows={rows} maxHeight="md" />
    </Stack>
  )
}

const renderLispBlueprint: AddonRenderer = ({ title, addon, onCopy, onSend }) => {
  if (!isRecord(addon.data) || typeof addon.data.lisp_prompt !== 'string') {
    return renderGenericAddon({ title, addon, onCopy })
  }

  const lispPrompt = addon.data.lisp_prompt
  const usageTip = typeof addon.data.usage_tip === 'string' ? addon.data.usage_tip : ''

  return (
    <Stack gap="sm">
      <Row justify="between" align="center" wrap>
        <Text size="xs" muted>
          {addon.module_type}
        </Text>
        <Row gap="xs">
          <Button
            size="xs"
            variant="ghost"
            icon="copy"
            onPress={() => onCopy(lispPrompt, 'Lisp 伪代码版')}
          >
            复制 Lisp 版
          </Button>
          {onSend ? (
            <Button
              size="xs"
              variant="ghost"
              icon="terminal"
              onPress={() => onSend(lispPrompt)}
            >
              填入 Agent
            </Button>
          ) : null}
        </Row>
      </Row>
      <CodeView code={lispPrompt} language="lisp" label={title} wrap maxHeight="none" />
      {usageTip ? (
        <Text size="xs" muted>
          {usageTip}
        </Text>
      ) : null}
    </Stack>
  )
}

const renderGenericAddon: AddonRenderer = ({ title, addon, onCopy }) => {
  const jsonText = JSON.stringify(addon.data, null, 2)

  if (Array.isArray(addon.data) && addon.data.length > 0 && addon.data.every(isRecord)) {
    const firstRow = addon.data[0]
    const keys = firstRow ? Object.keys(firstRow) : []
    if (keys.length > 0) {
      const columns: TableColumn[] = keys.map((key) => ({
        key,
        label: key,
        width: 'auto',
        minWidth: 'sm'
      }))
      const rows: TableRow[] = addon.data.map((entry, idx) => {
        const record = entry as Record<string, unknown>
        const cells: Record<string, string | number | boolean | null> = {}
        for (const key of keys) {
          cells[key] = asCellValue(record[key])
        }
        return { key: `row-${idx}`, cells }
      })
      return (
        <Stack gap="sm">
          <Row justify="between" align="center">
            <Text size="xs" muted>
              {addon.module_type}
            </Text>
            <Button
              size="xs"
              variant="ghost"
              icon="copy"
              onPress={() => onCopy(jsonText, title)}
            >
              复制 JSON
            </Button>
          </Row>
          <Table label={title} columns={columns} rows={rows} maxHeight="md" />
        </Stack>
      )
    }
  }

  if (isRecord(addon.data)) {
    const entries = Object.entries(addon.data)
    const allPrimitive = entries.every(
      ([, v]) => v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
    )
    if (entries.length > 0 && allPrimitive) {
      const items: KeyValueItem[] = entries.map(([label, val]) => ({
        label,
        value: asCellValue(val)
      }))
      return (
        <Stack gap="sm">
          <Row justify="between" align="center">
            <Text size="xs" muted>
              {addon.module_type}
            </Text>
            <Button
              size="xs"
              variant="ghost"
              icon="copy"
              onPress={() => onCopy(jsonText, title)}
            >
              复制内容
            </Button>
          </Row>
          <KeyValue label={title} items={items} />
        </Stack>
      )
    }
  }

  return (
    <Stack gap="sm">
      <Row justify="between" align="center">
        <Text size="xs" muted>
          {addon.module_type}
        </Text>
        <Button size="xs" variant="ghost" icon="copy" onPress={() => onCopy(jsonText, title)}>
          复制 JSON
        </Button>
      </Row>
      <CodeView code={jsonText} language="json" label={title} wrap maxHeight="none" />
    </Stack>
  )
}

const ADDON_RENDERER_REGISTRY: Readonly<Record<string, AddonRenderer>> = {
  reframe_vocabulary: renderReframeVocabulary,
  lisp_blueprint: renderLispBlueprint
}

export function renderExpertAddon(ctx: AddonRendererContext): OrcaNode {
  const renderer = ADDON_RENDERER_REGISTRY[ctx.addon.module_type] ?? renderGenericAddon
  return renderer(ctx)
}

export interface ExpertAddon {
  readonly module_type: string
  readonly data: Record<string, unknown> | unknown[]
}

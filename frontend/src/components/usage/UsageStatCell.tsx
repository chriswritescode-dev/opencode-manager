export interface UsageStatItem {
  label: string
  value: string
  subtitle?: string
}

export function UsageStatCell({ label, value, subtitle }: UsageStatItem) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold text-foreground tabular-nums break-words">{value}</div>
      {subtitle !== undefined && (
        <div className="text-xs text-muted-foreground">{subtitle}</div>
      )}
    </div>
  )
}

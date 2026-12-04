import { selectTableColumns } from '../rows'
import type { Migration } from '../migration-runner'

const migration: Migration = {
  id: '202612031800-secrets-agent-hidden',
  up(db) {
    const columns = selectTableColumns(db, 'secrets')
    if (!columns.some((column) => column.name === 'agent_hidden')) {
      db.run('ALTER TABLE secrets ADD COLUMN agent_hidden INTEGER NOT NULL DEFAULT 0')
    }
    if (!columns.some((column) => column.name === 'allowed_hosts')) {
      db.run("ALTER TABLE secrets ADD COLUMN allowed_hosts TEXT NOT NULL DEFAULT '[]'")
    }
  },
  down(db) {
    void db
  },
}

export default migration

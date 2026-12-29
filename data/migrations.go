package data

import (
	"embed"
	"fmt"

	"github.com/standards-lab/sqlate/migrate"
	"github.com/standards-lab/sqlate/postgres/pgvector"
)

//go:embed migrations/*.sql
var migrationFiles embed.FS

// AppSet names Mikoshi's migration set, recorded in migrate.DefaultTable.
const AppSet = "app"

// Extensions declares the database extensions the migration set's objects
// need, for the migrator to install ahead of it: pgvector's type and
// indexes for the embeddings, and pg_trgm's index of parts of words for
// what was said in the chats. PostgreSQL trusts pg_trgm, so the owner of
// the database, or a role with CREATE on it, may install it; pgvector asks
// for a superuser.
func Extensions() []migrate.Extension {
	return []migrate.Extension{{Name: pgvector.Extension}, {Name: "pg_trgm"}}
}

// Migrations is Mikoshi's migration set, NNNN_name.{up,down}.sql under
// migrations/. Each embedding space is registered by a migration of its
// own: its row at a fixed ID and its partial HNSW index. A layout defect is
// a wiring defect and panics at cold start.
func Migrations() migrate.Set {
	ms, err := migrate.Files(migrationFiles, "migrations")
	if err != nil {
		panic(fmt.Sprintf("data: %v", err))
	}
	return migrate.Set{Name: AppSet, Migrations: ms}
}

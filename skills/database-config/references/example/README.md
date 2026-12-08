# Example: widget_shop

A full example of the change that this skill makes. `before/` has an older app's files. `after/` has the same files after the skill. To see every change, run:

```bash
diff -ru "$SKILL_DIR/references/example/before" "$SKILL_DIR/references/example/after"
```

The app has two databases, `primary` and `reports`. `WidgetShop.database_pool_size` is a custom pool method in `config/application.rb`.

## What changed, and why

| File | Change | Why |
|---|---|---|
| `config/database.yml` | The `default:` block is the template's. | Every connection setting now comes from ENV through `EnvValue`. |
| | `DATABASE_HOST` becomes `DB_HOST`. `DATABASE_USER` becomes `POSTGRES_USER`. | These are the gem's names. |
| | `pool: <%= WidgetShop.database_pool_size %>` moves to the template's `max_connections:` line and keeps the method call. A comment says how its value differs from the template's. | The method adds a connection for each job queue thread, so its value differs from the template's line. This app runs Rails 8.1, which reads `max_connections`. Below 8.1, keep `pool:`. |
| | The old `connect_timeout` line is gone. | It read `DB_CONNECT_TIMEOUT` with a default of 15, the same as the template's line. |
| | The `<% if ENV.has_key?("POSTGRES_USER") %>` block in `test:` is gone. | Older `rolemodel:github` versions added it. Step 3 of the skill removes it. |
| | The `reports` databases, `migrations_paths`, `url:` and `TEST_ENV_NUMBER` stay. | They are the app's own settings. |
| `.devcontainer/devcontainer.json` | `DATABASE_HOST` becomes `DB_HOST`. | The gem's name. |
| | `POSTGRES_USER: postgres` is new. | The old file fell back to `postgres` when no user was set. The template has no fallback user. |
| `.devcontainer/compose.yaml` | No change. | No database key needs renaming here. The `postgres` service's `POSTGRES_USER` and `POSTGRES_PASSWORD` belong to the Postgres image, so leave them. The `rails-app` service sets no database keys. |
| `.github/workflows/ci.yml` | `DATABASE_HOST` becomes `DB_HOST`. | The gem's name. `POSTGRES_USER` and `POSTGRES_PASSWORD` already use the gem's names. |
| `.github/workflows/copilot-setup-steps.yml` | `POSTGRES_HOST` becomes `DB_HOST`. | The gem's name. |

## What the compare script shows

Step 4 of the skill runs `scripts/compare_database_yml.rb` on the old and new `database.yml`. It uses the ENV of each setup in `setups.yml`, one setup for each place the app runs, with the values from the files above. For each setup it prints `same`, or the settings that differ. For this example it prints:

| Setup | Result | Why |
|---|---|---|
| `none` | Every database loses `host: localhost` and `username: postgres`. | Expected. With no settings, the app connects through the local socket as the logged-in user, as a new Rails app does. A developer who runs PostgreSQL in Docker adds `POSTGRES_USER` and `POSTGRES_PASSWORD` to `.env.local`. In production, `DATABASE_URL` and `REPORTS_DATABASE_URL` set the connection. |
| `devcontainer` | `same`: no difference. | The new `POSTGRES_USER: postgres` in `devcontainer.json` replaces the old fallback. |
| `ci` | Every database except the `primary` test database changes `username: postgres` to `username: root`. | A fix. `ci.yml` sets `POSTGRES_USER: root`. The old file read `DATABASE_USER`, which CI does not set, so most databases used the fallback `postgres` user. The `primary` test database already used `root`, because its old `rolemodel:github` block read `POSTGRES_USER`. Now every database uses CI's real user. |
| `copilot-setup-steps` | `same`: no difference. | Only the host key was renamed. |

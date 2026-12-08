---
name: database-config
description: Moves a Rails app's existing config/database.yml to the file that the rolemodel:dotenv generator writes, and renames the app's database ENV keys to the gem's names (DB_HOST, DB_PORT, POSTGRES_USER, POSTGRES_PASSWORD, DB_POOL, DB_CONNECT_TIMEOUT, DB_STATEMENT_TIMEOUT, DB_LOCK_TIMEOUT). Use when rolemodel:dotenv prints "Use the database-config skill to update config/database.yml", or when the user asks to update, migrate or clean up database.yml, or to rename POSTGRES_HOST, DATABASE_HOST or DATABASE_USER.
license: MIT
metadata:
  triggers:
    - database-config skill
    - update config/database.yml
    - migrate database.yml
    - database.yml was kept
    - rolemodel:dotenv database.yml
    - rename POSTGRES_HOST
    - rename DATABASE_HOST
    - DB_HOST
---

# database-config

The `rolemodel:dotenv` generator in the `rolemodel-rails` gem writes a whole `config/database.yml`. Every connection setting is read from ENV by `EnvValue`, a helper that the generator adds in `lib/env_value.rb`. When the user answers `n` to overwriting `config/database.yml`, this skill changes their file to match the template. It keeps the app's own settings.

`SKILL_DIR` is the folder this SKILL.md was loaded from. `$SKILL_DIR/references/example/` has a full example: an older app's `config/database.yml`, devcontainer files and workflows in `before/`, and the same files after this skill in `after/`. Its `README.md` says why each line changed. Read its first table before you start. Make the same kinds of changes to the app's files, and keep the app's own names and databases. Read its second table at Step 4.

## Before you start

1. Make sure that `lib/env_value.rb` exists. If it does not, stop. Ask the user to run `bin/rails generate rolemodel:dotenv` and to answer `n` when it asks to overwrite `config/database.yml`.
2. Find the template in the installed gem, and read it:

   ```bash
   bundle exec gem contents rolemodel-rails | grep dotenv/templates/config/database.yml.tt
   ```

   If the gem has no such file, the app's `rolemodel-rails` is too old. Stop and tell the user.

   The generator runs the template as ERB. Its `<%%=` lines become `<%=` in the app's file, so write them as `<%=`. Lines with `<%= app_name %>` or `solid_databases` make the database names and the Solid databases. Keep the app's own names and databases there.
3. Save the old file. Step 4 needs it:

   ```bash
   mkdir -p tmp && cp config/database.yml tmp/database.before.yml
   ```

4. Find the Rails version with `bundle exec rails -v`. Rails 8.1 and later read `max_connections`. Older Rails read only `pool`, so below 8.1 write `pool:` where the template has `max_connections:`.

## Step 1: Find the database keys that the app uses

Search these places:

```bash
grep -rnE 'POSTGRES_|DATABASE_|DB_|PG[A-Z]+|RAILS_MAX_THREADS' \
  config/database.yml .devcontainer .github/workflows config/deploy.yml app.json .env.* \
  bin/setup bin/docker-setup README.md docs 2>/dev/null
```

Also read the env of any shared workflow that `.github/workflows` calls with `uses:`. For example, `RoleModel/actions/.github/workflows/rails-ci.yml` sets `POSTGRES_USER` and `POSTGRES_PASSWORD`.

Rename each old key to the gem's key everywhere it is set or read:

| Old keys seen in RoleModel apps | Gem key |
|---|---|
| `POSTGRES_HOST`, `DATABASE_HOST` | `DB_HOST` |
| `POSTGRES_PORT`, `DATABASE_PORT` | `DB_PORT` |
| `DATABASE_USER`, `DATABASE_USERNAME` | `POSTGRES_USER` |
| `DATABASE_PASSWORD` | `POSTGRES_PASSWORD` |
| `DATABASE_POOL`, `DB_POOL_SIZE` | `DB_POOL` |

Rules:

- Keep `DATABASE_URL` and `<NAME>_DATABASE_URL`. Rails reads them by name.
- Keep `PGHOST`, `PGUSER` and the other `PG*` keys. The PostgreSQL client library reads them by itself, and so does `psql`.
- Do not change the `environment:` of a `postgres` service in a Docker Compose file. The Postgres image reads `POSTGRES_USER` and `POSTGRES_PASSWORD` there.
- A variable that only one shell script sets and reads is not an app setting. Leave it. Example: `POSTGRES_PORT=5432` at the top of a `bin/` script.
- Production values live outside the repo, for example in Heroku config vars, Kamal secrets or Cloud 66. Do not change them.

## Step 2: Replace the fallbacks that go away

The template has no default user. With no `POSTGRES_USER` and no `DB_HOST`, PostgreSQL connects through the local socket as the user who is logged in. With `POSTGRES_USER` set and no `DB_HOST`, it connects to `localhost`. An old line such as `ENV.fetch('POSTGRES_USER') { 'postgres' }` connected as `postgres` with no setting.

For each fallback in the old file, find each setup that relied on it, and set the key there:

- The devcontainer: add the key to `containerEnv` in `.devcontainer/devcontainer.json`.
- CI: add the key to the workflow `env:`.
- Developer computers: do not edit. Note the lines that each developer must add to `.env.local`, for example `POSTGRES_USER=postgres`.

Do not put the fallback back into `database.yml`.

## Step 3: Change config/database.yml

1. Replace the `default: &default` block, and the comment above it, with the template's.
2. In every other block, remove each key that the default block now sets: `adapter`, `encoding`, `host`, `port`, `username`, `password`, `connect_timeout`, `pool` and `max_connections`. If the default block still has an old copy of one of these keys, for example an app line below the template's lines, remove the old copy.
3. If another block has its own `variables:`, ask the user what to do with it. That key replaces the whole `variables:` map of the default block, because `<<: *default` merges only top-level keys. The template's statement and lock timeouts live in that map, so that block would lose them.
4. Remove the block that older versions of `rolemodel:github` put in `test:`:

   ```yaml
   <% if ENV.has_key?("POSTGRES_USER") %>
   username: <%= ENV.fetch("POSTGRES_USER") %>
   password: <%= ENV.fetch("POSTGRES_PASSWORD") { nil } %>
   host: localhost
   <% end %>
   ```

   The template does the same thing: it uses `localhost` when `POSTGRES_USER` is set.

Keep the app's own settings:

- Other databases, such as `reports`, `cable`, `queue` or a replica, with their `database`, `url`, `migrations_paths` and `replica` keys.
- `<%= ENV['TEST_ENV_NUMBER'] %>` in test database names. Parallel tests need it.
- A custom pool method. Put it on the template's pool line (`max_connections:`, or `pool:` below Rails 8.1), with a comment that says how its value differs from the template's. For example, a method that adds a connection for each job queue thread to `DB_POOL`. A pool line that reads only `DB_POOL` or `RAILS_MAX_THREADS` is not custom: use the template's line, as the example does.
- A custom method that gives the same value as the template line, from the same key with the same default, is not custom. Use the template line, and tell the user that the method is not used now.

Ask the user before you move or remove any other setting, for example `sslmode`, `prepared_statements`, `schema_search_path` or `reaping_frequency`. Ask also when a setting has no clear place. Do not guess.

## Step 4: Prove that nothing changed by accident

Write `tmp/database-setups.yml`, with `$SKILL_DIR/references/example/setups.yml` as the model. It needs at least three setups: no settings, the devcontainer, and CI. Each setup has the ENV for the old file (`before`) and the ENV for the new file (`after`). In `after`, use the renamed keys from Step 1, and add each key that Step 2 added to that setup.

Copy the values from the files that you found in Step 1. Add a setup for each other place that sets database keys, for example a Copilot setup workflow or Kamal. List every key that a setup needs, because the script ignores your shell's ENV, `.env` files, and Ruby files that set ENV, such as `env.rb` in the app's root folder.

From the app's root folder, run:

```bash
bundle exec ruby "$SKILL_DIR/scripts/compare_database_yml.rb" tmp/database.before.yml config/database.yml tmp/database-setups.yml
```

The script prints `same` or a diff for each setup. It treats a key set to nothing, such as `password:` with no ENV, as if it were missing. It treats `pool` and `max_connections` as the same key. Neither difference changes how Rails connects.

Explain every line of every diff. The example's `README.md` explains its diffs, and one of them is a fix. A difference that you cannot explain is a bug in your change. Fix it and run the script again.

## Step 5: Report

Tell the user:

- The files that you changed.
- Each key that you renamed, and where.
- Each key that the user must rename on a production or staging host, before the deploy.
- Each `PG*` key that you found, and where.
- The compare output for each setup, and the reason for each difference.
- The lines each developer adds to `.env.local`, if a fallback went away.
- Methods that the app no longer uses.
- Each setting that you asked about, and the answer.

Delete `tmp/database.before.yml` and `tmp/database-setups.yml` when the user is done with them.

## Gotchas

- **The devcontainer loses its user.** Old files often had `ENV.fetch('POSTGRES_USER') { 'postgres' }`, so `devcontainer.json` set only the host and password. After the change, the app connects as the container's login user and fails. Step 2 adds `POSTGRES_USER` to `containerEnv`. The `none` setup in Step 4 shows this difference, and it is expected.
- **The CI env is not in the app's workflow file.** `ci.yml` often calls a shared workflow with `uses:`, and the database keys live there. Read that workflow before you write the `ci` setup.
- **A leftover `pool:` beside `max_connections:`.** On Rails 8.1, when they have different values, Rails raises an error. When they match, nothing warns you. Remove the old `pool:`.
- **`bin/` scripts that set `POSTGRES_PORT` or similar for their own use.** They match the Step 1 search, but the app never reads them. Leave them.

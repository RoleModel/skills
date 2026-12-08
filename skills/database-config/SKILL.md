---
name: database-config
description: Moves a Rails app's existing config/database.yml to the file that the rolemodel:dotenv generator writes, and renames the app's database ENV keys to the gem's names, such as DB_HOST and POSTGRES_USER. Use when rolemodel:dotenv prints "Use the database-config skill to update config/database.yml", or when the user asks to update, migrate or clean up database.yml, or to rename POSTGRES_HOST, DATABASE_HOST or DATABASE_USER.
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

The `rolemodel:dotenv` generator in the `rolemodel-rails` gem writes a whole `config/database.yml`. Every connection setting is read from ENV by `EnvValue`, a helper that the generator adds in `lib/env_value.rb`. When the user answers `n` to overwriting `config/database.yml`, this skill changes their file to match the template. It keeps the app's own database names and extra databases.

`SKILL_DIR` is the folder this SKILL.md was loaded from. `$SKILL_DIR/references/example/` has a full example: an older app's `config/database.yml`, devcontainer files and workflows in `before/`, and the same files after this skill in `after/`. Its `README.md` says why each line changed. Read its first table before you start. Make the same kinds of changes to the app's files, and keep the app's own names and databases. The template in the installed gem wins over the example's copy of the `default:` block.

## Before you start

1. Find the templates in the installed gem:

   ```bash
   T=$(bundle exec ruby -e 'print Gem.loaded_specs["rolemodel-rails"].full_gem_path')/lib/generators/rolemodel/dotenv/templates
   ls "$T/config/database.yml.tt"
   ```

   If there is no such file, the app's `rolemodel-rails` is too old. Stop and tell the user.
2. Make sure that `lib/env_value.rb` is the latest copy from the gem. The template can call any `EnvValue` method, so an older copy can fail.
   - If `lib/env_value.rb` is missing, stop. Ask the user to run `bin/rails generate rolemodel:dotenv`, and to answer `n` when it asks to overwrite `config/database.yml`.
   - If it exists, replace it when it differs from the gem's copy. Do the same for `spec/lib/env_value_spec.rb` when the app has a `spec` folder. The gem owns these files, so do not keep app changes in them. Tell the user when you replaced a file.

     ```bash
     diff -q "$T/lib/env_value.rb" lib/env_value.rb || cp "$T/lib/env_value.rb" lib/env_value.rb
     [ -d spec ] && { diff -q "$T/spec/lib/env_value_spec.rb" spec/lib/env_value_spec.rb || cp "$T/spec/lib/env_value_spec.rb" spec/lib/env_value_spec.rb; }
     ```
3. Read `$T/config/database.yml.tt`. The generator runs it as ERB. Its `<%%=` lines become `<%=` in the app's file, so write them as `<%=`. Lines with `<%= app_name %>` or `solid_databases` make the database names and the Solid databases. Keep the app's own names and databases there.
4. Find the Rails version with `bundle exec rails -v`. Rails 8.1 and later read `max_connections`. Older Rails read only `pool`, so below 8.1 write `pool:` where the template has `max_connections:`.
5. Save what Rails reads now, for the check in Step 4. Run the Step 4 command with no settings, and once for each place that sets database keys (the devcontainer, CI and any other workflow), with that place's keys under their old names. Save each output in `tmp/`, for example `tmp/db-before-ci.txt`.

## Step 1: Find the database keys that the app uses

Search these places:

```bash
grep -rnE 'POSTGRES_|DATABASE_|DB_|PG[A-Z]+|RAILS_MAX_THREADS' \
  config/database.yml .devcontainer .github/workflows config/deploy.yml app.json .env.* \
  bin/setup bin/docker-setup README.md docs 2>/dev/null
```

Also read the env of any shared workflow that `.github/workflows` calls with `uses:`. For example, `RoleModel/actions/.github/workflows/rails-ci.yml` sets `POSTGRES_USER` and `POSTGRES_PASSWORD`.

Rename each old key to the gem's key everywhere it is set or read. These are the old keys seen in RoleModel apps. Any other key that the old `default:` block reads for a connection setting is renamed the same way, to the key that the template's line for that setting reads.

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

1. Replace the `default: &default` block, and the comment above it, with the template's. Copy each line, with the two changes from Before you start: write `<%%=` as `<%=`, and below Rails 8.1 write `pool:` for `max_connections:`. Remove every old line in the default block, including app lines below the template's. Every setting that the template's default block sets uses the template's `EnvValue` line, whatever the old file had there: a literal value, `ENV.fetch`, `ENV[]` or an app method. For example, `pool: <%= WidgetShop.database_pool_size %>` and `statement_timeout: 15s` both become the template's lines.
2. In every other block that has `<<: *default`, look at each key that the template's default block sets, and at `pool`. Remove the key when its value is a copy of the old default block's line. Keep a value that differs from the old default line, such as a replica's own host or user, and ask the user whether it should read its own ENV key. A block without `<<: *default` keeps all its keys: ask the user whether it should use `*default`.

   Then pull duplicates up into the default block. Remove any key that gives the same value as the new default block, such as `encoding: unicode`. If every block that uses `*default` sets a key to the same value, move that key into the default block once, below the template's lines, and remove the copies. Do not move `database`, `url` or `migrations_paths`: they differ for each database.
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
5. For each app method that the old file called, such as `WidgetShop.database_pool_size`: if it could return a value other than the template line's on any host, including production, note the old value for the report. Then search for other callers (`grep -rn database_pool_size app config lib spec`, with the method's name). If there are none, remove the method and its specs.

Keep the app's own databases and test names:

- Other databases, such as `reports`, `cable`, `queue` or a replica, with their `database`, `url`, `migrations_paths` and `replica` keys.
- `<%= ENV['TEST_ENV_NUMBER'] %>` in test database names. Parallel tests need it.

Ask the user before you move or remove any other setting, for example `sslmode`, `prepared_statements`, `schema_search_path` or `reaping_frequency`. Ask also when a setting has no clear place. Do not guess.

## Step 4: Check the change

1. Run this command again for each setup from Before you start, now with the new key names and the keys that Step 2 added. It prints what Rails reads for every database in every environment. `RAILS_ENV=test` keeps dotenv from loading `.env.local`.

   ```bash
   RAILS_ENV=test DB_HOST=postgres POSTGRES_USER=postgres POSTGRES_PASSWORD=password \
     bin/rails runner 'ActiveRecord::Base.configurations.configurations.each { |c| puts "#{c.env_name}.#{c.name}: #{c.configuration_hash.sort.to_h}" }'
   ```

   Compare each output with the saved one, for example with `diff tmp/db-before-ci.txt tmp/db-after-ci.txt`. A key with no value, such as `port: nil`, and `pool` renamed to `max_connections` do not change the connection. Expect other changes like those in the second table of the example's `README.md`. A change is right when the setup now gets the user or host that it sets, as in the example's CI row. A change that you cannot explain is a bug in your edit. Fix it.
2. Run `bin/rails db:prepare` on this computer. Ask the user to rebuild the devcontainer and run `bin/rails db:prepare` there.
3. Push, and wait for CI. If CI cannot connect, compare its output from item 1 again.

## Step 5: Report

Tell the user:

- The files that you changed.
- Each key that you renamed, and where.
- Each key that the user must rename on a production or staging host, before the deploy.
- Each `PG*` key that you found, and where. The PostgreSQL client reads them, and they can change the connection when `DB_HOST` or `POSTGRES_USER` is unset.
- Each change from Step 4, and why.
- The lines each developer adds to `.env.local`, if a fallback went away.
- The methods that you removed, and each old value that a method returned and the template line does not, with the ENV key that sets it on that host.
- Each setting that you asked about, and the answer.

Delete the `tmp/db-*.txt` files when the user is done with them.

## Gotchas

- **The devcontainer app cannot connect after the change.** It connects as the container's login user. Old files fell back to `postgres`, so `devcontainer.json` never set `POSTGRES_USER`. Step 2 adds it.
- **Rails 8.1 raises an error about `pool` and `max_connections`.** An old `pool:` was left beside `max_connections:` with a different value. When the values match, Rails says nothing. On Rails 8.1 and later, remove any old `pool:`.
